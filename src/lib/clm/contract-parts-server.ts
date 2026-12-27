/**
 * A contract in two parts as its Əlavə №1 holds it (src/lib/clm/contract-parts.ts): what the money block shows
 * («Birdəfəlik X · Hər ay Y × N») and what «Создать документы» makes for it — the advance, the share of the one-time
 * part due at signing, and nothing else (owner 2026-12-08, mock «Договор из разовой и ежемесячной части»).
 *
 * A protocol in sections is invoiced by its own rules, and the pack's single invoice of every line would mix the
 * monthly lines with the one-time ones: the monthly invoices are the finance job's, month by month
 * (`issueMonthlyContractInvoices`), the rest of the one-time part follows its payment order (`invoiceStage`). So for
 * such a contract the pack makes the first «at signing» share's invoice — a draft, as everything the pack makes, and
 * held from the client until the contract takes effect (src/lib/clm/invoice-hold.ts).
 */
import { planForNewInvoice } from "@/lib/invoices/reminder-default"
import { Prisma } from "@prisma/client"
import { prisma, logAudit } from "@/lib/prisma"
import { generateInvoiceNumber } from "@/lib/invoice-number"
import { lineAmount, toNumber, type DocumentLine } from "@/lib/clm/contract-documents"
import { LINE_SELECT, STAGE_SELECT, lineRow, protocolTerms, type StageRead } from "@/lib/clm/contract-documents-server"
import { shareInvoiceData, shareServices } from "@/lib/clm/contract-billing"
import { NON_COUNTING_INVOICE_STATUSES } from "@/lib/clm/contract-money"
import { DEFAULT_PAYMENT_DAYS, discountsOf, discountsToStore, protocolTotals, sectionTotals, stageAmounts, type StageTrigger } from "@/lib/clm/payment-schedule"
import { defaultBillingDay, monthlyInvoices, partsProtocolLines, type ContractPartsInput, type ContractPartsView } from "@/lib/clm/contract-parts"

export type { ContractPartsView }
import { packStatusRefusal } from "@/lib/clm/document-pack"

type Db = Prisma.TransactionClient | typeof prisma


const PROTOCOL_SELECT = {
  id: true,
  number: true,
  status: true,
  currency: true,
  vatRate: true,
  billingDay: true,
  paymentDays: true,
  oneTimeDiscountPct: true,
  monthlyDiscountPct: true,
  lines: { orderBy: { position: "asc" }, select: LINE_SELECT },
  paymentStages: { orderBy: { position: "asc" }, select: STAGE_SELECT },
} as const

type ProtocolRead = {
  id: string
  number: number
  status: string
  currency: string
  vatRate: unknown
  billingDay: number | null
  paymentDays: number
  oneTimeDiscountPct: unknown
  monthlyDiscountPct: unknown
  lines: Array<Parameters<typeof lineRow>[0]>
  paymentStages: StageRead[]
}

const counts = (status: string | undefined | null) => Boolean(status) && !(NON_COUNTING_INVOICE_STATUSES as readonly string[]).includes(status!)

/** The newest protocol that is not cancelled and whose lines are in sections; null — the contract is not in two parts. */
async function sectionedProtocol(db: Db, orgId: string, contractId: string): Promise<ProtocolRead | null> {
  const protocols: ProtocolRead[] = await db.contractDocument.findMany({
    where: { organizationId: orgId, contractId, kind: "price_protocol", status: { not: "cancelled" } },
    orderBy: { number: "desc" },
    select: PROTOCOL_SELECT,
  })
  return protocols.find((p) => p.lines.some((line) => line.section === "one_time" || line.section === "monthly")) ?? null
}

