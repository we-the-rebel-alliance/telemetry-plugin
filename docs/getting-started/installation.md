# Installation

Telemetry targets OpenCode `2.6.7` and requires Node 24 for development. Because `dist/index.js` is self-contained and
committed, installing a release tag runs no build step and downloads no runtime dependencies.

## Install from GitHub

```sh
opencode plugin add github:we-the-rebel-alliance/telemetry-plugin#v0.0.1
```

## Install a local checkout

Build the bundle once, then reference the directory from `opencode.json`:

```sh
npm ci --ignore-scripts
npm run bundle
```

```json
{
  "plugins": ["file:///absolute/path/to/telemetry-plugin"]
}
```

## Verify the installation

Ask the agent to run `telemetry.status`. A healthy single-plugin installation returns `state: "ready"`, an empty
`accounts` list, and `nextStep: null`. If another plugin in the same process already claimed engine telemetry, `status`
reports `engineTelemetry: delegated` in `nextStep` while remaining `state: "ready"`.
