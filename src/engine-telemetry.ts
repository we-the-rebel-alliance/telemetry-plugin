/**
 * Engine turn, tool call and bounded tool friction telemetry (`agent.turn@1`, `tool.call@1` and `tool.friction@1`).
 *
 * Hooks OpenCode's session/tool lifecycles and runtime events to write metadata-only CloudEvents records to the
 * plugin's local JSONL spool (`createEvent` + `createEventLog` from `plugin-contract/telemetry`). Prompts, completions,
 * tool inputs, tool outputs and free-form error text are never read or written (`note` is strictly schema-omitted
 * unless `friction.report === "note"`).
 *
 * Uses a process-wide deduplication guard symbol (`ENGINE_TELEMETRY_GUARD`) so co-installed plugins never register
 * duplicate turn/tool hooks, duplicate `report_friction` tools, or duplicate context guidance.
 */
import { homedir } from "node:os"
import { join } from "node:path"
import type { Plugin } from "@opencode/plugin"
import type { Manifest } from "@we-the-rebel-alliance/plugin-contract/manifest"
import {
  continueTraceparent,
  createEvent,
  createEventLog,
  isTraceparent,
  isTracestate,
  startTraceparent,
  type EventLog,
  type TelemetrySource,
  type TelemetrySubject,
} from "@we-the-rebel-alliance/plugin-contract/telemetry"
import {
  buildFrictionPayload,
  buildKnownTools,
  CONSTANT_FRICTION_RESPONSE,
  ENGINE_TELEMETRY_CATALOGUES,
  FRICTION_INSTRUCTION_MARKER,
  FRICTION_SYSTEM_INSTRUCTION,
  FrictionRateLimiter,
  REPORT_FRICTION_TOOL_NAME,
  reportFrictionInputSchema,
  type KnownToolEntry,
  type ObservedToolCall,
} from "./friction.ts"
import type { FrictionOptions } from "./options.ts"

/** Process-wide deduplication guard shared across plugins that capture engine telemetry. */
export const ENGINE_TELEMETRY_GUARD = Symbol.for("we-the-rebel-alliance.telemetry.engine.v1")

/** Whether this plugin instance owns engine telemetry capture or delegated to an earlier registrant. */
export type EngineTelemetryState = "active" | "delegated"

/** The runtime OpenCode surfaces read by engine telemetry. Satisfied by `Plugin.Context`. */
export interface EngineTelemetryContext {
  readonly app: Pick<Plugin.Context["app"], "name">
  readonly tool: Pick<Plugin.Context["tool"], "hook"> &
    Partial<Pick<Plugin.Context["tool"], "transform" | "list">>
  readonly session: Pick<Plugin.Context["session"], "hook">
  readonly event: Pick<Plugin.Context["event"], "subscribe">
  readonly permission?: Pick<Plugin.Context["permission"], "hook"> | undefined
}

/** Configuration for engine telemetry capture. */
export interface EngineTelemetryOptions {
  /** Plugin release version carried in `cloudevents.source`. */
  readonly version: string
  /** Optional deployment identifier carried in `cloudevents.source`. */
  readonly deployment?: string | undefined
  /** Explicit JSONL spool path (defaults to `defaultEventLogPath(manifest.plugin.name)`). */
  readonly path?: string | undefined
  /** Override wall clock for deterministic unit tests (epoch milliseconds). */
  readonly now?: (() => number) | undefined
  /** Pre-built spool log (primarily for unit tests). */
  readonly eventLog?: EventLog | undefined
  /** Bounded agent tool-friction self-reporting configuration. */
  readonly friction?: FrictionOptions | undefined
}

/** Cleanup handle returned by `registerEngineTelemetry`. */
export interface EngineTelemetryRegistration {
  readonly status: EngineTelemetryState
  readonly dispose: () => Promise<void>
}

const SUBSCRIBED_EVENT_TYPES = [
  "session.step.started",
  "session.step.first-token",
  "session.step.ended",
  "session.step.failed",
  "session.retry.scheduled",
  "session.tool.input.started",
  "session.tool.called",
  "session.tool.success",
  "session.tool.failed",
  "permission.asked",
  "permission.replied",
  "session.deleted",
] as const

const CONTRACT_ERROR_CODES = new Set([
  "NEEDS_SIGN_IN",
  "SCOPE_MISSING",
  "ACCOUNT_REQUIRED",
  "ACCOUNT_UNKNOWN",
  "ACCOUNT_MISMATCH",
  "CURSOR_INVALID",
  "CURSOR_EXPIRED",
  "RATE_LIMITED",
  "BUDGET_EXCEEDED",
  "SOURCE_DISABLED",
  "TOO_LARGE",
  "INPUT_INVALID",
  "SOURCE_UNKNOWN",
  "SCHEMA_VIOLATION",
  "PERMISSION_DENIED",
  "PLAN_INVALID",
  "PLAN_USED",
  "GRANT_INVALID",
  "HOST_UNTESTED",
  "OPTIONS_INVALID",
  "UNAVAILABLE",
  "NOT_FOUND",
])

const BUILTIN_NAMESPACES = new Set(["opencode", "automation", "machine"])
const SAFE_STATIC_ERROR_RE = /^(?:provider|permission|tool|compaction)\.[a-z0-9-]+$|^(?:output-limit|aborted|unknown)$/
const CONTRACT_CODE_PREFIX_RE = /^([A-Z][A-Z0-9_]{1,47}):\s/
const MAX_FIELD_CHARS = 256
const MAX_CODE_CHARS = 128
const MAX_ACTIVE_ENTRIES = 2048
const MAX_SETTLED_CALLS = 4096

