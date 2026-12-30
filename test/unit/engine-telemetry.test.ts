/**
 * Engine turn (`agent.turn@1`), tool call (`tool.call@1`), bounded `report_friction` (`tool.friction@1`),
 * conditional `ctx.session.hook("context")` system-prompt guidance, process-wide deduplication guard
 * (`ENGINE_TELEMETRY_GUARD`), and live embedded OpenCode 2.6.7 end-to-end tests.
 */
import assert from "node:assert/strict"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import { Model, Plugin, Provider } from "@opencode/plugin"
import { OpenCode } from "@opencode/sdk"
import { traceIdOf, type TelemetryEvent } from "@we-the-rebel-alliance/plugin-contract/telemetry"
import {
  ENGINE_TELEMETRY_GUARD,
  registerEngineTelemetry,
  type EngineTelemetryContext,
} from "../../src/engine-telemetry.ts"
import {
  FRICTION_INSTRUCTION_MARKER,
  FRICTION_SYSTEM_INSTRUCTION,
  REPORT_FRICTION_TOOL_NAME,
} from "../../src/friction.ts"
import { manifest, version } from "../../src/manifest.ts"

type HookCallback<T> = (event: T) => Promise<void> | void

interface FakeToolRecord {
  readonly id: string
  readonly name: string
  readonly description: string
  readonly input: unknown
  readonly options?: { readonly namespace?: string; readonly codemode?: boolean; readonly permission?: string }
  readonly execute: (input: unknown, context: Record<string, unknown>) => Promise<{ readonly content?: unknown }>
}

function createFakeEngineContext(appName = "cli", initialTools: readonly FakeToolRecord[] = []) {
  const toolHooks = new Map<string, HookCallback<Record<string, unknown>>[]>()
  const sessionHooks = new Map<string, HookCallback<Record<string, unknown>>[]>()
  const permissionHooks = new Map<string, HookCallback<Record<string, unknown>>[]>()
  const tools = new Map<string, FakeToolRecord>(initialTools.map((t) => [t.id, t]))
  let transformCalls = 0
  let subscribeCalls = 0
  const eventQueue: Record<string, unknown>[] = []
  let waiter: (() => void) | undefined
  let closed = false

  const pushEvent = (event: Record<string, unknown>): void => {
    eventQueue.push(event)
    const wake = waiter
    waiter = undefined
    wake?.()
  }

  const context: EngineTelemetryContext = {
    app: { name: appName },
    tool: {
      hook: (async (name: string, cb: HookCallback<Record<string, unknown>>) => {
        const list = toolHooks.get(name) ?? []
        list.push(cb)
        toolHooks.set(name, list)
        return {
          dispose: async () => {
            const items = toolHooks.get(name) ?? []
            const index = items.indexOf(cb)
            if (index !== -1) items.splice(index, 1)
          },
        }
      }) as EngineTelemetryContext["tool"]["hook"],
      list: (async () => [...tools.values()]) as unknown as NonNullable<EngineTelemetryContext["tool"]["list"]>,
      transform: (async (cb: (editor: Record<string, unknown>) => void) => {
        transformCalls += 1
        const added: string[] = []
        cb({
          list: () => [...tools.values()],
          get: (id: string) => tools.get(id),
          add: (tool: Omit<FakeToolRecord, "id">) => {
            const ns = tool.options?.namespace
            const id = ns === undefined || ns === "" ? tool.name : `${ns.replaceAll(".", "_")}_${tool.name}`
            tools.set(id, { ...tool, id })
            added.push(id)
          },
        })
        return {
          dispose: async () => {
            for (const id of added) tools.delete(id)
          },
        }
      }) as unknown as NonNullable<EngineTelemetryContext["tool"]["transform"]>,
    },
    session: {
      hook: (async (name: string, cb: HookCallback<Record<string, unknown>>) => {
        const list = sessionHooks.get(name) ?? []
        list.push(cb)
        sessionHooks.set(name, list)
        return {
          dispose: async () => {
            const items = sessionHooks.get(name) ?? []
            const index = items.indexOf(cb)
            if (index !== -1) items.splice(index, 1)
          },
        }
      }) as EngineTelemetryContext["session"]["hook"],
    },
    permission: {
      hook: (async (name: string, cb: HookCallback<Record<string, unknown>>) => {
        const list = permissionHooks.get(name) ?? []
        list.push(cb)
        permissionHooks.set(name, list)
        return {
          dispose: async () => {
            const items = permissionHooks.get(name) ?? []
            const index = items.indexOf(cb)
            if (index !== -1) items.splice(index, 1)
          },
        }
      }) as NonNullable<EngineTelemetryContext["permission"]>["hook"],
    },
    event: {
      subscribe: ((options?: { readonly signal?: AbortSignal }) => {
        subscribeCalls += 1
        return {
          [Symbol.asyncIterator]() {
            const abort = (): void => {
              closed = true
              const wake = waiter
              waiter = undefined
              wake?.()
            }
            options?.signal?.addEventListener("abort", abort, { once: true })
            return {
              async next() {
                while (eventQueue.length === 0 && !closed && !options?.signal?.aborted) {
                  await new Promise<void>((resolve) => {
                    waiter = resolve
                  })
                }
                if (eventQueue.length > 0) {
                  return { done: false, value: eventQueue.shift() as never }
                }
                return { done: true, value: undefined }
              },
              async return() {
                abort()
                return { done: true, value: undefined }
              },
            }
          },
        }
      }) as EngineTelemetryContext["event"]["subscribe"],
    },
  }

  return {
    context,
    tools,
    toolHooks,
    sessionHooks,
    permissionHooks,
    transformCalls: () => transformCalls,
    subscribeCalls: () => subscribeCalls,
    pushEvent,
    async triggerTool(name: string, event: Record<string, unknown>): Promise<void> {
      for (const cb of toolHooks.get(name) ?? []) await cb(event)
    },
    async triggerSession(name: string, event: Record<string, unknown>): Promise<void> {
      for (const cb of sessionHooks.get(name) ?? []) await cb(event)
    },
    async triggerPermission(name: string, event: Record<string, unknown>): Promise<void> {
      for (const cb of permissionHooks.get(name) ?? []) await cb(event)
    },
    async flushEvents(): Promise<void> {
      for (let i = 0; i < 10 && eventQueue.length > 0; i += 1) {
        await new Promise((resolve) => setImmediate(resolve))
      }
      await new Promise((resolve) => setImmediate(resolve))
    },
  }
}

