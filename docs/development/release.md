# Release

Releases are published as GitHub Releases from an annotated `v<version>` tag on a green commit of `master` matching
`package.json` `version`. Nothing is published to npm; consumers pin
`github:we-the-rebel-alliance/telemetry-plugin#v<version>`.

## Preparing a release

1. Update `version` in `package.json` and `package-lock.json` and record the section in `CHANGELOG.md`.
2. Run `npm run bundle`, `npm run docs`, `npm run fixtures` and `npm run check`.
3. Merge the release pull request to `master` and wait for `ci` to pass.
4. Create and push an annotated tag:

```sh
git tag -a v0.0.1 -m "v0.0.1"
git push origin v0.0.1
```

## Release workflow

`.github/workflows/release.yml` calls the pinned organisation reusable workflow
`we-the-rebel-alliance/.github/.github/workflows/reusable-plugin-release.yml@676c58ee37ae4d3661ffca68150f37bfe84adabc`
with `contents: write` only. It verifies the tag sits on `master` and matches `package.json`, produces
`conformance.json`, packs the tarball, writes bare-filename `SHA256SUMS` and publishes the non-draft GitHub Release.
