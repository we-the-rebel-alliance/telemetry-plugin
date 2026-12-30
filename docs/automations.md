# Automations

Consumers and scheduled jobs can read the `telemetry.friction` snapshot source uniformly through `plugin-contract`'s
`read()` API or `tools.telemetry.friction_summary`.

<!-- generated:automations -->
<!-- /generated:automations -->

## Example snapshot read

```ts
const snapshot = await tools.telemetry.friction_summary({
  since: "2026-12-23T00:00:00.000Z",
  limit: 50,
})
```

Each run returns a fresh PII-free `table` snapshot (`columns`, `rows`, `asOf`, `truncated`, `rowCount`) with
`trust: "untrusted"`.
