import { NextResponse } from "next/server"
import { z } from "zod"
import { Prisma } from "@prisma/client"
import { discussionFileNames, removeDiscussionFiles } from "@/lib/discussions/files"
import { prisma } from "@/lib/prisma"
import { PAGE_SIZE } from "@/lib/constants"
import { normalizeContractRow, decimalToNumber } from "@/lib/prisma-decimal"
import { CONTRACT_STATUSES } from "@/lib/contract-lifecycle/types"
import { upsertRenewalAlerts } from "@/lib/contract-lifecycle/upsert-renewal-alerts"
import { moveProtocolsWithContractEnd } from "@/lib/clm/protocol-term"
import { withRlsAuth } from "@/lib/with-rls"
import { nonNegativeFinancialAmountSchema } from "@/lib/validation/numeric"
import { SIGNED_COPY_PURPOSE, paperSignerUserId } from "@/lib/clm/paper-signature"
import { TERMINATION_COPY_PURPOSE, TERMINABLE_STATUSES, terminationOfferOf } from "@/lib/clm/contract-closing"
import { originOfContract } from "@/lib/clm/contract-requests"
import { letterNumber } from "@/lib/clm/contract-letters"
import { releaseRenewalSource } from "@/lib/clm/contract-renewal"
import {
  changedTerms,
  deleteBlockedBy,
  deleteDraftInvoices,
  deleteRefusal,
  isContractNumberTaken,
  isSignedContract,
  needsReapproval,
  returnToDraftForReapproval,
  type DeleteBlocker,
} from "@/lib/clm/contract-safety"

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

    // A proposal to end it by agreement still open: the card offers «Расторгнуть с этой даты» (contract-closing.ts).
    const proposal = (TERMINABLE_STATUSES as readonly string[]).includes(contract.status) && !contract.terminationDate
      ? await prisma.contractLetter.findFirst({
        where: { organizationId: orgId, contractId: id, kind: "termination_agreement" },
        orderBy: { number: "desc" },
        select: { number: true, effectiveDate: true },
      })
      : null
    const offer = terminationOfferOf(contract, proposal)
    const terminationOffer = offer ? { ...offer, letter: letterNumber(contract.contractNumber, offer.letterNumber) } : null

    // «Не продлевать»: who turned the auto-renewal off (src/lib/clm/contract-auto-renewal.ts).
    const autoRenewStopper = contract.autoRenewStoppedBy
      ? await prisma.user.findFirst({ where: { id: contract.autoRenewStoppedBy, organizationId: orgId }, select: { name: true, email: true } })
      : null
    const autoRenewStoppedByName = autoRenewStopper?.name || autoRenewStopper?.email || null

    // Which module asked for it (src/lib/clm/contract-requests.ts): a tender, an auction, an order.
    const origin = await originOfContract(orgId, id)

    return NextResponse.json({ success: true, data: { ...normalizeContractRow(contract), history, paperSignature, closing, autoRenewStoppedByName, terminationOffer, origin } })
  } catch (e) {
    console.error(e)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})

