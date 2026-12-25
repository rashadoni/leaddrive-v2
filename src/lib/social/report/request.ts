import { z } from "zod"
import { REPORT_DAYS } from "./model"

const DAYS = new Set<number>(REPORT_DAYS)
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((value) => { const at = new Date(`${value}T00:00:00Z`); return !Number.isNaN(at.getTime()) && at.toISOString().startsWith(value) })
const schema = z.object({ brand: z.string().trim().min(1).max(128).optional(), days: z.coerce.number().refine((value) => DAYS.has(value)).default(7), to: day.optional() })

/** Null — not a period of ours. */
export function readReportAsk(params: URLSearchParams): { brand: string | null; days: number; to: string | null } | null {
  const parsed = schema.safeParse(Object.fromEntries(["brand", "days", "to"].flatMap((key) => (params.get(key) ? [[key, params.get(key)]] : []))))
  return parsed.success ? { brand: parsed.data.brand ?? null, days: parsed.data.days, to: parsed.data.to ?? null } : null
}
