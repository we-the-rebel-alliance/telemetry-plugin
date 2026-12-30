---
name: telemetry
description: >
  Zero-credential engine turn, tool-call and bounded tool-friction telemetry for OpenCode: check status, read the
  PII-free friction_summary table snapshot, report structured friction with report_friction, and ship local spools
  with `npx plugin-kit ship`.
---

# Telemetry

Telemetry records local metadata-only CloudEvents records (`agent.turn@1`, `tool.call@1` and `tool.friction@1`) into
OpenCode's plugin-data JSONL spool. It requires no accounts, no sign-in and no network egress.

## When to use each tool

- **`telemetry.status`** (`tools.telemetry.status`): check the plugin version, OpenCode host version, unguarded agents
  and whether engine telemetry is active or delegated to another plugin in the same process.
- **`telemetry.friction_summary`** (`tools.telemetry.friction_summary` or the `telemetry.friction` snapshot source):
  read a PII-free `table` snapshot of recent `tool.friction@1` and `plugin.refused@1` clusters aggregated from local
  `plugin-data/*/events.jsonl` spools. Supports optional `plugin`, `since` (ISO 8601) and `limit` (1 to 100) filters.
- **`report_friction`**: call once when a plugin tool's schema or error is confusing, its output is incomplete, you had
  to work around a limitation, or a needed capability is missing. Pass closed-vocabulary structured fields (`category`,
  optional registered `tool`, declared `param`, closed `operation`, registered `workaround`, `blocked`) and never
  include secrets or personal data.

## Configuration

Configure the plugin in `opencode.json` under `friction`:

- `friction.report`: `"structured"` (default), `"note"` (adds an optional 280-character sanitised note), or `"off"`
  (registers neither `report_friction` nor the context hook).
- `friction.maxPerSession`: integer from `1` to `20` (default `5`). At most one report per turn and one per
  `(tool, category)` pair is recorded.
- `friction.systemPrompt`: `true` (default) to inject concise `report_friction` guidance via `session.hook("context")`,
  or `false` to omit the system-prompt guidance.

## Enterprise spool shipping

Telemetry writes only to the local JSONL spool (`$XDG_DATA_HOME/opencode/plugin-data/telemetry/events.jsonl`). To ship
local spools to a self-hosted or enterprise OTLP/JSON collector, run `npx plugin-kit ship` against the collector endpoint
described in the `telemetry` self-host deployment guide.
