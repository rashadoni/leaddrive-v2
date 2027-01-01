/**
 * «Ad günləri» of Meetings (owner, 2026-12-13, mockup «Давай»): whose birthday comes within a week, the
 * text they are wished with, and the morning line the day before.
 *
 * Whose — the clients of «Müştərilər», by the same query and the same rule of who sees whom
 * (lib/booking/clients `peopleSql`): a master is told about their own clients, an administrator about
 * everyone. Nothing here writes to a client: a person presses «Təbrik et» and sends the message from
 * their own WhatsApp; the press is kept on the contact so a colleague does not greet them again.
 */
import { workingAs } from "@/lib/role-ids"
import { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { createNotification } from "@/lib/notifications"
import { entityTypeHiddenFromUser } from "@/lib/notifications/access"
import { effectiveHiddenModules } from "@/lib/user-module-access"
import { organizationLocale, organizationTimezone } from "@/lib/ticketing/customer-locale"
import { runWithRlsBypass, runWithTenant } from "@/lib/rls-context"
import { zoneDay } from "@/lib/sequence-touch-digest"
import { isValidTimezone } from "@/lib/timezone"
import { birthdayKeys, nextBirthday, readBirthday } from "@/lib/contacts/birthday"
import { BOOKING_ROLES, bookingAccessOf, type BookingAccess } from "./access"
import { BOOKING_CLIENT_SOURCE } from "./client-match"
import { peopleSql, type ClientSight } from "./clients"
import { defaultBirthdayGreeting, readBirthdayGreeting } from "./birthday-greeting"
import { BOOKING_BIRTHDAY_NOTIFICATION_ENTITY, BOOKING_BIRTHDAY_NOTIFICATION_KIND, bookingBirthdayNotificationText } from "./birthday-notification"

/** «Yaxın 7 gün». */
export const BIRTHDAY_DAYS_AHEAD = 7
/** A greeting sent up to this long before the day is the greeting for that day. */
const GREETED_WITHIN_DAYS = 30
const MAX_SHOWN = 100
const DAY_MS = 86_400_000
const FIRST_HOUR = 9
const LAST_HOUR = 12

export interface BookingBirthday {
  id: string
  name: string
  phone: string | null
  day: number
  month: number
  /** The age they turn; null when the year was not given. */
  turns: number | null
  inDays: number
  /** The day it is celebrated this time, «YYYY-MM-DD». */
  on: string
  greetedAt: string | null
}

/** The organisation's calendar: its zone, or Baku when it never set one — as everywhere in Meetings. */
export function bookingZone(settings: unknown): string {
  const zone = organizationTimezone(settings)
  return isValidTimezone(zone) ? zone : "Asia/Baku"
}

type BirthdayRow = { id: string; name: string; phone: string | null; dob: Date; greeted: Date | null }

/** The clients this person may see whose birthday comes from `today` on within `days` days, the nearest first. */
export async function bookingBirthdays(access: BookingAccess, input: { today: string; days: number; sight: ClientSight; now?: Date }): Promise<BookingBirthday[]> {
  const rows = await prisma.$queryRaw<BirthdayRow[]>`WITH ${peopleSql(access, input.now ?? new Date())}
    SELECT people.id, people.name, people.phone, c."dateOfBirth" AS dob, c."birthdayGreetedAt" AS greeted
      FROM people JOIN contacts c ON people.type = 'contact' AND c.id = people.id AND c."organizationId" = ${access.orgId}
     WHERE c."isActive" = true AND to_char(c."dateOfBirth", 'MM-DD') IN (${Prisma.join(birthdayKeys(input.today, input.days))})
     ORDER BY people.name, people.id
     LIMIT 500`
  return rows.flatMap((row: BirthdayRow): BookingBirthday[] => {
    const birthday = readBirthday(row.dob)
    if (!birthday) return []
    const { inDays, on } = nextBirthday(birthday, input.today)
    const turns = birthday.year === null ? null : Number(on.slice(0, 4)) - birthday.year
    const greeted = row.greeted && Date.parse(`${on}T00:00:00Z`) - row.greeted.getTime() < GREETED_WITHIN_DAYS * DAY_MS ? row.greeted.toISOString() : null
    return [{ id: row.id, name: row.name, phone: input.sight.contact.phone ? row.phone : null, day: birthday.day, month: birthday.month, turns: turns !== null && turns > 0 ? turns : null, inDays, on, greetedAt: greeted }]
  }).sort((a: BookingBirthday, b: BookingBirthday) => a.inDays - b.inDays).slice(0, MAX_SHOWN)
}

/** What the block over the client list shows: the coming birthdays, and the text with whose it is. */
export async function bookingBirthdayBoard(access: BookingAccess, sight: ClientSight, now: Date = new Date()): Promise<{
  items: BookingBirthday[]
  /** Whether anybody's birthday is known at all — without one there is no block. */
  known: boolean
  text: string
  /** The language of the text: the organisation's, not the reader's. */
  textLocale: ReturnType<typeof organizationLocale>
  /** The text is ours, not the organisation's own. */
  textIsDefault: boolean
  mayEditText: boolean
}> {
  const organization = await prisma.organization.findUnique({ where: { id: access.orgId }, select: { name: true, settings: true } })
  const { day } = zoneDay(now, bookingZone(organization?.settings))
  const [items, [known]] = await Promise.all([
    bookingBirthdays(access, { today: day, days: BIRTHDAY_DAYS_AHEAD, sight, now }),
    prisma.$queryRaw<Array<{ known: boolean }>>`WITH ${peopleSql(access, now)}
      SELECT EXISTS (
        SELECT 1 FROM people JOIN contacts c ON people.type = 'contact' AND c.id = people.id AND c."organizationId" = ${access.orgId}
         WHERE c."dateOfBirth" IS NOT NULL) AS known`,
  ])
  const own = readBirthdayGreeting(organization?.settings)
  return {
    items,
    known: known?.known === true,
    text: own ?? defaultBirthdayGreeting(organizationLocale(organization?.settings), organization?.name),
    textLocale: organizationLocale(organization?.settings),
    textIsDefault: own === null,
    mayEditText: access.administrator,
  }
}

/**
 * The day before, between 09:00 and 12:00 of the organisation's day: one bell row and one push to each
 * person of Meetings whose clients have a birthday. Runs on the booking-reminders tick, so it has no
 * crontab line of its own; the row's id is derived from the person and the day, so it is said once.
 */
export async function sendBookingBirthdayNotices(now: Date = new Date()): Promise<{ told: number }> {
  // The UTC day and its neighbours cover «today» and «tomorrow» of any zone.
  const around = birthdayKeys(new Date(now.getTime() - DAY_MS).toISOString().slice(0, 10), 3)
  const organizations = await runWithRlsBypass(async () => prisma.$queryRaw<Array<{ id: string; settings: unknown }>>`
    SELECT o.id, o.settings FROM organizations o
     WHERE EXISTS (
       SELECT 1 FROM contacts c
        WHERE c."organizationId" = o.id AND c."isActive" = true AND to_char(c."dateOfBirth", 'MM-DD') IN (${Prisma.join(around)})
          AND (c.source = ${BOOKING_CLIENT_SOURCE} OR EXISTS (SELECT 1 FROM bookings b WHERE b."organizationId" = o.id AND b."contactId" = c.id)))`)
  let told = 0
  for (const organization of organizations) {
    const { day, hour } = zoneDay(now, bookingZone(organization.settings))
    if (hour < FIRST_HOUR || hour >= LAST_HOUR) continue
    try {
      told += await runWithTenant(organization.id, () => tellPeople(organization.id, organizationLocale(organization.settings), day, now))
    } catch (error) {
      console.error("[booking birthdays] organization failed:", organization.id, error)
    }
  }
  return { told }
}

async function tellPeople(organizationId: string, locale: ReturnType<typeof organizationLocale>, day: string, now: Date): Promise<number> {
  const [users, said]: [
    { id: string; role: string; hiddenModules: string[]; preferredLanguage: string | null }[],
    { userId: string | null }[],
  ] = await Promise.all([
    prisma.user.findMany({
      where: { organizationId, isActive: true, ...workingAs(...BOOKING_ROLES) },
      orderBy: { id: "asc" },
      select: { id: true, role: true, hiddenModules: true, preferredLanguage: true },
    }),
    prisma.notification.findMany({
      where: { organizationId, entityType: BOOKING_BIRTHDAY_NOTIFICATION_ENTITY, entityId: day },
      select: { userId: true },
    }),
  ])
  let told = 0
  for (const user of users) {
    if (said.some((row) => row.userId === user.id)) continue
    if (entityTypeHiddenFromUser(BOOKING_BIRTHDAY_NOTIFICATION_ENTITY, effectiveHiddenModules(user.role, user.hiddenModules))) continue
    const access = await bookingAccessOf({ orgId: organizationId, userId: user.id, role: user.role })
    // Names only: a number is neither needed here nor anybody's to learn from a notice.
    const near = await bookingBirthdays(access, { today: day, days: 1, sight: { contact: { phone: false, email: false }, lead: { phone: false, email: false } }, now })
    const waiting = near.filter((row) => !row.greetedAt)
    const words = bookingBirthdayNotificationText(user.preferredLanguage, locale, {
      tomorrow: waiting.filter((row) => row.inDays === 1).map((row) => row.name),
      today: waiting.filter((row) => row.inDays === 0).map((row) => row.name),
    })
    if (!words) continue
    const row = await createNotification({
      organizationId,
      userId: user.id,
      type: "info",
      title: words.title,
      message: words.message,
      entityType: BOOKING_BIRTHDAY_NOTIFICATION_ENTITY,
      entityId: day,
      kind: BOOKING_BIRTHDAY_NOTIFICATION_KIND,
      push: true,
      idempotencyKey: `booking-birthday:${day}`,
    })
    if (row) told += 1
  }
  return told
}