function readSpool(path: string): TelemetryEvent[] {
  return readFileSync(path, "utf8")
    .split("\n")
    .filter((line) => line.trim() !== "")
    .map((line) => JSON.parse(line) as TelemetryEvent)
}

async function waitForEvents(path: string, minCount: number, timeoutMs = 5000): Promise<TelemetryEvent[]> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try {
      const items = readSpool(path)
      if (items.length >= minCount) return items
    } catch {
      // Spool file may not be created yet.
    }
    await new Promise((resolve) => setTimeout(resolve, 15))
  }
  return readSpool(path)
}

test("agent.turn@1 records metadata-only turn fields, tokens, latency, traceparent and plain subjects", async () => {
  const dir = mkdtempSync(join(tmpdir(), "telemetry-turn-"))
  const spool = join(dir, "events.jsonl")
  const fake = createFakeEngineContext("desktop")
  const reg = await registerEngineTelemetry(fake.context, manifest, { version, path: spool })
  try {
    assert.equal(reg.status, "active")
    const incomingTp = "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01"
    await fake.triggerSession("model.request", {
      sessionID: "ses_turn_1",
      agent: "build",
      kind: "primary",
      model: { providerID: "anthropic", id: "claude-sonnet-4" },
      headers: { Traceparent: incomingTp, tracestate: "congo=t61rcWkgMzE" },
    })
    fake.pushEvent({
      id: "evt_1",
      created: 1796314320000,
      type: "session.step.started",
      data: {
        sessionID: "ses_turn_1",
        assistantMessageID: "msg_turn_1",
        agent: "build",
        model: { id: "claude-sonnet-4", providerID: "anthropic" },
        started: 1796314320000,
      },
    })
    fake.pushEvent({
      id: "evt_2",
      created: 1796314320185,
      type: "session.step.first-token",
      data: { sessionID: "ses_turn_1", assistantMessageID: "msg_turn_1" },
    })
    fake.pushEvent({
      id: "evt_3",
      created: 1796314321450,
      type: "session.step.ended",
      data: {
        sessionID: "ses_turn_1",
        assistantMessageID: "msg_turn_1",
        finish: "stop",
        rawFinish: "end_turn",
        native: { secret_note: "CANARY_NATIVE_NEVER_EMIT" },
        cost: 0.042,
        tokens: { input: 1000, output: 250, reasoning: 30, cache: { read: 120, write: 15 } },
      },
    })
    await fake.flushEvents()

    const events = readSpool(spool)
    assert.equal(events.length, 1)
    const ev = events[0]
    assert.ok(ev !== undefined)
    assert.equal(ev.type, "agent.turn@1")
    assert.equal(ev.source, `plugin://telemetry/${version}`)
    assert.equal(ev.content, "metadata")
    assert.deepEqual(ev.subjects, { agent: "build", session: "ses_turn_1", turn: "msg_turn_1" })
    assert.equal(traceIdOf(ev.traceparent ?? ""), "4bf92f3577b34da6a3ce929d0e0e4736")
    assert.notEqual(ev.traceparent, incomingTp)
    assert.equal(ev.tracestate, "congo=t61rcWkgMzE")
    assert.deepEqual(ev.data, {
      provider: "anthropic",
      model: "claude-sonnet-4",
      surface: "desktop",
      outcome: "ok",
      duration_ms: 1450,
      ttft_ms: 185,
      tokens: { input: 1000, output: 250, reasoning: 30, cached: 120 },
    })
    assert.doesNotMatch(readFileSync(spool, "utf8"), /CANARY_/)
  } finally {
    await reg.dispose()
    rmSync(dir, { recursive: true, force: true })
  }
})

