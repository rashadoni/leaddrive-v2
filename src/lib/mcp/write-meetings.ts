import { randomBytes } from "node:crypto"
import { bookingDb as prisma } from "@/lib/booking/db"
import { bookingAccessOf, bookingScope, isBookingOperator, type BookingAccess } from "@/lib/booking/access"
import { orgContext } from "@/lib/booking/book"
import { BookingCommandError } from "@/lib/booking/command-error"
import { runBookingCommand } from "@/lib/booking/commands"
import { createStoredBooking } from "@/lib/booking/create"
import { dayAvailability } from "@/lib/booking/day-availability"
import { isGroupService } from "@/lib/booking/group-service"
import { listBookings } from "@/lib/booking/queries"
import { hasModule } from "@/lib/modules"
import { checkPermission } from "@/lib/permissions"
import { localDateTimeToUtc } from "@/lib/timezone"
import { z } from "zod"
import type { McpPerson } from "./person"
import { Refused, day, defineTool, line, lines, pickNamed, recordOf, text } from "./write-kit"

/**
 * Meetings («Görüşlər»): what there is, when somebody is free, and booking or moving one. The customer is told nothing
 * from here — neither a letter nor WhatsApp goes out; that is the person's to do, and the preview says so.
 */

const id = line(64)
const moment = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/, "Expected YYYY-MM-DDTHH:mm")
const WORDS: Record<string, string> = {
  SLOT_TAKEN: "This time is not free. Look at meeting_times and offer the person another.",
  NOT_FOUND: "RECORD_NOT_FOUND",
  FORBIDDEN: "This person may not change this colleague's meetings.",
  AVAILABILITY_CHANGED: "The calendar changed at this very moment. Call again without `confirmation`.",
  CALENDAR_UNAVAILABLE: "The colleague's calendar does not answer. Try again in a minute.",
  INVALID_STATE: "This meeting cannot be moved any more: it is over or cancelled.",
  VERSION_CONFLICT: "The meeting has changed since it was shown. Call again without `confirmation`.",
  INVALID_HOST: "This colleague does not do this service.",
}
async function booked<T>(run: () => Promise<T>): Promise<T> {
  try { return await run() } catch (error) {
    if (error instanceof BookingCommandError) throw new Refused(WORDS[error.code] ?? `The meeting was refused: ${error.code}`)
    throw error
  }
}

export const mayReadMeetings = (person: McpPerson) => hasModule(person.org, "booking") && isBookingOperator(person.role) && checkPermission(person.role, "bookings", "read")
const mayBook = (person: McpPerson) => mayReadMeetings(person) && checkPermission(person.role, "bookings", "write")
const accessOf = (person: McpPerson): Promise<BookingAccess> =>
  bookingAccessOf({ orgId: person.orgId, userId: person.userId, role: person.role, hideCustomerPhoneForOperators: person.phonesHidden })

function clock(at: Date, timezone: string): string {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(at).map((part) => [part.type, part.value]))
  // With a T: a day and an hour side by side read as a phone number to the masking of customers' phones.
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`
}
function instant(value: string, timezone: string): Date {
  try { return localDateTimeToUtc(value, timezone) } catch { throw new Refused("There is no such day or hour.") }
}
const nextDay = (value: string) => new Date(Date.parse(`${value}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10)

type Service = { id: string; title: string; hostIds: string[]; resourceIds: string[]; capacity: number | null }
async function serviceOf(person: McpPerson, wanted: string): Promise<Service> {
  const services: Service[] = await prisma.bookingPage.findMany({
    where: { organizationId: person.orgId, isActive: true }, select: { id: true, title: true, hostIds: true, resourceIds: true, capacity: true }, orderBy: { title: "asc" },
  })
  const service = pickNamed(services, wanted, (one) => [one.title], "services", (one) => one.title)
  // A class shares its hour and a room is nobody's: their free time is the panel's to show.
  if (isGroupService(service) || service.resourceIds.length > 0) throw new Refused(`«${service.title}» is a class or takes a room: it is booked in the CRM.`)
  return service
}

/** The free start a person named, and who may take it. */
async function freeAt(access: BookingAccess, f: { pageId: string; bookingId?: string }, value: string, timezone: string, wanted: string | undefined, hostId?: string) {
  const at = instant(value, timezone)
  const open = await booked(() => dayAvailability(access, { ...f, hostId, day: value.slice(0, 10) }))
  const host = wanted ? pickNamed(open.hosts, wanted, (one) => [one.name], "who takes this service", (one) => one.name) : null
  const slot = open.days.flatMap((one) => one.slots).find((one) => Date.parse(one.startsAt) === at.getTime() && (!host || one.hostIds.includes(host.id)))
  if (!slot) throw new Refused(WORDS.SLOT_TAKEN)
  return { at, host }
}

// ── Reading ──────────────────────────────────────────────────────────────

