import assert from "node:assert/strict"
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import { findSource } from "@we-the-rebel-alliance/plugin-contract/manifest"
import { acceptAnswer } from "@we-the-rebel-alliance/plugin-contract/read"
import { manifest, packageName, sourceId } from "../../src/manifest.ts"
import { run, runtimeFor } from "../support/handlers.ts"

interface Fixture {
  readonly plugin: string
  readonly namespace: string
  readonly sources: Record<
    string,
    {
      readonly snapshot?: {
        readonly input: Readonly<Record<string, unknown>>
        readonly answer: unknown
      }
    }
  >
  readonly events: {
    readonly emitted: readonly string[]
    readonly status: unknown
  }
}

const fixture = JSON.parse(readFileSync(new URL("../../fixtures/conformance.json", import.meta.url), "utf8")) as Fixture
const source = findSource(manifest, sourceId)
if (source === undefined) throw new Error(`manifest declares no ${sourceId} source`)

test("fixtures/conformance.json matches this package, namespace and events", () => {
  assert.equal(fixture.plugin, packageName)
  assert.equal(fixture.namespace, manifest.plugin.summary)
  assert.deepEqual(fixture.events.emitted, [])
})

test("recorded status matches live status handler", async () => {
  const runtime = runtimeFor()
  assert.deepEqual(await run(runtime, "status", {}), fixture.events.status)
})

test("recorded telemetry.friction snapshot validates with acceptAnswer and replays cleanly", async () => {
  const recorded = fixture.sources[sourceId]?.snapshot
  assert.ok(recorded !== undefined, "recorded snapshot missing")
  const accepted = acceptAnswer(source, "default", recorded.answer)
  assert.equal(accepted.ok, true, accepted.ok ? "" : accepted.failure.message)

  // Replay through friction_summary with the exact synthetic spools.
  const tempDir = mkdtempSync(join(tmpdir(), "telemetry-fixture-replay-"))
  try {
    const pluginDataDir = join(tempDir, "plugin-data")
    mkdirSync(join(pluginDataDir, "telemetry"), { recursive: true })
    mkdirSync(join(pluginDataDir, "slack"), { recursive: true })
    writeFileSync(
      join(pluginDataDir, "telemetry", "events.jsonl"),
      `${[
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
        .map((item) => JSON.stringify(item))
        .join("\n")}\n`,
    )
    writeFileSync(
      join(pluginDataDir, "slack", "events.jsonl"),
      `${JSON.stringify({
        specversion: "1.0",
        id: "evt_fixture_3",
        source: "plugin://slack/0.1.0",
        type: "plugin.refused@1",
        time: "2026-12-30T11:40:00.000Z",
        content: "metadata",
        data: { plugin: "slack", method: "search_messages", code: "INPUT_INVALID" },
      })}\n`,
    )
    const runtime = runtimeFor({ pluginDataDir, now: () => Date.parse("2026-12-30T12:00:00.000Z") })
    const replayed = await run(runtime, "friction_summary", recorded.input)
    assert.deepEqual(replayed, recorded.answer)
  } finally {
    rmSync(tempDir, { recursive: true, force: true })
  }
})