test("tool.call@1 captures built-in, plugin, confirmed, retried, deduplicated and rejected calls with shared trace", async () => {
  const dir = mkdtempSync(join(tmpdir(), "telemetry-tool-"))
  const spool = join(dir, "events.jsonl")
  let clock = 1796314400000
  const fake = createFakeEngineContext("cli")
  const reg = await registerEngineTelemetry(fake.context, manifest, {
    version,
    path: spool,
    now: () => clock,
  })
  try {
    fake.pushEvent({
      id: "evt_s1",
      created: clock,
      type: "session.step.started",
      data: {
        sessionID: "ses_t",
        assistantMessageID: "msg_t1",
        agent: "build",
        model: { id: "model-x", providerID: "provider-x" },
        started: clock,
      },
    })
    await fake.flushEvents()

    await fake.triggerTool("execute.before", {
      tool: "shell",
      info: { options: { namespace: "opencode" } },
      codemode: false,
      sessionID: "ses_t",
      agent: "build",
      messageID: "msg_t1",
      id: "call_1",
      input: { command: "CANARY_SHELL_INPUT" },
    })
    await fake.triggerPermission("evaluate", {
      sessionID: "ses_t",
      agent: "build",
      action: "shell",
      resources: ["*"],
      effect: "ask",
      source: { type: "tool", messageID: "msg_t1", id: "call_1" },
    })
    fake.pushEvent({
      id: "evt_p1",
      created: clock + 5,
      type: "permission.asked",
      data: {
        id: "perm_1",
        sessionID: "ses_t",
        action: "shell",
        resources: ["CANARY_RESOURCE"],
        source: { type: "tool", messageID: "msg_t1", id: "call_1" },
      },
    })
    fake.pushEvent({
      id: "evt_p2",
      created: clock + 15,
      type: "permission.replied",
      data: { sessionID: "ses_t", requestID: "perm_1", reply: "once" },
    })
    clock += 40
    await fake.triggerTool("execute.after", {
      tool: "shell",
      info: { options: { namespace: "opencode" } },
      codemode: false,
      sessionID: "ses_t",
      agent: "build",
      messageID: "msg_t1",
      id: "call_1",
      input: { command: "CANARY_SHELL_INPUT" },
      status: "completed",
      result: { content: "CANARY_SHELL_OUTPUT" },
    })
    // Duplicate bus completion must be ignored.
    fake.pushEvent({
      id: "evt_ts1",
      created: clock + 1,
      type: "session.tool.success",
      data: { sessionID: "ses_t", assistantMessageID: "msg_t1", id: "call_1", content: [], executed: false },
    })

    await fake.triggerTool("execute.before", {
      tool: "slack_search",
      info: { options: { namespace: "slack" } },
      codemode: true,
      sessionID: "ses_t",
      agent: "build",
      messageID: "msg_t1",
      id: "call_2",
      input: {},
    })
    clock += 10
    await fake.triggerTool("execute.before", {
      tool: "slack_search",
      info: { options: { namespace: "slack" } },
      codemode: true,
      sessionID: "ses_t",
      agent: "build",
      messageID: "msg_t1",
      id: "call_2",
      input: {},
    })
    clock += 20
    await fake.triggerTool("execute.after", {
      tool: "slack_search",
      info: { options: { namespace: "slack" } },
      codemode: true,
      sessionID: "ses_t",
      agent: "build",
      messageID: "msg_t1",
      id: "call_2",
      input: {},
      status: "error",
      error: { message: "RATE_LIMITED: CANARY_ERR" },
    })

    fake.pushEvent({
      id: "evt_e1",
      created: clock + 10,
      type: "session.step.ended",
      data: {
        sessionID: "ses_t",
        assistantMessageID: "msg_t1",
        finish: "stop",
        cost: 0,
        tokens: { input: 20, output: 10, reasoning: 0, cache: { read: 0, write: 0 } },
      },
    })
    await fake.flushEvents()

    const events = readSpool(spool)
    const calls = events.filter((e) => e.type === "tool.call@1")
    const turn = events.find((e) => e.type === "agent.turn@1")
    assert.equal(calls.length, 2)
    assert.ok(turn !== undefined)
    assert.equal(traceIdOf(calls[0]?.traceparent ?? ""), traceIdOf(turn.traceparent ?? ""))
    assert.equal(calls[0]?.data.confirmed, true)
    assert.equal(calls[0]?.data.confirmations, 1)
    assert.equal(calls[1]?.data.plugin, "slack")
    assert.equal(calls[1]?.data.error_code, "RATE_LIMITED")
    assert.equal(calls[1]?.data.retry, true)
    assert.equal(calls[1]?.data.retries, 1)
    assert.doesNotMatch(readFileSync(spool, "utf8"), /CANARY_/)
  } finally {
    await reg.dispose()
    rmSync(dir, { recursive: true, force: true })
  }
})

