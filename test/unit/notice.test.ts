import assert from "node:assert/strict"
import { existsSync, readFileSync, readdirSync } from "node:fs"
import { createRequire } from "node:module"
import { dirname, join } from "node:path"
import { test } from "node:test"
import { fileURLToPath } from "node:url"
import { build } from "esbuild"
import { bundleOptions } from "../../scripts/bundle-options.mjs"

const root = dirname(dirname(dirname(fileURLToPath(import.meta.url))))
const HEADING = /^((?:@[^\s/]+\/)?\S+) (\d\S*) \(([^)]+)\)$/
const LICENSE_FILE = /^(?:licen[cs]e.*|copying.*)$/i

interface Bundled {
  readonly name: string
  readonly version: string
  readonly license: string
  readonly text: string
}

function packageAt(input: string): { readonly name: string; readonly dir: string } | undefined {
  const at = input.lastIndexOf("node_modules/")
  if (at === -1) return undefined
  const rest = input.slice(at + "node_modules/".length)
  const parts = rest.split("/")
  const name = parts[0]?.startsWith("@") === true ? `${parts[0]}/${parts[1]}` : parts[0]
  if (name === undefined || name === "") return undefined
  return { name, dir: join(root, input.slice(0, at + "node_modules/".length), name) }
}

function licenceFile(dir: string): string {
  const file = readdirSync(dir, { withFileTypes: true }).find((entry) => entry.isFile() && LICENSE_FILE.test(entry.name))
  assert.ok(file !== undefined, `${dir} has no licence file`)
  return join(dir, file.name)
}

function packageInfo(name: string, dir: string): Bundled {
  const own = JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) as {
    readonly version?: unknown
    readonly license?: unknown
  }
  assert.equal(typeof own.version, "string", `${name} has no version`)
  assert.equal(typeof own.license, "string", `${name} has no SPDX licence`)
  return {
    name,
    version: own.version as string,
    license: own.license as string,
    text: readFileSync(licenceFile(dir), "utf8").trim(),
  }
}

function resolvePackage(name: string, from: string): string {
  const require = createRequire(join(from, "package.json"))
  return dirname(require.resolve(`${name}/package.json`))
}

function sections(text: string): { heading: string; body: string }[] {
  return text
    .split(/^## /m)
    .slice(1)
    .map((section) => {
      const newline = section.indexOf("\n")
      return {
        heading: (newline === -1 ? section : section.slice(0, newline)).trim(),
        body: newline === -1 ? "" : section.slice(newline + 1).trim(),
      }
    })
}

async function bundledPackages(): Promise<Bundled[]> {
  const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as {
    readonly name: string
    readonly version: string
  }
  const result = await build(bundleOptions({ root, pkg, write: false, metafile: true }))
  assert.ok(result.metafile !== undefined)
  const inputs = Object.keys(result.metafile.inputs)
  const packages = new Map<string, string>()
  for (const input of inputs) {
    const found = packageAt(input)
    if (found !== undefined) packages.set(found.name, found.dir)
  }
  for (const [, dir] of [...packages]) {
    const notice = join(dir, "dist", "THIRD-PARTY-NOTICES.md")
    if (!existsSync(notice)) continue
    for (const section of sections(readFileSync(notice, "utf8"))) {
      const match = HEADING.exec(section.heading)
      if (match !== null) {
        const [foundName, version] = [match[1] ?? "", match[2] ?? ""]
        const resolved = resolvePackage(foundName, dir)
        assert.equal(packageInfo(foundName, resolved).version, version)
        packages.set(foundName, resolved)
      }
    }
  }
  return [...packages]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([name, dir]) => packageInfo(name, dir))
}

test("NOTICE carries every bundled package's verbatim licence", async () => {
  const packages = await bundledPackages()
  assert.ok(packages.length > 0)
  const notice = readFileSync(join(root, "NOTICE"), "utf8")
  const expected = new Set(packages.map((pkg) => `## ${pkg.name} ${pkg.version} (${pkg.license})`))
  for (const pkg of packages) {
    assert.ok(notice.includes(`## ${pkg.name} ${pkg.version} (${pkg.license})`), `${pkg.name} has no NOTICE heading`)
    assert.ok(notice.includes(pkg.text), `${pkg.name}'s licence is not verbatim in NOTICE`)
  }
  const headings = sections(notice).map((section) => `## ${section.heading}`)
  assert.deepEqual(new Set(headings), expected, "NOTICE headings must match bundled packages exactly")
})
