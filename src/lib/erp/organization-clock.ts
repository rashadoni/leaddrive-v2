import { prisma } from "@/lib/prisma"
import { zoneDay } from "@/lib/sequence-touch-digest"
import { organizationTimezone } from "@/lib/ticketing/customer-locale"

const timeIn = (zone: string, at: Date) => new Intl.DateTimeFormat("en-GB", { timeZone: zone, hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" }).format(at)

/** The clock of an organization: a moment as its wall shows it, to the second, without a zone — as the books keep their dates. */
export async function organizationClock(orgId: string): Promise<(at: Date) => string> {
  const org = await prisma.organization.findFirst({ where: { id: orgId }, select: { settings: true } })
  const zone = organizationTimezone(org?.settings) ?? "Asia/Baku"
  return (at) => {
    try {
      return `${zoneDay(at, zone).day}T${timeIn(zone, at)}`
    } catch {
      // A zone the platform does not know: the day and the time both read in UTC, as zoneDay does.
      return `${zoneDay(at, "UTC").day}T${timeIn("UTC", at)}`
    }
  }
}

/** The organization's clock now, to the second: the date a new document opens with. */
export const organizationNow = async (orgId: string, now = new Date()): Promise<string> => (await organizationClock(orgId))(now)
