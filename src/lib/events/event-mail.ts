import { mkdtemp, rm, writeFile } from "node:fs/promises"
import path from "node:path"
import { prisma } from "@/lib/prisma"
import { sendEmail } from "@/lib/email"
import { emailSenderStatus, MAIL_NOT_CONNECTED } from "@/lib/email-sender"
import { channelNotRefused } from "@/lib/campaigns/audience"
import { buildCampaignEmail } from "@/lib/campaigns/email-message"
import { campaignFieldValues, fillCampaignText, unfilledCampaignFields, type CampaignSenderFields } from "@/lib/campaigns/content"
import { letterFooter } from "@/lib/campaigns/send-campaign"
import { organizationLocale, organizationTimezone } from "@/lib/ticketing/customer-locale"
import { confirmationLetter, eventCalendarFile, invitationLetter, type LetterEvent } from "./event-letters"
import { LETTERS_PER_CALL, SENDING_STALE_MS, guestEmail } from "./participants"

/**
 * The mail of an event.
 *
 * An invitation is a mailing: it leaves only from the company's own verified address, like a campaign
 * (owner 2026-12-05, «Только своя почта» → «Да, через домен»), carries the «unsubscribe» link and does not
 * go to somebody who refused e-mail. No company mail — nobody is written to and nobody is marked invited.
 * Until 2026-12-23 it went through the old SMTP setting, and everybody was marked «invited» even when
 * there was no mail at all.
 *
 * A confirmation answers the guest's own registration, so it goes the way the organization's other
 * letters go.
 */

type EventRow = LetterEvent & { organizationId: string }

type MailContext = { sender: CampaignSenderFields; footer: Awaited<ReturnType<typeof letterFooter>>; timeZone: string }

function appUrl(): string {
  return (process.env.NEXTAUTH_URL || process.env.APP_URL || "https://app.leaddrivecrm.org").replace(/\/$/, "")
}

export function registrationUrl(eventId: string): string {
  return `${appUrl()}/events/${eventId}/register`
}

async function mailContext(orgId: string, eventName: string): Promise<MailContext> {
  const [organization, footer] = await Promise.all([
    prisma.organization.findUnique({ where: { id: orgId }, select: { name: true, settings: true } }),
    letterFooter(orgId),
  ])
  // The organization's clock; Baku for one that never set it — a guest reads the hour the doors open.
  const timeZone = organizationTimezone(organization?.settings) ?? "Asia/Baku"
  return {
    timeZone,
    footer,
    sender: {
      campaignName: eventName,
      senderName: organization?.name || "",
      locale: organizationLocale(organization?.settings),
      timezone: timeZone,
      now: new Date(),
    },
  }
}

export type InvitationResult = {
  sent: number
  /** Unsubscribed, or e-mail is refused on the contact's card. */
  refused: number
  /** The mail did not take the letter; the person can be invited again. */
  failed: number
  /** Nobody to write to: no address. */
  noEmail: number
}

export type InvitationRefusal = { code: "MAIL_NOT_CONNECTED" | "UNFILLED_FIELDS"; error: string; fields?: string[] }

/**
 * Invites the named guests of one event. Each guest is claimed by compare-and-set before their letter
 * leaves, so two people pressing «send» at once write to nobody twice.
 */
