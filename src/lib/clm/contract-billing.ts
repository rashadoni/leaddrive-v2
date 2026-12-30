/**
 * The invoices a price protocol's payment terms make (owner 2026-12-02, mock «Договор после
 * подписи», «Протокол и оплаты»; rules — src/lib/clm/payment-schedule.ts):
 *
 *   a share of the schedule — one line «<contract>: 50 %» for that share of the one-time part,
 *     made by a person's press (`invoiceStage`): after the protocol is signed, after the event
 *     (the press says it happened), after an acceptance act is signed;
 *   the monthly part — the protocol's monthly lines, one invoice a month on its day, made by the
 *     finance job (`issueMonthlyContractInvoices`) for the protocol whose prices hold today.
 *
 * Both are DRAFTS: nothing is sent to the client by itself. The monthly one tells the contract's
 * author (else the admins and managers) in the bell that it is ready to check and send.
 *
 * Both write under the contract's row lock, as «Выставить счёт» does
 * (src/app/api/v1/contracts/[id]/create-invoice), so two presses — or a press and the job — do
 * not make two invoices for one share or one month.
 */
import { planForNewInvoice } from "@/lib/invoices/reminder-default"
import crypto from "crypto"
import { Prisma } from "@prisma/client"
import { prisma, logAudit } from "@/lib/prisma"
import { runWithTenant } from "@/lib/rls-context"
import { generateInvoiceNumber } from "@/lib/invoice-number"
import { calculateDueDate } from "@/lib/invoice-calculations"
import { createNotification } from "@/lib/notifications"
import { checkPermission } from "@/lib/permissions"
import { activeProtocol, toNumber, type DocumentLine, type ProtocolRow } from "@/lib/clm/contract-documents"
import { LINE_SELECT, STAGE_SELECT, lineRow, protocolTerms, type StageRead } from "@/lib/clm/contract-documents-server"
import { NON_COUNTING_INVOICE_STATUSES, invoiceRefusal } from "@/lib/clm/contract-money"
import {
  discountsOf,
  monthDueAt,
  monthLabel,
  monthsOwed,
  sectionOf,
  sectionTotals,
  stageAmounts,
  stageInvoiceable,
  stageState,
  type StageTrigger,
  type Totals,
} from "@/lib/clm/payment-schedule"
import { protocolInvoice } from "@/lib/clm/protocol-invoice"
import { contractRecipientLocale, monthlyInvoiceNotice } from "@/lib/contract-lifecycle/notification-text"
import { contractBilledMonth } from "@/lib/clm/contract-amendment-server"

/** Days to pay as an invoice's terms: «due on receipt» for 0, else so many days. */
export function paymentTermsOf(days: number): { paymentTerms: string; paymentTermsDays: number | null } {
  if (days === 0) return { paymentTerms: "due_on_receipt", paymentTermsDays: null }
  if (days === 15 || days === 30 || days === 45 || days === 60) return { paymentTerms: `net${days}`, paymentTermsDays: null }
  return { paymentTerms: "custom", paymentTermsDays: days }
}

const CONTRACT_SELECT = { id: true, title: true, contractNumber: true, companyId: true, dealId: true, contactId: true, currency: true, status: true, side: true, createdBy: true } as const
type ContractRow = { id: string; title: string; contractNumber: string; companyId: string | null; dealId: string | null; contactId: string | null; currency: string; status: string; side: string; createdBy: string | null }

export type StageInvoiceRefusal =
  | "NOT_FOUND"
  | "CONTRACT_NOT_IN_FORCE"
  | "PURCHASE_CONTRACT"
  | "PROTOCOL_NOT_SIGNED"
  | "STAGE_INVOICED"
  | "NEEDS_ACT"
  | "NOTHING_TO_INVOICE"

/** What a share's invoice says it is for: the one-time services, by name. */
export function shareServices(lines: DocumentLine[]): string {
  return lines.filter((l) => sectionOf(l) === "one_time").map((l) => l.name).join("; ").slice(0, 500)
}

/**
 * The invoice row for one share of the one-time part: one line «<contract №>: 60 %», its amount after the section's
 * discount, the protocol's VAT and days to pay — a draft. The share's own route and «Создать документы» (the advance,
 * made with the contract's documents) write the same row.
 */