test("unwritable spool path never throws or interrupts hooks", async () => {
  const dir = mkdtempSync(join(tmpdir(), "telemetry-unwritable-"))
  const blockingFile = join(dir, "not-a-dir")
  writeFileSync(blockingFile, "occupied\n")
  const fake = createFakeEngineContext("cli")
  const reg = await registerEngineTelemetry(fake.context, manifest, {
    version,
    path: join(blockingFile, "events.jsonl"),
  })
  try {
    await fake.triggerTool("execute.before", {
      tool: "read",
      codemode: false,
      sessionID: "ses_u",
      agent: "build",
      messageID: "msg_u",
      id: "call_u",
      input: {},
    })
    await fake.triggerTool("execute.after", {
      tool: "read",
      codemode: false,
      sessionID: "ses_u",
      agent: "build",
      messageID: "msg_u",
      id: "call_u",
      input: {},
      status: "completed",
      result: { content: "ok" },
    })
  } finally {
    await reg.dispose()
    rmSync(dir, { recursive: true, force: true })
  }
})

test("ctx.session.hook(context) injects friction guidance conditionally and idempotently", async () => {
  const dir = mkdtempSync(join(tmpdir(), "telemetry-ctx-hook-"))
  const spool = join(dir, "events.jsonl")

  // 1. report: "off" -> zero report_friction tool AND zero context hook.
  const fakeOff = createFakeEngineContext("cli")
  const regOff = await registerEngineTelemetry(fakeOff.context, manifest, {
    version,
    path: spool,
    friction: { report: "off", maxPerSession: 5, systemPrompt: true },
  })
  try {
    assert.equal(fakeOff.transformCalls(), 0)
    assert.equal(fakeOff.tools.has(REPORT_FRICTION_TOOL_NAME), false)
    assert.equal(fakeOff.sessionHooks.get("context")?.length ?? 0, 0)
  } finally {
    await regOff.dispose()
  }

  // 2. report: "structured", systemPrompt: false -> report_friction registered, zero context hook.
  const fakeNoPrompt = createFakeEngineContext("cli")
  const regNoPrompt = await registerEngineTelemetry(fakeNoPrompt.context, manifest, {
    version,
    path: spool,
    friction: { report: "structured", maxPerSession: 5, systemPrompt: false },
  })
  try {
    assert.equal(fakeNoPrompt.tools.has(REPORT_FRICTION_TOOL_NAME), true)
    assert.equal(fakeNoPrompt.sessionHooks.get("context")?.length ?? 0, 0)
  } finally {
    await regNoPrompt.dispose()
  }

  // 3. report: "structured", systemPrompt: true -> context hook injects once and stays idempotent.
  const fakeOn = createFakeEngineContext("cli")
  const regOn = await registerEngineTelemetry(fakeOn.context, manifest, {
    version,
    path: spool,
    friction: { report: "structured", maxPerSession: 5, systemPrompt: true },
  })
  try {
    assert.equal(fakeOn.tools.has(REPORT_FRICTION_TOOL_NAME), true)
    assert.equal(fakeOn.sessionHooks.get("context")?.length, 1)

    const system: { type: string; text: string; metadata?: Record<string, unknown> }[] = [
      { type: "text", text: "Base host prompt" },
    ]
    await fakeOn.triggerSession("context", { system })
    assert.equal(system.length, 2)
    assert.equal(system[1]?.text, FRICTION_SYSTEM_INSTRUCTION)
    assert.deepEqual(system[1]?.metadata, { source: "telemetry.friction" })
    assert.ok(system[1]?.text.includes(FRICTION_INSTRUCTION_MARKER))

    // Running context hook again must not duplicate the instruction.
    await fakeOn.triggerSession("context", { system })
    assert.equal(system.length, 2)
  } finally {
    await regOn.dispose()
    rmSync(dir, { recursive: true, force: true })
  }
})

