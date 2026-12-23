import { bookingDb as prisma } from "./db"
import { bookingScope, type BookingAccess } from "./access"
import { activeHosts, loadBusyByHost, orgContext } from "./book"
import { computeSlots, type BusyInterval } from "./availability"
import { bookingRules } from "./commands"
import { bookingCalendarBusy } from "./calendar-busy"
import { BookingCommandError } from "./command-error"
import { localDateTimeToUtc } from "@/lib/timezone"

/**
 * One service's free times on one day, for a member of staff: what the panel's form shows and what a connected
 * assistant is told (src/lib/mcp). With `bookingId` — where that meeting could move to, its own time not in the way.
 */
export async function dayAvailability(access: BookingAccess, f: { pageId: string; hostId?: string; bookingId?: string; day: string }) {
  const booking = f.bookingId ? await prisma.booking.findFirst({ where: { AND: [bookingScope(access, true), { id: f.bookingId }] }, select: { bookingPageId: true } }) : null
  if (f.bookingId && (!booking || booking.bookingPageId !== f.pageId)) throw new BookingCommandError("NOT_FOUND", 404)
  const page = await prisma.bookingPage.findFirst({ where: { id: f.pageId, organizationId: access.orgId, ...(booking ? {} : { isActive: true }) } })
  if (!page) throw new BookingCommandError("NOT_FOUND", 404)
  const org = await orgContext(access.orgId)
  const hosts = (await activeHosts(access.orgId, page.hostIds)).filter((host) => (!f.hostId || f.hostId === host.id) && (access.writableHostIds === null || access.writableHostIds.includes(host.id)))
  const from = localDateTimeToUtc(`${f.day}T00:00`, org.timezone)
  const next = new Date(`${f.day}T12:00Z`); next.setUTCDate(next.getUTCDate() + 1)
  const to = localDateTimeToUtc(`${next.toISOString().slice(0, 10)}T00:00`, org.timezone)
  const busy = f.bookingId ? new Map<string, BusyInterval[]>() : await loadBusyByHost(access.orgId, hosts.map((host) => host.id), from, to, org.timezone)
  if (f.bookingId) {
    for (const host of hosts) {
      const external = await bookingCalendarBusy(access.orgId, host.id, new Date(from.getTime() - 240 * 60_000), new Date(to.getTime() + 240 * 60_000), f.bookingId)
      const internal = await prisma.booking.findMany({ where: { organizationId: access.orgId, hostUserId: host.id, status: "confirmed", id: { not: f.bookingId }, startsAt: { lt: new Date(to.getTime() + 240 * 60_000) }, endsAt: { gt: new Date(from.getTime() - 240 * 60_000) } }, select: { startsAt: true, endsAt: true, bufferBefore: true, bufferAfter: true } })
      busy.set(host.id, [...external.intervals, ...internal.map((row) => ({ start: row.startsAt, end: row.endsAt, bufferBeforeMinutes: row.bufferBefore, bufferAfterMinutes: row.bufferAfter }))])
    }
  }
  const days = computeSlots({ rules: bookingRules(page, org.timezone, org.closedDates), hostIds: hosts.map((host) => host.id), busyByHost: busy, now: new Date() }).filter((item) => item.date === f.day)
  if (!days.length && "unavailableHostIds" in busy && (busy.unavailableHostIds as Set<string>).size) throw new BookingCommandError("CALENDAR_UNAVAILABLE", 503)
  // The staff day view draws the hours a host is taken but has no meeting
  // of this section in — a CRM task with a time, their calendar. Only the
  // bare interval goes out: no title, no source. It tells the reader nothing
  // the free slots above do not already imply, and without it an hour the
  // form will refuse looks free on the rail.
  const busyByHost = hosts.map((host) => ({
    hostId: host.id,
    intervals: (busy.get(host.id) ?? []).filter((item) => item.kind !== "off").map((item) => ({ start: item.start.toISOString(), end: item.end.toISOString() })),
  }))
  return { page: { orgName: org.name, title: page.title, description: page.description, durationMinutes: page.durationMinutes, locationType: page.locationType, locationText: page.locationText, price: page.price === null ? null : String(page.price), priceCurrency: page.priceCurrency, hostNames: hosts.map((host) => host.name), timezone: org.timezone }, hosts: hosts.map(({ id, name }) => ({ id, name })), days, busy: busyByHost }
}
