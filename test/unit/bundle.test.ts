import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { test } from "node:test"

test("the built bundle calls .skill.transform directly", () => {
  const bundle = readFileSync(new URL("../../dist/index.js", import.meta.url), "utf8")
  assert.ok(bundle.includes(".skill.transform"), "dist/index.js must contain .skill.transform")
})
