import assert from "node:assert/strict"
import { test } from "node:test"
import type { StatusAnswer } from "@we-the-rebel-alliance/plugin-contract/accounts"
import { manifest, version } from "../../src/manifest.ts"
import { run, runtimeFor } from "../support/handlers.ts"

test("status reports ready with zero accounts and null nextStep when engine telemetry is active", async () => {
  const runtime = runtimeFor({ engineTelemetry: "active" })
  const answer = (await run(runtime, "status", {})) as StatusAnswer
  assert.equal(answer.name, manifest.plugin.name)
  assert.equal(answer.version, version)
  assert.equal(answer.state, "ready")
  assert.deepEqual(answer.accounts, [])
  assert.deepEqual(answer.unguardedAgents, [])
  assert.equal(answer.nextStep, null)
  assert.equal(answer.host.version, "2.6.7")
  assert.equal(answer.host.range, "2.6.7")
  assert.deepEqual(answer.host.tested, [])
})

test("status reports engineTelemetry delegated in nextStep while staying ready and schema-compliant", async () => {
  const runtime = runtimeFor({ engineTelemetry: "delegated" })
  const answer = (await run(runtime, "status", {})) as StatusAnswer
  assert.equal(answer.state, "ready")
  assert.deepEqual(answer.accounts, [])
  assert.ok(typeof answer.nextStep === "string" && answer.nextStep.includes("engineTelemetry: delegated"))
  assert.deepEqual(
    Object.keys(answer).sort(),
    ["accounts", "host", "name", "nextStep", "state", "unguardedAgents", "version"],
  )
})