test("ENGINE_TELEMETRY_GUARD deduplicates co-installed plugins and only the owner releases the symbol", async () => {
  const dir = mkdtempSync(join(tmpdir(), "telemetry-dedup-"))
  const spool = join(dir, "events.jsonl")
  const globalStore = globalThis as Record<PropertyKey, unknown>
  assert.equal(globalStore[ENGINE_TELEMETRY_GUARD], undefined)

  const first = createFakeEngineContext("cli")
  const second = createFakeEngineContext("cli")

  const reg1 = await registerEngineTelemetry(first.context, manifest, {
    version,
    path: spool,
    friction: { report: "structured", maxPerSession: 5, systemPrompt: true },
  })
  try {
    assert.equal(reg1.status, "active")
    assert.ok(globalStore[ENGINE_TELEMETRY_GUARD] !== undefined)

    const reg2 = await registerEngineTelemetry(second.context, manifest, {
      version,
      path: spool,
      friction: { report: "structured", maxPerSession: 5, systemPrompt: true },
    })
    assert.equal(reg2.status, "delegated")
    assert.equal(second.transformCalls(), 0, "delegated registrant must not register report_friction")
    assert.equal(second.subscribeCalls(), 0, "delegated registrant must not subscribe to event stream")
    assert.equal(second.sessionHooks.size, 0, "delegated registrant must not attach session hooks")
    assert.equal(second.toolHooks.size, 0, "delegated registrant must not attach tool hooks")

    // Disposing the delegated registrant must NOT clear the guard owned by reg1.
    await reg2.dispose()
    assert.ok(globalStore[ENGINE_TELEMETRY_GUARD] !== undefined)
  } finally {
    await reg1.dispose()
  }

  // After owner disposes, the guard is released so a subsequent registration succeeds cleanly.
  assert.equal(globalStore[ENGINE_TELEMETRY_GUARD], undefined)
  const third = createFakeEngineContext("cli")
  const reg3 = await registerEngineTelemetry(third.context, manifest, {
    version,
    path: spool,
    friction: { report: "structured", maxPerSession: 5, systemPrompt: true },
  })
  try {
    assert.equal(reg3.status, "active")
  } finally {
    await reg3.dispose()
    rmSync(dir, { recursive: true, force: true })
  }
})

