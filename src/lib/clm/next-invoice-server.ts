/**
 * What «Выставить счёт» takes from the price protocol holding today — its lines, its totals — read once for the
 * route that makes the invoice (src/app/api/v1/contracts/[id]/create-invoice) and for the document chain that tells
 * the card whether another invoice is due (`invoiceNowRefusal`, src/lib/clm/contract-money.ts). Owner 2026-12-07:
 * after «Создать документы» the card's main button made a second invoice for the same 18 000; the card now asks the
 * same rule the route refuses by, so it never offers a press the server turns down.
 */
import { prisma } from "@/lib/prisma"
import { activeProtocol, toNumber, type ProtocolRow } from "@/lib/clm/contract-documents"
import { scheduleInChain } from "@/lib/clm/contract-amendment"
import { contractMonthTaken } from "@/lib/clm/contract-billing"
import { billingMonth, discountsOf } from "@/lib/clm/payment-schedule"
import { protocolInvoice } from "@/lib/clm/protocol-invoice"
import { calculateItemTotal } from "@/lib/invoice-calculations"

export interface ProtocolInvoiceLine {
  productId: string | null
  name: string
  unit: string | null
  /** A quantity the protocol leaves empty starts at 1, for a person to set on the invoice. */
  quantity: number
  unitPrice: number
  total: number
  section: string | null
}

export interface ProtocolInvoice {
  protocol: { id: string; number: number; signed: boolean }
  /** The lines the invoice takes; with a payment schedule only the monthly ones — the one-time part goes share by share. */
  lines: ProtocolInvoiceLine[]
  vatRate: number
  totals: { subtotal: number; taxAmount: number; totalAmount: number } | null
  /** The protocol, or the one an amendment made it from, goes by a payment schedule. */
  scheduled: boolean
  /** Some of the lines it takes are monthly: such a protocol is invoiced month after month. */
  monthly: boolean
  /**
   * Every line it takes is monthly and the protocol has a billing day, so the finance job invoices them too, and
   * this month is already invoiced (src/lib/clm/contract-billing.ts — one monthly invoice per contract and month):
   * the press would be refused MONTH_ALREADY_INVOICED.
   */
  monthTaken: boolean
}

type ProtocolWithLines = ProtocolRow & {
  vatRate: unknown
  billingDay: number | null
  oneTimeDiscountPct: unknown
  monthlyDiscountPct: unknown
  lines: Array<{ productId: string | null; name: string; unit: string | null; quantity: unknown; unitPrice: unknown; section: string | null }>
  _count: { paymentStages: number }
  amendment?: { baseDocumentId: string | null } | null
}

/** The protocol holding today and what «Выставить счёт» invoices from it; null — the contract has no protocol. */
export async function protocolInvoiceOf(orgId: string, contractId: string, now: Date = new Date()): Promise<ProtocolInvoice | null> {
  const protocols: ProtocolWithLines[] = await prisma.contractDocument.findMany({
    where: { organizationId: orgId, contractId, kind: "price_protocol", status: { not: "cancelled" } },
    select: {
      id: true,
      number: true,
      status: true,
      validFrom: true,
      validTo: true,
      documentDate: true,
      vatRate: true,
      billingDay: true,
      oneTimeDiscountPct: true,
      monthlyDiscountPct: true,
      lines: { orderBy: { position: "asc" }, select: { productId: true, name: true, unit: true, quantity: true, unitPrice: true, section: true } },
      _count: { select: { paymentStages: true } },
      amendment: { select: { baseDocumentId: true } },
    },
  })
  const active = activeProtocol(protocols, now)
  if (!active) return null
  // A protocol with a payment schedule — or made by an amendment from one: its one-time part is invoiced share by
  // share, not here.
  const scheduled = scheduleInChain(
    protocols.map((p) => ({ id: p.id, stages: p._count.paymentStages, madeFrom: p.amendment?.baseDocumentId ?? null })),
    active.protocol.id,
  )
  const lines = active.protocol.lines
    .filter((line) => !scheduled || line.section === "monthly")
    .map((line) => {
      const quantity = toNumber(line.quantity) ?? 1
      const unitPrice = toNumber(line.unitPrice) ?? 0
      return {
        productId: line.productId,
        name: line.name,
        unit: line.unit,
        quantity,
        unitPrice,
        total: calculateItemTotal({ quantity, unitPrice, discount: 0 }),
        section: line.section,
      }
    })
  const vatRate = lines.length > 0 ? toNumber(active.protocol.vatRate) ?? 0 : 0
  // As the route makes it: each section's discount is the invoice's (src/lib/clm/protocol-invoice.ts).
  const made = lines.length > 0
    ? protocolInvoice(
        lines.map((line) => ({ ...line, section: line.section === "monthly" || line.section === "one_time" ? line.section : null })),
        vatRate,
        discountsOf(active.protocol),
      )
    : null
  const totals = made ? { subtotal: Number(made.money.subtotal), taxAmount: Number(made.money.taxAmount), totalAmount: made.total } : null
  // As the route takes the month: the job's monthly lines, nothing else to invoice, and a month already billed.
  const jobOnly = Boolean(active.protocol.billingDay) && lines.length > 0 && lines.every((line) => line.section === "monthly")
  const monthTaken = jobOnly ? await contractMonthTaken(prisma, orgId, contractId, billingMonth(now)) : false
  return {
    protocol: { id: active.protocol.id, number: active.protocol.number, signed: active.signed },
    lines,
    vatRate,
    totals: totals ? { subtotal: totals.subtotal, taxAmount: totals.taxAmount, totalAmount: totals.totalAmount } : null,
    scheduled,
    monthly: lines.some((line) => line.section === "monthly"),
    monthTaken,
  }
}

/** What `invoiceNowRefusal` needs to know of it. */
export function protocolForRefusal(source: ProtocolInvoice | null): { lineCount: number; scheduled: boolean; monthly: boolean; total: number; monthTaken: boolean } | null {
  return source
    ? { lineCount: source.lines.length, scheduled: source.scheduled, monthly: source.monthly, total: source.totals?.totalAmount ?? 0, monthTaken: source.monthTaken }
    : null
}
