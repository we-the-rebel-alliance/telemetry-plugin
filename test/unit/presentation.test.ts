import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { test } from "node:test"
import { manifest, packageName } from "../../src/manifest.ts"

const raw = JSON.parse(readFileSync(new URL("../../presentation.v1.json", import.meta.url), "utf8")) as {
  readonly schemaVersion: number
  readonly provider: { readonly id: string; readonly label: string }
  readonly artwork: readonly {
    readonly iconIndex: number
    readonly purpose: string
    readonly background: string
    readonly size?: number
  }[]
  readonly connection?: unknown
}

test("presentation.v1.json declares a passive account-free identity matching the manifest", () => {
  assert.equal(raw.schemaVersion, 1)
  assert.deepEqual(raw.provider, { id: manifest.plugin.name, label: manifest.plugin.title })
  assert.equal("connection" in raw, false, "account-free plugin must omit connection block")
  assert.deepEqual(Object.keys(raw).sort(), ["artwork", "provider", "schemaVersion"])
})

test("each artwork entry matches package exports and real PNG/SVG dimensions", () => {
  const expected = manifest.plugin.icons.map(({ src, type }, iconIndex) => {
    const base = { iconIndex, purpose: "plugin", background: "either" }
    const filename = src.slice("assets/".length)
    const url = new URL(import.meta.resolve(`${packageName}/${filename}`))
    assert.equal(url.href, new URL(`../../${src}`, import.meta.url).href)
    const bytes = readFileSync(url)
    if (type === "image/svg+xml") {
      assert.equal(filename, "icon.svg")
      assert.ok(bytes.toString("utf8").includes(`aria-label="${manifest.plugin.title} plugin icon"`))
      return base
    }
    assert.equal(type, "image/png")
    assert.equal(bytes.subarray(0, 16).toString("hex"), "89504e470d0a1a0a0000000d49484452")
    const size = bytes.readUInt32BE(16)
    assert.equal(bytes.readUInt32BE(20), size)
    assert.equal(filename, `icon-${size}.png`)
    return { ...base, size }
  })
  assert.deepEqual(raw.artwork, expected)
})
