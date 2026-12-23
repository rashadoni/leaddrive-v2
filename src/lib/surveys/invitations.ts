import crypto from "node:crypto"
import type { Prisma } from "@prisma/client"
import type { Locale } from "@/i18n/routing"
import { prisma } from "@/lib/prisma"
import { emailKey } from "@/lib/campaigns/audience"
import { phoneKey } from "@/lib/inbox/contact-link"

/**
 * An invitation to a survey: who was asked, when and by which event.
 *
 * Its signed number is the link (`/s/<slug>?i=<token>`), so the answer knows its client and ticket, and no
 * address travels in it. Until 2026-12-23 the link carried the e-mail itself, an answer was tied to nobody,
 * and a client who had not answered was asked again by every event and every press.
 */

/** The same survey asks the same person once in this many days. */
export const REPEAT_DAYS = 90

export type InvitationReason = "manual" | "ticket" | "deal" | "lead" | "invoice"
export type InvitationChannel = "email" | "sms" | "whatsapp" | "web_chat"

export type Addressee = { contactId?: string | null; email?: string | null; phone?: string | null }

function signature(id: string): string {
  const secret = process.env.NEXTAUTH_SECRET
  if (!secret) throw new Error("NEXTAUTH_SECRET is not set: a survey link cannot be signed")
  return crypto.createHmac("sha256", secret).update(`survey-invitation:${id}`).digest("base64url").slice(0, 22)
}

export function invitationToken(id: string): string {
  return `${id}.${signature(id)}`
}

/** The invitation's id, or null for a token we did not sign. */
export function readInvitationToken(token: string | null | undefined): string | null {
  const [id, given, extra] = (token ?? "").split(".")
  if (!id || !given || extra !== undefined || id.length > 64) return null
  let expected: string
  try {
    expected = signature(id)
  } catch {
    return null
  }
  const a = Buffer.from(given)
  const b = Buffer.from(expected)
  return a.length === b.length && crypto.timingSafeEqual(a, b) ? id : null
}

export function surveyLink(input: { appUrl: string; slug: string; invitationId?: string | null; locale?: Locale | null }): string {
  const query = new URLSearchParams()
  if (input.invitationId) query.set("i", invitationToken(input.invitationId))
  if (input.locale) query.set("lang", input.locale)
  const text = query.toString()
  return `${input.appUrl.replace(/\/$/, "")}/s/${input.slug}${text ? `?${text}` : ""}`
}

/** Every name one person goes by: their card, their e-mail in any case, their number however it is written. */
export function addresseeKeys(person: Addressee): string[] {
  const keys: string[] = []
  if (person.contactId) keys.push(`c:${person.contactId}`)
  const email = emailKey(person.email)
  if (email) keys.push(`e:${email}`)
  const phone = phoneKey(person.phone)
  if (phone) keys.push(`p:${phone}`)
  return keys
}

type Db = Pick<Prisma.TransactionClient, "surveyInvitation" | "surveyResponse">

/** Who this survey has asked, and who has answered it, since the given day. */
export async function askedSince(db: Db, surveyId: string, since: Date): Promise<{ asked: Set<string>; answered: Set<string> }> {
  const select = { contactId: true, email: true, phone: true } as const
  const [invited, responses] = await Promise.all([
    db.surveyInvitation.findMany({ where: { surveyId, createdAt: { gte: since }, status: { in: ["sending", "sent"] } }, select }),
    db.surveyResponse.findMany({ where: { surveyId, completedAt: { gte: since } }, select }),
  ])
  return { asked: new Set((invited as Addressee[]).flatMap(addresseeKeys)), answered: new Set((responses as Addressee[]).flatMap(addresseeKeys)) }
}

export function repeatSince(now: Date = new Date()): Date {
  return new Date(now.getTime() - REPEAT_DAYS * 24 * 60 * 60 * 1000)
}

export type Claimed<T extends Addressee> = T & { invitationId: string }

/**
 * Takes the people this survey may ask now and writes their invitations — under a lock on the survey, so two
 * presses and two events at once never take the same person twice. The caller then sends and settles each one.
 *
 * `repeat: "answered"` — for addresses somebody typed by hand: only those who have answered are left alone.
 */
