import { prisma } from "@/lib/prisma"
import { resolveOrgDefaultCurrency } from "@/lib/org-default-currency"
import { organizationTimezone } from "@/lib/ticketing/customer-locale"

/**
 * The one setting of the module — `settings.manufacturing.hourlyRate`, what an
 * hour of the workshop costs — and the day it is at the organization now: a due
 * date is a day of its calendar, not of the server's.
 */
export function readHourlyRate(settings: unknown): number | null {
  const block = settings && typeof settings === "object" ? (settings as Record<string, unknown>).manufacturing : null
  const rate = block && typeof block === "object" ? (block as Record<string, unknown>).hourlyRate : null
  return typeof rate === "number" && Number.isFinite(rate) && rate >= 0 ? rate : null
}

export function dayIn(settings: unknown, at: Date): string {
  const format = (timeZone: string) =>
    new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(at)
  try {
    return format(organizationTimezone(settings) || "Asia/Baku")
  } catch {
    return format("Asia/Baku")
  }
}

export async function workshopContext(orgId: string, now = new Date()): Promise<{ hourlyRate: number | null; today: string }> {
  const org = await prisma.organization.findUnique({ where: { id: orgId }, select: { settings: true } })
  return { hourlyRate: readHourlyRate(org?.settings), today: dayIn(org?.settings, now) }
}

/**
 * The rate is written in the organization's own currency and nothing is ever
 * converted: to a recipe priced in another one it says nothing, and the total
 * stays unknown rather than wrong.
 */
export async function hourlyRateIn(orgId: string, hourlyRate: number | null, currency: string): Promise<number | null> {
  return hourlyRate !== null && (await resolveOrgDefaultCurrency(orgId)) === currency ? hourlyRate : null
}
