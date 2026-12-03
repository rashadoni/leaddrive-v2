import { NextResponse } from "next/server"
import { z } from "zod"
import { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { PAGE_SIZE } from "@/lib/constants"
import { normalizeContractRow, decimalToNumber } from "@/lib/prisma-decimal"
import { CONTRACT_STATUSES } from "@/lib/contract-lifecycle/types"
import { upsertRenewalAlerts } from "@/lib/contract-lifecycle/upsert-renewal-alerts"
import { withRlsAuth } from "@/lib/with-rls"
import { nonNegativeFinancialAmountSchema } from "@/lib/validation/numeric"
import { SIGNED_COPY_PURPOSE, paperSignerUserId } from "@/lib/clm/paper-signature"
import { TERMINATION_COPY_PURPOSE } from "@/lib/clm/contract-closing"
import { releaseRenewalSource } from "@/lib/clm/contract-renewal"
import { changedTerms, deleteRefusal, isContractNumberTaken, isSignedContract, needsReapproval, returnToDraftForReapproval } from "@/lib/clm/contract-safety"

const updateContractSchema = z.object({
  contractNumber: z.string().optional(),
  title: z.string().optional(),
  companyId: z.string().nullable().optional(),
  dealId: z.string().nullable().optional(),
  contactId: z.string().nullable().optional(),
  type: z.string().optional(),
  status: z.enum(CONTRACT_STATUSES).optional(),
  startDate: z.string().optional(),
  endDate: z.string().nullable().optional(),
  valueAmount: nonNegativeFinancialAmountSchema.optional(),
  currency: z.string().optional(),
  notes: z.string().optional(),
  tagIds: z.array(z.string()).optional(),
  /** «Сохранить и вернуть в черновик»: the person saw that the contract goes back to approval. */
  confirmReapproval: z.boolean().optional(),
})

export const GET = withRlsAuth("contracts", "read", async (req, auth, { params }: { params: Promise<{ id: string }> }) => {
  const orgId = auth.orgId
  const { id } = await params

  try {
    // NOTE: This route uses `include` (relations only), so every base
    // Contract column is returned by default — including
    // `spawnedFromQuoteId` which the detail page at
    // `src/app/(dashboard)/contracts/[id]/page.tsx` consumes to render
    // the "Auto-spawned from quote" provenance backlink (slice-3
    // piece-4.5). If you ever convert this to `select:`, you MUST
    // include `spawnedFromQuoteId: true` or the chip silently disappears.
    const contract = await prisma.contract.findFirst({
      where: { id, organizationId: orgId },
      include: {
        company: { select: { id: true, name: true } },
        deal: { select: { id: true, name: true } },
        // The number and the address fill in the «send for signature» window:
        // the counterparty's contact is who usually signs.
        contact: { select: { id: true, fullName: true, phone: true, email: true } },
        // FIX 2: org-filter tag reads — defense-in-depth vs implicit m2m
        tags: { where: { organizationId: orgId }, select: { id: true, name: true, color: true } },
        // «Продление» (src/lib/clm/contract-renewal.ts): the contract this one renews, and its renewals.
        renewalSource: { select: { id: true, contractNumber: true, status: true } },
        renewedAs: {
          where: { organizationId: orgId },
          orderBy: { createdAt: "desc" },
          select: { id: true, contractNumber: true, status: true },
        },
        approvalStages: {
          orderBy: { order: "asc" },
          select: {
            id: true,
            order: true,
            label: true,
            status: true,
            assigneeUserId: true,
            assigneeRole: true,
            slaHours: true,
            dueAt: true,
            escalationLevel: true,
            decidedAt: true,
            decidedBy: true,
            // since when a stage waits: the card's «sent on <day>» reads it
            createdAt: true,
          },
        },
      },
    })
    if (!contract) return NextResponse.json({ error: "Not found" }, { status: 404 })

    // Fetch history from audit log
    const history = await prisma.auditLog.findMany({
      where: { organizationId: orgId, entityType: "contract", entityId: id },
      orderBy: { createdAt: "desc" },
      take: PAGE_SIZE.DEFAULT,
    })

    // «Подписан на бумаге»: who recorded it and the scan (src/lib/clm/paper-signature.ts).
    const paperSignerId = paperSignerUserId(contract.signedBy)
    const paperSignature = paperSignerId && contract.signedAt
      ? await (async () => {
        const [signer, scan] = await Promise.all([
          prisma.user.findFirst({ where: { id: paperSignerId, organizationId: orgId }, select: { name: true, email: true } }),
          prisma.contractFile.findFirst({
            where: { contractId: id, organizationId: orgId, purpose: SIGNED_COPY_PURPOSE },
            orderBy: { createdAt: "desc" },
            select: { id: true, fileName: true, originalName: true, mimeType: true },
          }),
        ])
        return { signedAt: contract.signedAt, recordedBy: signer?.name || signer?.email || null, file: scan }
      })()
      : null

    // Termination or cancellation: who recorded it and the signed agreement (src/lib/clm/contract-closing.ts).
    const closing = contract.closedBy
      ? await (async () => {
        const [closer, agreement] = await Promise.all([
          prisma.user.findFirst({ where: { id: contract.closedBy, organizationId: orgId }, select: { name: true, email: true } }),
          contract.terminationDate
            ? prisma.contractFile.findFirst({
              where: { contractId: id, organizationId: orgId, purpose: TERMINATION_COPY_PURPOSE },
              orderBy: { createdAt: "desc" },
              select: { id: true, fileName: true, originalName: true, mimeType: true },
            })
            : null,
        ])
        return { recordedBy: closer?.name || closer?.email || null, file: agreement }
      })()
      : null

    // «Не продлевать»: who turned the auto-renewal off (src/lib/clm/contract-auto-renewal.ts).
    const autoRenewStopper = contract.autoRenewStoppedBy
      ? await prisma.user.findFirst({ where: { id: contract.autoRenewStoppedBy, organizationId: orgId }, select: { name: true, email: true } })
      : null
    const autoRenewStoppedByName = autoRenewStopper?.name || autoRenewStopper?.email || null

    return NextResponse.json({ success: true, data: { ...normalizeContractRow(contract), history, paperSignature, closing, autoRenewStoppedByName } })
  } catch (e) {
    console.error(e)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})

export const PUT = withRlsAuth("contracts", "write", async (req, auth, { params }: { params: Promise<{ id: string }> }) => {
  const orgId = auth.orgId
  const { id } = await params
  const body = await req.json()
  const parsed = updateContractSchema.safeParse(body)
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 })

  try {
    // Get old values for audit
    const oldContract = await prisma.contract.findFirst({ where: { id, organizationId: orgId } })
    if (!oldContract) return NextResponse.json({ error: "Not found" }, { status: 404 })

    if (parsed.data.status !== undefined && parsed.data.status !== oldContract.status) {
      return NextResponse.json(
        {
          error: "Contract status must be changed through lifecycle actions",
          code: "LIFECYCLE_ACTION_REQUIRED",
        },
        { status: 409 },
      )
    }

    // Cross-tenant FK guard: validate any supplied companyId/dealId/contactId belong
    // to this org BEFORE the $transaction. Only check FKs present in the payload
    // (null means explicit clear — skip validation; undefined means not supplied).
    if (parsed.data.companyId != null && parsed.data.companyId !== undefined) {
      const c = await prisma.company.findFirst({
        where: { id: parsed.data.companyId, organizationId: orgId },
        select: { id: true },
      })
      if (!c) return NextResponse.json({ error: "Company not found in this tenant" }, { status: 404 })
    }
    if (parsed.data.dealId != null && parsed.data.dealId !== undefined) {
      const d = await prisma.deal.findFirst({
        where: { id: parsed.data.dealId, organizationId: orgId },
        select: { id: true },
      })
      if (!d) return NextResponse.json({ error: "Deal not found in this tenant" }, { status: 404 })
    }
    if (parsed.data.contactId != null && parsed.data.contactId !== undefined) {
      const ct = await prisma.contact.findFirst({
        where: { id: parsed.data.contactId, organizationId: orgId },
        select: { id: true },
      })
      if (!ct) return NextResponse.json({ error: "Contact not found in this tenant" }, { status: 404 })
    }

    // Cross-tenant guard: if tagIds supplied, verify ALL belong to this org
    if (parsed.data.tagIds !== undefined) {
      if (parsed.data.tagIds.length > 0) {
        const tagCount = await prisma.contractTag.count({
          where: { id: { in: parsed.data.tagIds }, organizationId: orgId },
        })
        if (tagCount !== parsed.data.tagIds.length) {
          return NextResponse.json({ error: "One or more tags not found in this organization" }, { status: 400 })
        }
      }
    }

    // «Опасные места» (src/lib/clm/contract-safety.ts): approved terms do not change past approval,
    // signed terms change only by an administrator.
    const terms = changedTerms(oldContract, parsed.data)
    const reapprove = terms.length > 0 && needsReapproval(oldContract)
    if (reapprove && parsed.data.confirmReapproval !== true) {
      return NextResponse.json({ error: "REAPPROVAL_REQUIRED", code: "REAPPROVAL_REQUIRED", fields: terms }, { status: 409 })
    }
    if (terms.length > 0 && isSignedContract(oldContract) && auth.role !== "admin" && auth.role !== "superadmin") {
      return NextResponse.json({ error: "SIGNED_EDIT_ADMIN_ONLY", code: "SIGNED_EDIT_ADMIN_ONLY", fields: terms }, { status: 403 })
    }

    // Separate scalar data from tagIds (updateMany doesn't support relation writes)
    const { tagIds: newTagIds, status: _ignoredStatus, confirmReapproval: _confirm, ...scalarData } = parsed.data

    // FIX 4: wrap scalar update + tag.set in ONE $transaction — prevents partial
    // apply where the scalar write commits but the tag write fails (or vice-versa).
    const scalarPayload = {
      ...scalarData,
      companyId: scalarData.companyId === null ? null : scalarData.companyId || undefined,
      dealId: scalarData.dealId === null ? null : scalarData.dealId || undefined,
      contactId: scalarData.contactId === null ? null : scalarData.contactId || undefined,
      startDate: scalarData.startDate ? new Date(scalarData.startDate) : undefined,
      // null → explicitly clear the date; undefined → not in payload, leave as-is
      endDate: scalarData.endDate === null
        ? null
        : scalarData.endDate
        ? new Date(scalarData.endDate)
        : undefined,
      // A contract without an end has no term to renew: clearing the date takes
      // the auto-renewal with it (the database refuses the pair otherwise).
      ...(scalarData.endDate === null ? { autoRenew: false, autoRenewKeptFor: null } : {}),
    }

    let returnedToDraft = false
    let updateCount = 0
    try {
    ;({ updateCount } = await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
      const result = await tx.contract.updateMany({
        where: { id, organizationId: orgId, status: oldContract.status },
        data: scalarPayload,
      })
      if (result.count === 0) return { updateCount: 0 }
      if (reapprove) {
        returnedToDraft = await returnToDraftForReapproval(tx, { orgId, contractId: id, reason: "contract_changed", actorUserId: auth.userId ?? null, at: new Date() })
      }

      // Tag assignment — use update (not updateMany) to support relation writes
      if (newTagIds !== undefined) {
        await tx.contract.update({
          where: { id },
          data: {
            tags: { set: newTagIds.map((tagId: string) => ({ id: tagId })) },
          },
        })
      }
      return { updateCount: result.count }
    }))
    } catch (e) {
      if (isContractNumberTaken(e)) {
        return NextResponse.json({ error: "CONTRACT_NUMBER_TAKEN", code: "CONTRACT_NUMBER_TAKEN" }, { status: 409 })
      }
      throw e
    }

    if (updateCount === 0) {
      const stillExists = await prisma.contract.findFirst({
        where: { id, organizationId: orgId },
        select: { id: true },
      })
      if (stillExists) {
        return NextResponse.json(
          {
            error: "Contract changed while saving. Refresh and try again.",
            code: "CONTRACT_STATE_CHANGED",
          },
          { status: 409 },
        )
      }

      return NextResponse.json({ error: "Not found" }, { status: 404 })
    }

    const updated = await prisma.contract.findFirst({ where: { id, organizationId: orgId } })

    // Log changes to audit
    const changes: Record<string, { old: any; new: any }> = {}
    const fields = ["contractNumber", "title", "companyId", "dealId", "contactId", "type", "status", "currency", "notes"] as const
    for (const f of fields) {
      const oldVal = (oldContract as any)[f]
      const newVal = (updated as any)[f]
      if (String(oldVal ?? "") !== String(newVal ?? "")) {
        changes[f] = { old: oldVal, new: newVal }
      }
    }
    // valueAmount: compare as numbers to avoid Decimal/float string mismatch
    const oldAmount = decimalToNumber(oldContract.valueAmount)
    const newAmount = decimalToNumber(updated?.valueAmount)
    if (oldAmount !== newAmount) {
      changes.valueAmount = { old: oldAmount, new: newAmount }
    }
    // Check dates separately
    const oldStart = oldContract.startDate?.toISOString().split("T")[0] || ""
    const newStart = updated?.startDate?.toISOString().split("T")[0] || ""
    if (oldStart !== newStart) changes.startDate = { old: oldStart, new: newStart }
    const oldEnd = oldContract.endDate?.toISOString().split("T")[0] || ""
    const newEnd = updated?.endDate?.toISOString().split("T")[0] || ""
    if (oldEnd !== newEnd) changes.endDate = { old: oldEnd, new: newEnd }

    if (Object.keys(changes).length > 0) {
      await prisma.auditLog.create({
        data: {
          organizationId: orgId,
          ...(auth.userId ? { userId: auth.userId } : {}),
          action: "update",
          entityType: "contract",
          entityId: id,
          entityName: updated?.title || oldContract.title,
          oldValue: changes,
          newValue: { ...parsed.data, ...(returnedToDraft ? { status: "draft", reason: "reapproval_required" } : {}) },
        },
      }).catch(() => {}) // non-critical
    }

    // Re-schedule renewal alerts whenever endDate is part of the update
    // payload (even if unchanged — upsert is idempotent). This also handles
    // the case where endDate is moved forward/backward.
    if ("endDate" in parsed.data && updated) {
      upsertRenewalAlerts(orgId, id, updated.endDate ?? null).catch((err) =>
        console.error("[contracts PUT] upsertRenewalAlerts failed:", err),
      )
    }

    return NextResponse.json({ success: true, data: updated ? normalizeContractRow(updated) : null, ...(returnedToDraft ? { returnedToDraft: true } : {}) })
  } catch (e) {
    console.error(e)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})

