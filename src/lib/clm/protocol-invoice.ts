/**
 * An invoice made from a price protocol's lines — the monthly invoice, «Выставить счёт», «Создать документы» — under
 * the protocol's section discounts (owner 2026-12-08, «Договор из разовой и ежемесячной части»: licences less 5 %).
 *
 * The lines go at their protocol prices, and the sections' discounts become the invoice's own discount, as an amount:
 * a percent of each section's sum, to the cent, the way the protocol counts it (src/lib/clm/contract-documents.ts
 * `discountedTotals`). An amount, not a percent, because an invoice may hold lines of two sections with two
 * different discounts, and because `calculateInvoiceTotals` takes a percent of the unrounded sum — a cent away from
 * what the protocol and the contract's value say. Without a discount the invoice is exactly what it was before.
 *
 * Pure: the callers write the rows.
 */
import { Prisma } from "@prisma/client"
import { calculateInvoiceTotals, calculateItemTotal } from "@/lib/invoice-calculations"
import { sectionTotals, type SectionDiscounts } from "@/lib/clm/payment-schedule"
import type { DocumentLine } from "@/lib/clm/contract-documents"

export interface ProtocolInvoice {
  items: Array<{
    productId: string | undefined
    name: string
    description: string | undefined
    quantity: number
    unitPrice: Prisma.Decimal
    discount: number
    taxRate: null
    total: Prisma.Decimal
    sortOrder: number
  }>
  money: {
    subtotal: Prisma.Decimal
    discountType: "fixed" | "percentage"
    discountValue: Prisma.Decimal
    discountAmount: Prisma.Decimal
    taxRate: number
    includeVat: boolean
    taxAmount: Prisma.Decimal
    totalAmount: Prisma.Decimal
    paidAmount: Prisma.Decimal
    balanceDue: Prisma.Decimal
  }
  /** The invoice's total, as a number. */
  total: number
}

/** The discount an invoice of these lines carries: each section's discount on its own lines, added up, in cents. */
export function protocolInvoiceDiscount(lines: Pick<DocumentLine, "quantity" | "unitPrice" | "section">[], vatRate: number, discounts: SectionDiscounts): number {
  // An invoice gives an empty quantity 1 (below): so does the discount's base.
  const priced = lines.map((line) => ({ ...line, quantity: line.quantity ?? 1 }))
  const bySection = sectionTotals(priced, vatRate, discounts)
  return Math.round(bySection.one_time.discount * 100) + Math.round(bySection.monthly.discount * 100)
}

export function protocolInvoice(lines: DocumentLine[], vatRate: number, discounts: SectionDiscounts): ProtocolInvoice {
  const items = lines.map((line, index) => {
    const quantity = line.quantity ?? 1
    return {
      productId: line.productId ?? undefined,
      name: line.name,
      description: line.unit ?? undefined,
      quantity,
      unitPrice: new Prisma.Decimal(line.unitPrice),
      discount: 0,
      taxRate: null,
      total: new Prisma.Decimal(calculateItemTotal({ quantity, unitPrice: line.unitPrice, discount: 0 })),
      sortOrder: index,
    }
  })
  const off = protocolInvoiceDiscount(lines, vatRate, discounts)
  const totals = calculateInvoiceTotals(
    items.map((i) => ({ quantity: i.quantity, unitPrice: Number(i.unitPrice), discount: 0 })),
    off > 0 ? "fixed" : "percentage",
    off > 0 ? off / 100 : 0,
    vatRate,
    vatRate > 0,
  )
  return {
    items,
    money: {
      subtotal: new Prisma.Decimal(totals.subtotal),
      discountType: off > 0 ? "fixed" : "percentage",
      discountValue: new Prisma.Decimal(off > 0 ? off / 100 : 0),
      discountAmount: new Prisma.Decimal(totals.discountAmount),
      taxRate: vatRate,
      includeVat: vatRate > 0,
      taxAmount: new Prisma.Decimal(totals.taxAmount),
      totalAmount: new Prisma.Decimal(totals.totalAmount),
      paidAmount: new Prisma.Decimal(0),
      balanceDue: new Prisma.Decimal(totals.totalAmount),
    },
    total: totals.totalAmount,
  }
}
