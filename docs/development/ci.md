# CI

Every pull request and push to `master` runs `.github/workflows/ci.yml` on `boxd-public`:

- **`plugin`**: calls `we-the-rebel-alliance/.github/.github/workflows/reusable-plugin-ci.yml`, running `lint`,
  `typecheck`, committed `dist/` diff, `npm test`, `plugin-kit check`, `plugin-kit docs --check`, `mkdocs build --strict`,
  `actionlint`, and an isolated OpenCode `2.6.7` install smoke test.
- **`pack`**: verifies `npm run pack` and `npm run test:pack`.
- **`brand`**: runs `scripts/brand-guard.mjs --self-test` and `scripts/brand-guard.mjs`.
- **`repo-check`**: calls `we-the-rebel-alliance/.github/.github/workflows/reusable-repository-check.yml@master` with
  `kind: plugin`.
- **`ci`**: fail-closed aggregate job (`if: always()`) requiring every job above to succeed.

`.github/workflows/docs.yml` publishes the MkDocs Material site to GitHub Pages on pushes to `master` via
`reusable-docs-publish.yml`.
