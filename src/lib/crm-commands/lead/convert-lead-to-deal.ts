import { namedDealData } from "@/lib/deals/deal-naming-store"
import type { Contact, Deal, Lead, Pipeline, PipelineStage, Prisma } from "@prisma/client"
import { prisma, logAudit } from "@/lib/prisma"
import { requireFieldPermissions } from "@/lib/field-filter"
import { applyRecordFilter } from "@/lib/sharing-rules"
import { executeWorkflows } from "@/lib/workflow-engine"
import { leadConvertedNotice } from "@/lib/notifications/crm-notice-text"
import { notifyInLanguage } from "@/lib/notifications/notify-in-language"
import { fireWebhooks } from "@/lib/webhooks"
import { triggerSurveysOnLeadConverted } from "@/lib/survey-triggers"
import type { CrmCommandActorContext } from "../actor-context"
import {
  dispatchOrDeferCommandEffects,
  type CrmCommandExecutionContext,
} from "../execution-context"
import { notFoundError, staleWriteError, validationError } from "../errors"
import { requireWritableFields } from "../field-permissions"
import {
  convertLeadToDealCommandSchema,
  type ConvertLeadToDealCommandInput,
} from "../schemas/lead"
import { dispatchDealCreatedEffects } from "../deal/effects"
import { readLinkableCompany } from "@/lib/leads/lead-company"
import { readOrgChosenCurrency } from "@/lib/org-default-currency"
import { withDealEvents } from "@/lib/deals/deal-events"
import { leadPhoneSpellings } from "@/lib/inbox/lead-contact"
import { carriedOwnFields, newRecordOwnFields } from "@/lib/custom-fields/own-fields-store"

const OMNICHANNEL_LEAD_SOURCES = new Set([
  "facebook",
  "instagram",
  "tiktok",
  "telegram",
  "vkontakte",
  "vk",
  "whatsapp",
  "web-chat",
  "webchat",
])

type ResolvedPipeline = Pipeline & { stages: PipelineStage[] }

export interface ConvertLeadToDealCommandResult {
  company: { id: string } | null
  contact: Contact
  deal: Deal
  pipeline: { id: string; name: string } | null
}

function firstValidationMessage(error: { issues: Array<{ message: string }> }): string {
  return error.issues[0]?.message ?? "Invalid lead conversion"
}

function isOmnichannelLeadSource(source: string | null | undefined): boolean {
  return OMNICHANNEL_LEAD_SOURCES.has(
    (source || "").trim().toLowerCase().replaceAll("_", "-").replaceAll(" ", "-"),
  )
}

function requireVoiceVersion(
  actor: CrmCommandActorContext,
  input: ConvertLeadToDealCommandInput,
): void {
  if (actor.source === "voice" && !input.expectedUpdatedAt) {
    throw validationError("expectedUpdatedAt is required for voice conversion")
  }
}

function requireDealFieldsWritable(
  input: ConvertLeadToDealCommandInput,
  permissions: Record<string, string>,
  role: string,
): void {
  const requestedDealFields: Record<string, unknown> = { name: input.dealTitle }
  if (input.dealStage !== undefined) requestedDealFields.stage = input.dealStage
  if (input.dealValue !== undefined) requestedDealFields.valueAmount = input.dealValue
  if (input.pipelineId !== undefined) requestedDealFields.pipelineId = input.pipelineId
  requireWritableFields(requestedDealFields, permissions, role)
}

async function findPipeline(
  tx: Prisma.TransactionClient,
  where: Prisma.PipelineWhereInput,
): Promise<ResolvedPipeline | null> {
  return tx.pipeline.findFirst({
    where,
    include: {
      stages: {
        where: { isActive: true, isWon: false, isLost: false },
        orderBy: { sortOrder: "asc" },
      },
    },
  })
}

async function resolvePipeline(
  tx: Prisma.TransactionClient,
  orgId: string,
  lead: Lead,
  input: ConvertLeadToDealCommandInput,
): Promise<ResolvedPipeline | null> {
  const linkedInboxMessage = await tx.channelMessage.findFirst({
    where: { organizationId: orgId, leadId: lead.id },
    select: { id: true },
  })
  const isOmnichannelLead = Boolean(linkedInboxMessage) || isOmnichannelLeadSource(lead.source)

  let pipeline = isOmnichannelLead
    ? await findPipeline(tx, {
        organizationId: orgId,
        isActive: true,
        name: { equals: "SMM", mode: "insensitive" },
      })
    : null

  const selectedPipelineId = input.pipelineId || lead.pipelineId
  if (!pipeline && selectedPipelineId) {
    pipeline = await findPipeline(tx, {
      id: selectedPipelineId,
      organizationId: orgId,
      isActive: true,
    })
    if (!pipeline) throw validationError("Invalid pipelineId")
  }

  if (!pipeline) {
    pipeline = await findPipeline(tx, {
      organizationId: orgId,
      isDefault: true,
      isActive: true,
    })
  }

  return pipeline
}

