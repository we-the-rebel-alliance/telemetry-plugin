# Telemetry

Zero-credential engine turn, tool-call and bounded tool-friction telemetry for OpenCode.

Telemetry is a standalone, account-free plugin on
[plugin-contract](https://github.com/we-the-rebel-alliance/plugin-contract) v2. Install it in any standalone or
enterprise OpenCode deployment to capture Decision 0053 and Decision 0060 metadata-only CloudEvents records
(`agent.turn@1`, `tool.call@1` and `tool.friction@1`) to local JSONL spools, expose the central `report_friction` tool
with conditional system-prompt guidance, and inspect local friction clusters through the PII-free `telemetry.friction`
table snapshot.

## Core properties

- **No accounts and no credentials.** No OAuth setup, no tokens and no outbound HTTP calls.
- **Metadata-only by default.** Prompts, completions, tool inputs and tool outputs are never read or written.
- **Bounded self-reporting.** `report_friction` enforces closed vocabularies, manifest-declared parameter names,
  observed-call binding and strict per-session/turn rate caps.
- **Safe co-installation.** A shared process-wide guard symbol (`Symbol.for("we-the-rebel-alliance.telemetry.engine.v1")`)
  prevents duplicate hooks or tools when another telemetry-aware plugin is installed.

## Next steps

- [Installation](getting-started/installation.md)
- [Quick start](getting-started/quick-start.md)
- [Friction reporting guide](guides/friction-reporting.md)
- [Reference contract](reference/contract.md)