export function shareInvoiceData(input: {
  orgId: string
  contract: Pick<ContractRow, "id" | "title" | "contractNumber" | "companyId" | "dealId" | "contactId" | "currency">
  invoiceNumber: string
  share: Totals
  percent: number
  services: string
  vatRate: number
  paymentDays: number
  issueDate: Date
}) {
  const { contract, share, percent, vatRate, issueDate } = input
  const due = paymentTermsOf(input.paymentDays)
  return {
    organizationId: input.orgId,
    invoiceNumber: input.invoiceNumber,
    title: `${contract.title} — ${percent} %`,
    status: "draft",
    contractId: contract.id,
    companyId: contract.companyId ?? undefined,
    dealId: contract.dealId ?? undefined,
    contactId: contract.contactId ?? undefined,
    currency: contract.currency,
    subtotal: new Prisma.Decimal(share.subtotal),
    discountType: "percentage",
    discountValue: new Prisma.Decimal(0),
    discountAmount: new Prisma.Decimal(0),
    taxRate: vatRate,
    includeVat: vatRate > 0,
    taxAmount: new Prisma.Decimal(share.vatAmount),
    totalAmount: new Prisma.Decimal(share.totalAmount),
    paidAmount: new Prisma.Decimal(0),
    balanceDue: new Prisma.Decimal(share.totalAmount),
    ...due,
    issueDate,
    dueDate: calculateDueDate(issueDate, due.paymentTerms, due.paymentTermsDays),
    contractNumber: contract.contractNumber,
    viewToken: crypto.randomUUID(),
    items: {
      create: [{
        name: `${contract.contractNumber}: ${percent} %`,
        description: input.services || undefined,
        quantity: 1,
        unitPrice: new Prisma.Decimal(share.subtotal),
        discount: 0,
        taxRate: null,
        total: new Prisma.Decimal(share.subtotal),
        sortOrder: 0,
      }],
    },
  }
}

/**
 * An invoice for one share of the schedule. For an `event` share the press also records that the
 * event happened (when, by whom). Runs inside the organization's tenant scope.
 */
export async function invoiceStage(
  orgId: string,
  input: { contractId: string; documentId: string; stageId: string; userId: string | null },
): Promise<{ ok: true; invoice: { id: string; invoiceNumber: string }; amount: number } | { ok: false; code: StageInvoiceRefusal }> {
  const contract: ContractRow | null = await prisma.contract.findFirst({ where: { id: input.contractId, organizationId: orgId }, select: CONTRACT_SELECT })
  if (!contract) return { ok: false, code: "NOT_FOUND" }
  if (contract.side === "buy") return { ok: false, code: "PURCHASE_CONTRACT" }
  if (invoiceRefusal(contract.status)) return { ok: false, code: "CONTRACT_NOT_IN_FORCE" }
  const doc = await prisma.contractDocument.findFirst({
    where: { id: input.documentId, contractId: contract.id, organizationId: orgId, kind: "price_protocol" },
    select: {
      id: true, number: true, status: true, vatRate: true, paymentDays: true, billingDay: true, oneTimeDiscountPct: true, monthlyDiscountPct: true,
      lines: { orderBy: { position: "asc" }, select: LINE_SELECT },
      paymentStages: { orderBy: { position: "asc" }, select: STAGE_SELECT },
    },
  })
  const stages = (doc?.paymentStages ?? []) as StageRead[]
  const index = stages.findIndex((s) => s.id === input.stageId)
  if (!doc || index < 0) return { ok: false, code: "NOT_FOUND" }
  if (doc.status !== "signed") return { ok: false, code: "PROTOCOL_NOT_SIGNED" }
  const stage = stages[index]
  const signedAct = stage.trigger === "act"
    ? (await prisma.contractDocument.count({ where: { organizationId: orgId, contractId: contract.id, kind: "acceptance_act", status: "signed" } })) > 0
    : false
  const state = stageState({ trigger: stage.trigger as StageTrigger, invoice: stage.invoice }, { protocolSigned: true, signedAct })
  if (state === "invoiced" || state === "paid") return { ok: false, code: "STAGE_INVOICED" }
  if (state === "needs_act") return { ok: false, code: "NEEDS_ACT" }
  if (!stageInvoiceable(state)) return { ok: false, code: "PROTOCOL_NOT_SIGNED" }

  const lines: DocumentLine[] = doc.lines.map(lineRow)
  const vatRate = toNumber(doc.vatRate) ?? 0
  const terms = protocolTerms(doc)
  // The share is of the one-time part after its discount (src/lib/clm/payment-schedule.ts).
  const share = stageAmounts(sectionTotals(lines, vatRate, discountsOf(doc)).one_time, terms.stages.map((s) => s.percent))[index]
  if (share.totalAmount <= 0) return { ok: false, code: "NOTHING_TO_INVOICE" }
  const percent = terms.stages[index].percent
  const services = shareServices(lines)
  const issueDate = new Date()

  const result = await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
    await tx.$queryRaw`SELECT id FROM "contracts" WHERE id = ${contract.id} AND "organizationId" = ${orgId} FOR UPDATE`
    // Read again under the lock: a second press waited here and finds the first one's invoice.
    const fresh: { invoiceId: string | null; invoice: { status: string } | null } | null = await tx.contractPaymentStage.findFirst({
      where: { id: stage.id, organizationId: orgId },
      select: { invoiceId: true, invoice: { select: { status: true } } },
    })
    if (!fresh) return { refused: "NOT_FOUND" as const }
    if (fresh.invoice && !["cancelled", "refunded"].includes(fresh.invoice.status)) return { refused: "STAGE_INVOICED" as const }
    const invoice = await tx.invoice.create({
      data: { reminderPlan: await planForNewInvoice(orgId), ...shareInvoiceData({ orgId, contract, invoiceNumber: await generateInvoiceNumber(orgId, tx), share, percent, services, vatRate, paymentDays: doc.paymentDays, issueDate }) },
      select: { id: true, invoiceNumber: true },
    })
    const event = stage.trigger === "event" && !stage.eventAt ? { eventAt: issueDate, eventBy: input.userId } : {}
    await tx.contractPaymentStage.updateMany({ where: { id: stage.id, organizationId: orgId }, data: { invoiceId: invoice.id, ...event } })
    return { invoice }
  })
  if ("refused" in result) return { ok: false, code: result.refused as StageInvoiceRefusal }
  logAudit(orgId, "update", "contract", contract.id, contract.contractNumber, {
    newValue: { paymentStage: { protocol: doc.number, percent, trigger: stage.trigger, event: stage.eventText }, invoice: result.invoice.invoiceNumber },
    ...(input.userId ? { userId: input.userId } : {}),
  })
  return { ok: true, invoice: result.invoice, amount: share.totalAmount }
}

