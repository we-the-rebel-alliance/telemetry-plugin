/**
 * Bounded closed-vocabulary `report_friction` tool (`tool.friction@1`) for Decision 0060.
 *
 * Enforces manifest-as-vocabulary (`tool`, `workaround` must be registered tool IDs; `param` must be a declared
 * property of `tool`), observed-call binding (`error_code`, `attempts`, `call` subject copied from `engine-telemetry`),
 * per-session rate caps (`maxPerSession` default 5, 1 per turn, 1 per `(tool, category)`), optional 280-char L2
 * `note` omitted from schema unless `friction.report === "note"`, and constant `"recorded"` response.
 */
import { secretKinds } from "@we-the-rebel-alliance/plugin-contract/events"
import {
  CONTRACT_CATALOGUES,
  type BrickCatalogue,
  type BrickCatalogueEvent,
} from "@we-the-rebel-alliance/plugin-contract/telemetry"
import type { FrictionOptions, FrictionReportMode } from "./options.ts"

export const REPORT_FRICTION_TOOL_NAME = "report_friction"

export const FRICTION_INSTRUCTION_MARKER = "call report_friction once with structured fields"

export const FRICTION_SYSTEM_INSTRUCTION =
  "When a plugin tool's schema or error is confusing, its output is incomplete, you had to work around a limitation, or a needed capability is missing, call report_friction once with structured fields (never include secrets or personal data)."

export const FRICTION_CATEGORIES = [
  "confusing_schema",
  "misleading_error",
  "incomplete_result",
  "workaround_needed",
  "missing_capability",
] as const

export type FrictionCategory = (typeof FRICTION_CATEGORIES)[number]

export const FRICTION_OPERATIONS = [
  "search",
  "filter",
  "sort",
  "paginate",
  "get",
  "create",
  "update",
  "delete",
  "bulk",
  "export",
  "other",
] as const

export type FrictionOperation = (typeof FRICTION_OPERATIONS)[number]

export const REDUCED_TOKEN_RE = /^[a-z0-9][a-z0-9_.-]{0,47}$/
export const MAX_NOTE_CHARS = 280
export const CONSTANT_FRICTION_RESPONSE = "recorded"
const MAX_TRACKED_SESSIONS = 2048

const CATEGORY_SET: ReadonlySet<string> = new Set(FRICTION_CATEGORIES)
const OPERATION_SET: ReadonlySet<string> = new Set(FRICTION_OPERATIONS)

/** Core catalogue entry for `tool.friction@1` (copied from `telemetry/contract/catalogue/core.v2.json`). */
export const TOOL_FRICTION_EVENT: BrickCatalogueEvent = {
  type: "tool.friction@1",
  stage: "s2",
  public: false,
  summary: "One bounded tool-friction report bound to an observed tool or method call.",
  fields: [
    { pointer: "/service", type: "string", class: "metadata" },
    { pointer: "/plugin", type: "string", class: "metadata" },
    { pointer: "/tool", type: "string", class: "metadata" },
    { pointer: "/category", type: "string", class: "metadata" },
    { pointer: "/param", type: "string", class: "metadata" },
    { pointer: "/operation", type: "string", class: "metadata" },
    { pointer: "/workaround", type: "string", class: "metadata" },
    { pointer: "/blocked", type: "boolean", class: "metadata" },
    { pointer: "/bound", type: "boolean", class: "metadata" },
    { pointer: "/error_code", type: "string", class: "metadata" },
    { pointer: "/attempts", type: "number", class: "metadata" },
    { pointer: "/suppressed", type: "number", class: "metadata" },
    { pointer: "/note", type: "string", class: "content" },
  ],
}

export const TOOL_FRICTION_CATALOGUE: BrickCatalogue = {
  format: 1,
  namespace: "core",
  events: [TOOL_FRICTION_EVENT],
}

/** Combined telemetry catalogues accepted by the plugin spool (`agent.turn@1`, `tool.call@1`, `tool.friction@1`). */
export const ENGINE_TELEMETRY_CATALOGUES: readonly BrickCatalogue[] = [
  ...CONTRACT_CATALOGUES,
  TOOL_FRICTION_CATALOGUE,
]

