import { z } from "zod"
import { FINDING_SHELVES, FINDING_TONES } from "./model"

const word = (max: number) => z.string().trim().min(1).max(max).optional()

export const findingFilterSchema = z.object({
  brand: word(128),
  place: word(32),
  tone: z.enum(FINDING_TONES).optional(),
  days: z.coerce.number().int().min(1).max(30).optional(),
  day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  q: word(120),
})

export const findingAskSchema = findingFilterSchema.extend({
  shelf: z.enum(FINDING_SHELVES).default("new"),
  take: z.coerce.number().int().min(1).max(500).default(20),
})