export const PUT = withRlsAuth("contracts", "write", async (req, auth, { params }: { params: Promise<{ id: string }> }) => {
  const orgId = auth.orgId
  const { id } = await params
  // A body that is not JSON is the caller's mistake: 400, not a 500 from the parser.
  const body = await req.json().catch(() => undefined)
  if (body === undefined) return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 })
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
    // signed terms change only by an administrator. The other side and the number are terms too
    // (contract-safety-rules.ts, ContractTerm).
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
      // The last day moves under the contract's row lock, read there: the prices that ran until the
      // old one follow it (src/lib/clm/protocol-term.ts).
      let before: { endDate: Date | null } | null = null
      if (scalarPayload.endDate !== undefined) {
        await tx.$queryRaw`SELECT id FROM "contracts" WHERE id = ${id} AND "organizationId" = ${orgId} FOR UPDATE`
        before = await tx.contract.findFirst({ where: { id, organizationId: orgId }, select: { endDate: true } })
      }
      const result = await tx.contract.updateMany({
        where: { id, organizationId: orgId, status: oldContract.status },
        data: scalarPayload,
      })
      if (result.count === 0) return { updateCount: 0 }
      if (before) {
        await moveProtocolsWithContractEnd(tx, { orgId, contractId: id, oldEnd: before.endDate, newEnd: scalarPayload.endDate ?? null })
      }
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
    // The other side by name, old → new: an id says nothing to whoever reads the journal.
    if (changes.companyId || changes.contactId) {
      const partyName = async (companyId: string | null, contactId: string | null): Promise<string> => {
        if (companyId) return (await prisma.company.findFirst({ where: { id: companyId, organizationId: orgId }, select: { name: true } }))?.name ?? companyId
        if (contactId) return (await prisma.contact.findFirst({ where: { id: contactId, organizationId: orgId }, select: { fullName: true } }))?.fullName ?? contactId
        return ""
      }
      try {
        changes.counterparty = {
          old: await partyName(oldContract.companyId, oldContract.contactId),
          new: await partyName(updated?.companyId ?? null, updated?.contactId ?? null),
        }
      } catch {
        // the ids are in the journal either way
      }
    }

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

    // The reminders count from the last day, so they are rescheduled only when it really moved: saving the
    // form with the same date used to bring back reminders that were already sent or withdrawn.
    if (changes.endDate && updated) {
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
    //
    // Under the contract's lock (audit 2026-12-05): the delete cascades to the chain documents, their
    // e-sign envelopes and scans, and unlinks the invoices. A signed protocol or act, or an invoice that
    // went out, keeps the contract (contract-safety.ts, deleteBlockedBy); its never-sent draft invoices
    // go with it. The journal row is written in the same transaction and names who deleted.
    class DeleteRefused extends Error {
      constructor(readonly code: DeleteBlocker | "CONTRACT_STATE_CHANGED") { super(code) }
    }
    let draftInvoices = 0
    const discussionFiles = await discussionFileNames(orgId, { contracts: [id] })
    try {
      await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
        await tx.$queryRaw`SELECT id FROM "contracts" WHERE id = ${id} AND "organizationId" = ${orgId} FOR UPDATE`
        const held = await deleteBlockedBy(tx, orgId, id)
        if (held.blocker) throw new DeleteRefused(held.blocker)
        // An invoice sent between the read above and this delete is not a draft any more: roll back.
        draftInvoices = await deleteDraftInvoices(tx, orgId, held.draftInvoiceIds)
        if (draftInvoices !== held.draftInvoiceIds.length) throw new DeleteRefused("CONTRACT_HAS_INVOICES")
        const result = await tx.contract.deleteMany({
          where: { id, organizationId: orgId, status: contract.status, signedAt: null },
        })
        if (result.count === 0) throw new DeleteRefused("CONTRACT_STATE_CHANGED")
        await releaseRenewalSource(tx, { orgId, contractId: id, sourceId: contract.renewalSourceContractId ?? null })
        await tx.auditLog.create({
          data: {
            organizationId: orgId,
            ...(auth.userId ? { userId: auth.userId } : {}),
            action: "delete",
            entityType: "contract",
            entityId: id,
            entityName: contract.title,
            // Plain JSON: the row carries dates and decimals, and this write now decides the delete.
            oldValue: JSON.parse(JSON.stringify(contract)),
            newValue: { draftInvoicesDeleted: draftInvoices },
          },
        })
      })
    } catch (e) {
      if (e instanceof DeleteRefused) return NextResponse.json({ error: e.code, code: e.code }, { status: 409 })
      throw e
    }

    // «Müzakirə» went with the contract (foreign key); its files are still on the disk.
    await removeDiscussionFiles(discussionFiles)
    return NextResponse.json({ success: true, data: { deleted: id, draftInvoicesDeleted: draftInvoices } })
  } catch (e) {
    console.error(e)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})
