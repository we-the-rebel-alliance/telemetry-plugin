import assert from "node:assert/strict"
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import { SourceError } from "@we-the-rebel-alliance/plugin-contract/events"
import { findSource } from "@we-the-rebel-alliance/plugin-contract/manifest"
import { acceptAnswer } from "@we-the-rebel-alliance/plugin-contract/read"
import { FRICTION_SUMMARY_COLUMNS, type FrictionSummarySnapshot } from "../../src/handlers/friction-summary.ts"
import { manifest, sourceId } from "../../src/manifest.ts"
import { run, runtimeFor } from "../support/handlers.ts"

const source = findSource(manifest, sourceId)
if (source === undefined) throw new Error("telemetry.friction source missing")

test("friction_summary clusters tool.friction@1 and plugin.refused@1 across spools with zero PII leakage", async () => {
  const dir = mkdtempSync(join(tmpdir(), "telemetry-summary-"))
  const pluginDataDir = join(dir, "plugin-data")
  mkdirSync(join(pluginDataDir, "telemetry"), { recursive: true })
  mkdirSync(join(pluginDataDir, "linear"), { recursive: true })
  const secretCanary = ["ghp", "CanarySummaryLeak99887766"].join("_")

  try {
    writeFileSync(
      join(pluginDataDir, "telemetry", "events.jsonl"),
      [
        "not valid json line",
        JSON.stringify({
          type: "agent.turn@1",
          time: "2026-12-30T10:00:00.000Z",
          data: { provider: "anthropic", model: "claude", outcome: "ok" },
        }),
        JSON.stringify({
          type: "tool.friction@1",
          time: "2026-12-30T10:05:00.000Z",
          subjects: { session: "CANARY_SES_ID", turn: "CANARY_TURN_ID", acct: "mailto:CANARY_EMAIL@example.test" },
          data: {
            service: "linear",
            plugin: "linear",
            tool: "linear_list_issues",
            category: "confusing_schema",
            param: "filter",
            error_code: "input_invalid",
            blocked: true,
            note: `CANARY_FREEFORM_NOTE ${secretCanary}`,
          },
        }),
        JSON.stringify({
          type: "tool.friction@1",
          time: "2026-12-30T10:15:00.000Z",
          data: {
            service: "linear",
            plugin: "linear",
            tool: "linear_list_issues",
            category: "confusing_schema",
            param: "filter",
            error_code: "input_invalid",
            blocked: false,
            note: "CANARY_SECOND_NOTE",
          },
        }),
        JSON.stringify({
          type: "tool.friction@1",
          time: "2026-12-30T09:00:00.000Z",
          data: {
            service: "engine",
            tool: "CANARY UPPER INVALID TOKEN WITH SPACES",
            category: "CANARY_BAD_CATEGORY",
            param: "CANARY PARAM",
            error_code: "CANARY ERROR",
          },
        }),
      ].join("\n"),
    )

    writeFileSync(
      join(pluginDataDir, "linear", "events.jsonl"),
      `${JSON.stringify({
        type: "plugin.refused@1",
        source: "plugin://linear/0.2.0",
        time: "2026-12-30T10:20:00.000Z",
        data: {
          plugin: "linear",
          method: "list_issues",
          code: "INPUT_INVALID",
          message: "CANARY_REFUSAL_MESSAGE",
        },
      })}\n`,
    )

    // Symlinked directory must be skipped safely.
    const outsideDir = join(dir, "outside")
    mkdirSync(outsideDir, { recursive: true })
    writeFileSync(
      join(outsideDir, "events.jsonl"),
      `${JSON.stringify({
        type: "plugin.refused@1",
        time: "2026-12-30T11:00:00.000Z",
        data: { plugin: "outside", method: "leak", code: "UNAVAILABLE" },
      })}\n`,
    )
    symlinkSync(outsideDir, join(pluginDataDir, "symlinked"))

    const fixedNow = Date.parse("2026-12-30T12:00:00.000Z")
    const runtime = runtimeFor({ pluginDataDir, now: () => fixedNow })

    const snapshot = (await run(runtime, "friction_summary", {})) as FrictionSummarySnapshot
    const accepted = acceptAnswer(source, "default", snapshot)
    assert.equal(accepted.ok, true, accepted.ok ? "" : accepted.failure.message)
    assert.equal(snapshot.trust, "untrusted")
    assert.equal(snapshot.asOf, "2026-12-30T12:00:00.000Z")
    assert.deepEqual(snapshot.data.columns, FRICTION_SUMMARY_COLUMNS)
    assert.equal(snapshot.data.truncated, false)
    assert.equal(snapshot.data.rowCount, 3)

    // Sorted by count desc, then last_seen desc.
    assert.deepEqual(snapshot.data.rows[0], {
      event_type: "tool.friction@1",
      plugin: "linear",
      tool: "linear_list_issues",
      category: "confusing_schema",
      error_code: "input_invalid",
      param: "filter",
      count: 2,
      blocked_count: 1,
      last_seen: "2026-12-30T10:15:00.000Z",
    })
    assert.deepEqual(snapshot.data.rows[1], {
      event_type: "plugin.refused@1",
      plugin: "linear",
      tool: "list_issues",
      category: "refused",
      error_code: "input_invalid",
      param: "",
      count: 1,
      blocked_count: 0,
      last_seen: "2026-12-30T10:20:00.000Z",
    })
    assert.deepEqual(snapshot.data.rows[2], {
      event_type: "tool.friction@1",
      plugin: "engine",
      tool: "unknown",
      category: "unknown",
      error_code: "",
      param: "",
      count: 1,
      blocked_count: 0,
      last_seen: "2026-12-30T09:00:00.000Z",
    })

    const serialized = JSON.stringify(snapshot)
    assert.doesNotMatch(serialized, /CANARY|CanarySummaryLeak|outside/)

    // Filtering by plugin, since and limit works deterministically.
    const filtered = (await run(runtime, "friction_summary", {
      plugin: "linear",
      since: "2026-12-30T10:10:00.000Z",
      limit: 1,
    })) as FrictionSummarySnapshot
    assert.equal(filtered.data.rows.length, 1)
    assert.equal(filtered.data.rowCount, 2)
    assert.equal(filtered.data.truncated, true)
    assert.equal(filtered.data.rows[0]?.event_type, "plugin.refused@1")
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("friction_summary handles missing spool directory cleanly and refuses invalid inputs with INPUT_INVALID", async () => {
  const missing = join(tmpdir(), `telemetry-missing-${Date.now()}`)
  const runtime = runtimeFor({ pluginDataDir: missing, now: () => Date.parse("2026-12-30T12:00:00.000Z") })
  const empty = (await run(runtime, "friction_summary", {})) as FrictionSummarySnapshot
  assert.deepEqual(empty.data.rows, [])
  assert.equal(empty.data.rowCount, 0)
  assert.equal(empty.data.truncated, false)

  await assert.rejects(
    () => run(runtime, "friction_summary", { since: "not-a-timestamp" }),
    (err: unknown) => err instanceof SourceError && err.code === "INPUT_INVALID",
  )
  await assert.rejects(
    () => run(runtime, "friction_summary", { plugin: "bad plugin!" }),
    (err: unknown) => err instanceof SourceError && err.code === "INPUT_INVALID",
  )
})