export const MEETING_READERS = {
  list_meetings: {
    title: "List meetings",
    description: "Meetings and appointments of a span of days, at most 31: when, which service, with which customer and colleague, and their state. Only those this person sees in the CRM.",
    input_schema: { type: "object" as const, properties: { dateFrom: text("First day, YYYY-MM-DD"), dateTo: text("Last day, YYYY-MM-DD; the first if left out") }, required: ["dateFrom"], additionalProperties: false },
  },
  meeting_times: {
    title: "Free times for a meeting",
    description: "When a service can be booked on a day, and with whom. Use before create_meeting and move_meeting; an unknown service is answered with the list.",
    input_schema: { type: "object" as const, properties: { service: text("The service's name"), day: text("YYYY-MM-DD") }, required: ["service", "day"], additionalProperties: false },
  },
}
export type MeetingReader = keyof typeof MEETING_READERS
const listInput = z.strictObject({ dateFrom: day, dateTo: day.optional() })
const timesInput = z.strictObject({ service: line(200), day })

export async function readMeetings(person: McpPerson, name: MeetingReader, args: unknown): Promise<{ success: boolean; data?: unknown; error?: string }> {
  try {
    const access = await accessOf(person)
    const { timezone } = await orgContext(person.orgId)
    if (name === "list_meetings") {
      const input = listInput.safeParse(args)
      if (!input.success) return { success: false, error: "dateFrom is needed, as YYYY-MM-DD." }
      const { dateFrom, dateTo = dateFrom } = input.data
      const days = (Date.parse(dateTo) - Date.parse(dateFrom)) / 86_400_000
      if (days < 0 || days > 30) return { success: false, error: "The span is from 1 to 31 days." }
      const { items, nextCursor } = await listBookings(access, {
        from: instant(`${dateFrom}T00:00`, timezone).toISOString(), to: instant(`${nextDay(dateTo)}T00:00`, timezone).toISOString(), status: "all", search: "", limit: 100,
      })
      return {
        success: true,
        data: {
          timezone, truncated: Boolean(nextCursor),
          meetings: items.map((item) => ({ id: item.id, starts: clock(item.startsAt, timezone), ends: clock(item.endsAt, timezone), service: item.bookingPage?.title ?? null, customer: item.name, with: item.hostName, status: item.status, href: `/meetings?booking=${item.id}` })),
        },
      }
    }
    const input = timesInput.safeParse(args)
    if (!input.success) return { success: false, error: "service and day (YYYY-MM-DD) are needed." }
    const service = await serviceOf(person, input.data.service)
    const open = await booked(() => dayAvailability(access, { pageId: service.id, day: input.data.day }))
    const names = new Map(open.hosts.map((host) => [host.id, host.name]))
    return {
      success: true,
      data: {
        service: service.title, day: input.data.day, timezone, minutes: open.page.durationMinutes,
        free: open.days.flatMap((one) => one.slots).map((slot) => ({ at: clock(new Date(slot.startsAt), timezone).slice(11), with: slot.hostIds.map((host) => names.get(host)).filter(Boolean) })),
      },
    }
  } catch (error) {
    if (error instanceof Refused) return { success: false, error: error.message }
    throw error
  }
}

// ── Writing ──────────────────────────────────────────────────────────────

const createMeeting = defineTool({
  title: "Book a meeting", needs: { permission: "bookings", section: "booking" }, offered: mayBook,
  description: "Book a customer for a service at a free time (see meeting_times). The customer is a contact or a lead of the CRM, or a name and a phone. The customer is not told from here.",
  input: z.strictObject({
    service: line(200), startsAt: moment, with: line(200).optional(), contactId: id.optional(), leadId: id.optional(),
    name: z.string().trim().min(2).max(120).optional(), phone: z.string().trim().regex(/^\+?[\d\s()-]{7,24}$/, "Invalid phone").optional(), note: line(1000).optional(),
  }).refine((input) => !(input.contactId && input.leadId), "Name a contact or a lead, not both").refine((input) => input.contactId || input.leadId || (input.name && input.phone), "Name contactId, leadId, or name and phone"),
  properties: {
    service: text("The service's name"), startsAt: text("On the company's clock, YYYY-MM-DDTHH:mm"), with: text("The colleague's name; left out — whoever is free"),
    contactId: text("The customer's id among contacts"), leadId: text("The customer's id among leads"), name: text("The customer's name, when they are not in the CRM"),
    phone: text("Their phone, when the CRM has none"), note: text("A note for the colleague"),
  },
  required: ["service", "startsAt"],
  prepare: async (person, input) => {
    const client = input.contactId ? { type: "contact" as const, id: input.contactId } : input.leadId ? { type: "lead" as const, id: input.leadId } : undefined
    const known = client ? await recordOf(person, client.type, client.id) : undefined
    const where = client && { id: client.id, organizationId: person.orgId }
    const card: { phone: string | null } | null = !client ? null : client.type === "contact"
      ? await prisma.contact.findFirst({ where, select: { phone: true } }) : await prisma.lead.findFirst({ where, select: { phone: true } })
    const phone = input.phone ?? card?.phone
    if (!phone) throw new Refused("The CRM has no phone for this customer, and a meeting needs one. Ask the person and pass it as phone.")
    const [access, { timezone }, service] = await Promise.all([accessOf(person), orgContext(person.orgId), serviceOf(person, input.service)])
    const { at, host } = await freeAt(access, { pageId: service.id }, input.startsAt, timezone, input.with)
    const name = (input.name ?? known)!.slice(0, 120)
    const payload = { pageId: service.id, startsAt: at.toISOString(), name, phone, note: input.note, ...(host ? { hostUserId: host.id } : {}), ...(client ? { client } : {}) }
    return {
      shown: lines({ meeting: service.title, when: `${clock(at, timezone)} (${timezone})`, customer: name, phone: input.phone, with: host?.name ?? "whoever is free", note: input.note }),
      warning: "The customer is not told about it from here: the person tells them.",
      payload,
      make: async (_actor, press) => {
        const { pageId, ...booking } = payload
        const result = await booked(() => createStoredBooking(person.orgId, pageId, { ...booking, email: "", idempotencyKey: `mcp_${press}`, recoverySecret: randomBytes(32).toString("base64url") }, new Date(), access))
        if (!result.ok) throw new Refused(WORDS[result.reason === "taken" ? "SLOT_TAKEN" : "NOT_FOUND"])
        return { type: "booking", id: result.booking.id, href: `/meetings?booking=${result.booking.id}` }
      },
    }
  },
})

