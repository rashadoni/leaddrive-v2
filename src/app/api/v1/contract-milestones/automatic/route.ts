/**
 * GET /api/v1/contract-milestones/automatic — the deadlines contracts have by themselves, «из договора» on «Сроки и
 * обязательства» (owner 2026-12-05; the rules — src/lib/clm/contract-auto-deadlines.ts).
 *
 * Nothing here is stored. A row is read from a contract in force (its end, or the last day to object to its
 * auto-renewal) or from an invoice of a contract the client still owes on, within ninety days ahead; it is gone when
 * the contract or the invoice no longer says so.
 *
 * Invoices are another module's: their rows come only to a reader who has Finance and may read invoices
 * (`invoices` in the answer says whether they were asked).
 *
 * The page's «Добавить срок» needs the contracts a deadline may be added to, and its empty state — whether there is
 * any contract at all: `contracts` (not closed, the newest first) and `contractsTotal` come with the rows.
 * requireAuth("contracts", "read"); organization-scoped.
 */
import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { withRlsAuth } from "@/lib/with-rls"
import { checkPermission } from "@/lib/permissions"
import { readerHasModule } from "@/lib/org-module-check"
import { utcDay } from "@/lib/clm/contract-auto-renewal"
import {
  AUTO_DEADLINE_HORIZON_DAYS,
  NO_NEW_DEADLINE_STATUSES,
  NOT_OWED_INVOICE_STATUSES,
  contractOwnDeadline,
  invoiceDeadline,
  type AutoDeadlineRow,
  type DeadlineContractOption,
} from "@/lib/clm/contract-auto-deadlines"

const DAY_MS = 86_400_000
/** The longest notice a contract may ask (AUTO_RENEW_NOTICE_RANGE.max): a contract ending later has no row yet. */
const LONGEST_NOTICE_DAYS = 365
const MAX_ROWS = 500
const MAX_OPTIONS = 300
const IN_FORCE = ["active", "renewing"]

const PARTY = { company: { select: { name: true } }, contact: { select: { fullName: true } } } as const

export const GET = withRlsAuth("contracts", "read", async (_req, auth) => {
  const orgId = auth.orgId
  const now = new Date()
  const horizon = new Date(utcDay(now).getTime() + (AUTO_DEADLINE_HORIZON_DAYS + 1) * DAY_MS)

  try {
    const invoicesShown = checkPermission(auth.role, "invoices", "read") && (await readerHasModule(auth, "finance"))

    const [contracts, invoices, options, contractsTotal] = await Promise.all([
      prisma.contract.findMany({
        where: {
          organizationId: orgId,
          status: { in: IN_FORCE },
          terminationDate: null,
          OR: [
            { autoRenew: false, endDate: { not: null, lte: horizon } },
            { autoRenew: true, endDate: { not: null, lte: new Date(horizon.getTime() + LONGEST_NOTICE_DAYS * DAY_MS) } },
          ],
        },
        orderBy: { endDate: "asc" },
        take: MAX_ROWS,
        select: {
          id: true, contractNumber: true, title: true, status: true, endDate: true, createdBy: true, terminationDate: true,
          autoRenew: true, autoRenewMonths: true, autoRenewNoticeDays: true, autoRenewCount: true, autoRenewedAt: true,
          autoRenewStoppedAt: true, autoRenewKeptFor: true,
          ...PARTY,
        },
      }),
      invoicesShown
        ? prisma.invoice.findMany({
            where: {
              organizationId: orgId,
              contractId: { not: null },
              status: { notIn: [...NOT_OWED_INVOICE_STATUSES] },
              balanceDue: { gt: 0 },
              dueDate: { not: null, lte: horizon },
            },
            orderBy: { dueDate: "asc" },
            take: MAX_ROWS,
            select: {
              id: true, invoiceNumber: true, status: true, balanceDue: true, currency: true, dueDate: true,
              contract: { select: { id: true, contractNumber: true, title: true, status: true, createdBy: true, organizationId: true, ...PARTY } },
            },
          })
        : Promise.resolve([]),
      prisma.contract.findMany({
        where: { organizationId: orgId, status: { notIn: [...NO_NEW_DEADLINE_STATUSES] } },
        orderBy: { createdAt: "desc" },
        take: MAX_OPTIONS,
        select: { id: true, contractNumber: true, title: true, ...PARTY },
      }),
      prisma.contract.count({ where: { organizationId: orgId } }),
    ])

    type Party = { company: { name: string } | null; contact: { fullName: string | null } | null }
    const partyName = (c: Party) => c.company?.name ?? c.contact?.fullName ?? null
    const rows: AutoDeadlineRow[] = []

    for (const contract of contracts) {
      const own = contractOwnDeadline(contract, now)
      if (!own) continue
      rows.push({
        id: `${own.kind}:${contract.id}`,
        kind: own.kind,
        contractId: contract.id,
        contractNumber: contract.contractNumber,
        contractTitle: contract.title,
        counterpartyName: partyName(contract),
        dueAt: own.date.toISOString(),
        ownerUserId: contract.createdBy,
        ownerName: null,
        party: "ours",
        contractInForce: true,
        ...(own.kind === "notice" ? { renewal: { end: own.end.toISOString(), nextEnd: own.nextEnd.toISOString(), months: own.months } } : {}),
      })
    }
    for (const invoice of invoices) {
      const due = invoiceDeadline(invoice, now)
      // An invoice whose contract another organization owns cannot be read under the tenant policy; the check is kept.
      if (!due || !invoice.contract || invoice.contract.organizationId !== orgId) continue
      rows.push({
        id: `invoice:${invoice.id}`,
        kind: "invoice",
        contractId: invoice.contract.id,
        contractNumber: invoice.contract.contractNumber,
        contractTitle: invoice.contract.title,
        counterpartyName: partyName(invoice.contract),
        dueAt: due.toISOString(),
        ownerUserId: invoice.contract.createdBy,
        ownerName: null,
        party: "counterparty",
        contractInForce: IN_FORCE.includes(invoice.contract.status),
        invoice: { id: invoice.id, number: invoice.invoiceNumber, amount: Number(invoice.balanceDue), currency: invoice.currency || "AZN" },
      })
    }

    const ownerIds = [...new Set(rows.map((row) => row.ownerUserId).filter((id): id is string => Boolean(id)))]
    if (ownerIds.length > 0) {
      const owners: Array<{ id: string; name: string | null }> = await prisma.user.findMany({
        where: { id: { in: ownerIds }, organizationId: orgId },
        select: { id: true, name: true },
      })
      const names = new Map(owners.map((owner) => [owner.id, owner.name]))
      for (const row of rows) row.ownerName = row.ownerUserId ? names.get(row.ownerUserId) ?? null : null
    }

    rows.sort((a, b) => a.dueAt.localeCompare(b.dueAt))
    const contractOptions: DeadlineContractOption[] = options.map((c: { id: string; contractNumber: string | null; title: string | null } & Party) => ({
      id: c.id,
      contractNumber: c.contractNumber,
      title: c.title,
      counterpartyName: partyName(c),
    }))
    return NextResponse.json({ success: true, data: { rows, invoices: invoicesShown, contracts: contractOptions, contractsTotal } })
  } catch (e) {
    console.error("[contract-milestones/automatic GET]", e)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})
