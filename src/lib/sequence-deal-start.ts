/**
 * A sales sequence started from a deal («Сценарии продаж», шаг 3 — owner 2026-12-08, «Давай, делай»).
 *
 * The person in the sequence is the deal's contact; the touches land in the queue of the deal's
 * owner; the enrollment remembers the deal (`dealId`) so the deal page shows it. It starts by hand
 * (the deal page's «Начать сценарий») or by itself:
 *   - when the deal moves to the stage a sequence names (`SalesSequence.autoStartStage`, a
 *     PipelineStage name — the same string Deal.stage holds);
 *   - when one of the deal's quotes is sent to the client (`autoStartOnQuote`).
 * Closing the deal stops it like any enrollment of that contact (sequence-auto-exit, deal_closed).
 */
import { prisma } from "@/lib/prisma"
import { enrollOne, type EnrollResult } from "@/lib/sequences-enroll"
import { readSingleActiveEnrollment } from "@/lib/sequence-enrollment-policy"
import { createNotification } from "@/lib/notifications"
import { loadOrganizationLocale } from "@/lib/ticketing/customer-locale"
import { canonicalDealStage } from "@/lib/deal-stage-normalization"
import { sequenceWords } from "@/lib/sequence-text"

export const SEQUENCE_AUTO_START_KIND = "sequence.autoStarted"

type DealRow = { id: string; name: string; contactId: string | null; assignedTo: string | null; contact: { fullName: string } | null }

async function readDeal(orgId: string, dealId: string): Promise<DealRow | null> {
  const deal: Omit<DealRow, "contact"> | null = await prisma.deal.findFirst({
    where: { id: dealId, organizationId: orgId },
    select: { id: true, name: true, contactId: true, assignedTo: true },
  })
  if (!deal) return null
  const contact: { fullName: string } | null = deal.contactId
    ? await prisma.contact.findFirst({ where: { id: deal.contactId, organizationId: orgId }, select: { fullName: true } })
    : null
  return { ...deal, contact }
}

export type DealStartResult =
  | { outcome: "deal_not_found" | "no_contact" | "sequence_not_found" | "no_steps" }
  | EnrollResult

/** «Начать сценарий» on the deal page: the deal's contact, the deal's owner (else whoever pressed). */
export async function startSequenceForDeal(input: {
  orgId: string
  userId: string | null
  dealId: string
  sequenceId: string
}): Promise<DealStartResult> {
  const deal = await readDeal(input.orgId, input.dealId)
  if (!deal) return { outcome: "deal_not_found" }
  if (!deal.contactId) return { outcome: "no_contact" }
  const [sequence, org] = await Promise.all([
    prisma.salesSequence.findFirst({
      where: { id: input.sequenceId, organizationId: input.orgId, isActive: true },
      include: { steps: { where: { isActive: true }, orderBy: { stepOrder: "asc" } } },
    }),
    prisma.organization.findUnique({ where: { id: input.orgId }, select: { settings: true } }),
  ])
  if (!sequence) return { outcome: "sequence_not_found" }
  if (sequence.steps.length === 0) return { outcome: "no_steps" }
  return enrollOne({
    orgId: input.orgId,
    userId: input.userId,
    sequenceId: sequence.id,
    firstStepDelayDays: sequence.steps[0].delayDays,
    entityType: "contact",
    entityId: deal.contactId,
    workdaysOnly: sequence.workdaysOnly,
    singleActiveEnrollment: readSingleActiveEnrollment(org?.settings),
    ownerId: deal.assignedTo ?? input.userId,
    dealId: deal.id,
  })
}

export type DealStartTrigger = { kind: "stage"; stage: string } | { kind: "quote" }

/**
 * The sequences that start by themselves on this event of the deal. Never throws — a deal update or a
 * quote sent must not fail because a sequence did not start. Returns how many started. Runs inside the
 * caller's tenant scope.
 */
export async function autoStartDealSequences(input: {
  organizationId: string
  actorUserId: string | null
  dealId: string
  trigger: DealStartTrigger
}): Promise<number> {
  try {
    const deal = await readDeal(input.organizationId, input.dealId)
    if (!deal?.contactId) return 0
    const [sequences, org] = await Promise.all([
      prisma.salesSequence.findMany({
        where: {
          organizationId: input.organizationId,
          isActive: true,
          ...(input.trigger.kind === "stage" ? { autoStartStage: input.trigger.stage } : { autoStartOnQuote: true }),
        },
        include: { steps: { where: { isActive: true }, orderBy: { stepOrder: "asc" } } },
        orderBy: { createdAt: "asc" },
      }),
      prisma.organization.findUnique({ where: { id: input.organizationId }, select: { settings: true } }),
    ])
    if (sequences.length === 0) return 0
    const singleActiveEnrollment = readSingleActiveEnrollment(org?.settings)
    const owner = deal.assignedTo ?? input.actorUserId
    let started = 0
    for (const sequence of sequences) {
      if (sequence.steps.length === 0) continue
      const result = await enrollOne({
        orgId: input.organizationId,
        userId: input.actorUserId,
        sequenceId: sequence.id,
        firstStepDelayDays: sequence.steps[0].delayDays,
        entityType: "contact",
        entityId: deal.contactId,
        workdaysOnly: sequence.workdaysOnly,
        singleActiveEnrollment,
        ownerId: owner,
        dealId: deal.id,
      })
      if (result.outcome !== "created" && result.outcome !== "reenrolled") continue
      started += 1
      if (owner) {
        const words = sequenceWords(await loadOrganizationLocale(input.organizationId))
        const why = input.trigger.kind === "stage" ? words.autoWhy.stage(words.stages[canonicalDealStage(input.trigger.stage)] ?? await stageShownName(input.organizationId, input.trigger.stage)) : words.autoWhy.quote
        await createNotification({
          organizationId: input.organizationId,
          userId: owner,
          type: "info",
          title: words.autoStarted(sequence.name, deal.contact?.fullName ?? deal.name),
          message: words.autoStartedBody(why),
          entityType: "deal",
          entityId: deal.id,
          kind: SEQUENCE_AUTO_START_KIND,
          push: true,
        }).catch(() => null)
      }
    }
    return started
  } catch (error) {
    console.error("[sequence-deal-start] auto start failed (non-fatal):", error)
    return 0
  }
}

/** An organization's own stage as its pipeline shows it («Təklif göndərildi»), not its stored name. */
async function stageShownName(organizationId: string, stage: string): Promise<string> {
  const row = await prisma.pipelineStage.findFirst({ where: { organizationId, name: stage }, select: { displayName: true } }).catch(() => null)
  return row?.displayName || stage
}
