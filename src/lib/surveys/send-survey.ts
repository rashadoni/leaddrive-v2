import { prisma } from "@/lib/prisma"
import { SEGMENT_MISSING, channelNotRefused, emailKey, oncePerAddress, segmentContactWhere, smsStoppedPhones, type AudienceRefusal } from "@/lib/campaigns/audience"
import { emailSenderStatus, MAIL_NOT_CONNECTED } from "@/lib/email-sender"
import { phoneKey } from "@/lib/inbox/contact-link"
import { sendSurveyInvite } from "@/lib/survey-triggers"
import { addresseeKeys, askedSince, claimInvitations, repeatSince, settleInvitation, type Addressee } from "./invitations"

/**
 * «Отправить приглашения» of a survey: to a segment, to everybody, or to typed addresses.
 *
 * It is a mailing, so it obeys what campaigns obey: the segment page's own people, nobody who refused the
 * channel, one letter per address, only from the company's own mail. And it asks nobody it has asked, or who
 * has answered, in the last 90 days. Until 2026-12-23 the chosen segment was accepted and ignored.
 */

/** Letters of one request; the screen asks again while somebody is left. */
export const SURVEYS_PER_CALL = 25

export type SurveyAudienceInput = {
  channel: "email" | "sms"
  emails?: string[]
  phones?: string[]
  contactIds?: string[]
  segmentId?: string | null
  allActiveContacts?: boolean
}

type Person = Addressee & { name: string | null }
type ContactRow = { id: string; fullName: string | null; email: string | null; phone: string | null }

export type SurveyAudience = { typed: Person[]; listed: Person[]; refused: number }

/** Whom the request names. `refused` — people of the segment or the list who asked not to be written to this way. */
export async function surveyAudience(orgId: string, input: SurveyAudienceInput): Promise<SurveyAudience | { refusal: AudienceRefusal }> {
  const { channel } = input
  const select = { id: true, fullName: true, email: true, phone: true } as const
  const person = (row: ContactRow): Person => (channel === "email"
    ? { contactId: row.id, email: row.email, name: row.fullName }
    : { contactId: row.id, phone: row.phone, name: row.fullName })
  const address = (one: Person) => (channel === "email" ? emailKey(one.email) : phoneKey(one.phone))

  const typedAddresses = [...new Set((channel === "email" ? input.emails : input.phones) ?? [])]
  // A typed address of somebody in the contacts is that contact: the answer is theirs.
  const known: ContactRow[] = typedAddresses.length === 0 ? [] : channel === "email"
    ? await prisma.contact.findMany({ where: { organizationId: orgId, OR: typedAddresses.map((email) => ({ email: { equals: email, mode: "insensitive" } })) }, select })
    : await prisma.contact.findMany({ where: { organizationId: orgId, phone: { in: typedAddresses.flatMap((phone) => [phone, phoneKey(phone) ? `+${phoneKey(phone)}` : phone]) } }, select })
  const byAddress = new Map(known.map((row) => [address(person(row)), row]))
  const typed = oncePerAddress(typedAddresses.map((text): Person => {
    const one: Person = channel === "email" ? { email: text, name: null } : { phone: text, name: null }
    const contact = byAddress.get(address(one))
    return contact ? { ...one, contactId: contact.id, name: contact.fullName } : one
  }), address)

  const wheres: object[] = []
  if (input.segmentId) {
    const segment = await segmentContactWhere(orgId, input.segmentId)
    if (!segment) return { refusal: SEGMENT_MISSING }
    wheres.push(segment)
  }
  if (input.contactIds?.length) wheres.push({ id: { in: input.contactIds } })
  if (input.allActiveContacts) wheres.push({ isActive: true })
  if (wheres.length === 0) return { typed, listed: [], refused: 0 }

  const withAddress = { organizationId: orgId, AND: [{ OR: wheres }, channel === "email" ? { email: { not: null } } : { phone: { not: null } }] }
  const [rows, all, stopped] = await Promise.all([
    prisma.contact.findMany({ where: { ...withAddress, ...channelNotRefused(orgId, channel) }, select, orderBy: { id: "asc" } }) as Promise<ContactRow[]>,
    prisma.contact.count({ where: withAddress }),
    channel === "sms"
      ? smsStoppedPhones(orgId)
      : prisma.surveyUnsubscribe.findMany({ where: { organizationId: orgId, surveyId: null, email: { not: null } }, select: { email: true } })
          .then((list: Array<{ email: string | null }>) => new Set(list.flatMap((row) => emailKey(row.email) ?? []))),
  ])
  const people = rows.map(person)
  const willing = people.filter((one) => !stopped.has(address(one) ?? ""))
  return { typed, listed: oncePerAddress(willing, address), refused: all - rows.length + (people.length - willing.length) }
}

