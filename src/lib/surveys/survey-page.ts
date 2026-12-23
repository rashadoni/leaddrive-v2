import type { Locale } from "@/i18n/routing"
import { prisma } from "@/lib/prisma"
import { runWithRlsBypass, runWithTenant } from "@/lib/rls-context"
import { loadOrganizationLocale } from "@/lib/ticketing/customer-locale"
import { readInvitationToken } from "./invitations"

/**
 * A survey as whoever opened its link meets it: `/s/<slug>` and its answer.
 *
 * A personal link (`?i=`) names the invitation; only it shows what the client answered before. Until
 * 2026-12-23 `?e=<address>` did, so anybody could read another person's score and comment by their e-mail.
 */

export type OpenedInvitation = { id: string; contactId: string | null; ticketId: string | null; email: string | null; phone: string | null; channel: string }

/** The invitation the link carries, when it is this survey's. Runs inside the survey's tenant scope. */
export async function openInvitation(surveyId: string, token: string | null | undefined): Promise<OpenedInvitation | null> {
  const id = readInvitationToken(token)
  if (!id) return null
  return prisma.surveyInvitation.findFirst({
    where: { id, surveyId },
    select: { id: true, contactId: true, ticketId: true, email: true, phone: true, channel: true },
  })
}

export async function answerOf(invitationId: string): Promise<{ score: number | null; comment: string | null } | null> {
  return prisma.surveyResponse.findUnique({ where: { invitationId }, select: { score: true, comment: true } })
}

const PAGE_LINK = /^\/s\/([^/]+)\/?$/

/** The language of a survey link nobody has chosen one for: the company's. Null for any other page. Never throws. */
export async function surveyLinkLocale(pathname: string): Promise<Locale | null> {
  const page = PAGE_LINK.exec(pathname)
  if (!page || page[1] === "unsubscribe") return null
  try {
    const survey = await runWithRlsBypass(() => prisma.survey.findUnique({ where: { publicSlug: decodeURIComponent(page[1]) }, select: { organizationId: true } }))
    return survey ? await runWithTenant(survey.organizationId, () => loadOrganizationLocale(survey.organizationId)) : null
  } catch (error) {
    console.error("[surveys/survey-page] falling back to the default language:", error instanceof Error ? error.message : "unknown")
    return null
  }
}
