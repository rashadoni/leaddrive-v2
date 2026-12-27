import { z } from "zod"
import { daysBetween, REPORT_DAYS, REPORT_DAYS_AT_MOST } from "./model"

const DAYS = new Set<number>(REPORT_DAYS)
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((value) => { const at = new Date(`${value}T00:00:00Z`); return !Number.isNaN(at.getTime()) && at.toISOString().startsWith(value) })
const schema = z.object({ brand: z.string().trim().min(1).max(128).optional(), days: z.coerce.number().refine((value) => DAYS.has(value)).default(7), from: day.optional(), to: day.optional() })
  .refine(({ from, to }) => !from || Boolean(to && from <= to && daysBetween(from, to) <= REPORT_DAYS_AT_MOST))

/** `days` up to `to` (today without it), or from one day to another. Null — not a period of ours. */
export function readReportAsk(params: URLSearchParams): { brand: string | null; days: number; from: string | null; to: string | null } | null {
  const parsed = schema.safeParse(Object.fromEntries(["brand", "days", "from", "to"].flatMap((key) => (params.get(key) ? [[key, params.get(key)]] : []))))
  return parsed.success ? { brand: parsed.data.brand ?? null, days: parsed.data.days, from: parsed.data.from ?? null, to: parsed.data.to ?? null } : null
}