export type SurveySendResult = {
  /** Of this part. */
  sent: number
  failed: number
  refused: number
  /** Still to be asked: the screen sends the next part with the same `batchId`. */
  remaining: number
  /** Of the whole press: left alone from the start. */
  skipped: { refused: number; asked: number; answered: number }
}

/** What a press would do, without doing it: the window says it before the button is pressed. */
export async function previewSurvey(surveyId: string, audience: SurveyAudience): Promise<{ willAsk: number; asked: number; answered: number; refused: number }> {
  const { asked, answered } = await askedSince(prisma, surveyId, repeatSince())
  const result = { willAsk: 0, asked: 0, answered: 0, refused: audience.refused }
  const taken = new Set<string>()
  const count = (people: readonly Person[], repeat: "asked" | "answered") => {
    for (const one of people) {
      const keys = addresseeKeys(one)
      if (keys.length === 0 || keys.some((key) => taken.has(key))) continue
      keys.forEach((key) => taken.add(key))
      if (keys.some((key) => answered.has(key))) result.answered += 1
      else if (repeat === "asked" && keys.some((key) => asked.has(key))) result.asked += 1
      else result.willAsk += 1
    }
  }
  count(audience.typed, "answered")
  count(audience.listed, "asked")
  return result
}

/** One part of a press: takes up to `SURVEYS_PER_CALL` people, writes to each and says how many are left. */
export async function sendSurvey(input: {
  orgId: string
  surveyId: string
  channel: "email" | "sms"
  audience: SurveyAudience
  batchId: string
}): Promise<SurveySendResult | { refusal: typeof MAIL_NOT_CONNECTED }> {
  if (input.channel === "email" && !(await emailSenderStatus(input.orgId)).ready) return { refusal: MAIL_NOT_CONNECTED }

  const claim = { orgId: input.orgId, surveyId: input.surveyId, reason: "manual" as const, channel: input.channel, batchId: input.batchId }
  // An address typed by hand is asked again unless it has answered; a list is not asked twice in 90 days.
  const typed = await claimInvitations({ ...claim, people: input.audience.typed, limit: SURVEYS_PER_CALL, repeat: "answered" })
  const listed = await claimInvitations({ ...claim, people: input.audience.listed, limit: SURVEYS_PER_CALL - typed.claimed.length })

  const result: SurveySendResult = {
    sent: 0,
    failed: 0,
    refused: 0,
    remaining: typed.remaining + listed.remaining,
    skipped: { refused: input.audience.refused, asked: listed.asked, answered: typed.answered + listed.answered },
  }
  for (const one of [...typed.claimed, ...listed.claimed]) {
    const outcome = await sendSurveyInvite({
      surveyId: input.surveyId,
      organizationId: input.orgId,
      invitationId: one.invitationId,
      email: one.email,
      phone: one.phone,
      name: one.name,
      contactId: one.contactId,
      channel: input.channel,
      companyMailOnly: input.channel === "email",
    }).catch((error: unknown) => ({ ok: false, error: error instanceof Error ? error.message : "send error" }))
    await settleInvitation({ orgId: input.orgId, surveyId: input.surveyId, invitationId: one.invitationId, sent: outcome.ok })
    if (outcome.ok) result.sent += 1
    else if (outcome.error === "unsubscribed") result.refused += 1
    else result.failed += 1
  }
  return result
}
