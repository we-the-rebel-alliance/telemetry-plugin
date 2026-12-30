/**
 * Gate C1 and planted-prompt/tool-I/O canary privacy tests against copied-by-value golden contract files under
 * `telemetry/contract/` and an in-repo OTLP/JSON stub collector enforcing Decision 0053/0060 constraints.
 */
import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs"
import { createServer } from "node:http"
import { tmpdir } from "node:os"
import { dirname, join, relative } from "node:path"
import { test } from "node:test"
import { fileURLToPath } from "node:url"
import {
  CORE_CATALOGUE,
  fromOtlpLogRecord,
  isDeniedKey,
  isTraceparent,
  legacyShape,
  logRecords,
  parseTimeToUnixNano,
  scrubRecordValue,
  toOtlpExportRequest,
  validateBrickCatalogue,
  validateEvent,
  type BrickCatalogue,
  type BrickCatalogueEvent,
  type BrickCatalogueField,
  type LegacyWireShape,
  type OtlpExportLogsServiceRequest,
  type OtlpLogRecord,
  type TelemetryEvent,
} from "@we-the-rebel-alliance/plugin-contract/telemetry"
import { registerEngineTelemetry, type EngineTelemetryContext } from "../../src/engine-telemetry.ts"
import { ENGINE_TELEMETRY_CATALOGUES, REPORT_FRICTION_TOOL_NAME, TOOL_FRICTION_EVENT } from "../../src/friction.ts"
import { manifest, version } from "../../src/manifest.ts"

const ROOT = dirname(dirname(dirname(fileURLToPath(import.meta.url))))
const CONTRACT_DIR = join(ROOT, "telemetry", "contract")

interface ConstrainedField extends BrickCatalogueField {
  readonly enum?: readonly string[]
  readonly pattern?: string
}

interface ConstrainedEvent extends Omit<BrickCatalogueEvent, "fields"> {
  readonly fields: readonly ConstrainedField[]
}

interface ConstrainedCatalogue extends Omit<BrickCatalogue, "events"> {
  readonly events: readonly ConstrainedEvent[]
}

function readJson<T>(relativePath: string): T {
  return JSON.parse(readFileSync(join(CONTRACT_DIR, relativePath), "utf8")) as T
}

function walkFiles(dir: string, into: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name)
    if (statSync(full).isDirectory()) walkFiles(full, into)
    else if (name !== "SOURCE.md") into.push(full)
  }
  return into.sort()
}

function stripConstraints(catalogue: ConstrainedCatalogue): BrickCatalogue {
  return {
    format: catalogue.format,
    namespace: catalogue.namespace,
    events: catalogue.events.map((event) => ({
      ...event,
      fields: event.fields.map(({ enum: _enum, pattern: _pattern, ...base }) => base),
    })),
  }
}

interface StubAcceptedRecord {
  readonly event: TelemetryEvent
  readonly wire: OtlpLogRecord
  readonly timeUnixNano: string
  readonly content: string
  readonly traceId: string | null
  readonly spanId: string | null
}

