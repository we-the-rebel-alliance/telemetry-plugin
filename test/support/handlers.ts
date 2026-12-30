/**
 * Deterministic in-process test harness for running `telemetry-plugin` handlers directly without a live OpenCode host.
 */
import type { UnguardedAgentsResult } from "@we-the-rebel-alliance/plugin-contract/access"
import type { Bus } from "@we-the-rebel-alliance/plugin-contract/bus"
import type { Door, MethodCall } from "@we-the-rebel-alliance/plugin-contract/register"
import type { EngineTelemetryState } from "../../src/engine-telemetry.ts"
import { handlersFor, type HandlerRuntime } from "../../src/handlers/index.ts"
import { manifest, version } from "../../src/manifest.ts"

const NOOP_BUS: Bus = {
  name: manifest.plugin.name,
  async emit() {
    return { ok: true }
  },
}

export function runtimeFor(overrides?: {
  readonly hostVersion?: string | undefined
  readonly problems?: readonly string[] | undefined
  readonly engineTelemetry?: EngineTelemetryState | (() => EngineTelemetryState) | undefined
  readonly pluginDataDir?: string | undefined
  readonly now?: (() => number) | undefined
}): HandlerRuntime {
  const state = overrides?.engineTelemetry ?? "active"
  return {
    manifest,
    version,
    hostVersion: overrides?.hostVersion ?? "2.6.7",
    problems: overrides?.problems,
    engineTelemetry: typeof state === "function" ? state : () => state,
    pluginDataDir: overrides?.pluginDataDir,
    now: overrides?.now,
  }
}

export async function run(
  runtime: HandlerRuntime,
  method: string,
  input: Readonly<Record<string, unknown>>,
  options?: {
    readonly unguarded?: UnguardedAgentsResult | undefined
    readonly door?: Door | undefined
  },
): Promise<unknown> {
  const table = handlersFor(runtime)
  const handler = table[method]
  if (handler === undefined) throw new Error(`no handler named ${method}`)
  const call: MethodCall = {
    sessionID: "ses_fixture",
    agent: "build",
    messageID: "msg_fixture",
    id: "call_fixture",
    signal: new AbortController().signal,
    async progress() {
      return undefined
    },
    account: "default",
    traceparent: "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01",
    bus: NOOP_BUS,
    async unguardedAgents() {
      return options?.unguarded ?? { ok: true, agents: [] }
    },
    door: options?.door ?? "rpc",
  }
  return handler.run(input, call)
}
