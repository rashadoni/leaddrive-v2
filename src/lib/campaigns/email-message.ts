import { prisma } from "@/lib/prisma"
import { applyUnsubscribeToEmail } from "@/lib/sequence-unsubscribe"
import { organizationLocale, organizationTimezone } from "@/lib/ticketing/customer-locale"
import { resolveEffectiveTimezone } from "@/lib/timezone"
import {
  UNSUBSCRIBE_LABEL,
  campaignFieldValues,
  fillCampaignText,
  type CampaignRecipientFields,
  type CampaignSenderFields,
} from "@/lib/campaigns/content"

/**
 * One campaign email for one recipient — the same for the whole send, the A/B
 * test part and the winner sent to the rest later.
 *
 * Every campaign email carries a link to leave the list, in the organization's
 * language, and the RFC 8058 one-click headers. Until 2026-12-04 none did: a
 * recipient could only answer «stop» by marking the letter as spam, which on
 * the shared sending domain hurts every organization's mail. The link is the
 * one the sales cadences already use (`/unsubscribe`, signed per address); it
 * writes the organization-wide opt-out that `sendEmail` checks before every
 * marketing letter, so after the click no campaign reaches that address again.
 */

export type CampaignEmail = { subject: string; html: string; headers: Record<string, string> }

/** Who signs the campaign, in which language and on which clock. */
export async function loadCampaignSender(
  orgId: string,
  campaign: { name: string; createdBy?: string | null },
  now: Date = new Date(),
): Promise<CampaignSenderFields> {
  const [organization, creator] = await Promise.all([
    prisma.organization.findUnique({ where: { id: orgId }, select: { name: true, settings: true } }),
    campaign.createdBy
      ? prisma.user.findFirst({ where: { id: campaign.createdBy, organizationId: orgId }, select: { name: true } })
      : Promise.resolve(null),
  ])
  return {
    campaignName: campaign.name,
    senderName: creator?.name?.trim() || organization?.name || "",
    locale: organizationLocale(organization?.settings),
    timezone: resolveEffectiveTimezone({ orgTimezone: organizationTimezone(organization?.settings) }),
    now,
  }
}

export function buildCampaignEmail(args: {
  orgId: string
  to: string
  subject: string
  html: string
  recipient: CampaignRecipientFields
  sender: CampaignSenderFields
}): CampaignEmail {
  const values = campaignFieldValues(args.recipient, args.sender)
  const withUnsubscribe = applyUnsubscribeToEmail({
    organizationId: args.orgId,
    email: args.to,
    html: fillCampaignText(args.html, values, { html: true }),
    headers: {},
    label: UNSUBSCRIBE_LABEL[args.sender.locale],
  })
  return {
    subject: fillCampaignText(args.subject, values),
    html: withUnsubscribe.html,
    headers: withUnsubscribe.headers,
  }
}