function resolveConversionStage(
  pipeline: ResolvedPipeline | null,
  requestedStage: string | undefined,
): PipelineStage | null {
  if (requestedStage && pipeline) {
    const stage = pipeline.stages.find((candidate) => candidate.name === requestedStage)
    if (!stage) throw validationError("Invalid dealStage for pipeline")
    return stage
  }
  return pipeline?.stages[Math.min(1, Math.max(0, pipeline.stages.length - 1))] ?? null
}

/**
 * What the lead became. The row is the only tie from a lead to his deal (src/lib/leads/converted-deal.ts), so it is
 * written with the conversion, not after the answer: a card read at once used to say «converted» and name no deal.
 */
function recordConversion(
  tx: Prisma.TransactionClient,
  organizationId: string,
  actorUserId: string | null,
  lead: Lead,
  became: { dealId: string; contactId: string },
): Promise<void> {
  return logAudit(organizationId, "convert", "lead", lead.id, lead.contactName, {
    newValue: { status: "converted", ...became },
    userId: actorUserId ?? undefined,
  }, tx)
}

function dispatchLeadConvertedEffects(
  organizationId: string,
  lead: Lead,
  result: ConvertLeadToDealCommandResult,
): void {
  executeWorkflows(organizationId, "lead", "status_changed", lead).catch(() => {})
  notifyInLanguage({
    organizationId,
    type: "success",
    text: leadConvertedNotice({ lead: lead.contactName, deal: result.deal.name }),
    entityType: "lead",
    entityId: lead.id,
  }).catch(() => {})
  fireWebhooks(organizationId, "lead.converted", {
    id: lead.id,
    contactName: lead.contactName,
    dealId: result.deal.id,
    contactId: result.contact.id,
    companyId: result.company?.id ?? null,
  }).catch(() => {})
  triggerSurveysOnLeadConverted(organizationId, result.contact.id).catch((error) =>
    console.error("[convertLeadToDealCommand] survey trigger failed:", error),
  )
}