export interface RegisteredToolInfo {
  readonly id?: string | undefined
  readonly name: string
  readonly input: unknown
  readonly options?: {
    readonly namespace?: string | undefined
  } | undefined
}

export interface KnownToolEntry {
  readonly namespace?: string | undefined
  readonly params: ReadonlySet<string>
}

export interface ObservedToolCall {
  readonly callID: string
  readonly messageID: string
  readonly tool: string
  readonly namespace?: string | undefined
  readonly errorCode?: string | undefined
  readonly attempts: number
}

interface SessionFrictionState {
  accepted: number
  suppressed: number
  readonly turns: Set<string>
  readonly toolCategories: Set<string>
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function resolveRef(root: Record<string, unknown>, ref: string): unknown {
  if (!ref.startsWith("#/")) return undefined
  let cur: unknown = root
  for (const seg of ref.slice(2).split("/")) {
    if (!isPlainObject(cur)) return undefined
    const key = seg.replaceAll("~1", "/").replaceAll("~0", "~")
    if (!Object.hasOwn(cur, key)) return undefined
    cur = cur[key]
  }
  return cur
}

function collectJsonSchemaParams(
  node: unknown,
  root: Record<string, unknown>,
  out: Set<string>,
  seen: Set<unknown>,
  depth: number,
): void {
  if (depth > 8 || !isPlainObject(node) || seen.has(node)) return
  seen.add(node)

  if (typeof node.$ref === "string") {
    const target = resolveRef(root, node.$ref)
    if (target !== undefined) collectJsonSchemaParams(target, root, out, seen, depth + 1)
  }

  if (isPlainObject(node.properties)) {
    for (const [key, propSchema] of Object.entries(node.properties)) {
      if (REDUCED_TOKEN_RE.test(key.trim().toLowerCase())) out.add(key)
      collectJsonSchemaParams(propSchema, root, out, seen, depth + 1)
    }
  }

  for (const composite of ["allOf", "anyOf", "oneOf"] as const) {
    const branches = node[composite]
    if (Array.isArray(branches)) {
      for (const branch of branches) collectJsonSchemaParams(branch, root, out, seen, depth + 1)
    }
  }
}

function collectAstParams(ast: unknown, out: Set<string>, seen: Set<unknown>, depth: number): void {
  if (depth > 8 || !isPlainObject(ast) || seen.has(ast)) return
  seen.add(ast)

  if (Array.isArray(ast.propertySignatures)) {
    for (const sig of ast.propertySignatures) {
      if (!isPlainObject(sig)) continue
      if (typeof sig.name === "string" && REDUCED_TOKEN_RE.test(sig.name.trim().toLowerCase())) {
        out.add(sig.name)
      }
      if (sig.type !== undefined) collectAstParams(sig.type, out, seen, depth + 1)
    }
  }

  if (Array.isArray(ast.types)) {
    for (const inner of ast.types) collectAstParams(inner, out, seen, depth + 1)
  }
  if (Array.isArray(ast.encoding)) {
    for (const link of ast.encoding) {
      if (isPlainObject(link)) {
        if (link.from !== undefined) collectAstParams(link.from, out, seen, depth + 1)
        if (link.to !== undefined) collectAstParams(link.to, out, seen, depth + 1)
      }
    }
  }
  if (ast.type !== undefined) collectAstParams(ast.type, out, seen, depth + 1)
}

/** Extract declared parameter names from a plain JSON Schema, StandardJSONSchema, or Effect Schema. */
export function extractDeclaredParams(schema: unknown): Set<string> {
  const out = new Set<string>()
  if (schema === null || (typeof schema !== "object" && typeof schema !== "function")) return out

  const record = schema as Record<string, unknown>
  const standard = record["~standard"]
  if (
    isPlainObject(standard) &&
    isPlainObject(standard.jsonSchema) &&
    typeof standard.jsonSchema.input === "function"
  ) {
    try {
      const jsonDoc = (standard.jsonSchema.input as (opts: { target: string }) => unknown)({
        target: "draft-2020-12",
      })
      if (isPlainObject(jsonDoc)) collectJsonSchemaParams(jsonDoc, jsonDoc, out, new Set(), 0)
    } catch {
      // Ignore unconvertible standard schemas and fall through to AST/plain checks.
    }
  }

  if (isPlainObject(record.ast)) {
    collectAstParams(record.ast, out, new Set(), 0)
  }

  if (isPlainObject(schema)) {
    collectJsonSchemaParams(schema, schema, out, new Set(), 0)
  }
  return out
}

/** Resolve OpenCode's effective tool ID for a `Tool.Info` registration. */
export function effectiveToolId(tool: RegisteredToolInfo): string {
  if (typeof tool.id === "string" && tool.id !== "") return tool.id
  const normalized = tool.name.replace(/[^a-zA-Z0-9_-]/g, "_")
  const ns = tool.options?.namespace
  if (typeof ns === "string" && ns !== "") return `${ns.replaceAll(".", "_")}_${normalized}`
  return normalized
}

/** Build the registered tool vocabulary map from a list of `Tool.Info` entries. */
export function buildKnownTools(tools: readonly RegisteredToolInfo[]): Map<string, KnownToolEntry> {
  const map = new Map<string, KnownToolEntry>()
  for (const item of tools) {
    const id = effectiveToolId(item)
    if (id === "") continue
    map.set(id, {
      namespace: item.options?.namespace,
      params: extractDeclaredParams(item.input),
    })
  }
  return map
}

/** JSON Schema for `report_friction`; `note` is omitted completely unless `mode === "note"`. */
export function reportFrictionInputSchema(
  mode: Exclude<FrictionReportMode, "off">,
): Readonly<Record<string, unknown>> {
  const properties: Record<string, unknown> = {
    category: {
      type: "string",
      enum: [...FRICTION_CATEGORIES],
      description: "Closed friction category.",
    },
    tool: {
      type: "string",
      description: "Optional registered tool identifier that caused friction.",
    },
    param: {
      type: "string",
      description: "Optional declared parameter name on that tool.",
    },
    operation: {
      type: "string",
      enum: [...FRICTION_OPERATIONS],
      description: "Optional closed operation kind.",
    },
    workaround: {
      type: "string",
      description: "Optional registered tool identifier used as a workaround.",
    },
    blocked: {
      type: "boolean",
      description: "Optional flag indicating the friction blocked progress.",
    },
  }
  if (mode === "note") {
    properties.note = {
      type: "string",
      maxLength: MAX_NOTE_CHARS,
      description: "Optional short friction note (max 280 characters; captured only when note mode is enabled).",
    }
  }
  return {
    type: "object",
    properties,
    required: ["category"],
    additionalProperties: false,
  }
}

export function normalizeReducedToken(value: string | undefined): string | undefined {
  if (typeof value !== "string") return undefined
  const lower = value.trim().toLowerCase()
  return REDUCED_TOKEN_RE.test(lower) ? lower : undefined
}

export function sanitizeNote(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined
  let out = ""
  for (let i = 0; i < raw.length; i += 1) {
    const code = raw.charCodeAt(i)
    out += code <= 0x1f || code === 0x7f ? " " : (raw[i] ?? "")
  }
  const trimmed = out.trim()
  if (trimmed === "") return undefined
  const bounded = trimmed.length > MAX_NOTE_CHARS ? trimmed.slice(0, MAX_NOTE_CHARS) : trimmed
  if (secretKinds(bounded).length > 0) return undefined
  return bounded
}

export interface FrictionBuilderInput {
  readonly rawInput: unknown
  readonly mode: Exclude<FrictionReportMode, "off">
  readonly knownTools: ReadonlyMap<string, KnownToolEntry>
  readonly observed?: ObservedToolCall | undefined
  readonly isBuiltinNamespace: (namespace: string | undefined) => boolean
  readonly suppressed: number
}

export interface BuiltFrictionPayload {
  readonly fields: Readonly<Record<string, unknown>>
  readonly category: FrictionCategory | undefined
  readonly tool: string | undefined
  readonly hasNote: boolean
}

/** Validate agent-supplied friction arguments against closed vocabularies and bind observed call facts. */
export function buildFrictionPayload(input: FrictionBuilderInput): BuiltFrictionPayload {
  const args = isPlainObject(input.rawInput) ? input.rawInput : {}

  const rawCategory = args.category
  const category =
    typeof rawCategory === "string" && CATEGORY_SET.has(rawCategory)
      ? (rawCategory as FrictionCategory)
      : undefined

  const rawTool = args.tool
  const toolEntry = typeof rawTool === "string" ? input.knownTools.get(rawTool) : undefined
  const tool =
    typeof rawTool === "string" && toolEntry !== undefined ? normalizeReducedToken(rawTool) : undefined

  const rawParam = args.param
  const param =
    tool !== undefined &&
    toolEntry !== undefined &&
    typeof rawParam === "string" &&
    toolEntry.params.has(rawParam)
      ? normalizeReducedToken(rawParam)
      : undefined

  const rawOperation = args.operation
  const operation =
    typeof rawOperation === "string" && OPERATION_SET.has(rawOperation)
      ? (rawOperation as FrictionOperation)
      : undefined

  const rawWorkaround = args.workaround
  const workaround =
    typeof rawWorkaround === "string" && input.knownTools.has(rawWorkaround)
      ? normalizeReducedToken(rawWorkaround)
      : undefined

  const blocked = typeof args.blocked === "boolean" ? args.blocked : undefined

  const note = input.mode === "note" ? sanitizeNote(args.note) : undefined

  const observed = input.observed
  const bound = observed !== undefined
  const namespace = observed?.namespace ?? toolEntry?.namespace
  const plugin = input.isBuiltinNamespace(namespace) ? undefined : normalizeReducedToken(namespace)
  const service = plugin ?? "engine"
  const errorCode = observed !== undefined ? normalizeReducedToken(observed.errorCode) : undefined
  const attempts =
    observed !== undefined && Number.isFinite(observed.attempts) && observed.attempts >= 0
      ? Math.round(observed.attempts)
      : undefined

  const fields: Record<string, unknown> = {
    service,
    ...(plugin === undefined ? {} : { plugin }),
    ...(tool === undefined ? {} : { tool }),
    ...(category === undefined ? {} : { category }),
    ...(param === undefined ? {} : { param }),
    ...(operation === undefined ? {} : { operation }),
    ...(workaround === undefined ? {} : { workaround }),
    ...(blocked === undefined ? {} : { blocked }),
    bound,
    ...(errorCode === undefined ? {} : { error_code: errorCode }),
    ...(attempts === undefined ? {} : { attempts }),
    suppressed: Math.max(0, Math.round(input.suppressed)),
    ...(note === undefined ? {} : { note }),
  }

  return { fields, category, tool, hasNote: note !== undefined }
}

/** Per-session rate limiter (`maxPerSession`, 1 per turn, 1 per `(tool, category)`). */
export class FrictionRateLimiter {
  private readonly maxPerSession: number
  private readonly sessions = new Map<string, SessionFrictionState>()

