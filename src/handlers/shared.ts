/** Shared JSON Schemas for method handlers. */
import type { JsonSchema } from "@we-the-rebel-alliance/plugin-contract/manifest"

/** Empty object input schema for parameterless methods such as `status`. */
export const EMPTY: JsonSchema = {
  type: "object",
  properties: {},
  additionalProperties: false,
}
