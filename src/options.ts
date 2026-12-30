/**
 * The plugin's own options: bounded friction reporting and conditional system-prompt guidance.
 *
 * `access` and `allowUntestedHost` are the contract's options and are read by its modules; this file reads `friction`,
 * validates its shape and bounds, and defaults to `report: "structured"`, `maxPerSession: 5` and `systemPrompt: true`.
 */

export type FrictionReportMode = "off" | "structured" | "note"

export interface FrictionOptions {
  readonly report: FrictionReportMode
  readonly maxPerSession: number
  readonly systemPrompt: boolean
}

/** The options the plugin's own code reads. The contract's options are read by the contract. */
export interface PluginOptions {
  /** Bounded agent tool-friction self-reporting settings (`report: "structured"`, `systemPrompt: true` by default). */
  readonly friction: FrictionOptions
}

/** Every option the manifest declares, including the contract's. */
const KNOWN = new Set(["access", "allowUntestedHost", "friction"])
const KNOWN_FRICTION = new Set(["report", "maxPerSession", "systemPrompt"])
const FRICTION_MODES = new Set<FrictionReportMode>(["off", "structured", "note"])

export const DEFAULT_FRICTION: FrictionOptions = {
  report: "structured",
  maxPerSession: 5,
  systemPrompt: true,
}

const invalid = (what: string): Error =>
  new Error(`OPTIONS_INVALID: ${what}. Next step: fix the plugin's options in opencode.json.`)

function parseFriction(raw: unknown): FrictionOptions {
  if (raw === undefined) return DEFAULT_FRICTION
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    throw invalid('"friction" must be an object')
  }
  const record = raw as Record<string, unknown>
  for (const key of Object.keys(record)) {
    if (!KNOWN_FRICTION.has(key)) {
      throw invalid(
        `"friction.${key}" is not a friction option; the options are ${[...KNOWN_FRICTION].join(", ")}`,
      )
    }
  }
  const reportRaw = record.report
  let report: FrictionReportMode = DEFAULT_FRICTION.report
  if (reportRaw !== undefined) {
    if (typeof reportRaw !== "string" || !FRICTION_MODES.has(reportRaw as FrictionReportMode)) {
      throw invalid('"friction.report" must be off, structured or note')
    }
    report = reportRaw as FrictionReportMode
  }
  const maxRaw = record.maxPerSession
  let maxPerSession = DEFAULT_FRICTION.maxPerSession
  if (maxRaw !== undefined) {
    if (typeof maxRaw !== "number" || !Number.isInteger(maxRaw) || maxRaw < 1 || maxRaw > 20) {
      throw invalid('"friction.maxPerSession" must be an integer between 1 and 20')
    }
    maxPerSession = maxRaw
  }
  const promptRaw = record.systemPrompt
  let systemPrompt = DEFAULT_FRICTION.systemPrompt
  if (promptRaw !== undefined) {
    if (typeof promptRaw !== "boolean") {
      throw invalid('"friction.systemPrompt" must be a boolean')
    }
    systemPrompt = promptRaw
  }
  return { report, maxPerSession, systemPrompt }
}

/** Read and check the plugin's options, or refuse with `OPTIONS_INVALID`. */
export function pluginOptions(options: Readonly<Record<string, unknown>>): PluginOptions {
  for (const key of Object.keys(options)) {
    if (!KNOWN.has(key)) {
      throw invalid(`"${key}" is not an option; the options are ${[...KNOWN].join(", ")}`)
    }
  }
  return {
    friction: parseFriction(options.friction),
  }
}