const moveMeeting = defineTool({
  title: "Move a meeting", needs: { permission: "bookings", section: "booking" }, offered: mayBook,
  description: "Move a meeting to another free time, or to another colleague. The customer is not told from here.",
  input: z.strictObject({ id, startsAt: moment, with: line(200).optional(), reason: line(500).optional() }),
  properties: { id: text("The meeting's id, from list_meetings"), startsAt: text("The new time on the company's clock, YYYY-MM-DDTHH:mm"), with: text("Another colleague's name; left out — the same one"), reason: text("Why, for the colleagues") },
  required: ["id", "startsAt"],
  prepare: async (person, input) => {
    const [access, { timezone }] = await Promise.all([accessOf(person), orgContext(person.orgId)])
    const row: { id: string; name: string; startsAt: Date; hostUserId: string; resourceId: string | null; bookingPageId: string; version: number; status: string; bookingPage: { title: string; hostIds: string[]; capacity: number | null } } | null =
      await prisma.booking.findFirst({
        where: { AND: [bookingScope(access, true), { id: input.id }] },
        select: { id: true, name: true, startsAt: true, hostUserId: true, resourceId: true, bookingPageId: true, version: true, status: true, bookingPage: { select: { title: true, hostIds: true, capacity: true } } },
      })
    if (!row) throw new Refused("RECORD_NOT_FOUND")
    if (row.status !== "confirmed" || row.startsAt <= new Date()) throw new Refused(WORDS.INVALID_STATE)
    if (row.resourceId || isGroupService(row.bookingPage)) throw new Refused("A class or a meeting in a room is moved in the CRM.")
    const hosts: Array<{ id: string; name: string | null }> = await prisma.user.findMany({ where: { organizationId: person.orgId, id: { in: [...new Set([...row.bookingPage.hostIds, row.hostUserId])] } }, select: { id: true, name: true } })
    const to = input.with
      ? pickNamed(hosts.filter((host) => row.bookingPage.hostIds.includes(host.id)), input.with, (host) => [host.name], "who takes this service", (host) => host.name ?? host.id)
      : hosts.find((host) => host.id === row.hostUserId)!
    const { at } = await freeAt(access, { pageId: row.bookingPageId, bookingId: row.id }, input.startsAt, timezone, undefined, to.id)
    const was = hosts.find((host) => host.id === row.hostUserId)?.name
    return {
      shown: lines({
        meeting: row.bookingPage.title, customer: row.name, when: `${clock(row.startsAt, timezone)} → ${clock(at, timezone)} (${timezone})`,
        with: to.id === row.hostUserId ? was : `${was ?? "—"} → ${to.name ?? "—"}`, reason: input.reason,
      }),
      warning: "The customer is NOT told about the new time from here: the person tells them, or moves the meeting in the CRM, which writes to them.",
      version: String(row.version),
      payload: { id: row.id, startsAt: at.toISOString(), hostUserId: to.id, reason: input.reason },
      make: async (_actor, press) => {
        await booked(() => runBookingCommand(access, row.id, { operation: "reschedule", version: row.version, idempotencyKey: `mcp_${press}`, startsAt: at.toISOString(), hostUserId: to.id, note: "", reason: input.reason ?? "", notifyCustomer: false }))
        return { type: "booking", id: row.id, href: `/meetings?booking=${row.id}` }
      },
    }
  },
})

export const MEETING_TOOLS = { create_meeting: createMeeting, move_meeting: moveMeeting }