function viewOf(
  protocol: ProtocolRead,
  contract: { startDate: Date | null; endDate: Date | null; createdAt?: Date | null },
): { view: ContractPartsView; lines: DocumentLine[]; shares: ReturnType<typeof stageAmounts>; stages: StageRead[]; advanceIndex: number } {
  const lines = protocol.lines.map(lineRow)
  const vatRate = toNumber(protocol.vatRate) ?? 0
  const bySection = sectionTotals(lines, vatRate, discountsOf(protocol))
  const terms = protocolTerms(protocol)
  const stages = protocol.paymentStages.slice().sort((a, b) => a.position - b.position)
  const hasOneTime = lines.some((line) => line.section !== "monthly")
  const shares = hasOneTime && terms.stages.length > 0 ? stageAmounts(bySection.one_time, terms.stages.map((s) => s.percent)) : []
  const advanceIndex = hasOneTime ? terms.stages.findIndex((s) => s.trigger === "signed") : -1
  const hasMonthly = lines.some((line) => line.section === "monthly")
  const start = contract.startDate ?? contract.createdAt ?? new Date()
  const invoices = hasMonthly ? monthlyInvoices(start, contract.endDate, protocol.billingDay ?? defaultBillingDay(start)) : null
  return {
    lines,
    shares,
    stages,
    advanceIndex,
    view: {
      protocol: { id: protocol.id, number: protocol.number, status: protocol.status },
      currency: protocol.currency,
      oneTime: hasOneTime ? bySection.one_time.totalAmount : 0,
      monthly: hasMonthly ? bySection.monthly.totalAmount : 0,
      months: invoices?.count ?? 0,
      open: invoices?.open ?? !contract.endDate,
      billingDay: hasMonthly ? protocol.billingDay ?? defaultBillingDay(start) : null,
      advance:
        advanceIndex >= 0
          ? {
              stageId: stages[advanceIndex].id,
              percent: terms.stages[advanceIndex].percent,
              amount: shares[advanceIndex].totalAmount,
              invoiced: counts(stages[advanceIndex].invoice?.status),
            }
          : null,
      rest: terms.stages
        .map((stage, index) => ({ percent: stage.percent, trigger: stage.trigger, eventText: stage.eventText ?? null, amount: shares[index]?.totalAmount ?? 0 }))
        .filter((_, index) => index !== advanceIndex),
    },
  }
}

export async function contractPartsOf(
  orgId: string,
  contract: { id: string; startDate: Date | null; endDate: Date | null; createdAt?: Date | null },
  db: Db = prisma,
): Promise<ContractPartsView | null> {
  const protocol = await sectionedProtocol(db, orgId, contract.id)
  return protocol ? viewOf(protocol, contract).view : null
}

/**
 * Əlavə №1 of a contract in two parts as «Новый договор» reads it back when the contract is edited (owner 2026-12-09,
 * src/lib/clm/contract-wizard-edit.ts): the lines of each part, its discount, the payment order, the monthly invoice's
 * day. The parts are the wizard's to change while the protocol is a draft and no share of it is invoiced: one out for
 * signature or signed changes by a supplementary agreement, an invoiced share keeps the order it was invoiced by.
 */
export interface WizardParts {
  protocolId: string
  input: ContractPartsInput
  locked: null | "SIGNING" | "INVOICED"
}

export async function wizardPartsOf(db: Db, orgId: string, contractId: string): Promise<WizardParts | null> {
  const protocol = await sectionedProtocol(db, orgId, contractId)
  if (!protocol) return null
  const lines = protocol.lines.map(lineRow)
  const part = (section: "one_time" | "monthly") =>
    lines
      .filter((line) => (line.section ?? "one_time") === section)
      .map((line) => ({ productId: line.productId ?? null, name: line.name, unit: line.unit ?? null, quantity: line.quantity ?? 1, unitPrice: line.unitPrice }))
  const discounts = discountsOf(protocol)
  const stages = protocol.paymentStages.slice().sort((a, b) => a.position - b.position)
  const locked =
    protocol.status !== "draft" ? ("SIGNING" as const) : stages.some((stage) => stage.invoiceId && counts(stage.invoice?.status)) ? ("INVOICED" as const) : null
  return {
    protocolId: protocol.id,
    locked,
    input: {
      vatRate: toNumber(protocol.vatRate) ?? 0,
      oneTime: {
        lines: part("one_time"),
        discountPct: discounts.one_time,
        stages: stages.map((stage) => ({ percent: toNumber(stage.percent) ?? 0, trigger: stage.trigger as StageTrigger, eventText: stage.eventText ?? null })),
      },
      monthly: {
        lines: part("monthly"),
        discountPct: discounts.monthly,
        billingDay: protocol.billingDay ?? 1,
        paymentDays: protocol.paymentDays ?? DEFAULT_PAYMENT_DAYS,
      },
    },
  }
}