export async function claimInvitations<T extends Addressee>(input: {
  orgId: string
  surveyId: string
  people: readonly T[]
  reason: InvitationReason
  channel: InvitationChannel
  ticketId?: string | null
  batchId?: string | null
  limit?: number
  repeat?: "asked" | "answered"
  now?: Date
}): Promise<{ claimed: Claimed<T>[]; asked: number; answered: number; remaining: number }> {
  const now = input.now ?? new Date()
  return prisma.$transaction(async (tx: Prisma.TransactionClient) => {
    await tx.$queryRaw`SELECT "id" FROM "surveys" WHERE "id" = ${input.surveyId} AND "organizationId" = ${input.orgId} FOR UPDATE`
    const { asked, answered } = await askedSince(tx, input.surveyId, repeatSince(now))
    // Whoever this press has already taken, whatever became of their letter: a part sent again is not a new press.
    const inBatch = new Set(input.batchId
      ? ((await tx.surveyInvitation.findMany({ where: { surveyId: input.surveyId, batchId: input.batchId }, select: { contactId: true, email: true, phone: true } })) as Addressee[]).flatMap(addresseeKeys)
      : [])
    const result = { claimed: [] as Claimed<T>[], asked: 0, answered: 0, remaining: 0 }
    for (const person of input.people) {
      const keys = addresseeKeys(person)
      if (keys.length === 0) continue
      if (keys.some((key) => inBatch.has(key))) continue
      if (keys.some((key) => answered.has(key))) { result.answered += 1; continue }
      if (input.repeat !== "answered" && keys.some((key) => asked.has(key))) { result.asked += 1; continue }
      if (input.limit !== undefined && result.claimed.length >= input.limit) { result.remaining += 1; continue }
      const row = await tx.surveyInvitation.create({
        data: {
          organizationId: input.orgId, surveyId: input.surveyId, contactId: person.contactId ?? null, ticketId: input.ticketId ?? null,
          email: person.email?.trim() || null, phone: person.phone?.trim() || null,
          reason: input.reason, batchId: input.batchId ?? null, channel: input.channel, createdAt: now,
        },
        select: { id: true },
      })
      for (const key of keys) { asked.add(key); inBatch.add(key) }
      result.claimed.push({ ...person, invitationId: row.id })
    }
    return result
  }, { timeout: 30_000 })
}

/**
 * The invitation of a closed ticket: each ticket asks once, whether or not the client was asked about another
 * one. Null — this ticket has already asked.
 */
export async function claimTicketInvitation(input: {
  orgId: string
  surveyId: string
  ticketId: string
  person: Addressee
  channel: InvitationChannel
}): Promise<string | null> {
  return prisma.$transaction(async (tx: Prisma.TransactionClient) => {
    await tx.$queryRaw`SELECT "id" FROM "surveys" WHERE "id" = ${input.surveyId} AND "organizationId" = ${input.orgId} FOR UPDATE`
    const [asked, answered] = await Promise.all([
      tx.surveyInvitation.findFirst({ where: { surveyId: input.surveyId, ticketId: input.ticketId, status: { in: ["sending", "sent"] } }, select: { id: true } }),
      tx.surveyResponse.findFirst({ where: { surveyId: input.surveyId, ticketId: input.ticketId }, select: { id: true } }),
    ])
    if (asked || answered) return null
    const row = await tx.surveyInvitation.create({
      data: {
        organizationId: input.orgId, surveyId: input.surveyId, ticketId: input.ticketId, contactId: input.person.contactId ?? null,
        email: input.person.email?.trim() || null, phone: input.person.phone?.trim() || null, reason: "ticket", channel: input.channel,
      },
      select: { id: true },
    })
    return row.id
  })
}

/** What became of the invitation. The survey's «sent» grows once per invitation, however many channels carried it. */
export async function settleInvitation(input: { orgId: string; surveyId: string; invitationId: string; sent: boolean; channel?: InvitationChannel }): Promise<void> {
  if (!input.sent) {
    await prisma.surveyInvitation.updateMany({ where: { id: input.invitationId, status: "sending" }, data: { status: "failed" } })
    return
  }
  const first = await prisma.surveyInvitation.updateMany({
    where: { id: input.invitationId, status: { not: "sent" } },
    data: { status: "sent", sentAt: new Date(), ...(input.channel ? { channel: input.channel } : {}) },
  })
  if (first.count > 0) await prisma.survey.updateMany({ where: { id: input.surveyId, organizationId: input.orgId }, data: { totalSent: { increment: 1 } } })
}
