# Architecture

Telemetry is a single-process OpenCode plugin built on `plugin-contract` v2 with zero runtime dependencies.

```mermaid
flowchart LR
  OC[OpenCode 2.6.7 Host] --> SETUP[src/index.ts setup]
  SETUP --> REG[plugin-contract register]
  SETUP --> SKILL[skills/telemetry/SKILL.md]
  SETUP --> ENG[src/engine-telemetry.ts]
  REG --> STATUS[status handler]
  REG --> SUM[friction_summary handler]
  ENG -->|guard symbol| DEDUP[Symbol.for engine.v1]
  ENG -->|hooks + event bus| SPOOL[plugin-data/telemetry/events.jsonl]
  ENG -->|ctx.tool.transform| RF[report_friction tool]
  ENG -->|ctx.session.hook context| CTX[Conditional system instruction]
  SUM -->|read-only scan| SPOOL
```

## Module layout

- `src/manifest.ts`: loads and validates `package.json` `capabilities` at run time so the runtime manifest and
  conformance manifest cannot drift.
- `src/options.ts`: validates `friction.report`, `friction.maxPerSession` and `friction.systemPrompt`.
- `src/friction.ts`: closed vocabularies, schema parameter extraction (JSON Schema, StandardJSONSchema and Effect AST),
  observed-call payload builder, per-session rate limiter and concise system instruction text.
- `src/engine-telemetry.ts`: attaches `session.hook("model.request")`, `tool.hook("execute.before" / "execute.after")`,
  `permission.hook("evaluate")`, runtime event subscriptions, `report_friction` and `session.hook("context")`, guarded
  by `Symbol.for("we-the-rebel-alliance.telemetry.engine.v1")`.
- `src/handlers/status.ts` and `src/handlers/friction-summary.ts`: contract read handlers for `status` and
  `telemetry.friction`.