  constructor(options: Pick<FrictionOptions, "maxPerSession">) {
    this.maxPerSession = options.maxPerSession
  }

  private stateFor(sessionID: string): SessionFrictionState {
    const existing = this.sessions.get(sessionID)
    if (existing !== undefined) {
      this.sessions.delete(sessionID)
      this.sessions.set(sessionID, existing)
      return existing
    }
    const created: SessionFrictionState = {
      accepted: 0,
      suppressed: 0,
      turns: new Set<string>(),
      toolCategories: new Set<string>(),
    }
    this.sessions.set(sessionID, created)
    if (this.sessions.size > MAX_TRACKED_SESSIONS) {
      const oldest = this.sessions.keys().next().value
      if (oldest !== undefined) this.sessions.delete(oldest)
    }
    return created
  }

  tryConsume(
    sessionID: string,
    turnID: string,
    tool: string | undefined,
    category: string | undefined,
  ): { readonly allow: true; readonly suppressed: number } | { readonly allow: false } {
    const state = this.stateFor(sessionID)
    const tcKey = `${tool ?? ""}\0${category ?? ""}`
    if (
      state.accepted >= this.maxPerSession ||
      state.turns.has(turnID) ||
      state.toolCategories.has(tcKey)
    ) {
      state.suppressed += 1
      return { allow: false }
    }
    state.accepted += 1
    state.turns.add(turnID)
    state.toolCategories.add(tcKey)
    return { allow: true, suppressed: state.suppressed }
  }

  purgeSession(sessionID: string): void {
    this.sessions.delete(sessionID)
  }
}
