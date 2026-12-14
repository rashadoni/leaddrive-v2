/**
 * The server part of «the deal follows its quote» (rules — deal-from-quote.ts).
 *
 * Runs after the quote's own write has committed, inside the caller's tenant scope, and never throws: a quote
 * that has gone to the customer has gone, whatever the deal's own rules say. The deal is changed by the same
 * functions a person's edit uses (`replaceDealLines`, `updateDealCommand`), so the journal, the name by rule,
 * notifications and sequences behave as for a click. A closed deal is left as it was closed.
 */
import { prisma } from "@/lib/prisma"
import { canonicalDealStage } from "@/lib/deal-stage-normalization"
import { orgStageVocabulary } from "@/lib/deal-stage-vocabulary"
import { lostStageNames, wonStageNames } from "@/lib/marketing-attribution/won-stages"
import { createRestActorContext } from "@/lib/crm-commands/actor-context"
import { updateDealCommand } from "@/lib/crm-commands/deal/update-deal"
import type { UpdateDealCommandInput } from "@/lib/crm-commands/schemas/deal"
import { loadOwnFields } from "@/lib/custom-fields/own-fields-store"
import { MAX_DEAL_LINES, replaceDealLines } from "@/lib/deals/line-items"
import { dealLinesFromQuote, matchDealLines, ownProductValues } from "@/lib/cpq/deal-from-quote"

export interface QuoteDeal {
  id: string
  name: string
}

const errorName = (error: unknown) => (error instanceof Error ? `${error.name}: ${error.message}`.slice(0, 200) : typeof error)

/** The proposal stage of the deal's pipeline when the deal still stands before it; null — it does not move. */
async function proposalStageAhead(orgId: string, deal: { stage: string; pipelineId: string | null }): Promise<string | null> {
  if (!deal.pipelineId) return null
  const stages: { name: string; displayName: string; sortOrder: number }[] = await prisma.pipelineStage.findMany({
    where: { organizationId: orgId, pipelineId: deal.pipelineId, isActive: true, isWon: false, isLost: false },
    orderBy: { sortOrder: "asc" },
    select: { name: true, displayName: true, sortOrder: true },
  })
  const current = stages.find((stage) => stage.name === deal.stage)
  const proposal = stages.find((stage) => canonicalDealStage(stage.name) === "PROPOSAL" || canonicalDealStage(stage.displayName) === "PROPOSAL")
  return current && proposal && current.sortOrder < proposal.sortOrder ? proposal.name : null
}

/** The quote's deal made to say what the quote says. Null — no deal, a closed one, or nothing could be written. */
export async function updateDealFromQuote(input: { orgId: string; userId: string | null; quoteId: string }): Promise<QuoteDeal | null> {
  const { orgId, userId } = input
  try {
    const quote = await prisma.quote.findFirst({
      where: { id: input.quoteId, organizationId: orgId },
      include: { lineItems: { orderBy: { sortOrder: "asc" } } },
    })
    if (!quote?.dealId) return null
    const dealId = quote.dealId
    const deal = await prisma.deal.findFirst({
      where: { id: dealId, organizationId: orgId },
      select: { id: true, name: true, stage: true, pipelineId: true, expectedClose: true, customFields: true },
    })
    if (!deal) return null
    const meaning = canonicalDealStage(deal.stage, await wonStageNames(orgId), await lostStageNames(orgId))
    if (meaning === "WON" || meaning === "LOST") return null

    const lines = dealLinesFromQuote(quote).slice(0, MAX_DEAL_LINES)
    if (lines.length > 0) {
      const existing = await prisma.dealLineItem.findMany({
        where: { organizationId: orgId, dealId },
        orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
        select: { id: true, productId: true, name: true },
      })
      await replaceDealLines(orgId, userId, dealId, matchDealLines(existing, lines), { currency: quote.currency, from: "quote" })
    }

    // Written as the system, not as the person's role: the quote is theirs to send, and the deal follows it.
    const actor = createRestActorContext({ organizationId: orgId, userId, role: "admin" })
    const patch: UpdateDealCommandInput = {}
    const day = (value: Date | null) => value?.toISOString().slice(0, 10) ?? null
    if (quote.validUntil && day(quote.validUntil) !== day(deal.expectedClose)) patch.expectedClose = quote.validUntil.toISOString()
    const own = ownProductValues(await loadOwnFields(prisma, orgId, "deal"), (deal.customFields ?? {}) as Record<string, unknown>, lines)
    if (Object.keys(own).length > 0) patch.customFields = own
    if (Object.keys(patch).length > 0) {
      await updateDealCommand(actor, dealId, patch).catch((error) => console.error("[quote→deal] fields", errorName(error)))
    }

    // Last and on its own: the stage's rules may refuse the move, and the rest stays written.
    const stage = await proposalStageAhead(orgId, deal)
    if (stage) await updateDealCommand(actor, dealId, { stage }).catch((error) => console.error("[quote→deal] stage", errorName(error)))

    const after = await prisma.deal.findFirst({ where: { id: dealId, organizationId: orgId }, select: { id: true, name: true } })
    return after ?? { id: deal.id, name: deal.name }
  } catch (error) {
    console.error("[quote→deal]", errorName(error))
    return null
  }
}

/**
 * The open deals a quote without a deal could belong to: of the same person, or of the same company. The
 * send panel offers them and sending ties the quote to the chosen one — the owner's quote had gone to the
 * deal's own company, and the deal knew nothing of it.
 *
 * A quote made out to a person takes only a deal of that person, or of their company with nobody named yet:
 * a quote says its customer either by a deal or by a card (`quotes_one_customer_check`), so a deal with
 * another person in it would send the quote to somebody else.
 */
export async function dealsForQuote(
  orgId: string,
  quote: { dealId: string | null; companyId: string | null; contactId: string | null },
  scope: Record<string, unknown> = {},
): Promise<QuoteDeal[]> {
  if (quote.dealId || (!quote.companyId && !quote.contactId)) return []
  const closed = (await orgStageVocabulary(orgId)).closedStages
  return prisma.deal.findMany({
    where: {
      AND: [
        scope,
        { organizationId: orgId, stage: { notIn: closed } },
        quote.contactId
          ? { OR: [{ contactId: quote.contactId }, ...(quote.companyId ? [{ companyId: quote.companyId, contactId: null }] : [])] }
          : { companyId: quote.companyId },
      ],
    },
    orderBy: { updatedAt: "desc" },
    take: 10,
    select: { id: true, name: true },
  })
}

/** The quote is the deal's from now on; the deal takes the quote's person when it has none. */
export async function tieQuoteToDeal(orgId: string, quote: { id: string; contactId: string | null }, dealId: string): Promise<void> {
  // One statement: a deal beside a company or a person is what the database refuses.
  await prisma.quote.updateMany({ where: { id: quote.id, organizationId: orgId, dealId: null }, data: { dealId, companyId: null, contactId: null } })
  if (quote.contactId) {
    const deal = await prisma.deal.findFirst({ where: { id: dealId, organizationId: orgId }, select: { contactId: true } })
    if (deal && !deal.contactId) {
      await updateDealCommand(createRestActorContext({ organizationId: orgId, userId: null, role: "admin" }), dealId, { contactId: quote.contactId })
    }
  }
}