/**
 * Əlavə №1 in two parts, written in the caller's transaction: a new draft (`protocolId` null, number `number`), or the
 * draft the wizard made rewritten — its lines, discounts, payment order and days replaced. Lines keep a product only
 * when it is this organization's (`ownProducts`), as the protocol's own PUT does.
 */
export async function writePartsProtocol(
  tx: Prisma.TransactionClient,
  input: {
    orgId: string
    contractId: string
    userId: string | null
    parts: ContractPartsInput
    date: Date
    endDate: Date | null
    currency: string
    ownProducts: ReadonlySet<string>
    protocolId: string | null
    number: number
  },
): Promise<{ id: string; number: number }> {
  const { orgId, contractId, parts } = input
  const lines = partsProtocolLines(parts).map((line) => ({ ...line, productId: line.productId && input.ownProducts.has(line.productId) ? line.productId : null }))
  const discounts = { one_time: parts.oneTime.discountPct, monthly: parts.monthly.discountPct }
  const monthly = parts.monthly.lines.length > 0
  const fields = {
    documentDate: input.date,
    validFrom: input.date,
    validTo: input.endDate,
    currency: input.currency,
    vatRate: parts.vatRate,
    ...protocolTotals(lines, parts.vatRate, discounts),
    ...discountsToStore(lines, discounts),
    billingDay: monthly ? parts.monthly.billingDay : null,
    paymentDays: monthly ? parts.monthly.paymentDays : DEFAULT_PAYMENT_DAYS,
  }
  const lineRows = lines.map((line, position) => ({
    organizationId: orgId,
    position,
    productId: line.productId,
    name: line.name,
    unit: line.unit,
    quantity: line.quantity,
    unitPrice: line.unitPrice,
    amount: lineAmount(line),
    section: line.section ?? null,
  }))
  let protocol: { id: string; number: number }
  if (input.protocolId) {
    await tx.contractPaymentStage.deleteMany({ where: { organizationId: orgId, contractId, documentId: input.protocolId } })
    await tx.contractDocumentLine.deleteMany({ where: { organizationId: orgId, documentId: input.protocolId } })
    protocol = await tx.contractDocument.update({
      where: { id: input.protocolId },
      data: { ...fields, lines: { create: lineRows } },
      select: { id: true, number: true },
    })
  } else {
    protocol = await tx.contractDocument.create({
      data: {
        organizationId: orgId,
        contractId,
        kind: "price_protocol",
        number: input.number,
        status: "draft",
        ...fields,
        createdBy: input.userId,
        lines: { create: lineRows },
      },
      select: { id: true, number: true },
    })
  }
  if (parts.oneTime.lines.length > 0 && parts.oneTime.stages.length > 0) {
    await tx.contractPaymentStage.createMany({
      data: parts.oneTime.stages.map((stage, position) => ({
        organizationId: orgId,
        contractId,
        documentId: protocol.id,
        position,
        percent: stage.percent,
        trigger: stage.trigger,
        eventText: stage.eventText ?? null,
      })),
    })
  }
  return protocol
}