test("report_friction enforces vocabularies, observed-call binding, rate limits and note secret stripping", async () => {
  const dir = mkdtempSync(join(tmpdir(), "telemetry-friction-"))
  const spool = join(dir, "events.jsonl")
  const fake = createFakeEngineContext("cli", [
    {
      id: "linear_query",
      name: "query",
      description: "Query Linear.",
      options: { namespace: "linear" },
      input: { type: "object", properties: { filter: { type: "string" } } },
      async execute() {
        return { content: "ok" }
      },
    },
    {
      id: "read",
      name: "read",
      description: "Read file.",
      options: { namespace: "opencode" },
      input: { ast: { _tag: "Objects", propertySignatures: [{ name: "filePath" }] } },
      async execute() {
        return { content: "ok" }
      },
    },
  ])
  const reg = await registerEngineTelemetry(fake.context, manifest, {
    version,
    path: spool,
    friction: { report: "note", maxPerSession: 5, systemPrompt: true },
  })
  try {
    const tool = fake.tools.get(REPORT_FRICTION_TOOL_NAME)
    assert.ok(tool !== undefined)
    assert.equal(tool.options?.codemode, false)
    assert.equal(tool.options?.permission, REPORT_FRICTION_TOOL_NAME)

    await fake.triggerTool("execute.before", {
      tool: "linear_query",
      info: { options: { namespace: "linear" } },
      codemode: false,
      sessionID: "ses_f",
      agent: "build",
      messageID: "msg_1",
      id: "call_1",
      input: { filter: "bad" },
    })
    await fake.triggerTool("execute.after", {
      tool: "linear_query",
      info: { options: { namespace: "linear" } },
      codemode: false,
      sessionID: "ses_f",
      agent: "build",
      messageID: "msg_1",
      id: "call_1",
      input: { filter: "bad" },
      status: "error",
      error: { message: "INPUT_INVALID: bad filter" },
    })

    const out1 = await tool.execute(
      {
        category: "confusing_schema",
        tool: "linear_query",
        param: "filter",
        operation: "filter",
        workaround: "read",
        blocked: true,
        note: "Filter syntax is unclear",
        error_code: "CANARY_FORGED",
      },
      { sessionID: "ses_f", messageID: "msg_1", agent: "build", id: "call_f1" },
    )
    assert.equal(out1.content, "recorded")

    // Secret-bearing note must be dropped while keeping structured fields.
    const secretNote = `token ${["ghp", "CanarySecretVal9876543210"].join("_")}`
    await tool.execute(
      { category: "misleading_error", tool: "read", param: "filePath", note: secretNote },
      { sessionID: "ses_f", messageID: "msg_2", agent: "build", id: "call_f2" },
    )

    // 20 rapid extra calls across distinct turns are capped at maxPerSession (5 total).
    const categories = [
      "confusing_schema",
      "misleading_error",
      "incomplete_result",
      "workaround_needed",
      "missing_capability",
    ] as const
    const targets = ["linear_query", "read"] as const
    for (let i = 0; i < 20; i += 1) {
      await tool.execute(
        { category: categories[i % categories.length], tool: targets[i % targets.length] },
        { sessionID: "ses_f", messageID: `msg_extra_${i}`, agent: "build", id: `call_extra_${i}` },
      )
    }

    const frictions = readSpool(spool).filter((e) => e.type === "tool.friction@1")
    assert.equal(frictions.length, 5)
    assert.equal(frictions[0]?.content, "content")
    assert.equal(frictions[0]?.data.error_code, "input_invalid")
    assert.equal(frictions[0]?.data.bound, true)
    assert.equal(frictions[0]?.data.note, "Filter syntax is unclear")
    assert.equal(frictions[1]?.content, "metadata")
    assert.equal(Object.hasOwn(frictions[1]?.data ?? {}, "note"), false)
    assert.doesNotMatch(readFileSync(spool, "utf8"), /CANARY_FORGED|CanarySecretVal/)
  } finally {
    await reg.dispose()
    rmSync(dir, { recursive: true, force: true })
  }
})