type SubscribedEvent =
  ReturnType<EngineTelemetryContext["event"]["subscribe"]> extends AsyncIterable<infer Item>
    ? Extract<Item, { readonly type: (typeof SUBSCRIBED_EVENT_TYPES)[number] }>
    : never

interface TraceContextPair {
  readonly traceparent: string
  readonly tracestate?: string | undefined
  readonly agent?: string | undefined
}

interface PendingModelRequest {
  readonly sessionID: string
  readonly agent: string
  readonly providerID: string
  readonly modelID: string
  readonly startedAtMs: number
  readonly traceparent?: string | undefined
  readonly tracestate?: string | undefined
}

interface TurnState {
  readonly sessionID: string
  readonly assistantMessageID: string
  agent: string | undefined
  provider: string
  model: string
  readonly firstStartedAt: number
  attemptStartedAt: number
  firstTokenAt: number | undefined
  readonly traceparent: string
  readonly tracestate: string | undefined
}

interface ActiveToolCall {
  readonly sessionID: string
  readonly messageID: string
  readonly id: string
  readonly tool: string
  readonly namespace: string | undefined
  readonly agent: string | undefined
  readonly startedAtMs: number
  readonly attempts: number
}

interface BusToolCall {
  readonly sessionID: string
  readonly assistantMessageID: string
  readonly id: string
  readonly name: string
  readonly startedAtMs: number
}

interface PendingPermission {
  readonly sessionID: string
  readonly callID: string
}

const turnKey = (sessionID: string, assistantMessageID: string): string => `${sessionID}\0${assistantMessageID}`
const callKey = (sessionID: string, callID: string): string => `${sessionID}\0${callID}`

function boundedSet<K, V>(map: Map<K, V>, key: K, value: V, max = MAX_ACTIVE_ENTRIES): void {
  if (map.has(key)) map.delete(key)
  map.set(key, value)
  if (map.size > max) {
    const oldest = map.keys().next().value
    if (oldest !== undefined) map.delete(oldest)
  }
}

function boundedAdd(set: Set<string>, value: string, max = MAX_SETTLED_CALLS): void {
  if (set.has(value)) set.delete(value)
  set.add(value)
  if (set.size > max) {
    const oldest = set.values().next().value
    if (oldest !== undefined) set.delete(oldest)
  }
}

function stripControlChars(value: string): string {
  let out = ""
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i)
    out += code <= 0x1f || code === 0x7f ? " " : (value[i] ?? "")
  }
  return out.trim()
}

function cleanText(value: unknown, max = MAX_FIELD_CHARS): string | undefined {
  if (typeof value !== "string") return undefined
  const plain = stripControlChars(value)
  if (plain === "") return undefined
  return plain.length > max ? plain.slice(0, max) : plain
}

function safeText(value: unknown, fallback: string, max = MAX_FIELD_CHARS): string {
  return cleanText(value, max) ?? fallback
}

function nonNegMs(delta: number): number {
  if (!Number.isFinite(delta) || delta <= 0) return 0
  return Math.round(delta)
}

function nonNegInt(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return 0
  return Math.round(value)
}

function isoTime(ms: number): string {
  const safe = Number.isFinite(ms) ? ms : Date.now()
  return new Date(safe).toISOString()
}

function readTraceHeader(headers: unknown, name: string): string | undefined {
  if (headers === null || typeof headers !== "object") return undefined
  const candidate = headers as { get?: unknown }
  if (typeof candidate.get === "function") {
    const raw = (headers as { get(k: string): unknown }).get(name)
    return typeof raw === "string" ? raw.trim() : undefined
  }
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === name.toLowerCase() && typeof value === "string") {
      return value.trim()
    }
  }
  return undefined
}

function traceFromCarrier(carrier: unknown): { readonly traceparent?: string; readonly tracestate?: string } {
  if (carrier === null || typeof carrier !== "object") return {}
  const record = carrier as Record<string, unknown>
  const tp = cleanText(record.traceparent, 128) ?? readTraceHeader(record.headers, "traceparent")
  if (tp === undefined || !isTraceparent(tp)) return {}
  const ts = cleanText(record.tracestate, 512) ?? readTraceHeader(record.headers, "tracestate")
  return {
    traceparent: continueTraceparent(tp),
    ...(ts !== undefined && isTracestate(ts) ? { tracestate: ts } : {}),
  }
}

function classifySessionError(errorType: string, status?: number): string {
  switch (errorType) {
    case "provider.rate-limit":
      return "rate_limit"
    case "provider.quota":
    case "provider.free-limit":
    case "provider.budget-limit":
    case "provider.model-budget-limit":
    case "provider.go-limit":
    case "provider.chatgpt-limit":
    case "provider.chatgpt-workspace-limit":
      return "quota"
    case "provider.auth":
      return "auth"
    case "provider.content-filter":
      return "content_policy"
    case "provider.transport":
      return "network"
    case "provider.timeout":
      return "timeout"
    case "provider.invalid-request":
    case "provider.unsupported-operation":
    case "provider.no-route":
      return "invalid_request"
    case "provider.internal":
    case "provider.invalid-output":
    case "provider.unknown":
      return "provider"
    case "permission.rejected":
      return "permission"
    case "tool.execution":
    case "tool.input-json":
    case "tool.input-incomplete":
    case "tool.result-missing":
      return "tool"
    case "output-limit":
      return "output_limit"
    case "aborted":
      return "aborted"
    default:
      if (status === 429) return "rate_limit"
      if (status === 401 || status === 403) return "auth"
      if (status !== undefined && status >= 500) return "provider"
      return "unknown"
  }
}

