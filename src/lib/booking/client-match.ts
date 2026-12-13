/**
 * Who a booking is for, found by the number the client gave.
 *
 * Owner, 2026-12-13: «из этого модуля также нужно, чтоб можно было создавать контактов — и вручную, и
 * когда кто-то через форму или через WhatsApp подключается»; asked whether a new person from a booking
 * should be a contact instead of a lead — «Да, контактом». Until then every meeting booked by the link
 * or through WhatsApp filed one more lead for its client, matched against nothing: the same person
 * five visits deep was five leads, and the WhatsApp webhook had already made a contact of them too.
 *
 * One person, one card:
 *  - a contact of this organization already holds the number → the meeting is that contact's;
 *  - else a lead holds it (one filed before this rule, or by a call) → that lead's;
 *  - else the client is new and becomes a contact, written the way the contact base writes a phone
 *    («+994501234567») so the WhatsApp webhook and the next booking find the same card.
 *
 * Numbers are compared by what they mean, not by how they were typed: the database narrows by the
 * last nine digits (the subscriber part in Azerbaijan; «050 …» and «+994 50 …» meet there), and each
 * candidate is then checked against the full number, because nine digits also end other countries'
 * numbers.
 *
 * The number is held by the same advisory lock the AI call follow-up takes for it
 * (lib/voice-agent/inbound-call-follow-up.ts), so a call and a booking from one new number cannot
 * each see «nobody has this number» and each write a card.
 */
import { createHash } from "node:crypto"
import { Prisma } from "@prisma/client"
import { phoneKey } from "@/lib/inbox/contact-link"
import { threeCxPhoneVariants } from "@/lib/voip/threecx-crm"

export type BookingClientType = "contact" | "lead"
export interface BookingClientRef {
  type: BookingClientType
  id: string
  name: string
}

/** Contacts made from Meetings (a new client of a booking, or one added by hand) carry this source. */
export const BOOKING_CLIENT_SOURCE = "booking"

/**
 * The id of a record a booking's follow-up writes for it («booking_contact», «booking_lead»,
 * «booking_task»): derived from the booking, so a retried follow-up finds its own row instead of
 * writing a second one.
 */
export function bookingRecordId(prefix: string, organizationId: string, bookingId: string): string {
  return `${prefix}_${createHash("sha256").update(`${organizationId}:${bookingId}`).digest("hex").slice(0, 32)}`
}

type Db = Pick<Prisma.TransactionClient, "$queryRaw" | "$executeRaw" | "contact" | "lead">

/** A phone as the contact base stores it: «+» and digits, country code included. */
export function bookingClientPhone(value: string | null | undefined): string | null {
  const written = value?.trim()
  if (!written) return null
  const key = phoneKey(written)
  return key ? `+${key}` : written
}

/**
 * A name that is only the number: what the WhatsApp webhook writes for a sender without a profile
 * name («WhatsApp +994501234567»). The name given while booking replaces it; a real name — a profile
 * name included — is left as it is, because a manager may have written it.
 */
export function isNumberForName(name: string): boolean {
  return /^(?:whatsapp\s*)?\+?[\d\s().-]{7,}$/i.test(name.trim())
}

/** Whether a stored number is the number the client gave. */
function samePhone(stored: string | null | undefined, written: string, key: string | null): boolean {
  if (!stored) return false
  if (stored.trim() === written) return true
  return key !== null && phoneKey(stored) === key
}

/**
 * Holds the number until the caller's transaction ends. Same key as the AI call follow-up: a call
 * and a booking from one new number are one person.
 */
