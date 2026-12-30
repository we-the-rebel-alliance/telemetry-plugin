# Quick start

Telemetry works with zero configuration. By default it captures `agent.turn@1` and `tool.call@1` metadata, registers
the central `report_friction` tool in `"structured"` mode (`maxPerSession: 5`), and injects concise `report_friction`
guidance via `session.hook("context")`.

## 1. Check status

Call `tools.telemetry.status({})` (or ask the agent for telemetry status):

```ts
const status = await tools.telemetry.status({})
```

## 2. Inspect local friction clusters

Call `tools.telemetry.friction_summary({})` to read a PII-free `table` snapshot of recent `tool.friction@1` and
`plugin.refused@1` events from `$XDG_DATA_HOME/opencode/plugin-data/<plugin>/events.jsonl`:

```ts
const summary = await tools.telemetry.friction_summary({ limit: 25 })
```

## 3. Customise friction options (optional)

Set `friction` in `opencode.json` to switch between `"structured"`, `"note"` and `"off"`, adjust `maxPerSession`
(`1` to `20`), or turn off `systemPrompt`:

```json
{
  "plugin": {
    "telemetry": {
      "friction": {
        "report": "structured",
        "maxPerSession": 5,
        "systemPrompt": true
      }
    }
  }
}
```
