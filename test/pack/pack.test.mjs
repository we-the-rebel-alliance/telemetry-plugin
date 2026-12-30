// The packed tarball: what it carries, what it must not, and that its server entry loads as a Plugin.define value.
//
//   npm run test:pack
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { test } from "node:test"
import { fileURLToPath } from "node:url"

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..")
const PACKAGE = "@we-the-rebel-alliance/telemetry-plugin"
const PKG = JSON.parse(readFileSync(join(root, "package.json"), "utf8"))
const HOST = PKG.devDependencies["@opencode/plugin"]
const VERSION = PKG.version

const REQUIRED = [
  "package.json",
  "presentation.v1.json",
  "README.md",
  "LICENSE",
  "NOTICE",
  "dist/index.js",
  "skills/telemetry/SKILL.md",
  "assets/icon.svg",
  "assets/icon-128.png",
  "assets/icon-256.png",
]

const NOT_PACKED = [
  "src/",
  "test/",
  "scripts/",
  "docs/",
  "fixtures/",
  "telemetry/",
  "AGENTS.md",
  "CONTRIBUTING.md",
  "CHANGELOG.md",
  ".github/",
]

const LIFECYCLE = [
  "preinstall",
  "install",
  "postinstall",
  "prepare",
  "prepack",
  "postpack",
  "prepublish",
  "prepublishOnly",
]

function pack(destination) {
  if (!existsSync(join(root, "dist", "index.js"))) {
    execFileSync("npm", ["run", "bundle"], { cwd: root, stdio: "inherit" })
  }
  const output = execFileSync("npm", ["pack", "--json", "--pack-destination", destination], {
    cwd: root,
    encoding: "utf8",
  })
  const [packed] = JSON.parse(output)
  assert.ok(packed !== undefined, "npm pack answered one tarball")
  return packed
}

test("the tarball carries the runtime, skill and icons, and nothing else", () => {
  const destination = mkdtempSync(join(tmpdir(), "telemetry-pack-"))
  try {
    const packed = pack(destination)
    assert.equal(packed.name, PACKAGE)
    assert.equal(packed.version, VERSION)
    assert.equal(packed.filename, `we-the-rebel-alliance-telemetry-plugin-${VERSION}.tgz`)
    const files = packed.files.map((file) => file.path).sort()
    for (const path of REQUIRED) assert.ok(files.includes(path), `${path} is packed`)
    for (const file of files) {
      for (const prefix of NOT_PACKED) assert.ok(!file.startsWith(prefix), `${file} is not packed`)
    }
    for (const file of packed.files) {
      assert.equal(file.mode & 0o111, 0, `${file.path} is not executable`)
    }
  } finally {
    rmSync(destination, { recursive: true, force: true })
  }
})

test("the package declares no runtime dependency and no lifecycle script", () => {
  for (const key of [
    "dependencies",
    "peerDependencies",
    "optionalDependencies",
    "bundleDependencies",
    "bundledDependencies",
  ]) {
    assert.equal(PKG[key], undefined, `package.json has no ${key}`)
  }
  for (const name of LIFECYCLE) assert.equal(PKG.scripts?.[name], undefined, `package.json has no ${name} script`)
  assert.equal(PKG.exports["./server"], "./dist/index.js")
  assert.deepEqual(PKG.files, ["dist", "skills", "assets", "presentation.v1.json", "README.md", "LICENSE", "NOTICE"])
})

test("the packed server entry imports as a Plugin.define value, without running setup", () => {
  const destination = mkdtempSync(join(tmpdir(), "telemetry-install-"))
  try {
    const packed = pack(destination)
    const tarball = join(destination, packed.filename)
    const project = join(destination, "project")
    mkdirSync(project)
    writeFileSync(
      join(project, "package.json"),
      `${JSON.stringify({ name: "telemetry-pack-test", private: true, type: "module" }, null, 2)}\n`,
    )
    execFileSync(
      "npm",
      ["install", "--ignore-scripts", "--no-audit", "--no-fund", tarball, `@opencode/plugin@${HOST}`],
      {
        cwd: project,
        stdio: "pipe",
        encoding: "utf8",
      },
    )
    writeFileSync(
      join(project, "main.mjs"),
      [
        `const mod = await import(${JSON.stringify(`${PACKAGE}/server`)})`,
        `const plugin = mod.default`,
        `if (typeof plugin !== "object" || plugin === null) throw new Error("no plugin object")`,
        `if (typeof plugin.id !== "string" || typeof plugin.setup !== "function") throw new Error("missing id/setup")`,
        `console.log(JSON.stringify({ id: plugin.id, keys: Object.keys(plugin).sort() }))`,
        "",
      ].join("\n"),
    )
    const answer = JSON.parse(execFileSync("node", ["main.mjs"], { cwd: project, encoding: "utf8" }))
    assert.deepEqual(answer, { id: "telemetry", keys: ["id", "setup"] })
  } finally {
    rmSync(destination, { recursive: true, force: true })
  }
})
