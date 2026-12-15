import type { Deal, Prisma } from "@prisma/client"
import { prisma, logAudit } from "@/lib/prisma"
import { requireFieldPermissions } from "@/lib/field-filter"
import { applyRecordFilter } from "@/lib/sharing-rules"
import { executeWorkflows } from "@/lib/workflow-engine"
import { cashbackDueNotice, dealStageNotice } from "@/lib/notifications/crm-notice-text"
import { notifyInLanguage } from "@/lib/notifications/notify-in-language"
import { fireWebhooks } from "@/lib/webhooks"
import { recordStageTransition } from "@/lib/revenue-intelligence/transition-recorder"
import { wonStageNames, lostStageNames } from "@/lib/marketing-attribution/won-stages"
import { autoExitSequenceEnrollments } from "@/lib/sequence-auto-exit"
import { autoStartDealSequences } from "@/lib/sequence-deal-start"
import { decimalToNumber } from "@/lib/prisma-decimal"
import { applyAutoEarn } from "@/lib/loyalty"
import { parseMeddpicc } from "@/lib/meddpicc"
import { canonicalDealStage } from "@/lib/deal-stage-normalization"
import { dealHasLines } from "@/lib/deals/line-items"
import type { CrmCommandActorContext } from "../actor-context"
import {
  dispatchOrDeferCommandEffects,
  type CrmCommandExecutionContext,
} from "../execution-context"
import { CrmCommandError, notFoundError, staleWriteError, validationError } from "../errors"
import { requireWritableFields } from "../field-permissions"
import { updateDealCommandSchema, type UpdateDealCommandInput } from "../schemas/deal"
import { withDealEvents } from "@/lib/deals/deal-events"
import { applyOwnFieldPatch, changesLockedOwnFields, type OwnFieldPatchResult } from "@/lib/custom-fields/own-fields"
import { loadOwnFields, mergeOwnFields, ownFieldError } from "@/lib/custom-fields/own-fields-store"
import { editTouchesDealName, type DealNameStandardPart } from "@/lib/deals/deal-naming"
import { cleanDealNameNote, loadDealNaming, renameDealByRule } from "@/lib/deals/deal-naming-store"

/**
 * Update one deal — the single implementation behind PUT/PATCH
 * /api/v1/deals/:id and a confirmed voice receipt (roadmap C1.13).
 *
 * Moved from the route rather than rewritten, so stage validation rules,
 * revenue-intelligence transitions, attribution, loyalty, cadence auto-exit,
 * activity rows, surveys, notifications and webhooks behave identically for
 * a click and for a voice receipt.
 *
 * Voice is narrower on purpose, and narrow in two different ways depending on
 * which receipt the user confirmed:
 *
 * - `update_deal` edits the deal's own fields and cannot touch the stage, the
 *   pipeline, the probability or the qualification;
 * - `move_deal_stage` moves the deal and can do nothing else. It is a separate
 *   receipt because entering the won stage pays cashback, surveys the customer
 *   and awards loyalty; the destination is resolved server-side against the
 *   stages that deal's pipeline actually has.
 *
 * Either way the payload carries a mandatory `expectedUpdatedAt`, so a deal
 * edited after the user read the receipt is refused, not overwritten.
 */

const VOICE_UPDATE_FIELDS = new Set([
  "name",
  "companyId",
  "contactId",
  "valueAmount",
  "currency",
  "expectedClose",
  "assignedTo",
  "notes",
])

const VOICE_STAGE_FIELDS = new Set(["stage", "lostReason"])

/** What this receipt was allowed to show, and therefore allowed to do. */
function voiceFieldsFor(actor: CrmCommandActorContext): ReadonlySet<string> {
  return actor.voiceAction === "move_deal_stage" ? VOICE_STAGE_FIELDS : VOICE_UPDATE_FIELDS
}

export const dealInclude = {
  company: { select: { id: true, name: true } },
  campaign: { select: { id: true, name: true } },
  teamMembers: true,
} as const

export type UpdatedDeal = Prisma.DealGetPayload<{ include: typeof dealInclude }>

export interface UpdateDealCommandResult {
  entity: UpdatedDeal
}

/** A stage transition refused by the target stage's validation rules (HTTP 422). */
export class DealStageValidationError extends Error {
  constructor(readonly validationErrors: { field: string; message: string }[]) {
    super("Stage transition blocked by validation rules")
    this.name = "DealStageValidationError"
  }
}

