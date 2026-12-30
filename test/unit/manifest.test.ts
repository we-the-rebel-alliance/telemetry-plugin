import assert from "node:assert/strict"
import { test } from "node:test"
import { checkManifest, findSource } from "@we-the-rebel-alliance/plugin-contract/manifest"
import { manifest, packageName, sourceId, version } from "../../src/manifest.ts"

test("package.json capabilities validates as an account-free v2 plugin manifest", () => {
  assert.equal(packageName, "@we-the-rebel-alliance/telemetry-plugin")
  assert.equal(version, "0.0.1")
  assert.equal(manifest.version, 2)
  assert.equal(manifest.plugin.name, "telemetry")
  assert.equal(manifest.plugin.host.opencode, "2.6.7")
  assert.deepEqual(manifest.plugin.host.tested, [])
  assert.equal(manifest.accounts, undefined, "telemetry-plugin declares zero accounts")
  assert.equal(manifest.egress, undefined, "telemetry-plugin declares zero outbound egress")
  assert.deepEqual(manifest.actions, [])
  assert.equal(checkManifest(manifest).ok, true)
})

test("manifest declares status, friction_summary, and telemetry.friction table snapshot source", () => {
  assert.deepEqual(Object.keys(manifest.methods).sort(), ["friction_summary", "status"])
  assert.equal(manifest.methods.status?.class, "read")
  assert.equal(manifest.methods.status?.accounts, "none")
  assert.equal(manifest.methods.friction_summary?.class, "read")
  assert.equal(manifest.methods.friction_summary?.accounts, "none")

  const source = findSource(manifest, sourceId)
  assert.ok(source !== undefined)
  assert.equal(source.id, "telemetry.friction")
  assert.equal(source.kind, "snapshot")
  assert.equal(source.output, "table")
  assert.equal(source.category, "work")
  assert.equal(source.method, "friction_summary")
  assert.equal(source.private, true)
  assert.equal(source.cost.class, "free")
  assert.equal(source.maxBytes, 65536)
})