/**
 * Contracts whose monthly invoice is made: in force — and «Продлён», up to its own last day. A renewal signed before
 * the old term ended made the old contract «Продлён» at once, and the job stopped invoicing it: the last weeks of the
 * old term were never invoiced (owner 2026-12-07, finishing the 2026-12-05 audit).
 */
export const BILLED_CONTRACT_STATUSES = ["active", "renewing", "renewed"]

const DAY_MS = 86_400_000
const isLive = (status: string) => !(NON_COUNTING_INVOICE_STATUSES as readonly string[]).includes(status)

type Db = Prisma.TransactionClient | typeof prisma

/**
 * Is `month` of the contract taken — may «Выставить счёт» not invoice its monthly lines again? (owner 2026-12-07:
 * a cancelled monthly draft kept its month for ever, and the month could not be invoiced again.)
 *   - an invoice of the contract for that month that counts — yes;
 *   - one that was cancelled or refunded, or deleted (`releasedBillingMonths`) — no, it gave the month back;
 *   - no invoice says it is for that month: as the protocols' `billedMonth` says — invoices made before
 *     2026-12-07 carry no month, and a free trial's months are marked there without one.
 */
export async function contractMonthTaken(db: Db, orgId: string, contractId: string, month: string): Promise<boolean> {
  const marked: Array<{ status: string }> = await db.invoice.findMany({
    where: { organizationId: orgId, contractId, billingMonth: month },
    select: { status: true },
  })
  if (marked.some((invoice) => isLive(invoice.status))) return true
  if (marked.length > 0) return false
  const contract: { releasedBillingMonths: string[] } | null = await db.contract.findFirst({
    where: { id: contractId, organizationId: orgId },
    select: { releasedBillingMonths: true },
  })
  if (contract?.releasedBillingMonths.includes(month)) return false
  const billed = await contractBilledMonth(db, orgId, contractId)
  return Boolean(billed && billed >= month)
}

/**
 * The last day a contract's months are invoiced to: its own last day — or, for a contract renewed early, the
 * day before its renewal starts, so the two do not invoice the same month. Null — no end.
 */
