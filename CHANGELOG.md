# Changelog

All notable changes to this repository are recorded here.

## [0.0.1] - 2026-12-30

### Added

- Zero-credential, account-free OpenCode plugin (`@we-the-rebel-alliance/telemetry-plugin`) on `plugin-contract` v0.8.4.
- Engine turn (`agent.turn@1`) and tool-call (`tool.call@1`) metadata-only CloudEvents capture written to the local plugin-data JSONL spool.
- Bounded central `report_friction` (`tool.friction@1`) registration via `ctx.tool.transform` with closed vocabularies, observed-call binding, per-session/turn/`(tool, category)` caps, optional 280-character sanitised note mode, and constant `"recorded"` response.
- Conditional system-prompt guidance via `ctx.session.hook("context")` (`friction.systemPrompt`, default `true`) with idempotency marker and zero overhead when disabled.
- Process-wide deduplication guard (`Symbol.for("we-the-rebel-alliance.telemetry.engine.v1")`) so co-installed plugins never duplicate hooks or tools and report `engineTelemetry: delegated` in `status`.
- PII-free `friction_summary` method and `telemetry.friction` contract `table` snapshot source clustering local `tool.friction@1` and `plugin.refused@1` spools.
