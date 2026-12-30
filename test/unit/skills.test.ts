import assert from "node:assert/strict"
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import { readSkills } from "../../src/skills.ts"

test("skills/telemetry/SKILL.md parses cleanly and stays within the 300-character description budget", () => {
  const skills = readSkills()
  assert.equal(skills.length, 1)
  const skill = skills[0]
  assert.ok(skill !== undefined)
  assert.equal(skill.id, "telemetry")
  assert.equal(skill.name, "telemetry")
  assert.ok(skill.description.trim().length > 0)
  assert.ok(skill.description.trim().length <= 300, `description is ${skill.description.trim().length} chars`)
  assert.ok(skill.content.includes("friction_summary"))
  assert.ok(skill.content.includes("report_friction"))
  assert.ok(skill.content.includes("plugin-kit ship"))
})

test("malformed skill files are refused with SCHEMA_VIOLATION", () => {
  const dir = mkdtempSync(join(tmpdir(), "telemetry-skill-bad-"))
  try {
    mkdirSync(join(dir, "broken"), { recursive: true })
    writeFileSync(join(dir, "broken", "SKILL.md"), "no frontmatter here\n")
    assert.throws(() => readSkills(dir), /SCHEMA_VIOLATION/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
