# Shipping spools

Telemetry never opens outbound network connections. All events are appended locally as CloudEvents JSONL records under:

```text
${XDG_DATA_HOME:-$HOME/.local/share}/opencode/plugin-data/telemetry/events.jsonl
```

## Ship to an OTLP/HTTP JSON collector

Enterprise and self-hosted deployments ship local plugin-data spools out of band using `plugin-kit ship` (from
`plugin-contract`) or any compatible Decision 0053 OTLP/HTTP JSON forwarder targeting `<collector>/v1/logs`:

```sh
export OTEL_EXPORTER_OTLP_ENDPOINT="https://collector.example.internal"
npx plugin-kit ship --once
```

For continuous shipping in a background service, use `--watch`:

```sh
npx plugin-kit ship --watch --interval 30
```

## Self-hosted collector layout

Point `OTEL_EXPORTER_OTLP_ENDPOINT` at your organisation's OpenTelemetry collector or the `telemetry` repository's
self-host stack. Every spooled `agent.turn@1`, `tool.call@1` and `tool.friction@1` record conforms to the golden
contract files in `telemetry/contract/` (`core.v2.json` and `event-row.v2.schema.json`).
