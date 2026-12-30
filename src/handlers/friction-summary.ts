/**
 * `friction_summary`: reads local OpenCode plugin-data spools (`events.jsonl`) and returns a PII-free contract `table`
 * snapshot of recent `plugin.refused@1` and `tool.friction@1` clusters.
 *
 * Every output cell is restricted to closed vocabularies, reduced tokens, counts, or validated ISO 8601 timestamps.
 * Content fields such as `note`, free-form error text, paths, and session/user identifiers are never read or emitted.
 */
import { lstatSync, readdirSync, readFileSync, statSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"
import { SourceError } from "@we-the-rebel-alliance/plugin-contract/events"
import type { JsonSchema } from "@we-the-rebel-alliance/plugin-contract/manifest"
import type { MethodHandler } from "@we-the-rebel-alliance/plugin-contract/register"
import { FRICTION_CATEGORIES, normalizeReducedToken } from "../friction.ts"
import type { HandlerRuntime } from "./index.ts"

const DEFAULT_LIMIT = 50
const MAX_LIMIT = 100
const MAX_SNAPSHOT_BYTES = 65536
const MAX_SPOOL_FILE_BYTES = 8 * 1024 * 1024
const CATEGORY_SET: ReadonlySet<string> = new Set(FRICTION_CATEGORIES)

export const FRICTION_SUMMARY_COLUMNS = [
  { key: "event_type", label: "Event type" },
  { key: "plugin", label: "Plugin" },
  { key: "tool", label: "Tool" },
  { key: "category", label: "Category" },
  { key: "error_code", label: "Error code" },
  { key: "param", label: "Param" },
  { key: "count", label: "Count" },
  { key: "blocked_count", label: "Blocked" },
  { key: "last_seen", label: "Last seen" },
] as const

export interface FrictionSummaryRow extends Readonly<Record<string, string | number>> {
  readonly event_type: "tool.friction@1" | "plugin.refused@1"
  readonly plugin: string
  readonly tool: string
  readonly category: string
  readonly error_code: string
  readonly param: string
  readonly count: number
  readonly blocked_count: number
  readonly last_seen: string
}

export interface FrictionSummarySnapshot {
  readonly data: {
    readonly columns: readonly { readonly key: string; readonly label: string }[]
    readonly rows: readonly FrictionSummaryRow[]
    readonly asOf: string
    readonly truncated: boolean
    readonly rowCount: number
  }
  readonly asOf: string
  readonly trust: "untrusted"
}

const INPUT_SCHEMA: JsonSchema = {
  type: "object",
  properties: {
    plugin: {
      type: "string",
      description: "Optional plugin or service name to filter friction clusters.",
    },
    since: {
      type: "string",
      description: "Optional ISO 8601 timestamp; only events at or after this instant are counted.",
    },
    limit: {
      type: "integer",
      minimum: 1,
      maximum: MAX_LIMIT,
      description: "Maximum clustered rows to return (default 50, max 100).",
    },
  },
  additionalProperties: false,
}

const OUTPUT_SCHEMA: JsonSchema = {
  type: "object",
  properties: {
    data: {
      type: "object",
      properties: {
        columns: {
          type: "array",
          items: {
            type: "object",
            properties: {
              key: { type: "string" },
              label: { type: "string" },
            },
            required: ["key", "label"],
            additionalProperties: false,
          },
        },
        rows: {
          type: "array",
          items: {
            type: "object",
            properties: {
              event_type: { type: "string", enum: ["tool.friction@1", "plugin.refused@1"] },
              plugin: { type: "string" },
              tool: { type: "string" },
              category: { type: "string" },
              error_code: { type: "string" },
              param: { type: "string" },
              count: { type: "integer", minimum: 1 },
              blocked_count: { type: "integer", minimum: 0 },
              last_seen: { type: "string" },
            },
            required: [
              "event_type",
              "plugin",
              "tool",
              "category",
              "error_code",
              "param",
              "count",
              "blocked_count",
              "last_seen",
            ],
            additionalProperties: false,
          },
        },
        asOf: { type: "string" },
        truncated: { type: "boolean" },
        rowCount: { type: "integer", minimum: 0 },
      },
      required: ["columns", "rows", "asOf", "truncated", "rowCount"],
      additionalProperties: false,
    },
    asOf: { type: "string" },
    trust: { type: "string", enum: ["untrusted"] },
  },
  required: ["data", "asOf", "trust"],
  additionalProperties: false,
}

interface MutableCluster {
  readonly event_type: "tool.friction@1" | "plugin.refused@1"
  readonly plugin: string
  readonly tool: string
  readonly category: string
  readonly error_code: string
  readonly param: string
  count: number
  blocked_count: number
  lastSeenMs: number
}

function defaultPluginDataDir(): string {
  const data = process.env.XDG_DATA_HOME || join(homedir(), ".local", "share")
  return join(data, "opencode", "plugin-data")
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function safeToken(value: unknown, fallback: string): string {
  if (typeof value !== "string") return fallback
  return normalizeReducedToken(value) ?? fallback
}

function safeOptionalToken(value: unknown): string {
  if (typeof value !== "string") return ""
  return normalizeReducedToken(value) ?? ""
}

function extractPluginFromSource(source: unknown): string | undefined {
  if (typeof source !== "string") return undefined
  const match = /^plugin:\/\/([^/]+)\//.exec(source)
  return normalizeReducedToken(match?.[1])
}

/** Read local `plugin-data/<plugin>/events.jsonl` spools and cluster `tool.friction@1` and `plugin.refused@1` safely. */
export function buildFrictionSummary(options: {
  readonly pluginDataDir?: string | undefined
  readonly pluginFilter?: string | undefined
  readonly sinceMs?: number | undefined
  readonly limit?: number | undefined
  readonly nowMs?: number | undefined
}): FrictionSummarySnapshot {
  const dataDir = options.pluginDataDir ?? defaultPluginDataDir()
  const limit = Math.max(1, Math.min(MAX_LIMIT, options.limit ?? DEFAULT_LIMIT))
  const asOf = new Date(options.nowMs ?? Date.now()).toISOString()
  const clusters = new Map<string, MutableCluster>()

  let dirEntries: readonly string[] = []
  try {
    dirEntries = readdirSync(dataDir).sort()
  } catch {
    dirEntries = []
  }

  for (const dirName of dirEntries) {
    const dirPath = join(dataDir, dirName)
    let dirStat: ReturnType<typeof lstatSync>
    try {
      dirStat = lstatSync(dirPath)
    } catch {
      continue
    }
    if (!dirStat.isDirectory() || dirStat.isSymbolicLink()) continue

    const spoolPath = join(dirPath, "events.jsonl")
    let spoolStat: ReturnType<typeof statSync>
    try {
      const linkStat = lstatSync(spoolPath)
      if (!linkStat.isFile() || linkStat.isSymbolicLink()) continue
      spoolStat = statSync(spoolPath)
    } catch {
      continue
    }
    if (spoolStat.size > MAX_SPOOL_FILE_BYTES) continue

    let rawText: string
    try {
      rawText = readFileSync(spoolPath, "utf8")
    } catch {
      continue
    }

    const dirPlugin = normalizeReducedToken(dirName)
    for (const line of rawText.split("\n")) {
      const trimmed = line.trim()
      if (trimmed === "") continue
      let parsed: unknown
      try {
        parsed = JSON.parse(trimmed)
      } catch {
        continue
      }
      if (!isPlainObject(parsed)) continue
      const eventType = parsed.type
      if (eventType !== "tool.friction@1" && eventType !== "plugin.refused@1") continue

      const timeRaw = parsed.time
      if (typeof timeRaw !== "string") continue
      const timeMs = Date.parse(timeRaw)
      if (!Number.isFinite(timeMs)) continue
      if (options.sinceMs !== undefined && timeMs < options.sinceMs) continue

      const data = isPlainObject(parsed.data) ? parsed.data : {}
      let plugin: string
      let tool: string
      let category: string
      let errorCode: string
      let param: string
      let blocked = 0

      if (eventType === "tool.friction@1") {
        plugin =
          normalizeReducedToken(typeof data.plugin === "string" ? data.plugin : undefined) ??
          normalizeReducedToken(typeof data.service === "string" ? data.service : undefined) ??
          "engine"
        tool = safeToken(data.tool, "unknown")
        const rawCat = typeof data.category === "string" ? data.category : ""
        category = CATEGORY_SET.has(rawCat) ? rawCat : "unknown"
        errorCode = safeOptionalToken(data.error_code)
        param = safeOptionalToken(data.param)
        blocked = data.blocked === true ? 1 : 0
      } else {
        plugin =
          normalizeReducedToken(typeof data.plugin === "string" ? data.plugin : undefined) ??
          extractPluginFromSource(parsed.source) ??
          dirPlugin ??
          "unknown"
        tool = safeToken(data.method, "unknown")
        category = "refused"
        errorCode = safeToken(data.code, "unknown")
        param = ""
      }

      if (options.pluginFilter !== undefined && plugin !== options.pluginFilter) continue

      const key = `${eventType}\0${plugin}\0${tool}\0${category}\0${errorCode}\0${param}`
      const existing = clusters.get(key)
      if (existing !== undefined) {
        existing.count += 1
        existing.blocked_count += blocked
        if (timeMs > existing.lastSeenMs) existing.lastSeenMs = timeMs
      } else {
        clusters.set(key, {
          event_type: eventType,
          plugin,
          tool,
          category,
          error_code: errorCode,
          param,
          count: 1,
          blocked_count: blocked,
          lastSeenMs: timeMs,
        })
      }
    }
  }

  const sorted: FrictionSummaryRow[] = [...clusters.values()]
    .sort((a, b) => {
      if (b.count !== a.count) return b.count - a.count
      if (b.lastSeenMs !== a.lastSeenMs) return b.lastSeenMs - a.lastSeenMs
      return (
        a.event_type.localeCompare(b.event_type) ||
        a.plugin.localeCompare(b.plugin) ||
        a.tool.localeCompare(b.tool) ||
        a.category.localeCompare(b.category) ||
        a.error_code.localeCompare(b.error_code) ||
        a.param.localeCompare(b.param)
      )
    })
    .map((cluster) => ({
      event_type: cluster.event_type,
      plugin: cluster.plugin,
      tool: cluster.tool,
      category: cluster.category,
      error_code: cluster.error_code,
      param: cluster.param,
      count: cluster.count,
      blocked_count: cluster.blocked_count,
      last_seen: new Date(cluster.lastSeenMs).toISOString(),
    }))

  const rows = sorted.slice(0, limit)
  const makeSnapshot = (items: readonly FrictionSummaryRow[]): FrictionSummarySnapshot => ({
    data: {
      columns: FRICTION_SUMMARY_COLUMNS,
      rows: items,
      asOf,
      truncated: sorted.length > items.length,
      rowCount: sorted.length,
    },
    asOf,
    trust: "untrusted",
  })

  let snapshot = makeSnapshot(rows)
  while (rows.length > 0 && Buffer.byteLength(JSON.stringify(snapshot), "utf8") > MAX_SNAPSHOT_BYTES) {
    rows.pop()
    snapshot = makeSnapshot(rows)
  }
  return snapshot
}

/** `friction_summary`: local PII-free table snapshot of recent refusal and friction clusters. */
export function frictionSummaryHandler(runtime: HandlerRuntime): MethodHandler {
  return {
    description:
      "Read a PII-free table snapshot of recent tool.friction@1 and plugin.refused@1 clusters from local OpenCode plugin-data spools.",
    input: INPUT_SCHEMA,
    output: OUTPUT_SCHEMA,
    async run(rawInput) {
      const input = rawInput as {
        readonly plugin?: string | undefined
        readonly since?: string | undefined
        readonly limit?: number | undefined
      }
      let pluginFilter: string | undefined
      if (input.plugin !== undefined) {
        const normalized = normalizeReducedToken(input.plugin)
        if (normalized === undefined) {
          throw new SourceError({
            code: "INPUT_INVALID",
            what: "plugin must be a lowercase reduced identifier (letters, digits, dot, hyphen or underscore, up to 48 characters)",
            next: "Pass a valid plugin or service identifier such as telemetry or engine.",
          })
        }
        pluginFilter = normalized
      }
      let sinceMs: number | undefined
      if (input.since !== undefined) {
        const parsed = Date.parse(input.since)
        if (!Number.isFinite(parsed)) {
          throw new SourceError({
            code: "INPUT_INVALID",
            what: "since must be a valid ISO 8601 timestamp",
            next: "Pass an ISO 8601 timestamp such as 2026-12-30T00:00:00.000Z.",
          })
        }
        sinceMs = parsed
      }
      return buildFrictionSummary({
        pluginDataDir: runtime.pluginDataDir,
        pluginFilter,
        sinceMs,
        limit: input.limit,
        nowMs: runtime.now?.(),
      })
    },
  }
}
