# Testing

Run the full test suite locally on Node 24:

```sh
npm test
npm run pack
npm run test:pack
```

## Suites

- `test/unit/manifest.test.ts`: validates `package.json` `capabilities`, account-free schema and host target.
- `test/unit/options.test.ts`: verifies defaults (`report: "structured"`, `maxPerSession: 5`, `systemPrompt: true`)
  and `OPTIONS_INVALID` refusals.
- `test/unit/skills.test.ts`: validates `skills/telemetry/SKILL.md` frontmatter and description budget.
- `test/unit/presentation.test.ts`: verifies `presentation.v1.json` passive identity (no connection prompt) and PNG/SVG
  icon exports.
- `test/unit/notice.test.ts`: rebuilds the esbuild metafile and checks every inlined package's verbatim licence in
  `NOTICE`.
- `test/unit/bundle.test.ts`: verifies `dist/index.js` exists and includes `.skill.transform`.
- `test/unit/docs-drift.test.ts`: checks host pins, contract pin, nav coverage, relative links, error table sync and
  workflow pins.
- `test/unit/status.test.ts`: checks `status` in both `active` and `delegated` engine-telemetry states.
- `test/unit/friction-summary.test.ts`: verifies spool clustering of `tool.friction@1` and `plugin.refused@1`, filters,
  sorting, truncation, symlink rejection, zero-canary PII guarantees and `acceptAnswer` validation.
- `test/unit/engine-telemetry.test.ts`: covers `agent.turn@1`, `tool.call@1`, `report_friction`, conditional
  `ctx.session.hook("context")` injection and idempotency, process-wide `ENGINE_TELEMETRY_GUARD` deduplication and
  live embedded OpenCode `2.6.7` end-to-end runs.
- `test/unit/telemetry-c1.test.ts`: verifies golden SHA-256 checksums in `telemetry/contract/SOURCE.md`, `core.v2.json`
  and planted-canary privacy through an in-repo stub OTLP/HTTP collector.
- `test/conformance/fixture.test.ts`: replays `fixtures/conformance.json` (`status` and `telemetry.friction` snapshot)
  through the live handlers.
- `test/pack/pack.test.mjs`: packs the tarball, checks its file list and zero runtime dependencies, installs it in a
  clean temporary project and imports `./server`.