export async function convertLeadToDealCommand(
  actor: CrmCommandActorContext,
  leadId: string,
  rawInput: unknown,
  execution?: CrmCommandExecutionContext,
): Promise<ConvertLeadToDealCommandResult> {
  const parsed = convertLeadToDealCommandSchema.safeParse(rawInput)
  if (!parsed.success) throw validationError(firstValidationMessage(parsed.error))
  requireVoiceVersion(actor, parsed.data)

  const { organizationId: orgId, userId, role } = actor
  const fieldPermissions = await requireFieldPermissions(orgId, role, "deal")
  requireDealFieldsWritable(parsed.data, fieldPermissions, role)

  const visibleWhere = await applyRecordFilter(orgId, userId ?? "", role, "lead", {
    id: leadId,
    organizationId: orgId,
  })

  // The deal starts in the currency the organisation chose, as one made in the deal form does; an
  // organisation that chose none keeps the column's default. Read before the transaction: it goes through the global client.
  const currency = await readOrgChosenCurrency(orgId)

  const executeConversion = async (tx: Prisma.TransactionClient) => {
    const lead = await tx.lead.findFirst({ where: visibleWhere })
    if (!lead) throw notFoundError("Lead not found")
    if (lead.status === "converted") throw validationError("Lead already converted")

    if (parsed.data.expectedUpdatedAt) {
      const expectedUpdatedAt = new Date(parsed.data.expectedUpdatedAt)
      if (lead.updatedAt.getTime() !== expectedUpdatedAt.getTime()) throw staleWriteError()
    }

    if (lead.assignedTo) {
      const assignee = await tx.user.findFirst({
        where: { id: lead.assignedTo, organizationId: orgId, isActive: true },
        select: { id: true },
      })
      if (!assignee) {
        throw validationError("Lead assignee must be an active member of this organization")
      }
    }

    const pipeline = await resolvePipeline(tx, orgId, lead, parsed.data)
    const conversionStage = resolveConversionStage(pipeline, parsed.data.dealStage)
    const convertedAt = new Date()
    const claimed = await tx.lead.updateMany({
      where: {
        AND: [
          visibleWhere,
          { updatedAt: lead.updatedAt },
          { status: { not: "converted" } },
        ],
      },
      data: { status: "converted", convertedAt },
    })
    if (claimed.count !== 1) {
      const currentLead = await tx.lead.findFirst({
        where: { id: leadId, organizationId: orgId },
        select: { status: true },
      })
      if (!currentLead) throw notFoundError("Lead not found")
      if (currentLead.status === "converted") throw validationError("Lead already converted")
      throw staleWriteError()
    }

    // Which company the deal and the contact get (src/lib/leads/lead-company.ts): the card the person
    // chose in the dialog, else the card the lead is linked to, else one found or made by the lead's
    // company text — as before the link existed. The lead keeps the card it was converted with.
    let company: { id: string; name: string } | null = null
    if (parsed.data.companyId) {
      company = await readLinkableCompany(tx, actor, parsed.data.companyId)
    } else if (parsed.data.createCompany !== false) {
      // A name typed in the dialog is a decision against the linked card, not an addition to it.
      if (lead.companyId && !parsed.data.companyName) {
        company = await tx.company.findFirst({
          where: { id: lead.companyId, organizationId: orgId },
          select: { id: true, name: true },
        })
      }
      const byName = parsed.data.companyName ?? lead.companyName
      if (!company && byName) {
        company = await tx.company.findFirst({
          where: {
            organizationId: orgId,
            name: { equals: byName, mode: "insensitive" },
          },
          select: { id: true, name: true },
        }) ?? await tx.company.create({
          data: { organizationId: orgId, name: byName, status: "active", customFields: await newRecordOwnFields(tx, orgId, "company") },
          select: { id: true, name: true },
        })
      }
    }
    const companyId = company?.id
    if (company && lead.companyId !== company.id) {
      await tx.lead.update({
        where: { id: lead.id },
        data: { companyId: company.id, companyName: company.name },
      })
    }

    // The lead's number in every spelling a contact may hold it under: a lead made from a
    // conversation already has its card in «Контакты», written «+994…» whatever the manager typed
    // (src/lib/inbox/lead-contact.ts), and a second card for the same person must not appear here.
    // A lead may hold only its WhatsApp number: that is then the contact's phone, or the quote made next
    // would have nobody's number to go to.
    const contactPhone = lead.phone || lead.phoneWhatsApp
    const phoneSpellings = leadPhoneSpellings(contactPhone)
    const existingContact = lead.email || contactPhone
      ? await tx.contact.findFirst({
          where: {
            organizationId: orgId,
            OR: [
              ...(lead.email ? [{ email: { equals: lead.email, mode: "insensitive" as const } }] : []),
              ...(phoneSpellings.length > 0 ? [{ phone: { in: phoneSpellings } }] : []),
            ],
          },
          orderBy: { createdAt: "asc" },
        })
      : null
    const contact = existingContact ?? await tx.contact.create({
      data: {
        organizationId: orgId,
        fullName: lead.contactName,
        email: lead.email || undefined,
        phone: contactPhone || undefined,
        source: lead.source || undefined,
        companyId,
        customFields: await newRecordOwnFields(tx, orgId, "contact"),
      },
    })
    if (existingContact && companyId && !existingContact.companyId) {
      await tx.contact.update({
        where: { id: existingContact.id },
        data: { companyId },
      })
    }

    // The person's history goes with him: the contact's card reads what was written while he was a lead
    // (src/lib/person-card/feed.ts). After the claim above, so a lead converted twice cannot be re-tied.
    await tx.lead.update({ where: { id: lead.id }, data: { contactId: contact.id } })

    const deal = await withDealEvents(tx, orgId, [], async (t) => {
      const created = await t.deal.create({
        // The code and the organisation's name rule, as for any new deal (src/lib/deals/deal-naming.ts).
        data: await namedDealData(t, orgId, {
          organizationId: orgId,
          name: parsed.data.dealTitle,
          stage: conversionStage?.name || parsed.data.dealStage || "QUALIFIED",
          valueAmount: parsed.data.dealValue ?? lead.estimatedValue ?? 0,
          ...(currency ? { currency } : {}),
          contactId: contact.id,
          companyId,
          pipelineId: pipeline?.id ?? null,
          probability: conversionStage?.probability ?? 25,
          customerNeed: lead.interest || lead.notes || null,
          assignedTo: lead.assignedTo || userId,
          customFields: await carriedOwnFields(t, orgId, { from: "lead", to: "deal", values: lead.customFields, role }),
          // The ad click travels with the sale: a won deal is reported to the
          // organization's ad platform with it (src/lib/ad-conversions/worker.ts).
          ...(lead.adAttribution ? { metadata: { adAttribution: lead.adAttribution, sourceLeadId: lead.id } as Prisma.InputJsonValue } : {}),
        }),
      })
      return { value: created, createdIds: [created.id] }
    })
    const convertedLead = await tx.lead.findFirst({
      where: { id: leadId, organizationId: orgId },
    })
    if (!convertedLead) throw notFoundError("Lead not found")
    await recordConversion(tx, orgId, userId, convertedLead, { dealId: deal.id, contactId: contact.id })

    return {
      result: {
        company: companyId ? { id: companyId } : null,
        contact,
        deal,
        pipeline: pipeline ? { id: pipeline.id, name: pipeline.name } : null,
      },
      convertedLead,
    }
  }
  const transactionResult = execution?.transaction
    ? await executeConversion(execution.transaction)
    : await prisma.$transaction(executeConversion)

  dispatchOrDeferCommandEffects(execution, () => {
    dispatchDealCreatedEffects(orgId, transactionResult.result.deal, userId)
    dispatchLeadConvertedEffects(
      orgId,
      transactionResult.convertedLead,
      transactionResult.result,
    )
  })
  return transactionResult.result
}