async function withStubCollector<T>(
  coreCatalogue: ConstrainedCatalogue,
  fn: (
    endpoint: string,
    state: { readonly received: StubAcceptedRecord[]; readonly rawPayloads: string[] },
  ) => Promise<T>,
): Promise<T> {
  const received: StubAcceptedRecord[] = []
  const rawPayloads: string[] = []
  const coreByType = new Map(coreCatalogue.events.map((entry) => [entry.type, entry]))

  const server = createServer((req, res) => {
    if (req.method !== "POST" || req.url !== "/v1/logs") {
      res.writeHead(404).end()
      return
    }
    const chunks: Buffer[] = []
    req.on("data", (chunk: Buffer) => chunks.push(chunk))
    req.on("end", () => {
      const bodyText = Buffer.concat(chunks).toString("utf8")
      rawPayloads.push(bodyText)
      let payload: OtlpExportLogsServiceRequest
      try {
        payload = JSON.parse(bodyText) as OtlpExportLogsServiceRequest
      } catch {
        res.writeHead(400, { "content-type": "application/json" }).end(JSON.stringify({ error: "BAD_BODY" }))
        return
      }
      const records = logRecords(payload)
      for (const wire of records) {
        const decoded = fromOtlpLogRecord(wire)
        const checked = validateEvent(decoded.event, ENGINE_TELEMETRY_CATALOGUES)
        if (!checked.ok) {
          res
            .writeHead(400, { "content-type": "application/json" })
            .end(JSON.stringify({ error: "CONTRACT_INVALID", problems: checked.problems }))
          return
        }
        const entry = coreByType.get(decoded.event.type)
        if (entry === undefined) {
          res.writeHead(400, { "content-type": "application/json" }).end(JSON.stringify({ error: "UNKNOWN_TYPE" }))
          return
        }
        for (const field of entry.fields) {
          const key = field.pointer.slice(1)
          if (field.class === "content" && Object.hasOwn(decoded.event.data, key)) {
            res
              .writeHead(400, { "content-type": "application/json" })
              .end(JSON.stringify({ error: "CONTENT_PRESENT", pointer: field.pointer }))
            return
          }
          if (!Object.hasOwn(decoded.event.data, key)) continue
          const val = decoded.event.data[key]
          if (field.enum !== undefined && (typeof val !== "string" || !field.enum.includes(val))) {
            res
              .writeHead(400, { "content-type": "application/json" })
              .end(JSON.stringify({ error: "ENUM_VIOLATION", pointer: field.pointer }))
            return
          }
          if (field.pattern !== undefined && (typeof val !== "string" || !new RegExp(field.pattern).test(val))) {
            res
              .writeHead(400, { "content-type": "application/json" })
              .end(JSON.stringify({ error: "PATTERN_VIOLATION", pointer: field.pointer }))
            return
          }
        }
        for (const key of Object.keys(decoded.event.data)) {
          if (isDeniedKey(key)) {
            res.writeHead(400, { "content-type": "application/json" }).end(JSON.stringify({ error: "DENIED_KEY", key }))
            return
          }
        }
        received.push({
          event: decoded.event,
          wire,
          timeUnixNano: parseTimeToUnixNano(decoded.event.time).toString(),
          content: decoded.event.content ?? "none",
          traceId: wire.traceId ?? null,
          spanId: wire.spanId ?? null,
        })
      }
      res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ partialSuccess: {} }))
    })
  })

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()))
  const address = server.address()
  if (address === null || typeof address === "string") {
    server.close()
    throw new Error("stub collector bound to unexpected address")
  }
  const endpoint = `http://127.0.0.1:${address.port}/v1/logs`
  try {
    return await fn(endpoint, { received, rawPayloads })
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
}

