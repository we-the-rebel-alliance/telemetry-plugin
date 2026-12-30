# Capabilities

Every method, source, action and bus event the manifest declares.

<!-- generated:capabilities -->
### Methods

| Method | Class | Accounts | Operations |
|---|---|---|---|
| `status` | read | none | none |
| `friction_summary` | read | none | `telemetry.friction.read` |

### Sources

| Source | Kind | Reads or output | Method | Category | Private | Operations | Cost |
|---|---|---|---|---|---|---|---|
| `telemetry.friction` | snapshot | `table` | `friction_summary` | work | true | `telemetry.friction.read` | free |

### Actions

None.

### Bus events

None.
<!-- /generated:capabilities -->

## Notes

- **`status`** reads no accounts and performs no network call. It reports the plugin version, OpenCode host status,
  unguarded agents and whether engine telemetry is active or delegated (`engineTelemetry: delegated` in `nextStep`).
- **`friction_summary`** reads local OpenCode plugin-data spools (`plugin-data/<plugin>/events.jsonl`) and returns a
  PII-free contract `table` snapshot (`telemetry.friction`) of clustered `tool.friction@1` and `plugin.refused@1`
  records.
- **`report_friction`** is not a per-plugin method or action: it is registered directly through `ctx.tool.transform`
  when `friction.report` is `"structured"` or `"note"` so every agent sees one top-level shared `report_friction` tool.