export type AdvanceRefusal = "NOT_FOUND" | "CONTRACT_CLOSED" | "NO_ADVANCE" | "DOCUMENTS_EXIST" | "NOTHING_TO_INVOICE"

/**
 * The advance's invoice — the first «at signing» share of a contract in two parts — as a draft, under the contract's
 * row lock: two presses make one. The protocol need not be signed yet: the pack makes its drafts while the contract is
 * written and agreed (the owner's rule for the pack), and nothing reaches the client until the contract takes effect.
 * The caller has checked who may (contracts:write, invoices:write and the Finance module).
 */
export async function makeAdvanceInvoice(
  orgId: string,
  input: { contractId: string; userId: string | null },
  now: Date = new Date(),
): Promise<{ ok: true; invoice: { id: string; invoiceNumber: string; totalAmount: number; currency: string; dueDate: string | null } } | { ok: false; code: AdvanceRefusal }> {
  const contract = await prisma.contract.findFirst({
    where: { id: input.contractId, organizationId: orgId },
    select: { id: true, title: true, contractNumber: true, status: true, currency: true, companyId: true, dealId: true, contactId: true, startDate: true, endDate: true, createdAt: true },
  })
  if (!contract) return { ok: false, code: "NOT_FOUND" }
  const issueDate = new Date(now)

  const result = await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
    await tx.$queryRaw`SELECT id FROM "contracts" WHERE id = ${contract.id} AND "organizationId" = ${orgId} FOR UPDATE`
    // Read again under the lock: the status may have moved, and a second press finds the first one's invoice.
    const fresh: { status: string } | null = await tx.contract.findFirst({ where: { id: contract.id, organizationId: orgId }, select: { status: true } })
    if (!fresh) return { refused: "NOT_FOUND" as const }
    if (packStatusRefusal(fresh.status)) return { refused: "CONTRACT_CLOSED" as const }
    const protocol = await sectionedProtocol(tx, orgId, contract.id)
    if (!protocol) return { refused: "NO_ADVANCE" as const }
    const { lines, shares, stages, advanceIndex, view } = viewOf(protocol, contract)
    if (!view.advance) return { refused: "NO_ADVANCE" as const }
    if (view.advance.invoiced) return { refused: "DOCUMENTS_EXIST" as const }
    const share = shares[advanceIndex]
    if (!share || share.totalAmount <= 0) return { refused: "NOTHING_TO_INVOICE" as const }
    const invoice = await tx.invoice.create({
      data: { reminderPlan: await planForNewInvoice(orgId), ...shareInvoiceData({
        orgId,
        contract,
        invoiceNumber: await generateInvoiceNumber(orgId, tx),
        share,
        percent: view.advance.percent,
        services: shareServices(lines),
        vatRate: toNumber(protocol.vatRate) ?? 0,
        paymentDays: protocol.paymentDays,
        issueDate,
      }) },
      select: { id: true, invoiceNumber: true, totalAmount: true, currency: true, dueDate: true },
    })
    await tx.contractPaymentStage.updateMany({ where: { id: stages[advanceIndex].id, organizationId: orgId }, data: { invoiceId: invoice.id } })
    return { invoice, protocolNumber: protocol.number, percent: view.advance.percent }
  })
  if ("refused" in result) return { ok: false, code: result.refused as AdvanceRefusal }
  logAudit(orgId, "create", "contract", contract.id, `document pack ${contract.contractNumber}`, {
    newValue: { pack: true, advance: { protocol: result.protocolNumber, percent: result.percent }, invoice: result.invoice.id },
    ...(input.userId ? { userId: input.userId } : {}),
  })
  return {
    ok: true,
    invoice: {
      id: result.invoice.id,
      invoiceNumber: result.invoice.invoiceNumber,
      totalAmount: toNumber(result.invoice.totalAmount) ?? 0,
      currency: result.invoice.currency,
      dueDate: result.invoice.dueDate ? result.invoice.dueDate.toISOString() : null,
    },
  }
}
