# Friction reporting

Telemetry registers one shared top-level `report_friction` tool through `ctx.tool.transform` whenever `friction.report`
is `"structured"` (the default) or `"note"`.

## Closed vocabularies

Every argument is validated against closed lists or live tool registrations:

- **`category`** (required): `confusing_schema`, `misleading_error`, `incomplete_result`, `workaround_needed`, or
  `missing_capability`.
- **`tool`** (optional): must match a currently registered tool identifier; unrecognised names are dropped.
- **`param`** (optional): must match a declared parameter name in that tool's JSON Schema, StandardJSONSchema or Effect
  AST; undeclared parameters are dropped.
- **`operation`** (optional): `search`, `filter`, `sort`, `paginate`, `get`, `create`, `update`, `delete`, `bulk`,
  `export`, or `other`.
- **`workaround`** (optional): must match a currently registered tool identifier.
- **`blocked`** (optional): boolean flag.
- **`note`** (`"note"` mode only): omitted from the tool schema unless `friction.report` is `"note"`. Control
  characters are stripped, length is capped at 280 characters, and any note matching `secretKinds()` is dropped before
  writing.

## Observed-call binding and rate caps

`error_code`, `attempts`, `bound` and the `call` subject are copied strictly from observed `tool.call@1` state for that
session; forged agent fields are ignored. Each session allows at most `friction.maxPerSession` reports (default `5`),
at most one per turn and at most one per `(tool, category)` pair. Every call returns the constant string `"recorded"`.

## Conditional system-prompt guidance

When `friction.report !== "off"` and `friction.systemPrompt !== false`, Telemetry attaches a `session.hook("context")`
handler that appends one concise instruction if it is not already present. When `friction.report === "off"`, neither
the tool nor the context hook is registered, leaving zero token overhead.
