/**
 * «Напомнить» on a survey's answers: whoever got the invitation by e-mail and has not answered is written to once more,
 * with the same link. Once and never again; from the second day, while the link still means something; and by the rules of
 * the first letter — the company's own mail only, nobody who refused.
 */
import type { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { emailSenderStatus, MAIL_NOT_CONNECTED } from "@/lib/email-sender"
import { sendSurveyInvite } from "@/lib/survey-triggers"
import { addresseeKeys, askedSince, repeatSince, type Addressee } from "./invitations"
import { SURVEYS_PER_CALL } from "./send-survey"

const DAY = 86_400_000
/** Nobody is reminded the day after he was asked. */
export const REMIND_AFTER_DAYS = 2

type Asked = Addressee & { id: string }

/** The invitations that may be reminded now, the oldest first; one person — one letter, however often he was asked. */
async function remindable(orgId: string, surveyId: string, now: Date): Promise<Asked[]> {
  const where: Prisma.SurveyInvitationWhereInput = {
    organizationId: orgId, surveyId, channel: "email", status: "sent", email: { not: null }, remindedAt: null,
    sentAt: { gte: repeatSince(now), lte: new Date(now.getTime() - REMIND_AFTER_DAYS * DAY) },
  }
  const [invitations, { answered }, reminded] = await Promise.all([
    prisma.surveyInvitation.findMany({ where, orderBy: { sentAt: "asc" }, select: { id: true, contactId: true, email: true, phone: true } }) as Promise<Asked[]>,
    askedSince(prisma, surveyId, repeatSince(now)),
    prisma.surveyInvitation.findMany({ where: { organizationId: orgId, surveyId, remindedAt: { gte: repeatSince(now) } }, select: { contactId: true, email: true, phone: true } }) as Promise<Addressee[]>,
  ])
  const done = new Set([...answered, ...reminded.flatMap(addresseeKeys)])
  return invitations.filter((one) => {
    const keys = addresseeKeys(one)
    if (keys.some((key) => done.has(key))) return false
    keys.forEach((key) => done.add(key))
    return true
  })
}

export async function countRemindable(orgId: string, surveyId: string, now: Date): Promise<number> {
  return (await remindable(orgId, surveyId, now)).length
}

export interface RemindResult { sent: number; failed: number; refused: number; remaining: number }

/** One part of a press: up to `SURVEYS_PER_CALL` letters; the screen asks again while somebody is left. */
export async function remindSurvey(orgId: string, surveyId: string, now: Date = new Date()): Promise<RemindResult | { refusal: typeof MAIL_NOT_CONNECTED }> {
  if (!(await emailSenderStatus(orgId)).ready) return { refusal: MAIL_NOT_CONNECTED }
  const people = await remindable(orgId, surveyId, now)
  const part = people.slice(0, SURVEYS_PER_CALL)
  const contacts = (await prisma.contact.findMany({ where: { organizationId: orgId, id: { in: part.flatMap((one) => one.contactId ?? []) } }, select: { id: true, fullName: true } })) as Array<{ id: string; fullName: string | null }>
  const nameOf = new Map(contacts.map((row) => [row.id, row.fullName]))
  const result: RemindResult = { sent: 0, failed: 0, refused: 0, remaining: people.length - part.length }
  for (const one of part) {
    // Taken before it is sent: two presses at once write to nobody twice.
    const taken = await prisma.surveyInvitation.updateMany({ where: { id: one.id, organizationId: orgId, remindedAt: null }, data: { remindedAt: now } })
    if (taken.count === 0) continue
    const outcome = await sendSurveyInvite({
      surveyId, organizationId: orgId, invitationId: one.id, email: one.email, name: one.contactId ? nameOf.get(one.contactId) ?? null : null, contactId: one.contactId,
      channel: "email", companyMailOnly: true, reminder: true,
    }).catch((error: unknown) => ({ ok: false, error: error instanceof Error ? error.message : "send error" }))
    if (outcome.ok) result.sent += 1
    else if (outcome.error === "unsubscribed") result.refused += 1
    else result.failed += 1
  }
  return result
}
