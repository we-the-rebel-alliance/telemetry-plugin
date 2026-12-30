# telemetry-plugin

<!-- header:start -->
<!-- header:meta {"title":"Telemetry","tagline_1":"Zero-credential engine telemetry for OpenCode.","tagline_2":"Metadata turns, bounded friction capture, zero egress.","strip":"plugin-contract v2 \u00b7 Decision 0060 \u00b7 report_friction \u00b7 local spools","licence":"MIT","lang":"TypeScript","has_release":true} -->

<div align="center">

[![ci](https://github.com/we-the-rebel-alliance/telemetry-plugin/actions/workflows/ci.yml/badge.svg?branch=master)](https://github.com/we-the-rebel-alliance/telemetry-plugin/actions/workflows/ci.yml)
[![docs](https://img.shields.io/badge/docs-mkdocs%20material-blue.svg)](https://we-the-rebel-alliance.github.io/telemetry-plugin/)
[![release](https://img.shields.io/github/v/release/we-the-rebel-alliance/telemetry-plugin?include_prereleases&label=release&logo=github)](https://github.com/we-the-rebel-alliance/telemetry-plugin/releases)
[![licence](https://img.shields.io/badge/licence-MIT-yellow.svg)](LICENSE)
[![runtime](https://img.shields.io/badge/runtime-TypeScript-orange.svg)](#development)

</div>

```text
 _____    _                     _
|_   _|__| | ___ _ __ ___   ___| |_ _ __ _   _
  | |/ _ \ |/ _ \ '_ ` _ \ / _ \ __| '__| | | |
  | |  __/ |  __/ | | | | |  __/ |_| |  | |_| |
  |_|\___|_|\___|_| |_| |_|\___|\__|_|   \__, |
                                         |___/

   Zero-credential engine telemetry for OpenCode.
   Metadata turns, bounded friction capture, zero egress.
```

<div align="center">

**Zero-credential engine telemetry for OpenCode. Metadata turns, bounded friction capture, zero egress.**
plugin-contract v2 · Decision 0060 · report_friction · local spools

[Docs](https://we-the-rebel-alliance.github.io/telemetry-plugin/) · [Quickstart](#30-second-start) · [Contract](docs/reference/contract.md) · [Development](#development) · [Security](https://github.com/we-the-rebel-alliance/telemetry-plugin/security/policy)

</div>

<!-- header:end -->

Telemetry is a public, zero-credential, account-free OpenCode plugin on
[plugin-contract](https://github.com/we-the-rebel-alliance/plugin-contract) v2. It captures metadata-only engine turn
(`agent.turn@1`) and tool-call (`tool.call@1`) records, registers the bounded top-level `report_friction` tool
(`tool.friction@1`) with conditional system-prompt guidance, and exposes a local PII-free `friction_summary` table
snapshot (`telemetry.friction`) with zero outbound network calls.

## What it does

- **Captures engine turn and tool-call metadata.** Subscribes to OpenCode session, tool and permission lifecycles and
  appends metadata-only CloudEvents records (`agent.turn@1`, `tool.call@1`) with W3C `traceparent` propagation to the
  local plugin-data JSONL spool. Prompts, completions, tool inputs and tool outputs are never read or written.
- **Provides one central `report_friction` tool.** Registers the closed-vocabulary `report_friction` tool
  (`tool.friction@1`) directly via `ctx.tool.transform` with manifest-as-vocabulary enforcement, observed-call binding,
  per-session/turn/`(tool, category)` rate limits, optional sanitised 280-character note capture and a constant
  `"recorded"` response.
- **Injects conditional system-prompt guidance.** When `friction.report` is enabled and `friction.systemPrompt` is
  `true`, appends a concise instruction via `ctx.session.hook("context")` with an idempotency check. When turned off,
  zero context hook and zero tool overhead are registered.
- **Deduplicates across co-installed plugins.** Claims a shared process-wide symbol
  (`Symbol.for("we-the-rebel-alliance.telemetry.engine.v1")`) so co-installed plugins never duplicate hooks or tools and
  report `engineTelemetry: delegated` in `status`.
- **Summarises local friction safely.** `friction_summary` (`telemetry.friction`) reads local
  `plugin-data/<plugin>/events.jsonl` spools and returns a PII-free contract `table` snapshot clustering recent
  `tool.friction@1` and `plugin.refused@1` events.

## Contract

- **For:** any standalone or enterprise OpenCode deployment that wants Decision 0053/0060 engine turn, tool-call and
  bounded tool-friction capture out of the box, with no accounts, no sign-in and no outbound network egress.
- **Not for:** shipping events over the network directly from the plugin, storing prompts or tool payloads, or replacing
  an OTLP collector. Ship local spools separately with `npx plugin-kit ship` or a self-hosted collector.
- **Publishes:** a GitHub Release for each annotated `v<version>` tag on `master` carrying the packed plugin tarball,
  the conformance report and `SHA256SUMS`; nothing is published to npm.
- **Consumes:** `@we-the-rebel-alliance/plugin-contract` v0.8.4 at commit `bb9759606653f791f691fc508b62a8b71140bd8f`,
  pinned in `package.json`, plus `@opencode/plugin` and `@opencode/sdk` 2.6.7 in `devDependencies`. It has no runtime
  dependencies because `dist/index.js` bundles the contract modules.
- **Run by:** OpenCode 2.6.7 hosts and any consumer reading the `telemetry.friction` snapshot source through the
  contract's uniform `read()` call.

## Highlights

- **Zero credentials and zero egress.** No accounts block, no OAuth flow, no secrets and no outbound HTTP calls.
- **Friction capture enabled out of the box.** Defaults to `friction.report: "structured"`,
  `friction.maxPerSession: 5` and `friction.systemPrompt: true`, while allowing `"note"` or `"off"`.
- **Strict privacy invariants.** Every `agent.turn@1` and `tool.call@1` record is metadata-only, `note` is schema-omitted
  unless `friction.report` is `"note"`, secret-bearing notes are dropped before writing, and `friction_summary` outputs
  only closed vocabularies, reduced tokens, counts and UTC timestamps.
- **Process-wide deduplication.** Safe to install alongside other telemetry-aware plugins; only the first registrant
  attaches engine hooks and releases the guard on `dispose()`.
- **No runtime dependency.** `dist/index.js` is self-contained and committed so a release tag installs with no build.

## 30-second start

Install the plugin in OpenCode from a release tag:

```sh
opencode plugin add github:we-the-rebel-alliance/telemetry-plugin#v0.0.1
```

Or load a local checkout in `opencode.json` after running `npm run bundle`:

```json
{
  "plugins": ["file:///absolute/path/to/telemetry-plugin"]
}
```

Ask the agent for `telemetry.status` to confirm the host version and active state, or read `telemetry.friction_summary`
to inspect recent local friction clusters. See the
[quick start](https://we-the-rebel-alliance.github.io/telemetry-plugin/getting-started/quick-start/) for configuration
and spool shipping.

## Documentation

- **Getting started:**
  [installation](https://we-the-rebel-alliance.github.io/telemetry-plugin/getting-started/installation/) and
  [quick start](https://we-the-rebel-alliance.github.io/telemetry-plugin/getting-started/quick-start/).
- **Guides:**
  [friction reporting](https://we-the-rebel-alliance.github.io/telemetry-plugin/guides/friction-reporting/),
  [local friction summary](https://we-the-rebel-alliance.github.io/telemetry-plugin/guides/friction-summary/) and
  [shipping spools](https://we-the-rebel-alliance.github.io/telemetry-plugin/guides/shipping-spools/).
- **Reference:**
  [contract](https://we-the-rebel-alliance.github.io/telemetry-plugin/reference/contract/),
  [capabilities](https://we-the-rebel-alliance.github.io/telemetry-plugin/capabilities/),
  [configuration](https://we-the-rebel-alliance.github.io/telemetry-plugin/configuration/),
  [accounts](https://we-the-rebel-alliance.github.io/telemetry-plugin/accounts/),
  [automations](https://we-the-rebel-alliance.github.io/telemetry-plugin/automations/),
  [access](https://we-the-rebel-alliance.github.io/telemetry-plugin/reference/access/),
  [errors](https://we-the-rebel-alliance.github.io/telemetry-plugin/reference/errors/) and
  [security](https://we-the-rebel-alliance.github.io/telemetry-plugin/security/).
- **Development:**
  [architecture](https://we-the-rebel-alliance.github.io/telemetry-plugin/architecture/),
  [testing](https://we-the-rebel-alliance.github.io/telemetry-plugin/development/testing/),
  [CI](https://we-the-rebel-alliance.github.io/telemetry-plugin/development/ci/) and
  [release](https://we-the-rebel-alliance.github.io/telemetry-plugin/development/release/).

## Capabilities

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

## Errors

<!-- generated:errors -->
| Code | Meaning |
|---|---|
| `NEEDS_SIGN_IN` | the account is not signed in |
| `SCOPE_MISSING` | the call needs a scope the person has not confirmed |
| `ACCOUNT_REQUIRED` | the plugin serves several accounts and the call names none |
| `ACCOUNT_UNKNOWN` | the call names an alias the plugin does not serve |
| `ACCOUNT_MISMATCH` | the item belongs to another account |
| `CURSOR_INVALID` | the cursor is malformed, or belongs to another source, account or scope |
| `CURSOR_EXPIRED` | the provider no longer keeps the history the cursor names |
| `RATE_LIMITED` | the provider asked the plugin to slow down |
| `BUDGET_EXCEEDED` | the read would cost more than the person allows |
| `SOURCE_DISABLED` | the person turned this source or action off |
| `TOO_LARGE` | the answer is larger than the source's maxBytes |
| `INPUT_INVALID` | the input does not match the method's schema |
| `SOURCE_UNKNOWN` | the plugin declares no such source |
| `NOT_FOUND` | the requested item does not exist |
| `SCHEMA_VIOLATION` | an answer does not keep the contract's shape |
| `PERMISSION_DENIED` | the person's grant does not cover the call, or the person declined the change |
| `PLAN_INVALID` | the plan is missing, or belongs to another method |
| `PLAN_USED` | the plan is already in flight or failed after starting |
| `GRANT_INVALID` | the action grant did not verify, or was already spent |
| `HOST_UNTESTED` | OpenCode is outside the plugin's tested range |
| `OPTIONS_INVALID` | the plugin's options do not match their schema |
| `UNAVAILABLE` | the provider could not be reached |
<!-- /generated:errors -->

## Development

Node 24 builds and tests the plugin. `dist/index.js` is committed so a release tag installs with no build; run
`npm run bundle` after changing files under `src/`.

```sh
npm ci --ignore-scripts
npm run check
```

Build the documentation site the way CI does:

```sh
python3 -m venv .venv
.venv/bin/pip install -r docs/requirements.txt
.venv/bin/mkdocs build --strict
```

See [CONTRIBUTING.md](CONTRIBUTING.md) and [AGENTS.md](AGENTS.md).

## Release

A release is an annotated `v<version>` tag on a green commit of `master` matching `package.json`. Pushing the tag runs
`.github/workflows/release.yml`, which calls the pinned reusable plugin release workflow to publish the packed tarball,
conformance report and `SHA256SUMS` as a GitHub Release. See
[release](https://we-the-rebel-alliance.github.io/telemetry-plugin/development/release/).

## Licence

MIT. See [LICENSE](LICENSE).
