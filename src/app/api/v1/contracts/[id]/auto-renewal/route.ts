/**
 * PUT /api/v1/contracts/:id/auto-renewal — a contract's auto-renewal, from its
 * card (owner 2026-12-01, mock «Автопродление»; rules in
 * src/lib/clm/contract-auto-renewal.ts).
 *
 *   { action: "enable", months, noticeDays }  the contract's clause, written down
 *   { action: "stop" }                         «Не продлевать»: it ends on its date
 *   { action: "resume" }                       «Включить снова», as it was before the stop
 *   { action: "keep" }                         «Пусть продлевается»: decided for this term
 *
 * Who may what follows the contract's other terms (src/lib/clm/contract-safety.ts):
 *   • «enable» writes a term of the contract. On a signed contract that is an
 *     administrator's (403 SIGNED_EDIT_ADMIN_ONLY); on one in approval or
 *     approved it sends the contract back to draft, and only once the person
 *     has seen that (409 REAPPROVAL_REQUIRED, then `confirmReapproval`).
 *   • «stop», «resume» and «keep» on a contract in force are a decision about
 *     the term, not a new term: anyone who may change contracts, and the audit
 *     log says who. Stopping an unsigned contract is an edit like «enable».
 *
 * A closed contract (expired, terminated, cancelled, renewed) is refused: its
 * term no longer runs.
 */