export const DELETE = withRlsAuth("contracts", "delete", async (_req, auth, { params }: { params: Promise<{ id: string }> }) => {
  const orgId = auth.orgId
  const { id } = await params

  try {
    const contract = await prisma.contract.findFirst({ where: { id, organizationId: orgId } })
    if (!contract) return NextResponse.json({ error: "Not found" }, { status: 404 })
    // A signed contract — or one ever in force — is terminated or cancelled, not deleted: the delete
    // would take its signed versions and the e-sign trail with it (src/lib/clm/contract-safety.ts).
    const locked = deleteRefusal(contract)
    if (locked) return NextResponse.json({ error: locked, code: locked, status: contract.status }, { status: 409 })
    // Guarded on what was read: a contract signed in the meantime is not deleted either. A deleted
    // renewal draft gives its source back: «Продлевается» → «Активный» (contract-renewal.ts).
    const deleted = await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
      const result = await tx.contract.deleteMany({
        where: { id, organizationId: orgId, status: contract.status, signedAt: null },
      })
      if (result.count === 0) return false
      await releaseRenewalSource(tx, { orgId, contractId: id, sourceId: contract.renewalSourceContractId ?? null })
      return true
    })
    if (!deleted) return NextResponse.json({ error: "CONTRACT_STATE_CHANGED", code: "CONTRACT_STATE_CHANGED" }, { status: 409 })

    // Log deletion
    if (contract) {
      await prisma.auditLog.create({
        data: {
          organizationId: orgId,
          action: "delete",
          entityType: "contract",
          entityId: id,
          entityName: contract.title,
          oldValue: contract as any,
        },
      }).catch(() => {})
    }

    return NextResponse.json({ success: true, data: { deleted: id } })
  } catch (e) {
    console.error(e)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})
