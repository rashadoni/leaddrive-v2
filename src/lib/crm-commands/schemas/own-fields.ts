import { z } from "zod"

/**
 * Values of the organisation's own fields, `{ fieldName: value }`; `null` or "" clears one.
 * Only the named fields are touched. What a value may be and who may change it is decided
 * in src/lib/custom-fields/own-fields.ts.
 */
export const ownFieldsInput = z.record(z.string().min(1).max(200), z.unknown())
  .refine((values) => Object.keys(values).length <= 200, "Too many own fields")
