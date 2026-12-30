# Contributing

This repository is a public OpenCode plugin on [plugin-contract](https://github.com/we-the-rebel-alliance/plugin-contract) v2.
The contract is
[docs/reference/contract.md](https://github.com/we-the-rebel-alliance/plugin-contract/blob/master/docs/reference/contract.md),
and [AGENTS.md](AGENTS.md) is the working guide.

## Set up and check

You need Node 24.

```sh
npm ci --ignore-scripts
npm run check
```

| Step | What it proves |
|---|---|
| `npm run lint` | `@biomejs/biome` finds no lint problem |
| `npm run typecheck` | the sources and tests typecheck under strict settings |
| `npm run bundle` | `dist/index.js` is bundled from `src/index.ts` with esbuild |
| `npm test` | presentation checks, unit tests, engine telemetry, friction, C1 privacy and fixture replay pass |
| `npm run pack` | the tarball holds exactly the release files and resolves its manifest, presentation and icons |
| `npm run test:pack` | a clean install of the tarball imports `./server` as a `Plugin.define` value |
| `npx --no-install plugin-kit docs --check` | every generated doc section matches the manifest |
| `npx --no-install plugin-kit check` | conformance checks against `plugin-contract` |

## The documentation site

The site is MkDocs with the Material theme. Its build is pinned in `docs/requirements.txt`.

```sh
python3 -m venv .venv
.venv/bin/pip install -r docs/requirements.txt
.venv/bin/mkdocs build --strict
```

Every page under `docs/` must appear in `mkdocs.yml`. Run `npm run docs` after changing `package.json` `capabilities`.

## The committed bundle

`dist/index.js` is committed so a Git tag installs with no build step and no lifecycle scripts. Run `npm run bundle`
after any change under `src/`, commit `dist/index.js` alongside the source change, and never edit `dist/` by hand.

Every package inlined into `dist/index.js` carries its verbatim licence text in `NOTICE`. `test/unit/notice.test.ts`
verifies that `NOTICE` matches the exact esbuild metafile.

## Pull requests

Keep one concern per pull request, branch from `master`, use a conventional commit prefix (`feat:`, `fix:`, `docs:`,
`chore:`), and ensure `ci` passes before merge.