function firstValidationMessage(error: { issues: Array<{ message: string }> }): string {
  return error.issues[0]?.message ?? "Invalid deal update"
}

function enforceVoiceContract(input: UpdateDealCommandInput, allowed: ReadonlySet<string>): void {
  if (!input.expectedUpdatedAt) {
    throw validationError("expectedUpdatedAt is required for voice updates")
  }
  const forbiddenFields = Object.keys(input).filter((field) =>
    field !== "expectedUpdatedAt" && !allowed.has(field),
  )
  if (forbiddenFields.length > 0) {
    throw new CrmCommandError(
      "FORBIDDEN_FIELD",
      `Fields are not available to voice updates: ${forbiddenFields.join(", ")}`,
      403,
      { fields: forbiddenFields },
    )
  }
}

export async function updateDealCommand(
  actor: CrmCommandActorContext,
  dealId: string,
  rawInput: unknown,
  execution?: CrmCommandExecutionContext,
): Promise<UpdateDealCommandResult> {
  const parsedInput = updateDealCommandSchema.safeParse(rawInput)
  if (!parsedInput.success) throw validationError(firstValidationMessage(parsedInput.error))
  const isVoice = actor.source === "voice"
  if (isVoice) enforceVoiceContract(parsedInput.data, voiceFieldsFor(actor))

  const { organizationId: orgId, role } = actor
  const id = dealId
  const db = execution?.transaction ?? prisma
  const { expectedUpdatedAt, ...requested } = parsedInput.data
  if (isVoice) {
    const fieldPermissions = await requireFieldPermissions(orgId, role, "deal")
    requireWritableFields(requested as Record<string, unknown>, fieldPermissions, role)
  }
  const parsed = { data: { ...requested } }
  const expectedDate = expectedUpdatedAt ? new Date(expectedUpdatedAt) : null

  // Voice sees only what the user may see, and checks the reviewed version up
  // front. REST keeps its historical organisation scope.
  if (isVoice) {
    const where = await applyRecordFilter(orgId, actor.userId ?? "", role, "deal", {
      id,
      organizationId: orgId,
    })
    const visible = await db.deal.findFirst({ where, select: { id: true, updatedAt: true } })
    if (!visible) throw notFoundError("Deal not found")
    if (expectedDate && visible.updatedAt.getTime() !== expectedDate.getTime()) {
      throw staleWriteError()
    }
    if (parsed.data.assignedTo) {
      const assignee = await db.user.findFirst({
        where: { id: parsed.data.assignedTo, organizationId: orgId, isActive: true },
        select: { id: true },
      })
      if (!assignee) throw validationError("Assignee must be an active member of this organization")
    }
  }

  // Org-ownership guard: Deal.contactId/companyId have NO DB foreign key, so
  // a forged PATCH with a cross-tenant id would write a dangling reference.
  // (NULL clears the field and is allowed.)
  if (parsed.data.contactId) {
    const c = await db.contact.findFirst({
      where: { id: parsed.data.contactId, organizationId: orgId },
      select: { id: true },
    })
    if (!c) throw validationError("Invalid contactId")
  }
  if (parsed.data.companyId) {
    const co = await db.company.findFirst({
      where: { id: parsed.data.companyId, organizationId: orgId },
      select: { id: true },
    })
    if (!co) throw validationError("Invalid companyId")
  }
  if (parsed.data.pipelineId) {
    const pipeline = await db.pipeline.findFirst({
      where: {
        id: parsed.data.pipelineId,
        organizationId: orgId,
        isActive: true,
      },
      select: { id: true },
    })
    if (!pipeline) throw validationError("Invalid pipelineId")
  }

  // ── STAGE VALIDATION RULES ──
  if (parsed.data.stage) {
    // Find PipelineStage matching the target stage name
    const targetPipelineStage = await db.pipelineStage.findFirst({
      where: {
        organizationId: orgId,
        name: parsed.data.stage,
        isActive: true,
        ...(parsed.data.pipelineId ? { pipelineId: parsed.data.pipelineId } : {}),
      },
      include: { validationRules: { where: { isActive: true } } },
    })

    if (targetPipelineStage && targetPipelineStage.validationRules.length > 0) {
      // Load current deal data to check against rules
      const currentDeal = await db.deal.findFirst({
        where: { id, organizationId: orgId },
      })

      if (currentDeal) {
        const errors: { field: string; message: string }[] = []

        for (const rule of targetPipelineStage.validationRules) {
          const fieldValue = (currentDeal as unknown as Record<string, unknown>)[rule.fieldName]

          switch (rule.ruleType) {
            case "required":
              if (!fieldValue && fieldValue !== 0) {
                errors.push({ field: rule.fieldName, message: rule.errorMessage })
              }
              break
            case "min_value":
              if (typeof fieldValue === "number" && rule.ruleValue && fieldValue < parseFloat(rule.ruleValue)) {
                errors.push({ field: rule.fieldName, message: rule.errorMessage })
              }
              break
            case "task_completed": {
              const completedTasks = await db.task.count({
                where: { relatedId: id, status: "completed", organizationId: orgId },
              })
              if (completedTasks === 0) {
                errors.push({ field: rule.fieldName, message: rule.errorMessage })
              }
              break
            }
          }
        }

        if (errors.length > 0) throw new DealStageValidationError(errors)
      }
    }
  }

  /*
   * What the requested stage MEANS, not how it is spelled.
   *
   * Everything below hangs off this: the auto-probability, the timeline
   * wording, the satisfaction survey, the "Сделка выиграна!" push and the
   * cashback notifications. All of them compared against the literal "WON",
   * so an org that renamed its winning stage, or a deal moved to CLOSED_WON,
   * silently got none of it — no survey to the client, no push to the owner,
   * no cashback, and a timeline that said "moved to CLOSED_WON" instead of
   * "won".
   *
   * The names are read only when a stage is actually being set, so ordinary
   * edits pay nothing.
   */
  const [configuredWonStages, configuredLostStages] = parsed.data.stage
    ? await Promise.all([wonStageNames(orgId), lostStageNames(orgId)])
    : [[] as string[], [] as string[]]
  const canonStage = (stage: string | null | undefined) =>
    stage ? canonicalDealStage(stage, configuredWonStages, configuredLostStages) : null
  const requestedStage = canonStage(parsed.data.stage)
  const isWonRequest = requestedStage === "WON"
  const isLostRequest = requestedStage === "LOST"

  // Auto-set probability when stage changes (if not explicitly provided)
  const STAGE_PROBABILITY: Record<string, number> = {
    LEAD: 10, QUALIFIED: 25, PROPOSAL: 50, NEGOTIATION: 75, WON: 100, LOST: 0,
  }
  if (requestedStage && parsed.data.probability === undefined && STAGE_PROBABILITY[requestedStage] !== undefined) {
    parsed.data.probability = STAGE_PROBABILITY[requestedStage]
  }

  // Capture old values before update
  // A12: also pull stageChangedAt + pipelineId + currency so we can
  // record a pipeline_stage_transitions row when stage changes.
  const existing = await db.deal.findFirst({
    where: { id, organizationId: orgId },
    select: {
      stage: true,
      valueAmount: true,
      assignedTo: true,
      name: true,
      stageChangedAt: true,
      pipelineId: true,
      currency: true,
      customFields: true,
      companyId: true,
      contactId: true,
      nameNote: true,
    },
  })

  // «Код и название сделки» (src/lib/deals/deal-naming.ts): while the organisation assembles
  // names by its rule, a name is not typed. The same name sent back unchanged (a form saving
  // every field) is not a change; another one is refused, not silently replaced.
  const naming = await loadDealNaming(db, orgId)
  const nameByRule = naming.name.enabled
  if (nameByRule && parsed.data.name !== undefined) {
    if (existing && parsed.data.name !== existing.name) {
      throw new CrmCommandError(
        "CONFLICT",
        "This organisation assembles deal names by its rule; change the deal's parts or its note instead",
        409,
        { nameByRule: true },
      )
    }
    delete parsed.data.name
  }
  const nameNote = parsed.data.nameNote !== undefined ? cleanDealNameNote(parsed.data.nameNote) : undefined

  // The organisation's own fields: checked against today's definitions before
  // anything is written (src/lib/custom-fields/own-fields.ts).
  let ownFields: Extract<OwnFieldPatchResult, { ok: true }> | null = null
  if (parsed.data.customFields !== undefined && existing) {
    const result = applyOwnFieldPatch({
      defs: await loadOwnFields(db, orgId, "deal"),
      existing: (existing.customFields ?? {}) as Record<string, unknown>,
      patch: parsed.data.customFields,
      mayChangeLocked: changesLockedOwnFields(role),
    })
    if (!result.ok) throw ownFieldError(result.problem)
    ownFields = result
  }

  // A deal with product lines takes its amount from them (src/lib/deals/
  // line-items.ts): a typed amount is ignored, and the currency the lines are
  // priced in cannot change under them.
  if ((parsed.data.valueAmount !== undefined || parsed.data.currency) && existing && await dealHasLines(orgId, id, db)) {
    if (parsed.data.currency && parsed.data.currency !== existing.currency) {
      throw validationError("This deal's amount comes from its product lines; change their prices instead of the currency")
    }
    delete parsed.data.valueAmount
  }

  const deal = await withDealEvents(db, orgId, [id], async (tx) => {
    // The version check and the write are one statement when a reviewed
    // version was supplied: an edit in between is refused, not overwritten.
    const target = expectedDate
      ? { id, organizationId: orgId, updatedAt: expectedDate }
      : { id, organizationId: orgId }
    const data = {
      // A save of own fields alone is still a change to the deal: the row is
      // written (and its version moves) even when no column of its own is.
      ...(ownFields && ownFields.changes.length > 0 && { updatedAt: new Date() }),
      ...(parsed.data.name && { name: parsed.data.name }),
      ...(nameNote !== undefined && { nameNote }),
      ...(parsed.data.companyId !== undefined && { companyId: parsed.data.companyId }),
      ...(parsed.data.campaignId !== undefined && { campaignId: parsed.data.campaignId }),
      ...(parsed.data.pipelineId !== undefined && { pipelineId: parsed.data.pipelineId }),
      ...(parsed.data.stage && { stage: parsed.data.stage }),
      // Only bump stageChangedAt on a REAL stage change — a no-op move
      // (re-setting the current stage) must not reset velocity duration.
      // Keeps single-deal / bulk / sandbox paths consistent.
      ...(parsed.data.stage && existing?.stage !== parsed.data.stage && { stageChangedAt: new Date() }),
      ...(parsed.data.valueAmount !== undefined && { valueAmount: parsed.data.valueAmount }),
      ...(parsed.data.currency && { currency: parsed.data.currency }),
      ...(parsed.data.probability !== undefined && { probability: parsed.data.probability }),
      ...(parsed.data.expectedClose !== undefined && { expectedClose: parsed.data.expectedClose ? new Date(parsed.data.expectedClose) : null }),
      ...(parsed.data.assignedTo && { assignedTo: parsed.data.assignedTo }),
      ...(parsed.data.lostReason && { lostReason: parsed.data.lostReason }),
      // An empty note clears it: the edit window had no way to take a note off a deal.
      ...(parsed.data.notes !== undefined && { notes: parsed.data.notes.trim() ? parsed.data.notes : null }),
      ...(parsed.data.tags !== undefined && { tags: parsed.data.tags }),
      ...(parsed.data.confidenceLevel !== undefined && { confidenceLevel: parsed.data.confidenceLevel }),
      ...(parsed.data.contactId !== undefined && { contactId: parsed.data.contactId }),
      ...(parsed.data.customerNeed && { customerNeed: parsed.data.customerNeed }),
      ...(parsed.data.salesChannel && { salesChannel: parsed.data.salesChannel }),
      // null clears the qualification; otherwise store the normalised shape
      ...(parsed.data.meddpicc !== undefined && {
        meddpicc: parsed.data.meddpicc === null
          ? null
          : (parseMeddpicc(parsed.data.meddpicc) as unknown as Prisma.InputJsonValue),
      }),
    } as Prisma.DealUpdateManyMutationInput
    // A save that changes nothing (a form sending its own fields back as they were) writes nothing — and is
    // still a save of a deal that exists, not «Deal not found»: Prisma answers an empty update with 0 rows.
    const written = Object.keys(data).length === 0
      ? { count: await tx.deal.count({ where: target }) }
      : await tx.deal.updateMany({ where: target, data })
    // Own fields are merged key by key in the database, not written back as a
    // whole object: two people filling different fields of one deal — two cells
    // of the list, one after the other — must not undo each other.
    if (written.count > 0 && ownFields && ownFields.changes.length > 0) {
      await mergeOwnFields(tx, "deal", orgId, id, ownFields)
    }
    // The name assembled again when an edit changed what it is made of — in the same
    // transaction, so the deal is never seen with a new company and its old name.
    if (written.count > 0 && nameByRule && existing) {
      const standard: DealNameStandardPart[] = []
      if (parsed.data.companyId !== undefined && parsed.data.companyId !== existing.companyId) standard.push("company")
      if (parsed.data.contactId !== undefined && parsed.data.contactId !== existing.contactId) standard.push("contact")
      if (parsed.data.assignedTo && parsed.data.assignedTo !== existing.assignedTo) standard.push("owner")
      if (parsed.data.pipelineId !== undefined && parsed.data.pipelineId !== existing.pipelineId) standard.push("pipeline")
      const touched = editTouchesDealName(naming, {
        standard,
        ownFields: ownFields ? ownFields.changes.map((change) => change.field) : [],
        note: nameNote !== undefined && nameNote !== existing.nameNote,
      })
      if (touched) await renameDealByRule(tx, orgId, id, naming)
    }
    return { value: written }
  })

  if (deal.count === 0) {
    if (expectedDate) throw staleWriteError()
    throw notFoundError("Deal not found")
  }

  const updated = await db.deal.findFirst({
    where: { id, organizationId: orgId },
    include: dealInclude,
  })
  if (!updated) throw notFoundError("Deal not found")

  const actorUserId = actor.userId || null
  const dispatchEffects = async () => {
    // A12 Revenue Intelligence — record stage transition (fire-and-forget).
    // Captures every WON/LOST/advance/regress/reopen so the waterfall
    // dashboard + velocity helper have data. Errors logged but don't
    // block the response. Runs only when stage actually changed.
    if (
      parsed.data.stage &&
      existing?.stage &&
      existing.stage !== parsed.data.stage
    ) {
      const fromAmt = decimalToNumber(existing.valueAmount)
      const toAmt = decimalToNumber(updated.valueAmount)
      recordStageTransition(prisma, {
        organizationId: orgId,
        dealId: id,
        pipelineId: updated.pipelineId ?? existing.pipelineId ?? null,
        fromStage: existing.stage,
        toStage: parsed.data.stage,
        fromAmount: fromAmt,
        toAmount: toAmt,
        // Deal.currency is non-nullable with @default("AZN") in schema —
        // the fallback is unreachable but kept defensive. Align with schema default.
        currency: existing.currency ?? "AZN",
        actorUserId,
        priorStageChangedAt: existing.stageChangedAt ?? null,
        // Already resolved above for this request — pass them so a renamed
        // winning stage lands in «Выиграно» on the waterfall, not «Продвинуто».
        wonStageNames: configuredWonStages,
        lostStageNames: configuredLostStages,
      }).catch(() => {
        /* fire-and-forget — recordStageTransition logs internally */
      })
    }

    // C9 #17 — recompute-on-won: a deal entering or leaving a won stage changes
    // the attribution input set, so mark the org's active models dirty for the
    // attribution-drain cron to recompute promptly. Awaited (persist-first: two
    // fast queries) so the marker survives the serverless response; the heavy
    // recompute runs in the drainer. Best-effort — the periodic full-sweep cron
    // is the backstop if this fails.
    if (parsed.data.stage && existing?.stage && existing.stage !== parsed.data.stage) {
      try {
        // По канону, а не по вхождению в список имён: `wonStageNames` — это
        // настроенные стадии ∪ "WON", и CLOSED_WON проходит мимо него так же,
        // как мимо литерала.
        if (isWonRequest || canonStage(existing.stage) === "WON") {
          await prisma.attributionModel.updateMany({
            where: { organizationId: orgId, status: "active" },
            data: { recomputeRequestedAt: new Date() },
          })
        }
      } catch (e) {
        console.warn("[deals/:id] attribution recompute-mark failed:", e)
      }
    }

    // D8 Loyalty — deal-WON auto-earn. Award when a deal NEWLY enters a won stage
    // (not on leaving, not when already won). A DISTINCT 'deal_won' trigger so it
    // never double-awards with the invoice-paid 'purchase' hook — the tenant opts
    // in by creating a deal_won rule. Member = the deal's contact (company-only
    // deals have none → skipped). Fire-and-forget + .catch-wrapped (a loyalty
    // failure must not fail the deal update); RLS tenant context is inherited from
    // the caller's tenant scope. requireAutoEarnEnabled-gated; referenceId=deal.id
    // makes it idempotent (a deal re-entering won never re-awards).
    if (
      parsed.data.stage &&
      existing?.stage &&
      existing.stage !== parsed.data.stage &&
      updated.contactId
    ) {
      try {
        if (isWonRequest && canonStage(existing.stage) !== "WON") {
          applyAutoEarn(prisma, {
            orgId,
            contactId: updated.contactId,
            trigger: "deal_won",
            orderAmount: decimalToNumber(updated.valueAmount),
            currency: updated.currency,
            referenceId: updated.id,
            reason: `Deal "${updated.name}" won`,
            requireAutoEarnEnabled: true,
          }).catch((e) => console.error("[loyalty deal-won]", e))
        }
      } catch (e) {
        console.warn("[deals/:id] deal-won loyalty hook failed:", e)
      }
    }

    // Cadence auto-exit: the deal closed (won OR lost) — keeping its contact in
    // an outbound sequence no longer makes sense. Fire-and-forget like the survey
    // trigger; tenant context is inherited from the caller's tenant scope.
    if (
      parsed.data.stage &&
      existing?.stage &&
      existing.stage !== parsed.data.stage &&
      updated.contactId
    ) {
      try {
        const wasClosed = ["WON", "LOST"].includes(canonStage(existing.stage) ?? "")
        const nowClosed = isWonRequest || isLostRequest
        if (nowClosed && !wasClosed) {
          autoExitSequenceEnrollments({
            organizationId: orgId,
            trigger: "deal_closed",
            contactId: updated.contactId,
          }).catch((e) => console.error("[deals/:id] cadence auto-exit failed:", e))
        }
      } catch (e) {
        console.warn("[deals/:id] cadence auto-exit hook failed:", e)
      }
    }

    // A sequence that starts by itself when a deal reaches this stage (SalesSequence.autoStartStage) —
    // for the deal's contact, in the deal owner's queue. Only on a real move to an open stage.
    if (
      parsed.data.stage &&
      existing?.stage !== parsed.data.stage &&
      updated.contactId &&
      !isWonRequest &&
      !isLostRequest
    ) {
      // Awaited (it never throws): the deal page reads the deal's sequence right after the move.
      await autoStartDealSequences({
        organizationId: orgId,
        actorUserId: actorUserId ?? null,
        dealId: updated.id,
        trigger: { kind: "stage", stage: parsed.data.stage },
      })
    }

    const oldValue: Record<string, unknown> = {}
    const newValue: Record<string, unknown> = {}
    if (parsed.data.stage && existing?.stage !== parsed.data.stage) {
      oldValue.stage = existing?.stage
      newValue.stage = parsed.data.stage
    }
    const existingValueNum = decimalToNumber(existing?.valueAmount)
    if (parsed.data.valueAmount !== undefined && existingValueNum !== parsed.data.valueAmount) {
      oldValue.valueAmount = existingValueNum
      newValue.valueAmount = parsed.data.valueAmount
    }
    if (parsed.data.assignedTo && existing?.assignedTo !== parsed.data.assignedTo) {
      oldValue.assignedTo = existing?.assignedTo
      newValue.assignedTo = parsed.data.assignedTo
    }
    if (updated.name !== existing?.name) {
      oldValue.name = existing?.name
      newValue.name = updated.name
    }
    if (nameNote !== undefined && nameNote !== existing?.nameNote) {
      oldValue.nameNote = existing?.nameNote ?? null
      newValue.nameNote = nameNote
    }
    if (parsed.data.pipelineId !== undefined && existing?.pipelineId !== parsed.data.pipelineId) {
      oldValue.pipelineId = existing?.pipelineId
      newValue.pipelineId = parsed.data.pipelineId
    }
    if (ownFields && ownFields.changes.length > 0) {
      oldValue.customFields = Object.fromEntries(ownFields.changes.map((change) => [change.field, change.from]))
      newValue.customFields = Object.fromEntries(ownFields.changes.map((change) => [change.field, change.to]))
    }
    // fallback: store full patch if no specific fields tracked
    logAudit(orgId, "update", "deal", id, updated.name || "", {
      oldValue: Object.keys(oldValue).length > 0 ? oldValue : undefined,
      newValue: Object.keys(newValue).length > 0 ? newValue : parsed.data,
      userId: actorUserId ?? undefined,
    })

    // Auto-track activity for important changes
    const activityEntries: { type: string; subject: string; description?: string }[] = []
    if (parsed.data.stage && existing?.stage !== parsed.data.stage) {
      activityEntries.push({
        type: "note",
        subject: `Stage: ${existing?.stage} → ${parsed.data.stage}`,
        description: isWonRequest
          ? `Deal "${updated.name}" won!`
          : isLostRequest
          ? `Deal "${updated.name}" lost. ${parsed.data.lostReason ? `Reason: ${parsed.data.lostReason}` : ""}`
          : `Deal "${updated.name}" moved to ${parsed.data.stage}`,
      })
    }
    if (parsed.data.valueAmount !== undefined && existingValueNum !== parsed.data.valueAmount) {
      activityEntries.push({
        type: "note",
        subject: `Value: ${existingValueNum.toLocaleString()} → ${parsed.data.valueAmount.toLocaleString()}`,
      })
    }
    if (parsed.data.assignedTo && existing?.assignedTo !== parsed.data.assignedTo) {
      activityEntries.push({
        type: "note",
        subject: `Assigned to changed`,
      })
    }
    if (activityEntries.length > 0) {
      prisma.activity.createMany({
        data: activityEntries.map(entry => ({
          organizationId: orgId,
          type: entry.type,
          subject: entry.subject,
          description: entry.description,
          relatedType: "deal",
          relatedId: id,
          companyId: updated.companyId || null,
          contactId: updated.contactId || null,
          createdBy: actorUserId,
        })),
      }).catch(() => {})
    }

    // Trigger surveys when the deal transitions into WON.
    if (isWonRequest && canonStage(existing?.stage) !== "WON" && updated.contactId) {
      const { triggerSurveysOnDealWon } = await import("@/lib/survey-triggers")
      triggerSurveysOnDealWon(orgId, updated.contactId).catch(e =>
        console.error("[deals] survey trigger failed:", e),
      )
    }

    // Trigger workflows for updates
    const triggerEvent = parsed.data.stage ? "stage_changed" : "updated"
    executeWorkflows(orgId, "deal", triggerEvent, updated).catch(() => {})

    // Notification for stage change
    if (parsed.data.stage && existing?.stage !== parsed.data.stage) {
      const isWon = isWonRequest
      notifyInLanguage({
        organizationId: orgId,
        type: isWon ? "success" : isLostRequest ? "error" : "info",
        text: dealStageNotice({ name: updated.name, from: existing?.stage, to: parsed.data.stage, outcome: isWon ? "won" : isLostRequest ? "lost" : null }),
        entityType: "deal",
        entityId: id,
        // Deal-won targets the owner (assignedTo) so the best-effort push
        // reaches them; unassigned → org-wide in-app (userId ""), no push.
        // Non-won stage changes stay org-wide + no push (unchanged).
        userId: isWon ? (updated.assignedTo ?? undefined) : undefined,
        push: isWon,
        kind: isWon ? "deal.won" : undefined,
      }).catch(() => {})

      // Cashback notifications when deal is WON
      if (isWonRequest) {
        const rolesWithCashback = await prisma.dealContactRole.findMany({
          where: { dealId: id, cashbackValue: { not: null }, deal: { organizationId: orgId } },
        })
        if (rolesWithCashback.length > 0) {
          const contactIds = rolesWithCashback.map((r: { contactId: string }) => r.contactId)
          const contacts = await prisma.contact.findMany({
            where: { id: { in: contactIds }, organizationId: orgId },
            select: { id: true, fullName: true },
          })
          const contactMap = Object.fromEntries(
            contacts.map((c: { id: string; fullName: string }) => [c.id, c.fullName]),
          )

          for (const r of rolesWithCashback) {
            notifyInLanguage({
              organizationId: orgId,
              type: "warning",
              text: cashbackDueNotice({ deal: updated.name, contact: contactMap[r.contactId], type: r.cashbackType, value: r.cashbackValue }),
              entityType: "deal",
              entityId: id,
            }).catch(() => {})
          }
        }
      }
    }

    fireWebhooks(orgId, "deal.updated", { id: updated.id, name: updated.name, stage: updated.stage, status: updated.status }).catch(() => {})
  }

  if (execution?.transaction) {
    dispatchOrDeferCommandEffects(execution, dispatchEffects)
  } else {
    // Awaited, as the route always did: the attribution marker and cashback
    // notifications were written before the response.
    await dispatchEffects()
  }

  return { entity: updated }
}

export type { Deal }