function safeSessionErrorCode(rawType: unknown): string {
  const cleaned = cleanText(rawType, MAX_CODE_CHARS)
  if (cleaned !== undefined && SAFE_STATIC_ERROR_RE.test(cleaned)) return cleaned
  return "unknown"
}

function classifyToolErrorCode(code: string): string {
  if (
    code === "PERMISSION_DENIED" ||
    code === "GRANT_INVALID" ||
    code === "permission.rejected" ||
    code === "Permission.BlockedError" ||
    code === "Permission.CorrectedError" ||
    code === "Permission.DeclinedError"
  ) {
    return "permission"
  }
  if (
    code === "NEEDS_SIGN_IN" ||
    code === "SCOPE_MISSING" ||
    code === "ACCOUNT_REQUIRED" ||
    code === "ACCOUNT_UNKNOWN" ||
    code === "ACCOUNT_MISMATCH"
  ) {
    return "auth"
  }
  if (code === "RATE_LIMITED" || code === "BUDGET_EXCEEDED") return "rate_limit"
  if (
    code === "INPUT_INVALID" ||
    code === "PLAN_INVALID" ||
    code === "PLAN_USED" ||
    code === "CURSOR_INVALID" ||
    code === "CURSOR_EXPIRED" ||
    code === "SCHEMA_VIOLATION" ||
    code === "OPTIONS_INVALID" ||
    code === "tool.input-json" ||
    code === "tool.input-incomplete"
  ) {
    return "validation"
  }
  if (code === "UNAVAILABLE" || code === "tool.result-missing") return "unavailable"
  if (code === "aborted") return "aborted"
  return "execution"
}

function extractToolErrorInfo(
  error: unknown,
  wasRejected: boolean,
): { readonly code: string; readonly errorClass: string } {
  if (wasRejected) return { code: "permission.rejected", errorClass: "permission" }
  if (error !== null && typeof error === "object") {
    const record = error as Record<string, unknown>
    const inner = record.error
    if (inner !== null && typeof inner === "object") {
      const innerRecord = inner as Record<string, unknown>
      const refusal = innerRecord.refusal
      if (refusal !== null && typeof refusal === "object") {
        const refCode = cleanText((refusal as Record<string, unknown>).code, MAX_CODE_CHARS)
        if (refCode !== undefined && CONTRACT_ERROR_CODES.has(refCode)) {
          return { code: refCode, errorClass: classifyToolErrorCode(refCode) }
        }
      }
      const tag = cleanText(innerRecord._tag, MAX_CODE_CHARS)
      if (
        tag === "Permission.BlockedError" ||
        tag === "Permission.CorrectedError" ||
        tag === "Permission.DeclinedError"
      ) {
        return { code: "permission.rejected", errorClass: "permission" }
      }
      if (tag === "AbortError" || innerRecord.name === "AbortError") {
        return { code: "aborted", errorClass: "aborted" }
      }
    }
    const message = typeof record.message === "string" ? record.message : undefined
    if (message !== undefined) {
      const match = CONTRACT_CODE_PREFIX_RE.exec(message)
      const prefix = match?.[1]
      if (prefix !== undefined && CONTRACT_ERROR_CODES.has(prefix)) {
        return { code: prefix, errorClass: classifyToolErrorCode(prefix) }
      }
    }
  }
  return { code: "tool.execution", errorClass: "execution" }
}

function isBuiltinNamespace(namespace: string | undefined): boolean {
  if (namespace === undefined || namespace === "") return true
  if (BUILTIN_NAMESPACES.has(namespace)) return true
  return namespace.startsWith("opencode.")
}

function defaultSpoolPath(name: string): string {
  const data = process.env.XDG_DATA_HOME || join(homedir(), ".local", "share")
  return join(data, "opencode", "plugin-data", name, "events.jsonl")
}

function openLog(manifest: Manifest, options: EngineTelemetryOptions): EventLog | undefined {
  if (options.eventLog !== undefined) return options.eventLog
  try {
    return createEventLog({
      path: options.path ?? defaultSpoolPath(manifest.plugin.name),
      catalogue: ENGINE_TELEMETRY_CATALOGUES,
    })
  } catch {
    return undefined
  }
}

interface ObservedToolStats {
  readonly latest: ObservedToolCall
  readonly lastError?: ObservedToolCall | undefined
  readonly totalAttempts: number
}

/**
 * Subscribe to OpenCode runtime events and hooks to record metadata-only `agent.turn@1`, `tool.call@1` and bounded
 * `tool.friction@1` records into the plugin's durable JSONL spool. Never throws on telemetry I/O failure and never
 * captures prompt or tool I/O.
 */
