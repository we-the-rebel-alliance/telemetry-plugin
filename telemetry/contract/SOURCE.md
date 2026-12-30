# Telemetry Contract Golden Source

Copied by value from the authoritative Decision 0053 and Decision 0060 specifications and telemetry contract, with zero cross-repository build or runtime dependencies:

- **Architecture specification:** `we-the-rebel-alliance/principles@cf5b907` (`architecture/telemetry.md`)
- **Decision 0053 record:** `we-the-rebel-alliance/principles@2a53cc7` (`decisions/0053-every-brick-meets-one-telemetry-contract-on-its-own.md`)
- **Decision 0060 record:** `we-the-rebel-alliance/principles@1e852b0` (`decisions/0060-tool-friction-telemetry-and-bounded-agent-self-reports.md`)
- **Initial contract files:** `we-the-rebel-alliance/telemetry@2f8cb6d` (`packages/contract/`)
- **Decision 0060 contract update (`tool.friction@1` & catalogue constraints):** `we-the-rebel-alliance/telemetry@b20536a` (`packages/contract/`)

## SHA-256 checksums

| File | SHA-256 |
|---|---|
| `catalogue/consent.v1.json` | `14c251cfce3919c4231658c6fba70cb69f694f018775549d9c22bb9f3b12d3f8` |
| `catalogue/core.v2.json` | `70aa705b9d77494c771dbce48eaf06c0b951bf291e61db6a81d5ff5f9e253db5` |
| `fixtures/catalogue/accept/agent.turn.json` | `8deb661e0c9493225e1eea1f9ead35dc26595e6cc26a332e07d0b627a200244e` |
| `fixtures/catalogue/accept/tool.call.json` | `ba387ea0c65debae7709817e7670d226e526df0afe0c92179ed9e39cad736b6d` |
| `fixtures/catalogue/accept/tool.friction.json` | `3607f5c55b2427d3c041ef66d0f2bdbd033aeb9e46f3e8cac6d1bd1eb4ba17d6` |
| `fixtures/sender/events.json` | `ebce60dec0d092cfba8a22a5711ad991263f027c639bad19b9c5296949a8f4ea` |
| `fixtures/sender/refused-shapes.json` | `47ab5441480732d7ea377faff69d7cd9c6f71e43ffaa4f036ce3cca5e5ed62ef` |
| `fixtures/wire/host-agent/expected-partition.txt` | `322e1390a6a73ec905e51b62f486e163849f5d7949c55a7cf74653575dfa4f3a` |
| `fixtures/wire/host-agent/expected-row.json` | `d5c11969f3b7e3ff93586402ee6c919b56a35ca832de72131ba28079d667fdbd` |
| `fixtures/wire/host-agent/request.json` | `9ed45af03f111536f7dc2c11599c3361b702e77385e843b526841bd885887f91` |
| `rules/contract-rules.v1.json` | `acbbcff8e868d3cb66dc529fedc81299458b6463f8914f43c966ccfd593fa630` |
| `schemas/catalogue.v2.schema.json` | `03ee104510fc46a119d56d9bc2dbf0f9ef7b3691e88d98dd6bef14c90b11522d` |
| `schemas/event-row.v2.schema.json` | `5a41ffc06aaa25d01f2aef9360138bc2560a6f8b772b831c284718ad6c4c1feb` |
| `schemas/rules.v1.schema.json` | `4ad3a48af6b87164e47155327540877a6bfe806e84178abb808e8dd797b0174f` |
