import { zoneDay } from "@/lib/sequence-touch-digest"
import { isValidTimezone, localDateTimeToUtc } from "@/lib/timezone"

/** The address the supplier's pages open at. */
export const publicBase = () => (process.env.NEXT_PUBLIC_APP_URL || "https://app.leaddrivecrm.org").replace(/\/+$/, "")
export const dayOf = (moment: Date, zone: string): string => zoneDay(moment, zone).day

const text = (value: unknown) => (typeof value === "string" && value.trim() ? value.trim() : null)
/** Who buys, as «Наши реквизиты» (settings.invoice) name the company; without them — the name of the organization. */
export function buyerOf(organization: { name: string; settings?: unknown }): { name: string; voen: string | null; address: string | null; phone: string | null; email: string | null } {
  const invoice = ((organization.settings as { invoice?: Record<string, unknown> } | null)?.invoice ?? {}) as Record<string, unknown>
  return { name: text(invoice.companyName) ?? organization.name, voen: text(invoice.companyVoen), address: text(invoice.companyAddress), phone: text(invoice.companyPhone), email: text(invoice.companyEmail) }
}

/** The last minute of a day by the company's clock; `null` — not a day. */
export function dayEnd(day: string, zone: string): Date | null {
  try {
    return localDateTimeToUtc(`${day}T23:59`, isValidTimezone(zone) ? zone : "UTC")
  } catch {
    return null
  }
}