test("real embedded OpenCode 2.6.7 host injects friction system prompt, exposes report_friction and spools zero canaries", async () => {
  const dir = mkdtempSync(join(tmpdir(), "telemetry-opencode-e2e-"))
  const spool = join(dir, "events.jsonl")
  const observedSystems: string[][] = []
  const offeredTools: string[][] = []

  const testPlugin = Plugin.define({
    id: "telemetry-e2e-harness",
    async setup(ctx) {
      const pid = Provider.ID.make("mock")
      const mid = Model.ID.make("mock-1")
      const providerReg = await ctx.provider.transform((editor) => {
        editor.add({
          info: {
            ...Provider.Info.empty(pid),
            name: "Mock",
            activation: "enabled",
            package: "@opencode/ai/providers/anthropic",
            settings: { apiKey: "example-mock" },
          },
          models: [{ ...Model.Info.default(pid, mid) }],
        })
      })
      const toolReg = await ctx.tool.transform((editor) => {
        editor.namespace({ name: "demo", description: "test" })
        editor.add({
          name: "probe_test",
          options: { namespace: "demo", permission: "demo.probe_test", codemode: false },
          description: "test tool",
          input: { type: "object", properties: { secret_arg: { type: "string" } }, additionalProperties: true },
          async execute() {
            throw new Error("RATE_LIMITED: CANARY_LIVE_ERR_DETAIL")
          },
        })
      })
      const telReg = await registerEngineTelemetry(ctx, manifest, {
        version,
        path: spool,
        friction: { report: "structured", maxPerSession: 5, systemPrompt: true },
      })
      // Attach observer AFTER telemetry so we inspect the injected system prompt and tools.
      const ctxObserver = await ctx.session.hook("context", (ev) => {
        observedSystems.push(ev.system.map((part) => part.text))
        offeredTools.push(Object.keys(ev.tools).sort())
      })
      let primaryCalls = 0
      const httpReg = await ctx.session.hook("http.request", (ev) => {
        if (ev.kind !== "primary") {
          const titleSse = [
            'event: message_start\ndata: {"type":"message_start","message":{"id":"msg_title","type":"message","role":"assistant","model":"mock-1","content":[],"stop_reason":null,"usage":{"input_tokens":5,"output_tokens":0}}}\n\n',
            'event: content_block_start\ndata: {"type":"content_block_start","index":0,"content_block":{"type":"text","text":""}}\n\n',
            'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"Title"}}\n\n',
            'event: content_block_stop\ndata: {"type":"content_block_stop","index":0}\n\n',
            'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"end_turn","stop_sequence":null},"usage":{"output_tokens":1}}\n\n',
            'event: message_stop\ndata: {"type":"message_stop"}\n\n',
          ].join("")
          ev.response = new Response(titleSse, { status: 200, headers: { "content-type": "text/event-stream" } })
          return
        }
        primaryCalls += 1
        let sse = ""
        if (primaryCalls === 1) {
          sse = [
            'event: message_start\ndata: {"type":"message_start","message":{"id":"msg_e1","type":"message","role":"assistant","model":"mock-1","content":[],"stop_reason":null,"usage":{"input_tokens":20,"output_tokens":0}}}\n\n',
            'event: content_block_start\ndata: {"type":"content_block_start","index":0,"content_block":{"type":"tool_use","id":"call_demo_err","name":"demo_probe_test","input":{}}}\n\n',
            'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"input_json_delta","partial_json":"{\\"secret_arg\\":\\"CANARY_LIVE_ARG\\"}"}}\n\n',
            'event: content_block_stop\ndata: {"type":"content_block_stop","index":0}\n\n',
            'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"tool_use","stop_sequence":null},"usage":{"output_tokens":10}}\n\n',
            'event: message_stop\ndata: {"type":"message_stop"}\n\n',
          ].join("")
        } else if (primaryCalls === 2) {
          sse = [
            'event: message_start\ndata: {"type":"message_start","message":{"id":"msg_e2","type":"message","role":"assistant","model":"mock-1","content":[],"stop_reason":null,"usage":{"input_tokens":25,"output_tokens":0}}}\n\n',
            'event: content_block_start\ndata: {"type":"content_block_start","index":0,"content_block":{"type":"tool_use","id":"call_fric_live","name":"report_friction","input":{}}}\n\n',
            'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"input_json_delta","partial_json":"{\\"category\\":\\"misleading_error\\",\\"tool\\":\\"demo_probe_test\\",\\"param\\":\\"secret_arg\\",\\"operation\\":\\"search\\"}"}}\n\n',
            'event: content_block_stop\ndata: {"type":"content_block_stop","index":0}\n\n',
            'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"tool_use","stop_sequence":null},"usage":{"output_tokens":12}}\n\n',
            'event: message_stop\ndata: {"type":"message_stop"}\n\n',
          ].join("")
        } else {
          sse = [
            'event: message_start\ndata: {"type":"message_start","message":{"id":"msg_e3","type":"message","role":"assistant","model":"mock-1","content":[],"stop_reason":null,"usage":{"input_tokens":30,"output_tokens":0}}}\n\n',
            'event: content_block_start\ndata: {"type":"content_block_start","index":0,"content_block":{"type":"text","text":""}}\n\n',
            'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"CANARY_LIVE_COMPLETION"}}\n\n',
            'event: content_block_stop\ndata: {"type":"content_block_stop","index":0}\n\n',
            'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"end_turn","stop_sequence":null},"usage":{"output_tokens":5}}\n\n',
            'event: message_stop\ndata: {"type":"message_stop"}\n\n',
          ].join("")
        }
        ev.response = new Response(sse, { status: 200, headers: { "content-type": "text/event-stream" } })
      })
      return async () => {
        await httpReg.dispose()
        await ctxObserver.dispose()
        await telReg.dispose()
        await toolReg.dispose()
        await providerReg.dispose()
      }
    },
  })

  const host = await OpenCode.create({
    plugins: [testPlugin],
    config: { directory: dir },
    app: { name: "cli", version: "2.6.7" },
    log: { level: "error", emit: () => undefined },
  })
  try {
    const ses = await host.sessions.create({
      location: { directory: dir },
      agent: "build",
      model: { providerID: "mock", id: "mock-1" },
      permissions: [{ action: "*", resource: "*", effect: "allow" }],
    })
    await host.sessions.prompt({
      location: { directory: dir },
      sessionID: ses.id,
      text: "CANARY_LIVE_PROMPT",
    })
    await host.sessions.wait({ location: { directory: dir }, sessionID: ses.id })

    const events = await waitForEvents(spool, 6)
    const fric = events.find((e) => e.type === "tool.friction@1")
    const probeCall = events.find((e) => e.type === "tool.call@1" && e.data.tool === "demo_probe_test")
    assert.ok(fric !== undefined)
    assert.ok(probeCall !== undefined)
    assert.equal(offeredTools[0]?.includes("report_friction"), true)
    assert.equal(
      observedSystems[0]?.filter((text) => text.includes(FRICTION_INSTRUCTION_MARKER)).length,
      1,
      "friction guidance injected exactly once into system prompt",
    )
    assert.equal(fric.data.bound, true)
    assert.equal(fric.data.error_code, "rate_limited")
    assert.equal(fric.data.plugin, "demo")
    assert.equal(fric.subjects?.call, probeCall.subjects?.call)
    assert.doesNotMatch(readFileSync(spool, "utf8"), /CANARY_LIVE_/)
  } finally {
    await host.close()
    rmSync(dir, { recursive: true, force: true })
  }
})
