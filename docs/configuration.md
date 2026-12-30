# Configuration

The options and their defaults, generated from `capabilities.options`.

<!-- generated:configuration -->
| Option | Type | Default | Description |
|---|---|---|---|
| `access` | `all` \| `ask-changes` \| `read-only` | `"all"` | How much the plugin's methods may do. |
| `allowUntestedHost` | boolean | `false` | Accepted and has no effect. The plugin starts on other OpenCode versions, and status reports them as untested. |
| `friction` | object | none | Bounded agent tool-friction self-reporting settings. |
<!-- /generated:configuration -->

## Friction options

```json
{
  "access": "all",
  "allowUntestedHost": false,
  "friction": {
    "report": "structured",
    "maxPerSession": 5,
    "systemPrompt": true
  }
}
```

- **`friction.report`** defaults to `"structured"` (registers `report_friction` with closed-vocabulary fields only).
  Set `"note"` to enable an optional 280-character sanitised note, or `"off"` to register neither `report_friction` nor
  the context hook.
- **`friction.maxPerSession`** caps accepted `tool.friction@1` reports per session (`1` to `20`, default `5`).
- **`friction.systemPrompt`** defaults to `true`. Set `false` to skip the `session.hook("context")` instruction while
  keeping `report_friction` available.