import { NextResponse } from "next/server"
import { z } from "zod"
import { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { withRlsAuth } from "@/lib/with-rls"
import { isSignedContract, needsReapproval, returnToDraftForReapproval } from "@/lib/clm/contract-safety"
import { autoRenewClosed, validAutoRenewMonths, validAutoRenewNoticeDays } from "@/lib/clm/contract-auto-renewal"
import { upsertRenewalAlerts } from "@/lib/contract-lifecycle/upsert-renewal-alerts"

const bodySchema = z.object({
  action: z.enum(["enable", "stop", "resume", "keep"]),
  months: z.number().optional(),
  noticeDays: z.number().optional(),
  /** The person saw that an approved contract goes back to draft. */
  confirmReapproval: z.boolean().optional(),
})

const refuse = (code: string, status: number, extra: Record<string, unknown> = {}) => NextResponse.json({ error: code, code, ...extra }, { status })

const VIEW = {
  id: true,
  status: true,
  endDate: true,
  autoRenew: true,
  autoRenewMonths: true,
  autoRenewNoticeDays: true,
  autoRenewCount: true,
  autoRenewedAt: true,
  autoRenewStoppedAt: true,
  autoRenewStoppedBy: true,
  autoRenewKeptFor: true,
} as const

export const PUT = withRlsAuth("contracts", "write", async (req, auth, { params }: { params: Promise<{ id: string }> }) => {
  const orgId = auth.orgId
  const { id } = await params
  const parsed = bodySchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return refuse("INVALID_REQUEST", 400)
  const input = parsed.data

  try {
    const contract = await prisma.contract.findFirst({
      where: { id, organizationId: orgId },
      select: { ...VIEW, title: true, signedAt: true },
    })
    if (!contract) return NextResponse.json({ error: "Not found" }, { status: 404 })
    if (autoRenewClosed(contract.status)) return refuse("CONTRACT_CLOSED", 409, { status: contract.status })

    const now = new Date()
    const signed = isSignedContract(contract)
    const isAdmin = auth.role === "admin" || auth.role === "superadmin"
    let data: Prisma.ContractUpdateManyMutationInput
    let reason: string
    /** A term of the contract changes: an unsigned contract in approval goes back to draft. */
    let changesTerms = false

    if (input.action === "enable") {
      if (!validAutoRenewMonths(input.months) || !validAutoRenewNoticeDays(input.noticeDays)) return refuse("INVALID_TERMS", 400)
      if (!contract.endDate) return refuse("NO_END_DATE", 409)
      const same = contract.autoRenew && contract.autoRenewMonths === input.months && contract.autoRenewNoticeDays === input.noticeDays
      if (!same && signed && !isAdmin) return refuse("SIGNED_EDIT_ADMIN_ONLY", 403)
      changesTerms = !same
      data = { autoRenew: true, autoRenewMonths: input.months, autoRenewNoticeDays: input.noticeDays, autoRenewStoppedAt: null, autoRenewStoppedBy: null, autoRenewKeptFor: null }
      reason = "auto_renewal_enabled"
    } else if (input.action === "stop") {
      if (!contract.autoRenew) return refuse("NOT_AUTO_RENEWING", 409)
      changesTerms = !signed
      // On a contract in force the stop is remembered — who and when; on one that never took effect it is an edit.
      data = signed
        ? { autoRenew: false, autoRenewStoppedAt: now, autoRenewStoppedBy: auth.userId ?? null, autoRenewKeptFor: null }
        : { autoRenew: false, autoRenewStoppedAt: null, autoRenewStoppedBy: null, autoRenewKeptFor: null }
      reason = "auto_renewal_stopped"
    } else if (input.action === "resume") {
      if (contract.autoRenew || !contract.autoRenewStoppedAt || !contract.autoRenewMonths || contract.autoRenewNoticeDays === null) return refuse("NOT_STOPPED", 409)
      if (!contract.endDate) return refuse("NO_END_DATE", 409)
      data = { autoRenew: true, autoRenewStoppedAt: null, autoRenewStoppedBy: null }
      reason = "auto_renewal_resumed"
    } else {
      if (!contract.autoRenew || !contract.endDate || !signed) return refuse("NOT_AUTO_RENEWING", 409)
      data = { autoRenewKeptFor: contract.endDate }
      reason = "auto_renewal_kept"
    }

    const reapproval = changesTerms && needsReapproval(contract)
    if (reapproval && !input.confirmReapproval) return refuse("REAPPROVAL_REQUIRED", 409, { status: contract.status })

    const outcome = await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
      // Only the contract that was read: a status or an end date changed meanwhile is another decision's.
      const moved = await tx.contract.updateMany({
        where: { id, organizationId: orgId, status: contract.status, endDate: contract.endDate, autoRenew: contract.autoRenew },
        data,
      })
      if (moved.count !== 1) return { ok: false as const }
      const returnedToDraft = reapproval
        ? await returnToDraftForReapproval(tx, { orgId, contractId: id, reason: "terms_changed", actorUserId: auth.userId ?? null, at: now })
        : false
      await tx.auditLog.create({
        data: {
          organizationId: orgId,
          ...(auth.userId ? { userId: auth.userId } : {}),
          action: "update",
          entityType: "contract",
          entityId: id,
          entityName: contract.title,
          oldValue: { autoRenew: { old: contract.autoRenew, new: data.autoRenew ?? contract.autoRenew } },
          newValue: {
            reason,
            ...(input.action === "enable" ? { months: input.months, noticeDays: input.noticeDays } : {}),
            ...(returnedToDraft ? { status: "draft", returnedToDraft: true } : {}),
          },
        },
      })
      return { ok: true as const, returnedToDraft }
    })
    if (!outcome.ok) return refuse("CONFLICT", 409)

    // The reminders follow: from the last day to object while it renews, from the end once it does not.
    if (input.action !== "keep") {
      await upsertRenewalAlerts(orgId, id, contract.endDate ?? null, now).catch((e: unknown) =>
        console.error("[contracts auto-renewal] reminders not rescheduled:", e),
      )
    }

    const updated = await prisma.contract.findFirst({ where: { id, organizationId: orgId }, select: VIEW })
    return NextResponse.json({ success: true, data: { contract: updated, ...(outcome.returnedToDraft ? { returnedToDraft: true } : {}) } })
  } catch (e) {
    console.error("[contracts/:id/auto-renewal PUT]", e)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})
