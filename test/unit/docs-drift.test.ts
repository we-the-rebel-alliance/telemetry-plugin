import assert from "node:assert/strict"
import { existsSync, readFileSync, readdirSync } from "node:fs"
import { dirname, join } from "node:path"
import { test } from "node:test"
import { fileURLToPath } from "node:url"
import { parse } from "yaml"

const root = dirname(dirname(dirname(fileURLToPath(import.meta.url))))
const read = (path: string): string => readFileSync(join(root, path), "utf8")

function pages(): string[] {
  const docs = readdirSync(join(root, "docs"), { recursive: true, encoding: "utf8" })
    .filter((path) => path.endsWith(".md"))
    .map((path) => `docs/${path}`)
  return ["README.md", "AGENTS.md", "CONTRIBUTING.md", ...docs]
}

interface ManifestPkg {
  readonly version?: string
  readonly devDependencies?: Record<string, string>
  readonly capabilities?: {
    readonly plugin?: { readonly host?: { readonly opencode?: string; readonly tested?: readonly string[] } }
  }
}

const pkg = JSON.parse(read("package.json")) as ManifestPkg

test("manifest and docs agree on OpenCode 2.6.7 and plugin-contract v0.8.4", () => {
  const host = pkg.capabilities?.plugin?.host
  assert.equal(host?.opencode, "2.6.7")
  assert.deepEqual(host?.tested, [])
  assert.equal(pkg.devDependencies?.["@opencode/plugin"], "2.6.7")
  assert.equal(pkg.devDependencies?.["@opencode/sdk"], "2.6.7")

  const lock = JSON.parse(read("package-lock.json")) as {
    readonly packages?: Record<string, { readonly version?: string; readonly resolved?: string }>
  }
  const contract = lock.packages?.["node_modules/@we-the-rebel-alliance/plugin-contract"]
  assert.equal(contract?.version, "0.8.4")
  const commit = /#([0-9a-f]{40})$/.exec(String(contract?.resolved))?.[1]
  assert.ok(commit !== undefined)

  for (const page of pages()) {
    const text = read(page)
    for (const found of text.matchAll(/plugin-contract` v(\d+\.\d+\.\d+)/g)) {
      assert.equal(found[1], "0.8.4", `${page} names plugin-contract v${found[1]}`)
    }
  }
})

test("every relative link resolves and mkdocs.yml nav covers every docs markdown page", () => {
  for (const file of pages()) {
    const text = read(file)
      .replace(/```[\s\S]*?```/g, "")
      .replace(/<!--[\s\S]*?-->/g, "")
      .replace(/`[^`\n]*`/g, "")
    for (const match of text.matchAll(/\]\(([^)\s]+)\)/g)) {
      const link = match[1] ?? ""
      if (/^(?:https?:|mailto:|#)/.test(link)) continue
      const path = link.split("#")[0] ?? ""
      if (path === "") continue
      assert.ok(existsSync(join(dirname(join(root, file)), path)), `${file} links to missing ${link}`)
    }
  }

  const nav = [...read("mkdocs.yml").matchAll(/:\s*([\w./-]+\.md)\s*$/gm)].map((match) => match[1] ?? "")
  const navved = new Set(nav)
  const unnavved = readdirSync(join(root, "docs"), { recursive: true, encoding: "utf8" })
    .filter((path) => path.endsWith(".md"))
    .filter((path) => !/^fonts\/.+\/ATTRIBUTION\.md$/.test(path))
    .filter((path) => !navved.has(path))
  assert.deepEqual(unnavved, [], "docs/ holds a page mkdocs.yml nav omits")
  for (const page of navved) {
    assert.ok(existsSync(join(root, "docs", page)), `mkdocs.yml nav references missing docs/${page}`)
  }
})

test("every test suite is listed in docs/development/testing.md and AGENTS.md", () => {
  const suites = readdirSync(join(root, "test"), { recursive: true, encoding: "utf8" })
    .filter((path) => path.endsWith(".test.ts") || path.endsWith(".test.mjs"))
    .map((path) => `test/${path}`)
  assert.ok(suites.length > 0)
  for (const page of ["docs/development/testing.md", "AGENTS.md"]) {
    const text = read(page)
    for (const suite of suites) assert.ok(text.includes(suite), `${page} omits ${suite}`)
  }
})

test("docs/reference/errors.md matches the generated errors table in README.md", () => {
  const generated =
    /<!-- generated:errors -->([\s\S]*?)<!-- \/generated:errors -->/.exec(read("README.md"))?.[1] ?? ""
  const rows = (block: string): Map<string, string> =>
    new Map([...block.matchAll(/^\| `([A-Z_]+)` \| (.+?) \|$/gm)].map((match) => [match[1] ?? "", match[2] ?? ""]))
  const table = rows(generated)
  assert.ok(table.size > 0)
  const page = rows(read("docs/reference/errors.md"))
  for (const [code, meaning] of table) {
    assert.equal(page.get(code), meaning, `docs/reference/errors.md ${code} drifted`)
  }
  assert.equal(page.size, table.size)
})

test("docs.yml and release.yml pin reusable workflows with least-privilege permissions", () => {
  const docsWf = parse(read(".github/workflows/docs.yml")) as {
    jobs: { pages: { uses: string; permissions: Record<string, string> } }
  }
  assert.match(
    docsWf.jobs.pages.uses,
    /^we-the-rebel-alliance\/\.github\/\.github\/workflows\/reusable-docs-publish\.yml@[a-f0-9]{40}$/,
  )
  assert.deepEqual(docsWf.jobs.pages.permissions, { contents: "read", pages: "write", "id-token": "write" })

  const relWf = parse(read(".github/workflows/release.yml")) as {
    jobs: { release: { uses: string; permissions: Record<string, string> } }
  }
  assert.match(
    relWf.jobs.release.uses,
    /^we-the-rebel-alliance\/\.github\/\.github\/workflows\/reusable-plugin-release\.yml@[a-f0-9]{40}$/,
  )
  assert.deepEqual(relWf.jobs.release.permissions, { contents: "write" })
})
