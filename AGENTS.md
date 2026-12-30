# AGENTS.md

Working guide for `@we-the-rebel-alliance/telemetry-plugin`: a zero-credential, account-free OpenCode plugin on
`plugin-contract` v2 that captures Decision 0053/0060 engine telemetry (`agent.turn@1`, `tool.call@1`), bounded
`report_friction` (`tool.friction@1`), conditional context guidance, and the local PII-free `telemetry.friction` table
snapshot.

## Key paths

- `package.json`: source of truth for `capabilities` (manifest v2), pinned `@opencode/plugin` / `@opencode/sdk`, and
  `@we-the-rebel-alliance/plugin-contract`.
- `src/index.ts`: `Plugin.define` entry wiring `assertHost`, skills, `register`, and `registerEngineTelemetry`.
- `src/options.ts`: strict option parser for `friction` (`report`, `maxPerSession`, `systemPrompt`).
- `src/friction.ts`: closed-vocabulary `report_friction` schema, payload builder, rate limiter, and system instruction.
- `src/engine-telemetry.ts`: engine turn/tool hooks, event loop, `ctx.session.hook("context")`, and process-wide
  deduplication guard (`Symbol.for("we-the-rebel-alliance.telemetry.engine.v1")`).
- `src/handlers/status.ts` and `src/handlers/friction-summary.ts`: `status` and PII-free `friction_summary` handlers.
- `telemetry/contract/`: copied-by-value golden contract files verified by SHA-256 against `SOURCE.md`.

## Commands

```sh
npm ci --ignore-scripts
npm run lint
npm run typecheck
npm run bundle
npm test
npm run pack
npm run test:pack
npm run docs:check
node scripts/brand-guard.mjs --self-test && node scripts/brand-guard.mjs
```

After changing `src/`, run `npm run bundle` and commit `dist/index.js`. After changing `package.json` `capabilities`,
run `npm run docs` and `npm run fixtures`.

## Test suites

- `test/unit/manifest.test.ts`
- `test/unit/options.test.ts`
- `test/unit/skills.test.ts`
- `test/unit/presentation.test.ts`
- `test/unit/notice.test.ts`
- `test/unit/bundle.test.ts`
- `test/unit/docs-drift.test.ts`
- `test/unit/status.test.ts`
- `test/unit/friction-summary.test.ts`
- `test/unit/engine-telemetry.test.ts`
- `test/unit/telemetry-c1.test.ts`
- `test/conformance/fixture.test.ts`
- `test/pack/pack.test.mjs`

<!-- org-baseline:start -->
## Organisation baseline

- **House style:** British English, short sentences, zero contractions and zero em or en dashes in prose.
- **Brand neutrality:** standalone platforms, services, plugins and contracts never name a client brand.
- **Pull requests:** branch from `master`, keep one concern per pull request and pass `ci` before merge.
- **No direct pushes or unapproved tags:** never push directly to `master` and never tag a release without approval.
- **Secrets:** never commit, log or print credentials, tokens or private keys.
- **Standards:** [repository-style.md](https://github.com/we-the-rebel-alliance/principles/blob/master/how-we-work/repository-style.md).
<!-- org-baseline:end -->
