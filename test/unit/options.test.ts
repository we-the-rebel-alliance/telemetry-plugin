import assert from "node:assert/strict"
import { test } from "node:test"
import { DEFAULT_FRICTION, pluginOptions } from "../../src/options.ts"

test("default options enable structured friction reporting, maxPerSession 5, and systemPrompt true", () => {
  assert.deepEqual(pluginOptions({}), { friction: DEFAULT_FRICTION })
  assert.deepEqual(DEFAULT_FRICTION, {
    report: "structured",
    maxPerSession: 5,
    systemPrompt: true,
  })
})

test("valid friction option overrides are accepted", () => {
  assert.deepEqual(
    pluginOptions({
      access: "read-only",
      allowUntestedHost: true,
      friction: { report: "note", maxPerSession: 12, systemPrompt: false },
    }),
    { friction: { report: "note", maxPerSession: 12, systemPrompt: false } },
  )
  assert.deepEqual(pluginOptions({ friction: { report: "off" } }), {
    friction: { report: "off", maxPerSession: 5, systemPrompt: true },
  })
})

test("unknown or out-of-range options fail with OPTIONS_INVALID", () => {
  assert.throws(() => pluginOptions({ unknownKey: true }), /OPTIONS_INVALID/)
  assert.throws(() => pluginOptions({ friction: "structured" }), /OPTIONS_INVALID/)
  assert.throws(() => pluginOptions({ friction: { extra: 1 } }), /OPTIONS_INVALID/)
  assert.throws(() => pluginOptions({ friction: { report: "verbose" } }), /OPTIONS_INVALID/)
  assert.throws(() => pluginOptions({ friction: { maxPerSession: 0 } }), /OPTIONS_INVALID/)
  assert.throws(() => pluginOptions({ friction: { maxPerSession: 21 } }), /OPTIONS_INVALID/)
  assert.throws(() => pluginOptions({ friction: { maxPerSession: 2.5 } }), /OPTIONS_INVALID/)
  assert.throws(() => pluginOptions({ friction: { systemPrompt: "yes" } }), /OPTIONS_INVALID/)
})
