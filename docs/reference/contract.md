# Contract

Telemetry implements [plugin-contract](https://github.com/we-the-rebel-alliance/plugin-contract) v2
(`@we-the-rebel-alliance/plugin-contract` v0.8.4 at commit `bb9759606653f791f691fc508b62a8b71140bd8f`) targeting
OpenCode `2.6.7`.

## Boundary

- **For:** capturing Decision 0053 and Decision 0060 engine metadata (`agent.turn@1`, `tool.call@1`,
  `tool.friction@1`), exposing the central `report_friction` tool with conditional context guidance, and serving the
  local PII-free `telemetry.friction` table snapshot.
- **Not for:** holding credentials, declaring accounts, performing network egress, or storing raw prompts, completions
  or tool payloads.
- **Publishes:** a GitHub Release per annotated `v<version>` tag carrying the packed tarball, conformance report and
  `SHA256SUMS`; nothing to npm.
- **Consumes:** `@we-the-rebel-alliance/plugin-contract` v0.8.4, `@opencode/plugin` 2.6.7 and `@opencode/sdk` 2.6.7
  (build and test dependencies only; zero runtime dependencies).
- **Run by:** OpenCode 2.6.7 hosts and any contract consumer reading `telemetry.friction`.

## Golden telemetry contract

`telemetry/contract/` holds copied-by-value golden contract files (`core.v2.json`, `consent.v1.json`, schemas, rules
and fixtures) verified by SHA-256 checksum against `telemetry/contract/SOURCE.md` in `test/unit/telemetry-c1.test.ts`.