export function contractLastBillingDay(contract: {
  status: string
  endDate: Date | null
  renewedAs: Array<{ startDate: Date | null; status: string }>
}): Date | null {
  if (contract.status !== "renewed") return contract.endDate
  const starts = contract.renewedAs
    .filter((renewal) => renewal.startDate && !["draft", "pending_approval", "approved", "rejected", "cancelled"].includes(renewal.status))
    .map((renewal) => renewal.startDate!.getTime() - DAY_MS)
  const ends = [...starts, ...(contract.endDate ? [contract.endDate.getTime()] : [])]
  return ends.length > 0 ? new Date(Math.min(...ends)) : null
}

type BilledProtocol = ProtocolRow & {
  contractId: string
  signedAt: Date | null
  billingDay: number | null
  billedMonth: string | null
  paymentDays: number
  contract: { status: string; startDate: Date | null; endDate: Date | null; renewedAs: Array<{ startDate: Date | null; status: string }> }
}

/**
 * The finance job's pass: for each contract whose protocols bill monthly, every month owed and not yet invoiced
 * (`monthsOwed`, payment-schedule.ts) — the current one once its day came, and the ones the job missed — each a
 * draft of the monthly lines of the protocol whose prices held on that month's day. Returns how many were made.
 * Runs with RLS bypass, as the finance job does; each write in its tenant's scope.
 */
export async function issueMonthlyContractInvoices(orgId: string, now: Date): Promise<number> {
  const protocols: BilledProtocol[] = await prisma.contractDocument.findMany({
    where: {
      organizationId: orgId,
      kind: "price_protocol",
      status: { not: "cancelled" },
      // A contract of buying owes us nothing.
      contract: { status: { in: BILLED_CONTRACT_STATUSES }, side: "sell" },
    },
    select: {
      id: true, contractId: true, number: true, status: true, validFrom: true, validTo: true, documentDate: true, signedAt: true,
      billingDay: true, billedMonth: true, paymentDays: true,
      contract: { select: { status: true, startDate: true, endDate: true, renewedAs: { select: { startDate: true, status: true } } } },
    },
  })
  const byContract = new Map<string, BilledProtocol[]>()
  for (const p of protocols) byContract.set(p.contractId, [...(byContract.get(p.contractId) ?? []), p])
  let made = 0
  for (const list of byContract.values()) {
    const signed = list.filter((p) => p.status === "signed" && p.billingDay)
    if (signed.length === 0) continue
    // The day of the month: the protocol whose prices hold today, else the newest signed one (an amendment copies it).
    const holding = activeProtocol(list, now)
    const reference = holding?.signed && holding.protocol.billingDay ? holding.protocol : [...signed].sort((a, b) => b.number - a.number)[0]
    const billingDay = reference.billingDay!
    const contract = reference.contract
    // Billing begins with the contract and with its first prices: a contract signed in December to start on
    // 1 January owes nothing for December, though its protocol's prices hold from the day it was made.
    const pricesFrom = Math.min(...signed.map((p) => (p.validFrom ?? p.signedAt ?? p.documentDate).getTime()))
    const firstDay = new Date(Math.max(pricesFrom, contract.startDate?.getTime() ?? pricesFrom))
    // One monthly invoice per contract and month: whichever protocol made a month, the next one starts after it.
    const billed = list.reduce<string | null>((max, p) => (p.billedMonth && (!max || p.billedMonth > max) ? p.billedMonth : max), null)
    const months = monthsOwed({ now, billingDay, billedMonth: billed, firstDay, lastDay: contractLastBillingDay(contract) })
    for (const month of months) {
      // The month is the protocol's whose prices held on its day — the old prices for a month before an amendment.
      const held = activeProtocol(list, monthDueAt(month, billingDay, firstDay))
      if (!held?.signed || !held.protocol.billingDay) continue
      try {
        const done = await runWithTenant(orgId, () => issueMonth(orgId, held.protocol.id, held.protocol.contractId, month, now))
        if (done) made++
      } catch (e) {
        console.error(`[contract-billing] monthly invoice ${month} for protocol ${held.protocol.id} failed:`, e)
      }
    }
  }
  return made
}

