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
import { Prisma } from "@prisma/client"
import { prisma, logAudit } from "@/lib/prisma"
import { generateInvoiceNumber } from "@/lib/invoice-number"
import { toNumber, type DocumentLine } from "@/lib/clm/contract-documents"
import { LINE_SELECT, STAGE_SELECT, lineRow, protocolTerms, type StageRead } from "@/lib/clm/contract-documents-server"
import { shareInvoiceData, shareServices } from "@/lib/clm/contract-billing"
import { NON_COUNTING_INVOICE_STATUSES } from "@/lib/clm/contract-money"
import { discountsOf, sectionTotals, stageAmounts } from "@/lib/clm/payment-schedule"
import { defaultBillingDay, monthlyInvoices, type ContractPartsView } from "@/lib/clm/contract-parts"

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
      data: shareInvoiceData({
        orgId,
        contract,
        invoiceNumber: await generateInvoiceNumber(orgId, tx),
        share,
        percent: view.advance.percent,
        services: shareServices(lines),
        vatRate: toNumber(protocol.vatRate) ?? 0,
        paymentDays: protocol.paymentDays,
        issueDate,
      }),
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
