/**
 * `status`: what a person and an app read before anything else. It carries no content, no credential and no network
 * call: it reads the manifest, the OpenCode host version, the engine-telemetry ownership state and the agents' rules.
 */
import { NO_ACCOUNTS, STATUS_SCHEMA, statusAnswer } from "@we-the-rebel-alliance/plugin-contract/accounts"
import type { MethodHandler } from "@we-the-rebel-alliance/plugin-contract/register"
import type { HandlerRuntime } from "./index.ts"
import { EMPTY } from "./shared.ts"

const DELEGATED_STEP = "engineTelemetry: delegated (another plugin already owns engine telemetry in this process)."

/** `status`: plugin version, OpenCode host, unguarded agents and engine-telemetry delegation state. */
export function statusHandler(runtime: HandlerRuntime): MethodHandler {
  return {
    description:
      "Read Telemetry's version, OpenCode host, unguarded agents and whether engine telemetry is active or delegated.",
    input: EMPTY,
    output: STATUS_SCHEMA,
    async run(_input, call) {
      const base = statusAnswer({
        manifest: runtime.manifest,
        version: runtime.version,
        hostVersion: runtime.hostVersion,
        accounts: NO_ACCOUNTS,
        problems: runtime.problems,
        unguardedAgents: await call.unguardedAgents(),
      })
      if (runtime.engineTelemetry() === "delegated" && base.nextStep === null) {
        return { ...base, nextStep: DELEGATED_STEP }
      }
      return base
    },
  }
}