async function issueMonth(orgId: string, documentId: string, contractId: string, month: string, now: Date): Promise<boolean> {
  const contract: ContractRow | null = await prisma.contract.findFirst({ where: { id: contractId, organizationId: orgId }, select: CONTRACT_SELECT })
  if (!contract || !BILLED_CONTRACT_STATUSES.includes(contract.status)) return false
  const doc = await prisma.contractDocument.findFirst({
    where: { id: documentId, organizationId: orgId },
    select: { vatRate: true, paymentDays: true, oneTimeDiscountPct: true, monthlyDiscountPct: true, lines: { orderBy: { position: "asc" }, select: LINE_SELECT } },
  })
  const read: DocumentLine[] = (doc?.lines ?? []).map(lineRow)
  const monthly = read.filter((l) => sectionOf(l) === "monthly")
  if (!doc || monthly.length === 0) return false
  const vatRate = toNumber(doc.vatRate) ?? 0
  // The monthly lines at their prices, the monthly section's discount as the invoice's (src/lib/clm/protocol-invoice.ts).
  const made = protocolInvoice(monthly, vatRate, discountsOf(doc))
  if (made.total <= 0) return false
  const due = paymentTermsOf(doc.paymentDays)

  const invoice = await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
    await tx.$queryRaw`SELECT id FROM "contracts" WHERE id = ${contractId} AND "organizationId" = ${orgId} FOR UPDATE`
    // Any protocol of the contract that invoiced this month already — the old one before an amendment — wins.
    const billed = await contractBilledMonth(tx, orgId, contractId)
    if (billed && billed >= month) return null
    // And an invoice that says it is for this month — one «Выставить счёт» made — is that month's.
    const live = await tx.invoice.count({
      where: { organizationId: orgId, contractId, billingMonth: month, status: { notIn: [...NON_COUNTING_INVOICE_STATUSES] } },
    })
    if (live > 0) return null
    // The month is taken first: a second pass that waited here finds it taken and makes nothing.
    const taken = await tx.contractDocument.updateMany({
      where: { id: documentId, organizationId: orgId, status: "signed", OR: [{ billedMonth: null }, { billedMonth: { lt: month } }] },
      data: { billedMonth: month },
    })
    if (taken.count !== 1) return null
    const invoiceNumber = await generateInvoiceNumber(orgId, tx)
    return tx.invoice.create({
      data: {
        reminderPlan: await planForNewInvoice(orgId),
        organizationId: orgId,
        invoiceNumber,
        title: `${contract.title} — ${monthLabel(month)}`,
        status: "draft",
        billingMonth: month,
        contractId,
        companyId: contract.companyId ?? undefined,
        dealId: contract.dealId ?? undefined,
        contactId: contract.contactId ?? undefined,
        currency: contract.currency,
        ...made.money,
        ...due,
        issueDate: now,
        dueDate: calculateDueDate(now, due.paymentTerms, due.paymentTermsDays),
        contractNumber: contract.contractNumber,
        viewToken: crypto.randomUUID(),
        items: { create: made.items },
      },
      select: { id: true, invoiceNumber: true, totalAmount: true },
    })
  })
  if (!invoice) return false
  logAudit(orgId, "update", "contract", contractId, contract.contractNumber, {
    newValue: { monthlyInvoice: { month, invoice: invoice.invoiceNumber } },
  })
  await tellMonthlyInvoice(orgId, contract, { id: invoice.id, invoiceNumber: invoice.invoiceNumber, total: Number(invoice.totalAmount), month })
  return true
}

/** The bell: the contract's author, if they still work here and read invoices; else admins and managers. */
async function tellMonthlyInvoice(orgId: string, contract: ContractRow, invoice: { id: string; invoiceNumber: string; total: number; month: string }) {
  const [organization, people] = await Promise.all([
    prisma.organization.findUnique({ where: { id: orgId }, select: { settings: true } }),
    prisma.user.findMany({
      where: { organizationId: orgId, isActive: true, role: { in: ["admin", "manager"] } },
      select: { id: true, role: true, preferredLanguage: true },
    }),
  ])
  const author = contract.createdBy
    ? await prisma.user.findFirst({ where: { id: contract.createdBy, organizationId: orgId, isActive: true }, select: { id: true, role: true, preferredLanguage: true } })
    : null
  const recipients = author && checkPermission(author.role, "invoices", "read") ? [author] : people
  await Promise.allSettled(
    recipients.map((user: { id: string; preferredLanguage: string | null }) =>
      createNotification({
        organizationId: orgId,
        userId: user.id,
        type: "info",
        ...monthlyInvoiceNotice(contractRecipientLocale(user.preferredLanguage, organization?.settings), {
          contract: contract.contractNumber,
          month: monthLabel(invoice.month),
          invoiceNumber: invoice.invoiceNumber,
          amount: `${invoice.total.toFixed(2)} ${contract.currency}`,
        }),
        entityType: "invoice",
        entityId: invoice.id,
        kind: "contract.monthly_invoice",
        idempotencyKey: `contract-monthly-invoice:${invoice.id}:${user.id}`,
      }),
    ),
  )
}