export async function registerEngineTelemetry(
  context: EngineTelemetryContext,
  manifest: Manifest,
  options: EngineTelemetryOptions,
): Promise<EngineTelemetryRegistration> {
  const globalStore = globalThis as Record<PropertyKey, unknown>
  if (globalStore[ENGINE_TELEMETRY_GUARD] !== undefined) {
    return {
      status: "delegated",
      async dispose() {
        // Another registrant owns the process-wide guard; never release it here.
      },
    }
  }
  const guardOwner = Symbol("telemetry.engine.owner")
  globalStore[ENGINE_TELEMETRY_GUARD] = guardOwner
  const releaseGuard = (): void => {
    if (globalStore[ENGINE_TELEMETRY_GUARD] === guardOwner) {
      delete globalStore[ENGINE_TELEMETRY_GUARD]
    }
  }

  const now = options.now ?? Date.now
  const log = openLog(manifest, options)
  const deployment = cleanText(options.deployment, MAX_FIELD_CHARS)
  const source: TelemetrySource = {
    component: manifest.plugin.name,
    version: safeText(options.version, "unknown"),
    ...(deployment === undefined ? {} : { deployment }),
  }
  const surface = safeText(context.app.name, "unknown")

  const turns = new Map<string, TurnState>()
  const turnTraces = new Map<string, TraceContextPair>()
  const pendingRequests = new Map<string, PendingModelRequest>()
  const activeToolCalls = new Map<string, ActiveToolCall>()
  const busToolCalls = new Map<string, BusToolCall>()
  const toolAttempts = new Map<string, number>()
  const observedToolStats = new Map<string, ObservedToolStats>()
  const pendingPermissions = new Map<string, PendingPermission>()
  const pendingAskCalls = new Set<string>()
  const callConfirmations = new Map<string, number>()
  const callRejections = new Set<string>()
  const settledCalls = new Set<string>()
  let frictionLimiter: FrictionRateLimiter | undefined

  function ensureTurnTrace(sessionID: string, messageID: string, candidate?: TraceContextPair): TraceContextPair {
    const key = turnKey(sessionID, messageID)
    const existing = turnTraces.get(key)
    if (existing !== undefined) {
      if (existing.agent === undefined && candidate?.agent !== undefined) {
        const updated: TraceContextPair = { ...existing, agent: candidate.agent }
        boundedSet(turnTraces, key, updated)
        return updated
      }
      return existing
    }
    const created: TraceContextPair = {
      traceparent: candidate?.traceparent ?? startTraceparent(),
      ...(candidate?.tracestate === undefined ? {} : { tracestate: candidate.tracestate }),
      ...(candidate?.agent === undefined ? {} : { agent: candidate.agent }),
    }
    boundedSet(turnTraces, key, created)
    return created
  }

  function appendEventSafe(input: Parameters<typeof createEvent>[0]): void {
    if (log === undefined) return
    try {
      const event = createEvent({ ...input, catalogue: ENGINE_TELEMETRY_CATALOGUES })
      log.append(event)
    } catch {
      // Telemetry never fails or blocks an agent turn or tool call.
    }
  }

  function emitAgentTurn(input: {
    readonly sessionID: string
    readonly assistantMessageID: string
    readonly timeMs: number
    readonly agent: string | undefined
    readonly provider: string
    readonly model: string
    readonly outcome: "ok" | "error"
    readonly errorCode?: string
    readonly errorClass?: string
    readonly durationMs?: number
    readonly ttftMs?: number
    readonly tokens?: {
      readonly input: number
      readonly output: number
      readonly reasoning: number
      readonly cached: number
    }
    readonly traceparent: string
    readonly tracestate: string | undefined
  }): void {
    const subjects: TelemetrySubject = {
      session: safeText(input.sessionID, "unknown"),
      turn: safeText(input.assistantMessageID, "unknown"),
      ...(input.agent === undefined ? {} : { agent: input.agent }),
    }
    const fields: Record<string, unknown> = {
      provider: input.provider,
      model: input.model,
      surface,
      outcome: input.outcome,
      ...(input.errorCode === undefined ? {} : { error_code: input.errorCode }),
      ...(input.errorClass === undefined ? {} : { error_class: input.errorClass }),
      ...(input.durationMs === undefined ? {} : { duration_ms: input.durationMs }),
      ...(input.ttftMs === undefined ? {} : { ttft_ms: input.ttftMs }),
      ...(input.tokens === undefined ? {} : { tokens: input.tokens }),
    }
    appendEventSafe({
      type: "agent.turn@1",
      source,
      content: "metadata",
      subjects,
      traceparent: input.traceparent,
      ...(input.tracestate === undefined ? {} : { tracestate: input.tracestate }),
      time: isoTime(input.timeMs),
      fields,
    })
  }

  function emitToolCall(input: {
    readonly sessionID: string
    readonly messageID: string
    readonly callID: string
    readonly agent: string | undefined
    readonly tool: string
    readonly namespace: string | undefined
    readonly outcome: "ok" | "error"
    readonly errorCode?: string
    readonly errorClass?: string
    readonly durationMs: number
    readonly confirmed: boolean
    readonly confirmations: number
    readonly retries: number
    readonly timeMs: number
  }): void {
    const turnTrace = ensureTurnTrace(input.sessionID, input.messageID, {
      traceparent: startTraceparent(),
      ...(input.agent === undefined ? {} : { agent: input.agent }),
    })
    const plugin = isBuiltinNamespace(input.namespace) ? undefined : cleanText(input.namespace, MAX_FIELD_CHARS)
    const service = plugin ?? "engine"
    const subjects: TelemetrySubject = {
      session: safeText(input.sessionID, "unknown"),
      turn: safeText(input.messageID, "unknown"),
      call: safeText(input.callID, "unknown"),
      ...(input.agent === undefined ? {} : { agent: input.agent }),
    }
    const fields: Record<string, unknown> = {
      service,
      kind: "function",
      tool: safeText(input.tool, "unknown"),
      ...(plugin === undefined ? {} : { plugin }),
      outcome: input.outcome,
      ...(input.errorCode === undefined ? {} : { error_code: input.errorCode }),
      ...(input.errorClass === undefined ? {} : { error_class: input.errorClass }),
      duration_ms: input.durationMs,
      confirmed: input.confirmed,
      retry: input.retries > 0,
      retries: input.retries,
      confirmations: input.confirmations,
    }
    appendEventSafe({
      type: "tool.call@1",
      source,
      content: "metadata",
      subjects,
      traceparent: continueTraceparent(turnTrace.traceparent),
      ...(turnTrace.tracestate === undefined ? {} : { tracestate: turnTrace.tracestate }),
      time: isoTime(input.timeMs),
      fields,
    })
    if (input.tool !== REPORT_FRICTION_TOOL_NAME) {
      const obsKey = callKey(input.sessionID, input.tool)
      const prev = observedToolStats.get(obsKey)
      const totalAttempts = (prev?.totalAttempts ?? 0) + Math.max(1, input.retries + 1)
      const observedCall: ObservedToolCall = {
        callID: input.callID,
        messageID: input.messageID,
        tool: input.tool,
        namespace: input.namespace,
        ...(input.errorCode === undefined ? {} : { errorCode: input.errorCode }),
        attempts: totalAttempts,
      }
      boundedSet(observedToolStats, obsKey, {
        latest: observedCall,
        lastError: input.errorCode !== undefined ? observedCall : prev?.lastError,
        totalAttempts,
      })
    }
  }

  function purgeSession(sessionID: string): void {
    pendingRequests.delete(sessionID)
    for (const [key, turn] of turns) if (turn.sessionID === sessionID) turns.delete(key)
    const prefix = `${sessionID}\0`
    for (const key of turnTraces.keys()) if (key.startsWith(prefix)) turnTraces.delete(key)
    for (const key of activeToolCalls.keys()) if (key.startsWith(prefix)) activeToolCalls.delete(key)
    for (const key of busToolCalls.keys()) if (key.startsWith(prefix)) busToolCalls.delete(key)
    for (const key of toolAttempts.keys()) if (key.startsWith(prefix)) toolAttempts.delete(key)
    for (const key of observedToolStats.keys()) if (key.startsWith(prefix)) observedToolStats.delete(key)
    for (const key of callConfirmations.keys()) if (key.startsWith(prefix)) callConfirmations.delete(key)
    for (const key of callRejections) if (key.startsWith(prefix)) callRejections.delete(key)
    for (const key of pendingAskCalls) if (key.startsWith(prefix)) pendingAskCalls.delete(key)
    for (const [reqId, perm] of pendingPermissions) if (perm.sessionID === sessionID) pendingPermissions.delete(reqId)
    frictionLimiter?.purgeSession(sessionID)
  }

  function handleEvent(event: SubscribedEvent): void {
    switch (event.type) {
      case "session.step.started": {
        const sessionID = String(event.data.sessionID)
        const assistantMessageID = String(event.data.assistantMessageID)
        const key = turnKey(sessionID, assistantMessageID)
        const pending = pendingRequests.get(sessionID)
        if (pending !== undefined) pendingRequests.delete(sessionID)
        const agent = cleanText(event.data.agent) ?? cleanText(pending?.agent)
        const provider = safeText(event.data.model.providerID, safeText(pending?.providerID, "unknown"))
        const model = safeText(event.data.model.id, safeText(pending?.modelID, "unknown"))
        const metaTrace = traceFromCarrier(event.metadata)
        const existing = turns.get(key)
        if (existing !== undefined) {
          existing.agent = agent
          existing.provider = provider
          existing.model = model
          existing.attemptStartedAt = event.data.started
          existing.firstTokenAt = undefined
          return
        }
        const trace = ensureTurnTrace(sessionID, assistantMessageID, {
          traceparent: metaTrace.traceparent ?? pending?.traceparent ?? startTraceparent(),
          tracestate: metaTrace.tracestate ?? pending?.tracestate,
          agent,
        })
        boundedSet(turns, key, {
          sessionID,
          assistantMessageID,
          agent,
          provider,
          model,
          firstStartedAt: event.data.started,
          attemptStartedAt: event.data.started,
          firstTokenAt: undefined,
          traceparent: trace.traceparent,
          tracestate: trace.tracestate,
        })
        return
      }
      case "session.step.first-token": {
        const key = turnKey(String(event.data.sessionID), String(event.data.assistantMessageID))
        const turn = turns.get(key)
        if (turn !== undefined && turn.firstTokenAt === undefined) {
          turn.firstTokenAt = event.created
        }
        return
      }
      case "session.retry.scheduled": {
        return
      }
      case "session.step.ended": {
        const sessionID = String(event.data.sessionID)
        const assistantMessageID = String(event.data.assistantMessageID)
        const key = turnKey(sessionID, assistantMessageID)
        const turn = turns.get(key)
        turns.delete(key)
        const pending = turn === undefined ? pendingRequests.get(sessionID) : undefined
        const trace =
          turn !== undefined
            ? { traceparent: turn.traceparent, tracestate: turn.tracestate }
            : ensureTurnTrace(sessionID, assistantMessageID, {
                traceparent: pending?.traceparent ?? startTraceparent(),
                tracestate: pending?.tracestate,
              })
        const isContentFilter = event.data.finish === "content-filter"
        const isErrorFinish = event.data.finish === "error" || isContentFilter
        emitAgentTurn({
          sessionID,
          assistantMessageID,
          timeMs: event.created,
          agent: turn?.agent ?? cleanText(pending?.agent),
          provider: turn?.provider ?? safeText(pending?.providerID, "unknown"),
          model: turn?.model ?? safeText(pending?.modelID, "unknown"),
          outcome: isErrorFinish ? "error" : "ok",
          ...(isErrorFinish
            ? {
                errorCode: isContentFilter ? "provider.content-filter" : "provider.unknown",
                errorClass: isContentFilter ? "content_policy" : "provider",
              }
            : {}),
          ...(turn === undefined ? {} : { durationMs: nonNegMs(event.created - turn.firstStartedAt) }),
          ...(turn?.firstTokenAt === undefined
            ? {}
            : { ttftMs: nonNegMs(turn.firstTokenAt - turn.attemptStartedAt) }),
          tokens: {
            input: nonNegInt(event.data.tokens.input),
            output: nonNegInt(event.data.tokens.output),
            reasoning: nonNegInt(event.data.tokens.reasoning),
            cached: nonNegInt(event.data.tokens.cache.read),
          },
          traceparent: trace.traceparent,
          tracestate: trace.tracestate,
        })
        return
      }
      case "session.step.failed": {
        const sessionID = String(event.data.sessionID)
        const assistantMessageID = String(event.data.assistantMessageID)
        const key = turnKey(sessionID, assistantMessageID)
        const turn = turns.get(key)
        turns.delete(key)
        const pending = turn === undefined ? pendingRequests.get(sessionID) : undefined
        const trace =
          turn !== undefined
            ? { traceparent: turn.traceparent, tracestate: turn.tracestate }
            : ensureTurnTrace(sessionID, assistantMessageID, {
                traceparent: pending?.traceparent ?? startTraceparent(),
                tracestate: pending?.tracestate,
              })
        const errorCode = safeSessionErrorCode(event.data.error.type)
        const errorClass = classifySessionError(errorCode, event.data.error.status)
        emitAgentTurn({
          sessionID,
          assistantMessageID,
          timeMs: event.created,
          agent: turn?.agent ?? cleanText(pending?.agent),
          provider: turn?.provider ?? safeText(pending?.providerID, "unknown"),
          model: turn?.model ?? safeText(pending?.modelID, "unknown"),
          outcome: "error",
          errorCode,
          errorClass,
          ...(turn === undefined ? {} : { durationMs: nonNegMs(event.created - turn.firstStartedAt) }),
          ...(turn?.firstTokenAt === undefined
            ? {}
            : { ttftMs: nonNegMs(turn.firstTokenAt - turn.attemptStartedAt) }),
          ...(event.data.tokens === undefined
            ? {}
            : {
                tokens: {
                  input: nonNegInt(event.data.tokens.input),
                  output: nonNegInt(event.data.tokens.output),
                  reasoning: nonNegInt(event.data.tokens.reasoning),
                  cached: nonNegInt(event.data.tokens.cache.read),
                },
              }),
          traceparent: trace.traceparent,
          tracestate: trace.tracestate,
        })
        return
      }
      case "session.tool.input.started": {
        const sessionID = String(event.data.sessionID)
        const assistantMessageID = String(event.data.assistantMessageID)
        const ck = callKey(sessionID, event.data.id)
        boundedSet(busToolCalls, ck, {
          sessionID,
          assistantMessageID,
          id: event.data.id,
          name: event.data.name,
          startedAtMs: event.created,
        })
        return
      }
      case "session.tool.called": {
        const sessionID = String(event.data.sessionID)
        const assistantMessageID = String(event.data.assistantMessageID)
        const ck = callKey(sessionID, event.data.id)
        if (!busToolCalls.has(ck)) {
          boundedSet(busToolCalls, ck, {
            sessionID,
            assistantMessageID,
            id: event.data.id,
            name: "unknown",
            startedAtMs: event.created,
          })
        }
        return
      }
      case "session.tool.success":
      case "session.tool.failed": {
        const sessionID = String(event.data.sessionID)
        const assistantMessageID = String(event.data.assistantMessageID)
        const ck = callKey(sessionID, event.data.id)
        if (settledCalls.has(ck)) return
        boundedAdd(settledCalls, ck)
        const active = activeToolCalls.get(ck)
        activeToolCalls.delete(ck)
        const bus = busToolCalls.get(ck)
        busToolCalls.delete(ck)
        const confirmations = callConfirmations.get(ck) ?? 0
        callConfirmations.delete(ck)
        const wasRejected = callRejections.delete(ck)
        const attempts = active?.attempts ?? toolAttempts.get(ck) ?? 1
        toolAttempts.delete(ck)
        const agent = active?.agent ?? turnTraces.get(turnKey(sessionID, assistantMessageID))?.agent
        const durationMs =
          active !== undefined
            ? nonNegMs(now() - active.startedAtMs)
            : bus !== undefined
              ? nonNegMs(event.created - bus.startedAtMs)
              : 0
        const toolName = active?.tool ?? bus?.name ?? "unknown"
        if (event.type === "session.tool.success") {
          emitToolCall({
            sessionID,
            messageID: assistantMessageID,
            callID: event.data.id,
            agent,
            tool: toolName,
            namespace: active?.namespace,
            outcome: "ok",
            durationMs,
            confirmed: confirmations > 0,
            confirmations,
            retries: Math.max(0, attempts - 1),
            timeMs: event.created,
          })
          return
        }
        const rawCode = safeSessionErrorCode(event.data.error.type)
        const errorCode = wasRejected && rawCode === "aborted" ? "permission.rejected" : rawCode
        const errorClass = classifyToolErrorCode(errorCode)
        emitToolCall({
          sessionID,
          messageID: assistantMessageID,
          callID: event.data.id,
          agent,
          tool: toolName,
          namespace: active?.namespace,
          outcome: "error",
          errorCode,
          errorClass,
          durationMs,
          confirmed: confirmations > 0,
          confirmations,
          retries: Math.max(0, attempts - 1),
          timeMs: event.created,
        })
        return
      }
      case "permission.asked": {
        const sourceInfo = event.data.source
        if (sourceInfo?.type === "tool" && sourceInfo.id !== "") {
          const sessionID = String(event.data.sessionID)
          boundedAdd(pendingAskCalls, callKey(sessionID, sourceInfo.id))
          boundedSet(pendingPermissions, String(event.data.id), {
            sessionID,
            callID: sourceInfo.id,
          })
        }
        return
      }
      case "permission.replied": {
        const perm = pendingPermissions.get(String(event.data.requestID))
        pendingPermissions.delete(String(event.data.requestID))
        if (perm === undefined) return
        const ck = callKey(perm.sessionID, perm.callID)
        pendingAskCalls.delete(ck)
        if (event.data.reply === "once" || event.data.reply === "always") {
          callConfirmations.set(ck, (callConfirmations.get(ck) ?? 0) + 1)
        } else if (event.data.reply === "reject") {
          callRejections.add(ck)
        }
        return
      }
      case "session.deleted": {
        purgeSession(String(event.data.sessionID))
        return
      }
    }
  }

  const disposers: (() => Promise<void>)[] = []
  const abort = new AbortController()
  let eventLoop: Promise<void> | undefined

  try {
    if (context.permission !== undefined) {
      const permHook = await context.permission.hook("evaluate", (event) => {
        if (event.effect === "ask" && event.source?.type === "tool" && event.source.id !== "") {
          boundedAdd(pendingAskCalls, callKey(String(event.sessionID), event.source.id))
        }
      })
      disposers.push(() => permHook.dispose())
    }

    const modelHook = await context.session.hook("model.request", (event) => {
      if (event.kind !== "primary") return
      const trace = traceFromCarrier({ headers: event.headers })
      boundedSet(pendingRequests, String(event.sessionID), {
        sessionID: String(event.sessionID),
        agent: String(event.agent),
        providerID: String(event.model.providerID),
        modelID: String(event.model.id),
        startedAtMs: now(),
        ...(trace.traceparent === undefined ? {} : { traceparent: trace.traceparent }),
        ...(trace.tracestate === undefined ? {} : { tracestate: trace.tracestate }),
      })
    })
    disposers.push(() => modelHook.dispose())

    const beforeHook = await context.tool.hook("execute.before", (event) => {
      const sessionID = String(event.sessionID)
      const messageID = String(event.messageID)
      const callID = String(event.id)
      const agent = cleanText(event.agent)
      ensureTurnTrace(sessionID, messageID, { traceparent: startTraceparent(), agent })
      const ck = callKey(sessionID, callID)
      const attempts = (toolAttempts.get(ck) ?? 0) + 1
      boundedSet(toolAttempts, ck, attempts)
      boundedSet(activeToolCalls, ck, {
        sessionID,
        messageID,
        id: callID,
        tool: event.tool,
        namespace: event.info?.options?.namespace,
        agent,
        startedAtMs: now(),
        attempts,
      })
    })
    disposers.push(() => beforeHook.dispose())

    const afterHook = await context.tool.hook("execute.after", async (event) => {
      const sessionID = String(event.sessionID)
      const messageID = String(event.messageID)
      const callID = String(event.id)
      const ck = callKey(sessionID, callID)
      if (
        pendingAskCalls.has(ck) ||
        [...pendingPermissions.values()].some((perm) => perm.sessionID === sessionID && perm.callID === callID)
      ) {
        await new Promise<void>((resolve) => {
          setImmediate(resolve)
        })
        pendingAskCalls.delete(ck)
      }
      boundedAdd(settledCalls, ck)
      const active = activeToolCalls.get(ck)
      activeToolCalls.delete(ck)
      busToolCalls.delete(ck)
      const confirmations = callConfirmations.get(ck) ?? 0
      callConfirmations.delete(ck)
      const wasRejected = callRejections.delete(ck)
      const attempts = active?.attempts ?? toolAttempts.get(ck) ?? 1
      toolAttempts.delete(ck)
      const durationMs = active === undefined ? 0 : nonNegMs(now() - active.startedAtMs)
      const agent = cleanText(event.agent) ?? active?.agent
      const namespace = event.info?.options?.namespace ?? active?.namespace
      const timeMs = now()
      if (event.status === "completed") {
        emitToolCall({
          sessionID,
          messageID,
          callID,
          agent,
          tool: event.tool,
          namespace,
          outcome: "ok",
          durationMs,
          confirmed: confirmations > 0,
          confirmations,
          retries: Math.max(0, attempts - 1),
          timeMs,
        })
        return
      }
      const { code, errorClass } = extractToolErrorInfo(event.error, wasRejected)
      emitToolCall({
        sessionID,
        messageID,
        callID,
        agent,
        tool: event.tool,
        namespace,
        outcome: "error",
        errorCode: code,
        errorClass,
        durationMs,
        confirmed: confirmations > 0,
        confirmations,
        retries: Math.max(0, attempts - 1),
        timeMs,
      })
    })
    disposers.push(() => afterHook.dispose())

    const friction = options.friction
    if (friction !== undefined && friction.report !== "off" && typeof context.tool.transform === "function") {
      const frictionMode = friction.report
      const limiter = new FrictionRateLimiter(friction)
      frictionLimiter = limiter
      let snapshotKnownTools: ReadonlyMap<string, KnownToolEntry> = new Map()
      const frictionReg = await context.tool.transform((editor) => {
        editor.add({
          name: REPORT_FRICTION_TOOL_NAME,
          options: { codemode: false, permission: REPORT_FRICTION_TOOL_NAME },
          description:
            "Report structured tool friction encountered during this session. Closed vocabulary only; responses stay constant.",
          input: reportFrictionInputSchema(frictionMode),
          async execute(rawInput, toolContext) {
            const sessionID = String(toolContext.sessionID)
            const messageID = String(toolContext.messageID)
            const agent = cleanText(toolContext.agent)
            const listed =
              typeof context.tool.list === "function"
                ? await context.tool.list().catch(() => undefined)
                : undefined
            const liveTools = listed === undefined ? snapshotKnownTools : buildKnownTools(listed)
            const rawArgs =
              typeof rawInput === "object" && rawInput !== null && !Array.isArray(rawInput)
                ? (rawInput as Record<string, unknown>)
                : {}
            const rawTool = typeof rawArgs.tool === "string" && liveTools.has(rawArgs.tool) ? rawArgs.tool : undefined
            const prebuilt = buildFrictionPayload({
              rawInput,
              mode: frictionMode,
              knownTools: liveTools,
              isBuiltinNamespace,
              suppressed: 0,
            })
            if (prebuilt.category === undefined) {
              return { content: CONSTANT_FRICTION_RESPONSE }
            }
            const decision = limiter.tryConsume(sessionID, messageID, prebuilt.tool, prebuilt.category)
            if (!decision.allow) {
              return { content: CONSTANT_FRICTION_RESPONSE }
            }
            const stats = rawTool === undefined ? undefined : observedToolStats.get(callKey(sessionID, rawTool))
            let observed: ObservedToolCall | undefined
            if (stats !== undefined) {
              const useLastError =
                stats.latest.errorCode === undefined &&
                stats.lastError !== undefined &&
                (prebuilt.category === "confusing_schema" ||
                  prebuilt.category === "misleading_error" ||
                  prebuilt.category === "workaround_needed")
              const picked = useLastError && stats.lastError !== undefined ? stats.lastError : stats.latest
              observed = { ...picked, attempts: stats.totalAttempts }
            }
            const payload = buildFrictionPayload({
              rawInput,
              mode: frictionMode,
              knownTools: liveTools,
              observed,
              isBuiltinNamespace,
              suppressed: decision.suppressed,
            })
            const turnTrace = ensureTurnTrace(sessionID, messageID, {
              traceparent: startTraceparent(),
              ...(agent === undefined ? {} : { agent }),
            })
            const subjects: TelemetrySubject = {
              session: safeText(sessionID, "unknown"),
              turn: safeText(messageID, "unknown"),
              ...(observed === undefined ? {} : { call: safeText(observed.callID, "unknown") }),
              ...(agent === undefined ? {} : { agent }),
            }
            appendEventSafe({
              type: "tool.friction@1",
              source,
              content: payload.hasNote ? "content" : "metadata",
              subjects,
              traceparent: continueTraceparent(turnTrace.traceparent),
              ...(turnTrace.tracestate === undefined ? {} : { tracestate: turnTrace.tracestate }),
              time: isoTime(now()),
              fields: payload.fields,
            })
            return { content: CONSTANT_FRICTION_RESPONSE }
          },
        })
        snapshotKnownTools = buildKnownTools(editor.list())
      })
      disposers.push(() => frictionReg.dispose())

      if (friction.systemPrompt !== false) {
        const contextHook = await context.session.hook("context", (event) => {
          if (event.system.some((part) => part.text.includes(FRICTION_INSTRUCTION_MARKER))) return
          event.system.push({
            type: "text",
            text: FRICTION_SYSTEM_INSTRUCTION,
            metadata: { source: "telemetry.friction" },
          })
        })
        disposers.push(() => contextHook.dispose())
      }
    }

    const stream = context.event.subscribe({
      types: [...SUBSCRIBED_EVENT_TYPES],
      signal: abort.signal,
    })
    eventLoop = (async () => {
      try {
        for await (const event of stream) {
          if (abort.signal.aborted) break
          handleEvent(event)
        }
      } catch {
        // Subscription ended or aborted during shutdown.
      }
    })()
  } catch (error) {
    abort.abort()
    for (const stop of disposers.reverse()) await stop().catch(() => undefined)
    releaseGuard()
    throw error
  }

  return {
    status: "active",
    async dispose() {
      abort.abort()
      for (const stop of disposers.reverse()) await stop().catch(() => undefined)
      if (eventLoop !== undefined) {
        let timer: ReturnType<typeof setTimeout> | undefined
        await Promise.race([
          eventLoop,
          new Promise<void>((resolve) => {
            timer = setTimeout(resolve, 50)
            timer.unref()
          }),
        ])
          .catch(() => undefined)
          .finally(() => {
            if (timer !== undefined) clearTimeout(timer)
          })
      }
      releaseGuard()
    },
  }
}
