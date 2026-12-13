/**
 * «Müştərilər» in Meetings — owner 2026-12-13, mockup «Клиенты» («Давай»): everyone who booked (by the
 * link, through WhatsApp, by phone or through staff) and the clients staff added by hand, one card per
 * person, with their visits. It works without the CRM module: a salon that bought Meetings alone has
 * its clients here.
 *
 * There is no second base. A client is a CRM contact (or, for meetings booked before 2026-12-13, the
 * lead that meeting filed): the person a booking is linked to, or a contact Meetings created by hand
 * (`source = "booking"`). In an organization with CRM this is the same card «Контакты» shows.
 *
 * One number is one row. Until 2026-12-13 every meeting filed a lead of its own, so a regular of five
 * visits is five leads; they are read together here — under the contact with that number, else under
 * the oldest of the leads — and nothing in the base is moved. Two contacts stay two: the CRM shows both.
 *
 * Who sees whom follows the meetings themselves (lib/booking/access): an administrator sees every
 * client; anyone else the clients of the meetings they may see — their own and those of the people
 * they coordinate. A client added by hand with no meeting yet belongs to nobody's diary, so every
 * Meetings operator sees them until they book.
 *
 * Every number here is counted in the database, over all the clients, not over a loaded page: the
 * tiles, the filters and the search mean the whole list.
 */
import { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { createContactCommand, updateContactCommand } from "@/lib/crm-commands/contact/contact"
import { updateLeadCommand } from "@/lib/crm-commands/lead/update-lead"
import { CrmCommandError } from "@/lib/crm-commands/errors"
import type { CrmCommandActorContext } from "@/lib/crm-commands/actor-context"
import { dispatchCollectedCommandEffects, type CrmCommandPostCommitEffect } from "@/lib/crm-commands/execution-context"
import { bookingScope, type BookingAccess } from "./access"
import { getFieldPermissions, isFieldVisible } from "@/lib/field-filter"
import { phoneNeedle } from "./client-search"
import { BOOKING_CLIENT_SOURCE, bookingClientPhone, findClientByPhone, lockClientNumber, phoneKeySql, type BookingClientRef, type BookingClientType } from "./client-match"

/** How the client came first: the source of their first meeting, or by hand. */
export type BookingClientOrigin = "whatsapp" | "link" | "phone" | "staff" | "manual"
export type BookingClientFilter = "all" | "upcoming" | "away"

export const CLIENT_PAGE_SIZE = 50
/** «Новых за 30 дней». */
export const NEW_CLIENT_DAYS = 30
/** «Давно не были»: no visit for this long and nothing booked. */
export const AWAY_DAYS = 60
const DAY_MS = 86_400_000
const MAX_QUERY_CHARS = 100
const MAX_NOTE = 2000

export function originOf(firstSource: string | null | undefined): BookingClientOrigin {
  if (!firstSource) return "manual"
  if (firstSource === "whatsapp" || firstSource === "phone" || firstSource === "staff") return firstSource
  return "link"
}

/**
 * Which details this person may see, by the organization's own field permissions and by «hide customer
 * phones from operators». What is hidden is neither shown nor searched by: a search that confirms
 * «this number is a client» is the masking undone.
 */
export interface ClientSight {
  contact: { phone: boolean; email: boolean }
  lead: { phone: boolean; email: boolean }
}

export async function clientSight(organizationId: string, role: string, phonesHidden: boolean): Promise<ClientSight> {
  const [contact, lead] = await Promise.all([
    getFieldPermissions(organizationId, role, "contact"),
    getFieldPermissions(organizationId, role, "lead"),
  ])
  const of = (fields: Record<string, string>) => ({
    phone: !phonesHidden && isFieldVisible(fields, role, "phone"),
    email: isFieldVisible(fields, role, "email"),
  })
  return { contact: of(contact), lead: of(lead) }
}

/** What this person's role allows on the card behind a client. */
export type ClientPermits = (resource: "contacts" | "leads", action: "read" | "write") => boolean

export interface BookingClientRow {
  type: BookingClientType
  id: string
  name: string
  phone: string | null
  email: string | null
  origin: BookingClientOrigin
  /** Visits that took place: completed, or confirmed and already begun. */
  visits: number
  /** Cancelled and no-show meetings. */
  missed: number
  lastVisit: string | null
  nextVisit: string | null
  firstAt: string
}

export interface BookingClientStats {
  total: number
  fresh: number
  upcoming: number
  away: number
}

type RawRow = {
  type: BookingClientType
  id: string
  name: string
  phone: string | null
  email: string | null
  visits: number
  missed: number
  last_visit: Date | null
  next_visit: Date | null
  first_at: Date
  first_source: string | null
  /** Meetings of theirs this person may see; none — added by hand and not booked yet. */
  meetings: number
  /** Every card this row is read from, itself included: «contact:…», «lead:…». */
  members: string[]
}

/**
 * A moment as the base keeps one: UTC wall time without a zone. A raw query hands a Date over with its
 * zone, and Postgres would otherwise move it into the server's own zone before comparing.
 */
const utc = (moment: Date) => Prisma.sql`(${moment}::timestamptz AT TIME ZONE 'UTC')`

/**
 * The clients this person may see, one row each, as a CTE named `people`. A meeting linked to both a
 * contact and a lead belongs to the contact; leads with one number are one person (see the header).
 */
function peopleSql(access: BookingAccess, now: Date): Prisma.Sql {
  const org = access.orgId
  const hosts = access.hostIds
  const hostFilter = hosts === null
    ? Prisma.empty
    : hosts.length ? Prisma.sql`AND bk."hostUserId" IN (${Prisma.join(hosts)})` : Prisma.sql`AND false`
  const done = Prisma.sql`(bk.status = 'completed' OR (bk.status = 'confirmed' AND bk."startsAt" < ${utc(now)}))`
  return Prisma.sql`
    b AS (
      SELECT CASE WHEN bk."contactId" IS NOT NULL THEN 'contact' ELSE 'lead' END AS type,
             COALESCE(bk."contactId", bk."leadId") AS id,
             (count(*) FILTER (WHERE ${done}))::int AS visits,
             (count(*) FILTER (WHERE bk.status IN ('cancelled', 'no_show')))::int AS missed,
             max(bk."startsAt") FILTER (WHERE ${done}) AS last_visit,
             min(bk."startsAt") FILTER (WHERE bk.status = 'confirmed' AND bk."startsAt" >= ${utc(now)}) AS next_visit,
             min(bk."createdAt") AS first_at,
             (array_agg(bk.source ORDER BY bk."createdAt", bk.id))[1] AS first_source,
             count(*)::int AS meetings
        FROM bookings bk
       WHERE bk."organizationId" = ${org}
         AND (bk."contactId" IS NOT NULL OR bk."leadId" IS NOT NULL)
         ${hostFilter}
       GROUP BY 1, 2
    ),
    cards AS (
      SELECT b.type, b.id, c."fullName" AS name, c.phone, c.email,
             b.visits, b.missed, b.last_visit, b.next_visit, b.first_at, b.first_source, b.meetings
        FROM b JOIN contacts c ON c.id = b.id AND c."organizationId" = ${org}
       WHERE b.type = 'contact'
      UNION ALL
      SELECT b.type, b.id, l."contactName", l.phone, l.email,
             b.visits, b.missed, b.last_visit, b.next_visit, b.first_at, b.first_source, b.meetings
        FROM b JOIN leads l ON l.id = b.id AND l."organizationId" = ${org}
       WHERE b.type = 'lead'
      UNION ALL
      SELECT 'contact', c.id, c."fullName", c.phone, c.email,
             0, 0, NULL, NULL, c."createdAt", NULL, 0
        FROM contacts c
       WHERE c."organizationId" = ${org} AND c.source = ${BOOKING_CLIENT_SOURCE} AND c."isActive" = true
         AND NOT EXISTS (SELECT 1 FROM bookings x WHERE x."organizationId" = ${org} AND x."contactId" = c.id)
    ),
    numbered AS (SELECT cards.*, ${phoneKeySql(Prisma.sql`cards.phone`)} AS num FROM cards),
    grouped AS (
      SELECT n.*,
             CASE WHEN n.type = 'contact' OR n.num IS NULL THEN n.type ELSE first_value(n.type) OVER same END AS head_type,
             CASE WHEN n.type = 'contact' OR n.num IS NULL THEN n.id ELSE first_value(n.id) OVER same END AS head_id
        FROM numbered n
      WINDOW same AS (PARTITION BY n.num ORDER BY (n.type = 'contact') DESC, n.first_at, n.id)
    ),
    people AS (
      SELECT g.head_type AS type, g.head_id AS id,
             max(g.name) FILTER (WHERE g.type = g.head_type AND g.id = g.head_id) AS name,
             max(g.phone) FILTER (WHERE g.type = g.head_type AND g.id = g.head_id) AS phone,
             max(g.email) FILTER (WHERE g.type = g.head_type AND g.id = g.head_id) AS email,
             string_agg(g.name, chr(10)) AS names,
             string_agg(g.email, chr(10)) AS emails,
             sum(g.visits)::int AS visits, sum(g.missed)::int AS missed,
             max(g.last_visit) AS last_visit, min(g.next_visit) AS next_visit, min(g.first_at) AS first_at,
             (array_agg(g.first_source ORDER BY g.first_at, g.id))[1] AS first_source,
             sum(g.meetings)::int AS meetings,
             array_agg(g.type || ':' || g.id) AS members
        FROM grouped g
       GROUP BY g.head_type, g.head_id
    )`
}

function filterSql(options: { query?: string; filter?: BookingClientFilter; sight: ClientSight; now: Date }): Prisma.Sql {
  const parts: Prisma.Sql[] = []
  const query = (options.query ?? "").trim().slice(0, MAX_QUERY_CHARS)
  if (query) {
    const like = `%${query.replace(/[\\%_]/g, (char) => `\\${char}`)}%`
    const { contact, lead } = options.sight
    const by = [Prisma.sql`names ILIKE ${like}`]
    if (contact.email && lead.email) by.push(Prisma.sql`emails ILIKE ${like}`)
    const needle = contact.phone && lead.phone ? phoneNeedle(query) : ""
    if (needle) by.push(Prisma.sql`regexp_replace(coalesce(phone, ''), '[^0-9]', '', 'g') LIKE ${`%${needle}%`}`)
    parts.push(Prisma.sql`(${Prisma.join(by, " OR ")})`)
  }
  if (options.filter === "upcoming") parts.push(Prisma.sql`next_visit IS NOT NULL`)
  if (options.filter === "away") parts.push(Prisma.sql`next_visit IS NULL AND last_visit < ${utc(new Date(options.now.getTime() - AWAY_DAYS * DAY_MS))}`)
  return parts.length ? Prisma.sql`WHERE ${Prisma.join(parts, " AND ")}` : Prisma.empty
}

function rowOf(row: RawRow, sight: ClientSight): BookingClientRow {
  const seen = sight[row.type]
  return {
    type: row.type,
    id: row.id,
    name: row.name,
    phone: seen.phone ? row.phone : null,
    email: seen.email ? row.email : null,
    origin: originOf(row.first_source),
    visits: Number(row.visits),
    missed: Number(row.missed),
    lastVisit: row.last_visit ? row.last_visit.toISOString() : null,
    nextVisit: row.next_visit ? row.next_visit.toISOString() : null,
    firstAt: row.first_at.toISOString(),
  }
}

export async function listBookingClients(access: BookingAccess, options: {
  query?: string
  filter?: BookingClientFilter
  offset?: number
  limit?: number
  sight: ClientSight
  now?: Date
}): Promise<{ items: BookingClientRow[]; matching: number; stats: BookingClientStats; nextOffset: number | null }> {
  const now = options.now ?? new Date()
  const limit = Math.min(Math.max(options.limit ?? CLIENT_PAGE_SIZE, 1), 100)
  const offset = Math.max(options.offset ?? 0, 0)
  const people = peopleSql(access, now)
  const where = filterSql({ ...options, now })
  const [rows, [matching], [stats]] = await Promise.all([
    prisma.$queryRaw<RawRow[]>`WITH ${people}
      SELECT * FROM people ${where}
       ORDER BY COALESCE(last_visit, first_at) DESC, name, id
       LIMIT ${limit + 1} OFFSET ${offset}`,
    prisma.$queryRaw<Array<{ count: number }>>`WITH ${people} SELECT count(*)::int AS count FROM people ${where}`,
    prisma.$queryRaw<BookingClientStats[]>`WITH ${people}
      SELECT count(*)::int AS total,
             (count(*) FILTER (WHERE first_at >= ${utc(new Date(now.getTime() - NEW_CLIENT_DAYS * DAY_MS))}))::int AS fresh,
             (count(*) FILTER (WHERE next_visit IS NOT NULL))::int AS upcoming,
             (count(*) FILTER (WHERE next_visit IS NULL AND last_visit < ${utc(new Date(now.getTime() - AWAY_DAYS * DAY_MS))}))::int AS away
        FROM people`,
  ])
  return {
    items: rows.slice(0, limit).map((row: RawRow) => rowOf(row, options.sight)),
    matching: Number(matching?.count ?? 0),
    stats: { total: Number(stats.total), fresh: Number(stats.fresh), upcoming: Number(stats.upcoming), away: Number(stats.away) },
    nextOffset: rows.length > limit ? offset + limit : null,
  }
}

/** One client as the list has them, found by any of their cards, or null when this person may not see them. */
async function visibleClient(access: BookingAccess, type: BookingClientType, id: string, now: Date): Promise<RawRow | null> {
  const [row] = await prisma.$queryRaw<RawRow[]>`WITH ${peopleSql(access, now)}
    SELECT * FROM people WHERE ${`${type}:${id}`} = ANY(members) LIMIT 1`
  return row ?? null
}

/** The cards of one row. */
function cardsOf(row: RawRow): Array<{ type: BookingClientType; id: string }> {
  return row.members.map((member) => {
    const at = member.indexOf(":")
    return { type: member.slice(0, at) as BookingClientType, id: member.slice(at + 1) }
  })
}

/** The meetings of one row, whichever of its cards each is filed on. */
function meetingsOf(row: RawRow): Prisma.BookingWhereInput {
  const of = (type: BookingClientType) => cardsOf(row).filter((card) => card.type === type).map((card) => card.id)
  return { OR: [{ contactId: { in: of("contact") } }, { contactId: null, leadId: { in: of("lead") } }] }
}

/** Whether this person may change this client: the right to the card, and a meeting of theirs (or none at all). */
async function mayEdit(access: BookingAccess, row: RawRow, permits: ClientPermits): Promise<boolean> {
  if (!permits(row.type === "contact" ? "contacts" : "leads", "write")) return false
  if (access.writableHostIds === null || !Number(row.meetings)) return true
  return (await prisma.booking.count({ where: { AND: [bookingScope(access, true), meetingsOf(row)] } })) > 0
}

export type BookingClientVisitState = "done" | "upcoming" | "cancelled" | "no_show"

export interface BookingClientCard extends BookingClientRow {
  note: string | null
  canEdit: boolean
  /** A meeting may be filed on this card by this person; without it the number finds the card by itself. */
  canLink: boolean
  /** `bookedAs` — the name given for that visit when it is not the card's: a mother books for her child. */
  visitsList: Array<{ id: string; startsAt: string; state: BookingClientVisitState; title: string; hostName: string | null; bookedAs: string | null }>
}

function visitState(status: string, startsAt: Date, now: Date): BookingClientVisitState {
  if (status === "cancelled") return "cancelled"
  if (status === "no_show") return "no_show"
  if (status === "completed" || startsAt < now) return "done"
  return "upcoming"
}

/**
 * The client's one note («аллергия, любимый мастер»). A contact has no field for it, so it is a note
 * of the contact's own timeline, marked as this one: «Изменить» rewrites it and an emptied field
 * removes it, while the notes colleagues leave in the CRM are theirs and are never touched from here.
 */
const CLIENT_NOTE = "booking_client"
const clientNoteWhere = (organizationId: string, contactId: string) => ({ organizationId, contactId, type: "note", relatedType: CLIENT_NOTE })

async function writeClientNote(tx: Prisma.TransactionClient, organizationId: string, contactId: string, note: string | null, userId: string | null): Promise<void> {
  if (!note) {
    await tx.activity.deleteMany({ where: clientNoteWhere(organizationId, contactId) })
    return
  }
  const changed = await tx.activity.updateMany({ where: clientNoteWhere(organizationId, contactId), data: { description: note } })
  if (changed.count === 0) await tx.activity.create({ data: { ...clientNoteWhere(organizationId, contactId), relatedId: contactId, description: note, createdBy: userId } })
}

const sameName = (a: string, b: string) => a.trim().toLocaleLowerCase() === b.trim().toLocaleLowerCase()

export async function bookingClientCard(access: BookingAccess, input: {
  type: BookingClientType
  id: string
  sight: ClientSight
  permits: ClientPermits
  now?: Date
}): Promise<BookingClientCard | null> {
  const now = input.now ?? new Date()
  const row = await visibleClient(access, input.type, input.id, now)
  if (!row) return null
  const [bookings, note, canEdit] = await Promise.all([
    prisma.booking.findMany({
      where: { AND: [bookingScope(access), meetingsOf(row)] },
      orderBy: [{ startsAt: "desc" }, { id: "desc" }],
      take: 50,
      select: { id: true, name: true, startsAt: true, status: true, snapshot: true, bookingPage: { select: { title: true } }, hostUser: { select: { name: true } } },
    }),
    row.type === "contact"
      ? prisma.activity.findFirst({ where: clientNoteWhere(access.orgId, row.id), orderBy: { createdAt: "desc" }, select: { description: true } }).then((found: { description: string | null } | null) => found?.description ?? null)
      : !input.permits("leads", "read") ? Promise.resolve(null)
        : prisma.lead.findFirst({ where: { organizationId: access.orgId, id: row.id }, select: { notes: true } }).then((found: { notes: string | null } | null) => found?.notes ?? null),
    mayEdit(access, row, input.permits),
  ])
  return {
    ...rowOf(row, input.sight),
    note,
    canEdit,
    canLink: input.permits(row.type === "contact" ? "contacts" : "leads", "read"),
    visitsList: (bookings as Array<{ id: string; name: string; startsAt: Date; status: string; snapshot: unknown; bookingPage: { title: string }; hostUser: { name: string } | null }>).map((booking) => {
      const snapshot = booking.snapshot as { title?: unknown } | null
      return {
        id: booking.id,
        startsAt: booking.startsAt.toISOString(),
        state: visitState(booking.status, booking.startsAt, now),
        title: typeof snapshot?.title === "string" ? snapshot.title : booking.bookingPage.title,
        hostName: booking.hostUser?.name ?? null,
        bookedAs: sameName(booking.name, row.name) ? null : booking.name,
      }
    }),
  }
}

export interface BookingClientInput {
  name?: string
  phone?: string | null
  email?: string | null
  note?: string | null
}

export type BookingClientWriteResult =
  | { ok: true; client: BookingClientRef }
  /** `visible` — whether the card opens for this person; a CRM contact who never booked is on no list yet. */
  | { ok: false; code: "CLIENT_EXISTS"; existing: BookingClientRef | null; visible: boolean }
  | { ok: false; code: "CONTACT_LIMIT" | "NOT_FOUND" | "FORBIDDEN" | "INVALID"; message?: string }

type Attempt = { ok: true; client: BookingClientRef } | { ok: false; taken: BookingClientRef } | Exclude<BookingClientWriteResult, { ok: true } | { code: "CLIENT_EXISTS" }>

/** Somebody already holds the number. Who, is said only to a person who may see numbers. */
async function settle(access: BookingAccess, sight: ClientSight, attempt: Attempt, effects: CrmCommandPostCommitEffect[]): Promise<BookingClientWriteResult> {
  if (attempt.ok) {
    void dispatchCollectedCommandEffects(effects)
    return attempt
  }
  if (!("taken" in attempt)) return attempt
  if (!sight[attempt.taken.type].phone) return { ok: false, code: "CLIENT_EXISTS", existing: null, visible: false }
  const visible = Boolean(await visibleClient(access, attempt.taken.type, attempt.taken.id, new Date()))
  return { ok: false, code: "CLIENT_EXISTS", existing: attempt.taken, visible }
}

const clean = (value: string | null | undefined) => value?.trim() || null

/**
 * «Новый клиент»: a contact made by the same command as the contact form (plan limit, field
 * permissions, effects after the commit), unless somebody already holds the number — then the screen
 * offers that card instead of a second one.
 */
export async function createBookingClient(access: BookingAccess, actor: CrmCommandActorContext, sight: ClientSight, input: BookingClientInput): Promise<BookingClientWriteResult> {
  const organizationId = access.orgId
  const name = clean(input.name)
  if (!name) return { ok: false, code: "INVALID", message: "name" }
  const phone = clean(input.phone), email = clean(input.email), note = clean(input.note)?.slice(0, MAX_NOTE) ?? null
  const effects: CrmCommandPostCommitEffect[] = []
  const attempt = await prisma.$transaction(async (tx: Prisma.TransactionClient): Promise<Attempt> => {
    if (phone) {
      await lockClientNumber(tx, organizationId, phone)
      const existing = await findClientByPhone(tx, organizationId, phone)
      if (existing) return { ok: false, taken: existing }
    }
    try {
      const { entity } = await createContactCommand(actor, {
        fullName: name.slice(0, 200),
        ...(phone ? { phone: bookingClientPhone(phone)! } : {}),
        ...(email ? { email } : {}),
        source: BOOKING_CLIENT_SOURCE,
      }, { transaction: tx, postCommitEffects: effects })
      if (note) await writeClientNote(tx, organizationId, entity.id, note, actor.userId)
      return { ok: true, client: { type: "contact", id: entity.id, name: entity.fullName } }
    } catch (error) {
      if (error instanceof CrmCommandError && error.status === 403) return { ok: false, code: "CONTACT_LIMIT" }
      if (error instanceof CrmCommandError && error.status === 400) return { ok: false, code: "INVALID", message: error.message }
      throw error
    }
  })
  return settle(access, sight, attempt, effects)
}

/** «Изменить»: name, number, e-mail and the note, by the card's own command. */
export async function updateBookingClient(access: BookingAccess, actor: CrmCommandActorContext, sight: ClientSight, input: BookingClientInput & {
  type: BookingClientType
  id: string
  permits: ClientPermits
}): Promise<BookingClientWriteResult> {
  const organizationId = access.orgId
  const row = await visibleClient(access, input.type, input.id, new Date())
  if (!row) return { ok: false, code: "NOT_FOUND" }
  if (!(await mayEdit(access, row, input.permits))) return { ok: false, code: "FORBIDDEN" }
  const name = input.name === undefined ? undefined : clean(input.name)
  if (name === null) return { ok: false, code: "INVALID", message: "name" }
  const phone = input.phone === undefined ? undefined : clean(input.phone)
  const email = input.email === undefined ? undefined : clean(input.email)
  const note = input.note === undefined ? undefined : clean(input.note)?.slice(0, MAX_NOTE) ?? null
  const effects: CrmCommandPostCommitEffect[] = []
  const attempt = await prisma.$transaction(async (tx: Prisma.TransactionClient): Promise<Attempt> => {
    if (phone) {
      await lockClientNumber(tx, organizationId, phone)
      const existing = await findClientByPhone(tx, organizationId, phone, cardsOf(row))
      if (existing) return { ok: false, taken: existing }
      // Their older leads follow the new number, or the person would fall apart into two rows.
      const older = cardsOf(row).filter((card) => card.type === "lead" && card.id !== row.id).map((card) => card.id)
      if (older.length && input.permits("leads", "write")) await tx.lead.updateMany({ where: { organizationId, id: { in: older } }, data: { phone } })
    }
    try {
      if (row.type === "contact") {
        const changes = {
          ...(name !== undefined ? { fullName: name.slice(0, 200) } : {}),
          ...(phone !== undefined ? { phone: phone ? bookingClientPhone(phone) : null } : {}),
          ...(email !== undefined ? { email } : {}),
        }
        const { entity } = Object.keys(changes).length
          ? await updateContactCommand(actor, row.id, changes, { transaction: tx, postCommitEffects: effects })
          : { entity: { id: row.id, fullName: row.name } }
        if (note !== undefined) await writeClientNote(tx, organizationId, row.id, note, actor.userId)
        return { ok: true, client: { type: "contact", id: entity.id, name: entity.fullName } }
      }
      const { entity } = await updateLeadCommand(actor, row.id, {
        ...(name !== undefined ? { contactName: name.slice(0, 255) } : {}),
        ...(phone !== undefined ? { phone } : {}),
        ...(email !== undefined ? { email } : {}),
        ...(note !== undefined ? { notes: note } : {}),
      }, { transaction: tx, postCommitEffects: effects })
      return { ok: true, client: { type: "lead", id: entity.id, name: entity.contactName } }
    } catch (error) {
      if (error instanceof CrmCommandError && error.status === 403) return { ok: false, code: "FORBIDDEN", message: error.message }
      if (error instanceof CrmCommandError && error.status === 400) return { ok: false, code: "INVALID", message: error.message }
      if (error instanceof CrmCommandError && error.status === 404) return { ok: false, code: "NOT_FOUND" }
      throw error
    }
  })
  return settle(access, sight, attempt, effects)
}
