/**
 * Every handler the manifest declares, assembled into the map `register` takes.
 */
import type { Manifest } from "@we-the-rebel-alliance/plugin-contract/manifest"
import type { HandlerTable } from "@we-the-rebel-alliance/plugin-contract/register"
import type { EngineTelemetryState } from "../engine-telemetry.ts"
import { frictionSummaryHandler } from "./friction-summary.ts"
import { statusHandler } from "./status.ts"

/** Runtime inputs shared across the plugin's handlers. */
export interface HandlerRuntime {
  readonly manifest: Manifest
  readonly version: string
  readonly hostVersion: string
  readonly problems?: readonly string[] | undefined
  readonly engineTelemetry: () => EngineTelemetryState
  readonly pluginDataDir?: string | undefined
  readonly now?: (() => number) | undefined
}

/** Build the handler map for `register`. */
export function handlersFor(runtime: HandlerRuntime): HandlerTable {
  return {
    status: statusHandler(runtime),
    friction_summary: frictionSummaryHandler(runtime),
  }
}
