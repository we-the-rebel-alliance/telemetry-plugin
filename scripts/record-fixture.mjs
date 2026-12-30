// Rewrites fixtures/conformance.json deterministically from the plugin's own handlers and a synthetic local spool.
//
//   npm run fixtures
//
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { manifest, packageName, sourceId } from "../src/manifest.ts"
import { run, runtimeFor } from "../test/support/handlers.ts"

const FIXED_NOW_MS = Date.parse("2026-12-30T12:00:00.000Z")
const tempDir = mkdtempSync(join(tmpdir(), "telemetry-fixture-"))

try {
  const pluginDataDir = join(tempDir, "plugin-data")
  const telemetryDir = join(pluginDataDir, "telemetry")
  const slackDir = join(pluginDataDir, "slack")
  mkdirSync(telemetryDir, { recursive: true })
  mkdirSync(slackDir, { recursive: true })

  const sampleFriction = [
    {
      specversion: "1.0",
      id: "evt_fixture_1",
      source: "plugin://telemetry/0.0.1",
      type: "tool.friction@1",
      time: "2026-12-30T11:30:00.000Z",
      content: "metadata",
      data: {
        service: "slack",
        plugin: "slack",
        tool: "slack_search_messages",
        category: "confusing_schema",
        param: "query",
        error_code: "input_invalid",
        blocked: false,
        bound: true,
        attempts: 2,
        suppressed: 0,
      },
    },
    {
      specversion: "1.0",
      id: "evt_fixture_2",
      source: "plugin://telemetry/0.0.1",
      type: "tool.friction@1",
      time: "2026-12-30T11:45:00.000Z",
      content: "metadata",
      data: {
        service: "slack",
        plugin: "slack",
        tool: "slack_search_messages",
        category: "confusing_schema",
        param: "query",
        error_code: "input_invalid",
        blocked: true,
        bound: true,
        attempts: 3,
        suppressed: 0,
      },
    },
  ]

  const sampleRefusal = [
    {
      specversion: "1.0",
      id: "evt_fixture_3",
      source: "plugin://slack/0.1.0",
      type: "plugin.refused@1",
      time: "2026-12-30T11:40:00.000Z",
      content: "metadata",
      data: {
        plugin: "slack",
        method: "search_messages",
        code: "INPUT_INVALID",
      },
    },
  ]

  writeFileSync(
    join(telemetryDir, "events.jsonl"),
    `${sampleFriction.map((item) => JSON.stringify(item)).join("\n")}\n`,
  )
  writeFileSync(
    join(slackDir, "events.jsonl"),
    `${sampleRefusal.map((item) => JSON.stringify(item)).join("\n")}\n`,
  )

  const runtime = runtimeFor({ pluginDataDir, now: () => FIXED_NOW_MS })
  const status = await run(runtime, "status", {})
  const snapshot = await run(runtime, "friction_summary", {})

  const fixture = {
    plugin: packageName,
    sources: {
      [sourceId]: {
        snapshot: {
          input: {},
          answer: snapshot,
        },
      },
    },
    events: {
      emitted: [],
      status,
    },
    rpc: {
      inputs: {
        friction_summary: {},
      },
    },
    namespace: manifest.plugin.summary,
  }

  mkdirSync("fixtures", { recursive: true })
  writeFileSync("fixtures/conformance.json", `${JSON.stringify(fixture, null, 2)}\n`)
  console.log(`recorded fixtures/conformance.json for ${packageName}`)
} finally {
  rmSync(tempDir, { recursive: true, force: true })
}
