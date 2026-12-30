# Local friction summary

`friction_summary` (backing the `telemetry.friction` snapshot source) reads local OpenCode plugin-data spools and
returns a PII-free contract `table` snapshot of recent `tool.friction@1` and `plugin.refused@1` clusters.

## Reading the snapshot

```ts
const snapshot = await tools.telemetry.friction_summary({
  plugin: "slack",
  since: "2026-12-01T00:00:00.000Z",
  limit: 50,
})
```

All three input fields (`plugin`, `since`, `limit`) are optional. The answer has shape `{ data, asOf, trust }` where
`trust` is `"untrusted"` and `data` conforms to the contract `table` output:

| Column | Description |
|---|---|
| `event_type` | `tool.friction@1` or `plugin.refused@1` |
| `plugin` | Lowercase reduced plugin or service token (`engine` for built-in tools) |
| `tool` | Lowercase reduced tool or method identifier |
| `category` | Closed friction category or `refused` |
| `error_code` | Lowercase reduced error code, or empty string |
| `param` | Lowercase reduced parameter name, or empty string |
| `count` | Total matching events in the cluster |
| `blocked_count` | Count of friction events marked `blocked: true` |
| `last_seen` | Validated UTC ISO 8601 timestamp of the latest event in the cluster |

## Privacy guarantees

`friction_summary` ignores `note`, free-form error messages, session/turn/user identifiers and symlinked paths. Every
emitted string cell passes reduced-token or closed-enum validation, so personal data and secrets cannot appear in the
table.
