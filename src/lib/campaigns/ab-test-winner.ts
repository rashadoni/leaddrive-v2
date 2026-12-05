import type { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { runWithRlsBypass, runWithTenant } from "@/lib/rls-context"
import { createNotification } from "@/lib/notifications"
import { channelNotRefused, emailKey, oncePerAddress } from "@/lib/campaigns/audience"
import { unfilledCampaignFields } from "@/lib/campaigns/content"
import { loadCampaignSender } from "@/lib/campaigns/email-message"
import { sendCampaignLetter, type CampaignRecipient } from "@/lib/campaigns/send-campaign"
import { emailSenderStatus } from "@/lib/email-sender"
import type { Locale } from "@/i18n/routing"

/**
 * The second half of an A/B e-mail campaign: when the test time is over, pick
 * the winning variant and send it to everyone who did not get a test letter.
 *
 * Until 2026-12-04 this never happened. A route existed
 * (`/api/cron/ab-test-winner`) but nothing called it, so an A/B campaign sent
 * the test share — 20 % by default — and the other 80 % never heard from it,
 * while the screen promised «the winner will be picked in N hours». Now the
 * scheduled-send cron, which already runs every minute, runs this after the
 * scheduled campaigns.
 *
 * Like the scheduled send, these are real letters, so the property that
 * matters is that the rest get the winner AT MOST ONCE:
 *
 * - A campaign is claimed with one conditional write (`ab_testing` with no
 *   winner → `sending`); of two overlapping runs only one flips the row.
 * - Nothing here moves a campaign back to `ab_testing`. A throw while sending
 *   leaves it in `sending` — part of the rest may already have the letter —
 *   and tells the organization; it waits for a person, not for the next tick.
 *
 * The rest are read again at send time with today's rules: an address that
 * unsubscribed or turned e-mail off during the test is skipped, one letter per
 * address. Leads are part of the rest too (stored as `lead:<id>`); before,
 * the holdout was read as contacts only.
 */

/** Campaigns finished per tick: one winner can mean thousands of letters. */
export const AB_WINNER_BATCH = 1

/** How many waiting tests discovery looks at, oldest first. */
const DISCOVERY_WINDOW = 50

export type AbWinnerSummary = {
  due: number
  sent: number
  failed: number
  /** Claimed by someone else between discovery and claim. */
  skipped: number
}

type WaitingTest = { id: string; organizationId: string; sentAt: Date | null; testDurationHours: number | null }

type VariantStats = {
  id: string
  name: string
  subject: string | null
  htmlBody: string | null
  templateId: string | null
  totalSent: number
  totalOpened: number
  totalClicked: number
}

/** The holdout as stored: a contact by bare id, a lead as `lead:<id>`. */
export function holdoutRecipientRefs(value: unknown): { contactIds: string[]; leadIds: string[] } {
  const contactIds: string[] = []
  const leadIds: string[] = []
  if (!Array.isArray(value)) return { contactIds, leadIds }
  for (const entry of value) {
    if (typeof entry !== "string" || !entry) continue
    if (entry.startsWith("lead:")) {
      const id = entry.slice("lead:".length)
      if (id) leadIds.push(id)
    } else {
      contactIds.push(entry)
    }
  }
  return { contactIds, leadIds }
}

function rate(part: number, whole: number): number {
  return whole > 0 ? part / whole : 0
}

/**
 * The variant with the best open (or click) rate. A tie goes to the variant
 * that comes first — the order the campaign lists them in.
 */
export function pickWinner(variants: readonly VariantStats[], criteria: string | null): VariantStats | null {
  let best: VariantStats | null = null
  let bestRate = -1
  for (const variant of variants) {
    const value = criteria === "click_rate"
      ? rate(variant.totalClicked, variant.totalSent)
      : rate(variant.totalOpened, variant.totalSent)
    if (value > bestRate) {
      best = variant
      bestRate = value
    }
  }
  return best
}

function winnerNotice(locale: Locale, campaignName: string, variantName: string, sent: number) {
  if (locale === "ru") {
    return { title: `A/B-тест завершён: ${campaignName}`, message: `Победил вариант «${variantName}». Отправлено остальным получателям: ${sent}.` }
  }
  if (locale === "en") {
    return { title: `A/B test finished: ${campaignName}`, message: `Variant «${variantName}» won. Sent to the remaining recipients: ${sent}.` }
  }
  return { title: `A/B test bitdi: ${campaignName}`, message: `«${variantName}» variantı qalib gəldi. Qalan alıcılara göndərildi: ${sent}.` }
}

function interruptedNotice(locale: Locale, campaignName: string) {
  if (locale === "ru") {
    return { title: `A/B-тест: отправка остальным прервана — ${campaignName}`, message: "Часть получателей уже могла получить письмо. Проверьте, прежде чем отправлять снова." }
  }
  if (locale === "en") {
    return { title: `A/B test: sending the winner stopped — ${campaignName}`, message: "Some recipients may already have the letter. Check before sending again." }
  }
  return { title: `A/B test: qalan alıcılara göndərmə dayandı — ${campaignName}`, message: "Bəzi alıcılar məktubu artıq almış ola bilər. Yenidən göndərməzdən əvvəl yoxlayın." }
}

function unfilledNotice(locale: Locale, campaignName: string, fields: string[]) {
  const list = fields.map((field) => `{{${field}}}`).join(", ")
  if (locale === "ru") {
    return { title: `A/B-тест: победитель не отправлен — ${campaignName}`, message: `В тексте победившего варианта поля без значения: ${list}. Остальным ничего не ушло.` }
  }
  if (locale === "en") {
    return { title: `A/B test: winner not sent — ${campaignName}`, message: `The winning variant's text has fields with no value: ${list}. Nothing went to the rest.` }
  }
  return { title: `A/B test: qalib göndərilmədi — ${campaignName}`, message: `Qalib variantın mətnində dəyəri olmayan sahələr var: ${list}. Qalan alıcılara heç nə getmədi.` }
}

export async function runAbTestWinners(now: Date = new Date()): Promise<AbWinnerSummary> {
  const waiting: WaitingTest[] = await runWithRlsBypass(() =>
    prisma.campaign.findMany({
      where: { isAbTest: true, status: "ab_testing", winnerSelectedAt: null, sentAt: { not: null } },
      select: { id: true, organizationId: true, sentAt: true, testDurationHours: true },
      orderBy: { sentAt: "asc" },
      take: DISCOVERY_WINDOW,
    }),
  )
  const due = waiting.filter((row) => {
    if (!row.sentAt) return false
    const hours = row.testDurationHours ?? 4
    return row.sentAt.getTime() + hours * 3_600_000 <= now.getTime()
  })

  const summary: AbWinnerSummary = { due: due.length, sent: 0, failed: 0, skipped: 0 }
  for (const row of due.slice(0, AB_WINNER_BATCH)) {
    const outcome = await runWithTenant(row.organizationId, () => finishOne(row.id, row.organizationId, now))
    summary[outcome]++
  }
  return summary
}

async function finishOne(id: string, orgId: string, now: Date): Promise<"sent" | "failed" | "skipped"> {
  // The winner leaves only from the company's proven domain, like the test did. A domain that stopped working
  // during the test keeps the campaign waiting in «ab_testing» — the rest of the audience is not burnt on
  // letters that cannot leave; the next tick after the records are back sends it.
  if (!(await emailSenderStatus(orgId)).ready) return "skipped"

  const claim = await prisma.campaign.updateMany({
    where: { id, organizationId: orgId, status: "ab_testing", winnerSelectedAt: null },
    data: { status: "sending" },
  })
  if (claim.count !== 1) return "skipped"

  const campaign = await prisma.campaign.findFirst({
    where: { id, organizationId: orgId },
    include: { variants: { orderBy: { createdAt: "asc" } } },
  })
  if (!campaign) return "skipped"

  const sender = await loadCampaignSender(orgId, campaign, now)
  const winner = pickWinner(campaign.variants, campaign.winnerCriteria)

  try {
    // The winner's letter: its own body, else its template, else the campaign's.
    let html = ""
    if (winner?.htmlBody) html = winner.htmlBody
    const templateId = winner?.htmlBody ? null : (winner?.templateId ?? campaign.templateId)
    if (!html && templateId) {
      const template = await prisma.emailTemplate.findFirst({ where: { id: templateId, organizationId: orgId }, select: { htmlBody: true } })
      html = template?.htmlBody ?? ""
    }
    if (!html) html = `<p>${campaign.subject || campaign.name}</p>`
    const subject = winner?.subject ?? campaign.subject ?? campaign.name

    // A template edited during the test may now name a field nobody fills.
    const unfilled = unfilledCampaignFields([subject, html])
    if (unfilled.length > 0) {
      await createNotification({
        organizationId: orgId,
        userId: campaign.createdBy ?? "",
        type: "warning",
        ...unfilledNotice(sender.locale, campaign.name, unfilled),
        entityType: "campaign",
        entityId: campaign.id,
      }).catch(() => {})
      return "failed"
    }

    if (winner) {
      await prisma.campaignVariant.updateMany({ where: { id: winner.id, campaignId: campaign.id }, data: { isWinner: true } })
    }

    const recipients = await holdoutRecipients(orgId, campaign.holdoutIds)
    let sent = 0
    let unsubscribed = 0
    for (const recipient of recipients) {
      const result = await sendCampaignLetter({
        orgId,
        campaign,
        sender,
        recipient,
        subject,
        html,
        templateId: winner?.templateId ?? campaign.templateId ?? undefined,
        variantId: winner?.id,
      })
      if (result.success) sent++
      else if (result.error === "Recipient unsubscribed") unsubscribed++
    }

    await prisma.campaign.updateMany({
      where: { id: campaign.id, organizationId: orgId, status: "sending" },
      data: {
        status: "sent",
        winnerSelectedAt: now,
        totalSent: { increment: sent },
        totalUnsubscribed: { increment: unsubscribed },
      },
    })
    if (winner && sent > 0) {
      await prisma.campaignVariant.updateMany({ where: { id: winner.id, campaignId: campaign.id }, data: { totalSent: { increment: sent } } })
    }

    await createNotification({
      organizationId: orgId,
      userId: campaign.createdBy ?? "",
      type: "success",
      ...winnerNotice(sender.locale, campaign.name, winner?.name ?? campaign.name, sent),
      entityType: "campaign",
      entityId: campaign.id,
    }).catch(() => {})
    return "sent"
  } catch (e) {
    console.error(`[campaigns/ab-test-winner] campaign ${id} failed while sending the winner:`, e)
    await createNotification({
      organizationId: orgId,
      userId: campaign.createdBy ?? "",
      type: "error",
      ...interruptedNotice(sender.locale, campaign.name),
      entityType: "campaign",
      entityId: campaign.id,
    }).catch(() => {})
    return "failed"
  }
}

type HoldoutContact = { id: string; email: string | null; fullName: string; company: { name: string } | null }
type HoldoutLead = { id: string; email: string | null; contactName: string; companyName: string | null }

/** The rest of an A/B campaign, read with today's rules: an address, e-mail not turned off, one letter per address. */
async function holdoutRecipients(orgId: string, holdoutIds: Prisma.JsonValue | null): Promise<CampaignRecipient[]> {
  const { contactIds, leadIds } = holdoutRecipientRefs(holdoutIds)
  const [contacts, leads]: [HoldoutContact[], HoldoutLead[]] = await Promise.all([
    contactIds.length > 0
      ? prisma.contact.findMany({
          where: { organizationId: orgId, id: { in: contactIds }, email: { not: null }, NOT: { email: "" }, ...channelNotRefused(orgId, "email") },
          select: { id: true, email: true, fullName: true, company: { select: { name: true } } },
        })
      : Promise.resolve([]),
    leadIds.length > 0
      ? prisma.lead.findMany({
          where: { organizationId: orgId, id: { in: leadIds }, email: { not: null }, NOT: { email: "" } },
          select: { id: true, email: true, contactName: true, companyName: true },
        })
      : Promise.resolve([]),
  ])
  const recipients: CampaignRecipient[] = [
    ...contacts.map((contact) => ({ id: contact.id, kind: "contact" as const, fullName: contact.fullName, email: contact.email, company: contact.company?.name ?? null })),
    ...leads.map((lead) => ({ id: lead.id, kind: "lead" as const, fullName: lead.contactName, email: lead.email, company: lead.companyName ?? null })),
  ]
  return oncePerAddress(recipients, (recipient) => emailKey(recipient.email))
}
