import type { Deal, Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { requireFieldPermissions } from "@/lib/field-filter"
import { DEFAULT_CURRENCY } from "@/lib/constants"
import { decimalToNumber } from "@/lib/prisma-decimal"
import type { CrmCommandActorContext } from "../actor-context"
import {
  dispatchOrDeferCommandEffects,
  type CrmCommandExecutionContext,
} from "../execution-context"
import { validationError } from "../errors"
import { requireWritableFields } from "../field-permissions"
import { createDealCommandSchema, type CreateDealCommandInput } from "../schemas/deal"
import { dispatchDealCreatedEffects } from "./effects"
import { withDealEvents } from "@/lib/deals/deal-events"
import { applyOwnFieldPatch, changesLockedOwnFields, ownFieldDefaults } from "@/lib/custom-fields/own-fields"
import { loadOwnFields, ownFieldError } from "@/lib/custom-fields/own-fields-store"
import { namedDealData } from "@/lib/deals/deal-naming-store"

export type CreatedDealEntity = Omit<Deal, "valueAmount"> & {
  valueAmount: number
  company: { id: string; name: string } | null
  campaign: { id: string; name: string } | null
}

export interface DealDuplicateCandidate {
  id: string
  name: string
  companyId: string | null
  contactId: string | null
  stage: string
  valueAmount: number
  currency: string
}

export interface CreateDealCommandResult {
  entity: CreatedDealEntity
  warnings: Array<{
    code: "POSSIBLE_DUPLICATE"
    candidates: DealDuplicateCandidate[]
  }>
}

function firstValidationMessage(error: { issues: Array<{ message: string }> }): string {
  return error.issues[0]?.message ?? "Invalid deal"
}

async function findDuplicateCandidates(
  db: Pick<Prisma.TransactionClient, "deal">,
  organizationId: string,
  input: CreateDealCommandInput,
): Promise<DealDuplicateCandidate[]> {
  const candidates = await db.deal.findMany({
    where: {
      organizationId,
      name: { equals: input.name, mode: "insensitive" },
      ...(input.companyId ? { companyId: input.companyId } : {}),
      ...(input.contactId ? { contactId: input.contactId } : {}),
    },
    select: {
      id: true,
      name: true,
      companyId: true,
      contactId: true,
      stage: true,
      valueAmount: true,
      currency: true,
    },
    orderBy: { createdAt: "desc" },
    take: 5,
  })
  return candidates.map((candidate) => ({
    ...candidate,
    valueAmount: decimalToNumber(candidate.valueAmount),
  }))
}

export async function createDealCommand(
  actor: CrmCommandActorContext,
  rawInput: unknown,
  execution?: CrmCommandExecutionContext,
): Promise<CreateDealCommandResult> {
  const parsed = createDealCommandSchema.safeParse(rawInput)
  if (!parsed.success) throw validationError(firstValidationMessage(parsed.error))

  const { organizationId: orgId, role, userId } = actor
  const db = execution?.transaction ?? prisma
  const fieldPermissions = await requireFieldPermissions(orgId, role, "deal")
  const input = requireWritableFields(
    parsed.data as Record<string, unknown>,
    fieldPermissions,
    role,
  ) as CreateDealCommandInput

  if (input.contactId) {
    const contact = await db.contact.findFirst({
      where: { id: input.contactId, organizationId: orgId },
      select: { id: true },
    })
    if (!contact) throw validationError("Invalid contactId")
  }
  if (input.companyId) {
    const company = await db.company.findFirst({
      where: { id: input.companyId, organizationId: orgId },
      select: { id: true },
    })
    if (!company) throw validationError("Invalid companyId")
  }
  if (input.campaignId) {
    const campaign = await db.campaign.findFirst({
      where: { id: input.campaignId, organizationId: orgId },
      select: { id: true },
    })
    if (!campaign) throw validationError("Invalid campaignId")
  }
  if (input.assignedTo) {
    const assignee = await db.user.findFirst({
      where: { id: input.assignedTo, organizationId: orgId, isActive: true },
      select: { id: true },
    })
    if (!assignee) throw validationError("Assignee must be an active member of this organization")
  }

  let pipelineId = input.pipelineId ?? null
  if (pipelineId) {
    const selectedPipeline = await db.pipeline.findFirst({
      where: { id: pipelineId, organizationId: orgId, isActive: true },
      select: { id: true },
    })
    if (!selectedPipeline) throw validationError("Invalid pipelineId")
  } else {
    const defaultPipeline = await db.pipeline.findFirst({
      where: { organizationId: orgId, isDefault: true, isActive: true },
      select: { id: true },
    })
    pipelineId = defaultPipeline?.id ?? null
  }

  const stage = input.stage ?? "LEAD"
  let probability = input.probability
  if (pipelineId) {
    const pipelineStage = await db.pipelineStage.findFirst({
      where: {
        organizationId: orgId,
        pipelineId,
        name: stage,
        isActive: true,
      },
      select: { id: true, probability: true },
    })
    if (!pipelineStage) throw validationError("Invalid stage for pipeline")
    probability ??= pipelineStage.probability
  } else if (input.stage) {
    throw validationError("A pipeline is required when stage is provided")
  }

  // The organisation's own fields. A new deal starts with each field's default;
  // when the caller sent own fields (the form does), every required one has to
  // be filled. A deal made without them — a converted lead, an import — is not
  // refused for fields nobody was asked about.
  const ownFieldDefs = await loadOwnFields(db, orgId, "deal")
  let customFields = ownFieldDefaults(ownFieldDefs)
  if (input.customFields !== undefined) {
    const result = applyOwnFieldPatch({
      defs: ownFieldDefs,
      existing: customFields,
      patch: input.customFields,
      mayChangeLocked: changesLockedOwnFields(role),
      requireAll: true,
    })
    if (!result.ok) throw ownFieldError(result.problem)
    customFields = Object.fromEntries(
      Object.entries({ ...customFields, ...result.set }).filter(([field]) => !result.remove.includes(field)),
    )
  }

  const duplicateCandidates = await findDuplicateCandidates(db, orgId, input)
  const deal = await withDealEvents(db, orgId, [], async (tx) => {
    // The code and, when the organisation's rule is on, the name (src/lib/deals/deal-naming.ts).
    const data = await namedDealData(tx, orgId, {
      organizationId: orgId,
      name: input.name,
      companyId: input.companyId ?? null,
      contactId: input.contactId ?? null,
      campaignId: input.campaignId ?? null,
      pipelineId,
      stage,
      valueAmount: input.valueAmount ?? 0,
      currency: input.currency || DEFAULT_CURRENCY,
      probability: probability ?? 10,
      expectedClose: input.expectedClose ? new Date(input.expectedClose) : null,
      assignedTo: input.assignedTo || userId,
      notes: input.notes,
      tags: input.tags ?? [],
      customFields,
    }, { nameNote: input.nameNote, ownDefs: ownFieldDefs })
    const created = await tx.deal.create({
      data,
      include: {
        company: { select: { id: true, name: true } },
        campaign: { select: { id: true, name: true } },
      },
    })
    return { value: created, createdIds: [created.id] }
  })

  const dealValue = decimalToNumber(deal.valueAmount)
  dispatchOrDeferCommandEffects(execution, () => {
    dispatchDealCreatedEffects(orgId, deal, userId)
  })
  const entity = { ...deal, valueAmount: dealValue }

  return {
    entity,
    warnings: duplicateCandidates.length > 0
      ? [{ code: "POSSIBLE_DUPLICATE", candidates: duplicateCandidates }]
      : [],
  }
}