export async function lockClientNumber(tx: Pick<Prisma.TransactionClient, "$executeRaw">, organizationId: string, phone: string): Promise<void> {
  const number = threeCxPhoneVariants(phone).canonicalE164 ?? phone.trim()
  if (!number) return
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`ai-call-lead:${organizationId}:${number}`}, 0))`
}

/**
 * `phoneKey` said in SQL: one spelling per number for a whole column, so cards of one person meet in a
 * query. The two are compared number by number in booking-client-link-postgres.test.ts.
 */
export function phoneKeySql(column: Prisma.Sql): Prisma.Sql {
  return Prisma.sql`(SELECT CASE
      WHEN left(n.local, 2) IN ('10', '50', '51', '55', '60', '70', '77', '99')
       AND substr(n.local, 3) !~ '^0000' AND substr(n.local, 3) !~ '^([0-9])\\1{5,}$' THEN '994' || n.local
      WHEN length(n.digits) BETWEEN 10 AND 15 AND n.digits !~ '^([0-9])\\1+$' THEN n.digits
    END
    FROM (SELECT d.digits, CASE
        WHEN length(d.digits) = 12 AND d.digits LIKE '994%' THEN substr(d.digits, 4)
        WHEN length(d.digits) = 10 AND d.digits LIKE '0%' THEN substr(d.digits, 2)
        WHEN length(d.digits) = 9 THEN d.digits
      END AS local
      FROM (SELECT regexp_replace(coalesce(${column}, ''), '[^0-9]', '', 'g') AS digits) d) n)`
}

/**
 * The card that already holds this number: an active contact first (the one touched last), then a
 * lead not yet turned into a contact. `except` leaves cards out — those of the client being edited.
 */
export async function findClientByPhone(
  db: Db,
  organizationId: string,
  phone: string | null | undefined,
  except: ReadonlyArray<{ type: BookingClientType; id: string }> = [],
): Promise<BookingClientRef | null> {
  const written = phone?.trim()
  if (!written) return null
  const key = phoneKey(written)
  const tail = key ? key.slice(-9) : null
  const left = (type: BookingClientType, id: string) => except.some((card) => card.type === type && card.id === id)

  const contactIds = await db.$queryRaw<Array<{ id: string }>>`
    SELECT c.id FROM contacts c
     WHERE c."organizationId" = ${organizationId} AND c."isActive" = true
       AND (
         c.phone = ${written}
         OR (${tail}::text IS NOT NULL AND (
           right(regexp_replace(coalesce(c.phone, ''), '[^0-9]', '', 'g'), 9) = ${tail}::text
           OR EXISTS (SELECT 1 FROM unnest(c.phones) AS p(spelling)
                       WHERE right(regexp_replace(p.spelling, '[^0-9]', '', 'g'), 9) = ${tail}::text)
         ))
       )
     ORDER BY c."updatedAt" DESC
     LIMIT 20`
  if (contactIds.length) {
    const contacts = await db.contact.findMany({
      where: { organizationId, id: { in: contactIds.map((row) => row.id) } },
      select: { id: true, fullName: true, phone: true, phones: true },
      orderBy: { updatedAt: "desc" },
    })
    const found = contacts.find((row) => !left("contact", row.id)
      && [row.phone, ...(row.phones ?? [])].some((stored) => samePhone(stored, written, key)))
    if (found) return { type: "contact", id: found.id, name: found.fullName }
  }

  const leadIds = await db.$queryRaw<Array<{ id: string }>>`
    SELECT l.id FROM leads l
     WHERE l."organizationId" = ${organizationId} AND l.status <> 'converted'
       AND (
         l.phone = ${written} OR l."phoneWhatsApp" = ${written}
         OR (${tail}::text IS NOT NULL AND (
           right(regexp_replace(coalesce(l.phone, ''), '[^0-9]', '', 'g'), 9) = ${tail}::text
           OR right(regexp_replace(coalesce(l."phoneWhatsApp", ''), '[^0-9]', '', 'g'), 9) = ${tail}::text
         ))
       )
     ORDER BY l."updatedAt" DESC
     LIMIT 20`
  if (!leadIds.length) return null
  const leads = await db.lead.findMany({
    where: { organizationId, id: { in: leadIds.map((row) => row.id) } },
    select: { id: true, contactName: true, phone: true, phoneWhatsApp: true },
    orderBy: { updatedAt: "desc" },
  })
  const lead = leads.find((row) => !left("lead", row.id)
    && [row.phone, row.phoneWhatsApp].some((stored) => samePhone(stored, written, key)))
  return lead ? { type: "lead", id: lead.id, name: lead.contactName } : null
}