export async function sendEventInvitations(input: {
  event: EventRow
  participantIds: string[]
  subject?: string | null
  message?: string | null
  sentBy?: string | null
}): Promise<InvitationResult | { refusal: InvitationRefusal }> {
  const { event } = input
  const orgId = event.organizationId
  const missing = unfilledCampaignFields([input.subject, input.message])
  if (missing.length > 0) {
    return { refusal: { code: "UNFILLED_FIELDS", error: `Unknown fields in the text: ${missing.join(", ")}`, fields: missing } }
  }
  if (!(await emailSenderStatus(orgId)).ready) return { refusal: { ...MAIL_NOT_CONNECTED } }

  const guests = await prisma.eventParticipant.findMany({
    where: { eventId: event.id, id: { in: input.participantIds.slice(0, LETTERS_PER_CALL) } },
    select: { id: true, name: true, email: true, phone: true, contactId: true, leadId: true, inviteStatus: true, invitedAt: true },
  })
  const contactIds = guests.flatMap((guest) => (guest.contactId ? [guest.contactId] : []))
  const refusers = new Set(contactIds.length > 0
    ? (await prisma.contact.findMany({
        where: { organizationId: orgId, id: { in: contactIds }, NOT: channelNotRefused(orgId, "email") },
        select: { id: true },
      })).map((contact) => contact.id)
    : [])

  const context = await mailContext(orgId, event.name)
  const letter = invitationLetter({
    event,
    locale: context.sender.locale,
    timeZone: context.timeZone,
    footer: context.footer,
    signUpUrl: registrationUrl(event.id),
    subject: input.subject,
    message: input.message,
  })

  const result: InvitationResult = { sent: 0, refused: 0, failed: 0, noEmail: 0 }
  for (const guest of guests) {
    const to = guestEmail(guest.email)
    if (!to) {
      result.noEmail += 1
      continue
    }
    if (guest.inviteStatus === "sending" && guest.invitedAt && Date.now() - guest.invitedAt.getTime() < SENDING_STALE_MS) continue
    if (guest.contactId && refusers.has(guest.contactId)) {
      await prisma.eventParticipant.updateMany({ where: { id: guest.id }, data: { inviteStatus: "refused" } })
      result.refused += 1
      continue
    }
    const claimedAt = new Date()
    const claimed = await prisma.eventParticipant.updateMany({
      where: { id: guest.id, inviteStatus: guest.inviteStatus, invitedAt: guest.invitedAt },
      data: { inviteStatus: "sending", invitedAt: claimedAt },
    })
    if (claimed.count === 0) continue

    const email = buildCampaignEmail({
      orgId,
      to,
      subject: letter.subject,
      html: letter.html,
      recipient: { fullName: guest.name, email: to, phone: guest.phone },
      sender: context.sender,
    })
    const outcome = await sendEmail({
      to,
      subject: email.subject,
      html: email.html,
      headers: email.headers,
      organizationId: orgId,
      contactId: guest.contactId ?? undefined,
      leadId: guest.leadId ?? undefined,
      sentBy: input.sentBy ?? undefined,
      companyMailOnly: true,
    }).catch((error: unknown) => ({ success: false as const, error: error instanceof Error ? error.message : "unknown" }))
    const refused = !outcome.success && outcome.error === "Recipient unsubscribed"
    await prisma.eventParticipant.updateMany({
      where: { id: guest.id, inviteStatus: "sending", invitedAt: claimedAt },
      data: outcome.success
        ? { inviteStatus: "sent" }
        // Nothing went out: the date of the letter before, if any, is the one that stands.
        : { inviteStatus: refused ? "refused" : "failed", invitedAt: guest.invitedAt },
    })
    if (outcome.success) result.sent += 1
    else if (refused) result.refused += 1
    else result.failed += 1
  }
  return result
}

/** The confirmation with the calendar file. True when the mail took the letter. Never throws. */
export async function sendEventConfirmation(
  event: EventRow,
  guest: { name: string; email: string | null; contactId?: string | null; leadId?: string | null },
): Promise<boolean> {
  const to = guestEmail(guest.email)
  if (!to) return false
  let folder: string | null = null
  try {
    const context = await mailContext(event.organizationId, event.name)
    const letter = confirmationLetter({ event, locale: context.sender.locale, timeZone: context.timeZone, footer: context.footer })
    const values = campaignFieldValues({ fullName: guest.name, email: to }, context.sender)
    folder = await mkdtemp(path.join("/tmp", "event-calendar-"))
    const file = path.join(folder, "event.ics")
    await writeFile(file, eventCalendarFile(event, { host: new URL(appUrl()).host }))
    const outcome = await sendEmail({
      to,
      subject: letter.subject,
      html: fillCampaignText(letter.html, values, { html: true }),
      organizationId: event.organizationId,
      contactId: guest.contactId ?? undefined,
      leadId: guest.leadId ?? undefined,
      attachments: [{ filename: "event.ics", path: file }],
      transactional: true,
    })
    return outcome.success
  } catch (error) {
    console.error("[events] the confirmation did not go out:", error instanceof Error ? error.message : "unknown")
    return false
  } finally {
    if (folder) await rm(folder, { recursive: true, force: true }).catch(() => {})
  }
}
