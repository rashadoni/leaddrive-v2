/**
 * The months of a contract still to be invoiced, by the same rules as the job that invoices them (contract-billing.ts):
 * for «Pul proqnozu» (src/lib/finance/forecast/store.ts) and for «Hər ay» of the invoices (src/lib/invoices/monthly-store.ts).
 */
import type { Prisma } from "@prisma/client"
import { BILLED_CONTRACT_STATUSES, contractLastBillingDay } from "@/lib/clm/contract-billing"
import { activeProtocol, toNumber, type DocumentLine, type ProtocolRow } from "@/lib/clm/contract-documents"
import { LINE_SELECT, lineRow } from "@/lib/clm/contract-documents-server"
import { addMonths, billingMonth, discountsOf, monthDueAt, sectionOf } from "@/lib/clm/payment-schedule"
import { protocolInvoice } from "@/lib/clm/protocol-invoice"

export const billedProtocolsWhere = (orgId: string): Prisma.ContractDocumentWhereInput =>
  ({ organizationId: orgId, kind: "price_protocol", status: { not: "cancelled" }, contract: { status: { in: BILLED_CONTRACT_STATUSES } } })

export const BILLED_PROTOCOL_SELECT = {
  id: true, contractId: true, number: true, status: true, validFrom: true, validTo: true, documentDate: true, signedAt: true, billingDay: true, billedMonth: true, paymentDays: true, currency: true,
  vatRate: true, oneTimeDiscountPct: true, monthlyDiscountPct: true, lines: { orderBy: { position: "asc" }, select: LINE_SELECT },
  contract: { select: { status: true, title: true, contractNumber: true, startDate: true, endDate: true, companyId: true, contactId: true, company: { select: { name: true } }, contact: { select: { fullName: true } }, renewedAs: { select: { startDate: true, status: true } } } },
} satisfies Prisma.ContractDocumentSelect

export type BilledProtocol = Prisma.ContractDocumentGetPayload<{ select: typeof BILLED_PROTOCOL_SELECT }>

export interface ContractMonth {
  /** «2027-01», and the day its invoice is made. */
  month: string
  day: string
  total: number
  /** What the total is made of, as the invoice will say it. */
  subtotal: number
  discount: number
  tax: number
  paymentDays: number
  currency: string | null
  vatRate: number
  lines: DocumentLine[]
}
export interface BilledContract { id: string; contract: BilledProtocol["contract"]; billingDay: number; months: ContractMonth[] }

const isoDay = (at: Date) => at.toISOString().slice(0, 10)

/** Every contract that bills monthly, with its months from the present one: up to `until`, at most `take` of them. */
export function comingContractMonths(protocols: readonly BilledProtocol[], today: Date, until: string, take = 24): BilledContract[] {
  const byContract = new Map<string, BilledProtocol[]>()
  for (const protocol of protocols) byContract.set(protocol.contractId, [...(byContract.get(protocol.contractId) ?? []), protocol])
  const out: BilledContract[] = []
  for (const [id, list] of byContract) {
    const signed = list.filter((protocol) => protocol.status === "signed" && protocol.billingDay)
    if (signed.length === 0) continue
    const rows = list as unknown as (BilledProtocol & ProtocolRow)[]
    const holding = activeProtocol(rows, today)
    const reference = holding?.signed && holding.protocol.billingDay ? holding.protocol : [...signed].sort((a, b) => b.number - a.number)[0]
    const { contract } = reference
    const billingDay = reference.billingDay!
    const pricesFrom = Math.min(...signed.map((protocol) => (protocol.validFrom ?? protocol.signedAt ?? protocol.documentDate).getTime()))
    const firstDay = new Date(Math.max(pricesFrom, contract.startDate?.getTime() ?? pricesFrom))
    const billed = list.reduce<string | null>((last, protocol) => (protocol.billedMonth && (!last || protocol.billedMonth > last) ? protocol.billedMonth : last), null)
    const lastDay = contractLastBillingDay(contract)
    const floors = [billingMonth(firstDay), billingMonth(today), ...(billed ? [addMonths(billed, 1)] : [])]
    const months: ContractMonth[] = []
    for (let month = floors.reduce((a, b) => (a > b ? a : b)); months.length < take; month = addMonths(month, 1)) {
      const made = monthDueAt(month, billingDay, firstDay)
      if (isoDay(made) > until || (lastDay && isoDay(made) > isoDay(lastDay))) break
      const held = activeProtocol(rows, made)
      if (!held?.signed || !held.protocol.billingDay) continue
      const lines = held.protocol.lines.map(lineRow).filter((line) => sectionOf(line) === "monthly")
      if (lines.length === 0) continue
      const vatRate = toNumber(held.protocol.vatRate) ?? 0
      const { total, money } = protocolInvoice(lines, vatRate, discountsOf(held.protocol))
      if (total > 0) months.push({ month, day: isoDay(made), total, subtotal: Number(money.subtotal), discount: Number(money.discountAmount), tax: Number(money.taxAmount), paymentDays: held.protocol.paymentDays, currency: held.protocol.currency, vatRate, lines })
    }
    out.push({ id, contract, billingDay, months })
  }
  return out
}
