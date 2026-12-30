# Security

Telemetry is designed around Decision 0053 and Decision 0060 privacy invariants:

- **Zero credentials and zero outbound network calls.** The plugin declares no accounts, stores no secrets, and opens
  no HTTP connections.
- **Metadata-only engine capture.** `agent.turn@1` and `tool.call@1` record only timing, token counts, model/provider
  identifiers, tool names, static error codes and W3C `traceparent` spans. Prompts, completions, tool inputs, tool
  outputs and raw error bodies are never read or spooled.
- **Closed-vocabulary friction self-reports.** `report_friction` validates `category` and `operation` against fixed
  enums, validates `tool` and `workaround` against live registered tools, validates `param` against declared schema
  properties, and copies `error_code`, `attempts` and `call` strictly from observed calls.
- **Secret-screened optional notes.** The `note` field is omitted from the tool schema unless `friction.report` is
  `"note"`. When enabled, notes are stripped of control characters, truncated to 280 characters, and dropped entirely if
  `secretKinds()` detects any credential pattern.
- **PII-free local summary.** `friction_summary` never reads `note`, ignores symlinks and oversized files, and emits
  only reduced tokens, closed enums, integer counts and UTC timestamps. Every answer carries `trust: "untrusted"`.
- **Fail-safe I/O.** An unwritable spool path never throws or interrupts an agent turn or tool execution.