test("telemetry/contract/SOURCE.md cites golden specs and verifies every golden file SHA-256", () => {
  const sourceMd = readFileSync(join(CONTRACT_DIR, "SOURCE.md"), "utf8")
  assert.ok(sourceMd.includes("principles@cf5b907"))
  assert.ok(sourceMd.includes("principles@2a53cc7"))
  assert.ok(sourceMd.includes("principles@1e852b0"))
  assert.ok(sourceMd.includes("telemetry@2f8cb6d"))
  assert.ok(sourceMd.includes("telemetry@b20536a"))

  const rows = [...sourceMd.matchAll(/^\| `([^`]+)` \| `([0-9a-f]{64})` \|$/gm)]
  const files = walkFiles(CONTRACT_DIR).map((f) => relative(CONTRACT_DIR, f).replaceAll("\\", "/"))
  assert.deepEqual(
    rows.map((r) => r[1]).sort(),
    files.sort(),
    "SOURCE.md covers every golden contract file",
  )
  for (const row of rows) {
    const file = row[1] ?? ""
    const expected = row[2] ?? ""
    const actual = createHash("sha256").update(readFileSync(join(CONTRACT_DIR, file))).digest("hex")
    assert.equal(actual, expected, `${file} matches golden SHA-256`)
  }
})

test("golden core.v2.json matches plugin-contract CORE_CATALOGUE plus tool.friction@1 and refuses legacy shapes", () => {
  const coreV2 = readJson<ConstrainedCatalogue>("catalogue/core.v2.json")
  const baseV2 = stripConstraints(coreV2)
  assert.deepEqual(validateBrickCatalogue(baseV2), { ok: true })
  assert.deepEqual(baseV2.events.slice(0, CORE_CATALOGUE.events.length), CORE_CATALOGUE.events)

  const strippedFriction = baseV2.events.find((entry) => entry.type === "tool.friction@1")
  assert.deepEqual(strippedFriction, TOOL_FRICTION_EVENT)

  const refused = readJson<{
    readonly legacy_shapes: readonly LegacyWireShape[]
    readonly cases: readonly { readonly name: string; readonly record: OtlpLogRecord }[]
  }>("fixtures/sender/refused-shapes.json")
  assert.equal(refused.legacy_shapes.length, 5)
  for (const item of refused.cases) {
    assert.throws(() => fromOtlpLogRecord(item.record))
  }
  assert.equal(
    legacyShape({
      timeUnixNano: "1796314320000000000",
      eventName: "",
      attributes: [{ key: "type", value: { stringValue: "agent.turn" } }],
    }),
    "no-event-name",
  )
})

test("C1 + planted-canary privacy check via in-repo stub OTLP collector (including tool.friction@1)", async () => {
  const coreV2 = readJson<ConstrainedCatalogue>("catalogue/core.v2.json")
  const senderEvents = readJson<{
    readonly cases: readonly {
      readonly name: string
      readonly event: TelemetryEvent
      readonly request: OtlpExportLogsServiceRequest
    }[]
  }>("fixtures/sender/events.json")

  const dir = mkdtempSync(join(tmpdir(), "telemetry-c1-"))
  const spool = join(dir, "events.jsonl")

  const jwtCanary = ["eyJhbGciOiJIUzI1NiJ9", "eyJzdWIiOiJjYW5hcnkifQ", "signaturePart987654"].join(".")
  const secretTokenCanary = ["ghp", "CanaryLeakToken1234567890"].join("_")
  const canaries = [
    "CANARY_USER_PROMPT_9F3A7B2C",
    "CANARY_ASSISTANT_COMPLETION_8E4C1D",
    "CANARY_TOOL_ARG_SQL_SELECT_SECRET",
    "CANARY_TOOL_RESULT_ROW_42",
    "CANARY_TOOL_METADATA_BLOB",
    "CANARY_ERROR_BODY_STACK_TRACE",
    "CANARY_PERMISSION_RESOURCE_URI",
    "CANARY_EVENT_METADATA_NOTE",
    "CANARY_FRICTION_ARG_LEAK",
    jwtCanary,
    secretTokenCanary,
  ] as const

  const toolHooks = new Map<string, ((ev: Record<string, unknown>) => Promise<void> | void)[]>()
  const sessionHooks = new Map<string, ((ev: Record<string, unknown>) => Promise<void> | void)[]>()
  const registeredTools = new Map<
    string,
    {
      readonly id: string
      readonly name: string
      readonly input: unknown
      readonly options?: { readonly namespace?: string }
      readonly execute: (input: unknown, ctx: Record<string, unknown>) => Promise<{ readonly content?: unknown }>
    }
  >()
  registeredTools.set("slack_search_messages", {
    id: "slack_search_messages",
    name: "search_messages",
    options: { namespace: "slack" },
    input: { type: "object", properties: { query: { type: "string" } } },
    async execute() {
      return { content: "ok" }
    },
  })
  const queue: Record<string, unknown>[] = []
  let waiter: (() => void) | undefined
  let aborted = false
  const context: EngineTelemetryContext = {
    app: { name: "cli" },
    tool: {
      hook: (async (name: string, cb: (ev: Record<string, unknown>) => Promise<void> | void) => {
        const list = toolHooks.get(name) ?? []
        list.push(cb)
        toolHooks.set(name, list)
        return { dispose: async () => undefined }
      }) as EngineTelemetryContext["tool"]["hook"],
      list: (async () => [...registeredTools.values()]) as unknown as NonNullable<
        EngineTelemetryContext["tool"]["list"]
      >,
      transform: (async (cb: (editor: Record<string, unknown>) => void) => {
        cb({
          list: () => [...registeredTools.values()],
          add: (tool: {
            readonly name: string
            readonly input: unknown
            readonly options?: { readonly namespace?: string }
            readonly execute: (input: unknown, ctx: Record<string, unknown>) => Promise<{ readonly content?: unknown }>
          }) => {
            registeredTools.set(tool.name, { id: tool.name, ...tool })
          },
        })
        return { dispose: async () => undefined }
      }) as unknown as NonNullable<EngineTelemetryContext["tool"]["transform"]>,
    },
    session: {
      hook: (async (name: string, cb: (ev: Record<string, unknown>) => Promise<void> | void) => {
        const list = sessionHooks.get(name) ?? []
        list.push(cb)
        sessionHooks.set(name, list)
        return { dispose: async () => undefined }
      }) as EngineTelemetryContext["session"]["hook"],
    },
    event: {
      subscribe: ((options?: { readonly signal?: AbortSignal }) => ({
        [Symbol.asyncIterator]() {
          const stop = (): void => {
            aborted = true
            const wake = waiter
            waiter = undefined
            wake?.()
          }
          options?.signal?.addEventListener("abort", stop, { once: true })
          return {
            async next() {
              while (queue.length === 0 && !aborted && !options?.signal?.aborted) {
                await new Promise<void>((resolve) => {
                  waiter = resolve
                })
              }
              if (queue.length > 0) return { done: false, value: queue.shift() as never }
              return { done: true, value: undefined }
            },
          }
        },
      })) as EngineTelemetryContext["event"]["subscribe"],
    },
  }
  const push = (ev: Record<string, unknown>): void => {
    queue.push(ev)
    const wake = waiter
    waiter = undefined
    wake?.()
  }

  let clock = 1796315000000
  const reg = await registerEngineTelemetry(context, manifest, {
    version,
    path: spool,
    now: () => clock,
    friction: { report: "structured", maxPerSession: 5, systemPrompt: true },
  })
  try {
    for (const cb of sessionHooks.get("model.request") ?? []) {
      await cb({
        sessionID: "ses_c1",
        agent: "build",
        kind: "primary",
        model: { providerID: "anthropic", id: "claude-sonnet-4" },
        headers: {},
        prompt: canaries[0],
      })
    }
    push({
      id: "e1",
      created: clock,
      metadata: { prompt: canaries[7], note: secretTokenCanary },
      type: "session.step.started",
      data: {
        sessionID: "ses_c1",
        assistantMessageID: "msg_c1_1",
        agent: "build",
        model: { id: "claude-sonnet-4", providerID: "anthropic" },
        started: clock,
      },
    })
    for (const cb of toolHooks.get("execute.before") ?? []) {
      await cb({
        tool: "slack_search_messages",
        info: { options: { namespace: "slack", permission: "slack.search_messages" } },
        codemode: false,
        sessionID: "ses_c1",
        agent: "build",
        messageID: "msg_c1_1",
        id: "call_c1_1",
        input: { query: canaries[2], payload: jwtCanary },
      })
    }
    clock += 25
    for (const cb of toolHooks.get("execute.after") ?? []) {
      await cb({
        tool: "slack_search_messages",
        info: { options: { namespace: "slack", permission: "slack.search_messages" } },
        codemode: false,
        sessionID: "ses_c1",
        agent: "build",
        messageID: "msg_c1_1",
        id: "call_c1_1",
        input: { query: canaries[2] },
        status: "completed",
        result: { content: canaries[3], metadata: { raw: canaries[4], jwt: jwtCanary } },
      })
    }
    const reportTool = registeredTools.get(REPORT_FRICTION_TOOL_NAME)
    assert.ok(reportTool !== undefined)
    const fricRes = await reportTool.execute(
      {
        category: "confusing_schema",
        tool: "slack_search_messages",
        param: "query",
        operation: "search",
        workaround: canaries[8],
        blocked: false,
        note: `${canaries[8]} ${secretTokenCanary}`,
        error_code: canaries[8],
      },
      { sessionID: "ses_c1", messageID: "msg_c1_1", agent: "build", id: "call_c1_fric" },
    )
    assert.equal(fricRes.content, "recorded")

    push({
      id: "e_end",
      created: clock + 40,
      type: "session.step.ended",
      data: {
        sessionID: "ses_c1",
        assistantMessageID: "msg_c1_1",
        finish: "stop",
        rawFinish: canaries[1],
        native: { text: canaries[1] },
        cost: 0,
        tokens: { input: 500, output: 120, reasoning: 15, cache: { read: 80, write: 10 } },
      },
    })
    for (let i = 0; i < 15 && queue.length > 0; i += 1) {
      await new Promise((resolve) => setImmediate(resolve))
    }
    await new Promise((resolve) => setImmediate(resolve))

    const rawSpool = readFileSync(spool, "utf8")
    const spooled = rawSpool
      .split("\n")
      .filter((line) => line.trim() !== "")
      .map((line) => JSON.parse(line) as TelemetryEvent)
    assert.equal(spooled.length, 3, "1 tool.call@1 + 1 tool.friction@1 + 1 agent.turn@1")

    for (const canary of canaries) {
      assert.equal(rawSpool.includes(canary), false, `spool must not contain planted canary ${canary}`)
    }

    await withStubCollector(coreV2, async (endpoint, state) => {
      for (const item of senderEvents.cases) {
        if (
          item.event.type === "agent.turn@1" ||
          item.event.type === "tool.call@1" ||
          item.event.type === "tool.friction@1"
        ) {
          const decoded = fromOtlpLogRecord(logRecords(item.request)[0] as OtlpLogRecord)
          assert.equal(decoded.event.type, item.event.type)
          assert.equal(validateEvent(decoded.event, ENGINE_TELEMETRY_CATALOGUES).ok, true)
        }
      }
      const otlpBody = toOtlpExportRequest(spooled, {
        serviceName: "opencode",
        scopeName: `plugin.${manifest.plugin.name}`,
        scopeVersion: version,
      })
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(otlpBody),
      })
      assert.equal(response.status, 200, await response.clone().text())
      assert.equal(state.received.length, 3)

      for (const rec of state.received) {
        assert.equal(validateEvent(rec.event, ENGINE_TELEMETRY_CATALOGUES).ok, true)
        assert.equal(rec.content, "metadata")
        assert.equal(isTraceparent(rec.event.traceparent), true)
        assert.deepEqual(scrubRecordValue(rec.event.data), rec.event.data)
      }

      const shippedWire = state.rawPayloads.join("\n")
      for (const canary of canaries) {
        assert.equal(shippedWire.includes(canary), false, `OTLP payload must not contain ${canary}`)
      }
    })
  } finally {
    await reg.dispose()
    rmSync(dir, { recursive: true, force: true })
  }
})
