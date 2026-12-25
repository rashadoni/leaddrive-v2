/**
 * A CRM invoice as the ground of a «Реализация» (ERP card 016): in the program it is «Счет покупателю» — it makes no
 * entries, a sale is made from it and copies its lines (rules B-316, CH-01, CH-02). The invoice keeps its own numbers
 * (a quantity, a discount and a rate are floats there), the sale counts again by the books' rules; the difference of the
 * two totals is shown before the sale is posted, and the invoice is never rewritten (rule CH-06).
 *
 * Pure: read by the server and the screen alike.
 */
import { fromUnits, SCALE, toUnits, type PriceMode, type VatRate } from "@/lib/erp/document-math"
import { normalizeTaxRate } from "@/lib/validation/numeric"

/** The books are kept in manats: an invoice in another currency is not copied line by line. */
export const BOOK_CURRENCY = "AZN"

/** What a sale shows of its invoice. */
export interface InvoiceGlance { id: string; number: string; date: string; total: string; currency: string; counterpartyId: string | null; counterpartyName: string; /** What its other posted sales come to (rule CH-07a). */ shipped?: string }

export interface InvoiceLineSource { productId: string | null; name: string; quantity: number; unitPrice: string; discount: number; taxRate: number | null }
export interface InvoiceSource { includeVat: boolean; taxRate: number; subtotal: string; discountAmount: string; items: InvoiceLineSource[] }
export interface CatalogItem { name: string; unit: string; kind: string | null }

export interface FilledLine { itemId: string; itemName: string; unit: string; quantity: string; price: string; vatRate: VatRate }
/** A line of the invoice the operation «Товары (накладная)» does not take: without an item of «Номенклатура», or a service. */
export interface LeftLine { name: string; reason: "noItem" | "service" }

const PERCENT_SCALE = 6
/** A float as the invoice holds it, as an exact decimal: 12.5 → «12.500000». */
const exact = (value: number, scale: number) => value.toFixed(scale)

/**
 * The price of a line as the sale takes it: the invoice's price less the line's discount and the line's share of the
 * invoice's discount, to the two places a price has in a document (rule A-70).
 */
export function salePrice(line: Pick<InvoiceLineSource, "unitPrice" | "discount">, invoice: Pick<InvoiceSource, "subtotal" | "discountAmount">): string {
  const price = toUnits(line.unitPrice, SCALE.priceKept)
  const whole = 100n * 10n ** BigInt(PERCENT_SCALE)
  const kept = whole - toUnits(exact(line.discount, PERCENT_SCALE), PERCENT_SCALE)
  const subtotal = toUnits(invoice.subtotal, 4)
  const discount = toUnits(invoice.discountAmount, 4)
  const [top, bottom] = subtotal > 0n && discount > 0n && discount <= subtotal ? [subtotal - discount, subtotal] : [1n, 1n]
  const over = whole * bottom * 10n ** BigInt(SCALE.priceKept - SCALE.price)
  const exactTop = price * kept * top
  // Half a kopeck goes up, as everywhere in a document.
  return fromUnits((exactTop * 2n + over) / (over * 2n), SCALE.price)
}

/** «% НДС» of a line: the invoice's VAT is added on top; an invoice without VAT gives «Без НДС». */
function rateOf(line: InvoiceLineSource, invoice: InvoiceSource): VatRate {
  if (!invoice.includeVat) return "none"
  return normalizeTaxRate(line.taxRate ?? invoice.taxRate) > 0 ? "18" : "0"
}

/** The lines of a sale made from the invoice, and the ones it does not take. The price mode is «НДС сверху»: the invoice's own. */
export function saleFromInvoice(invoice: InvoiceSource, catalog: ReadonlyMap<string, CatalogItem>): { priceMode: PriceMode; lines: FilledLine[]; left: LeftLine[] } {
  const lines: FilledLine[] = []
  const left: LeftLine[] = []
  for (const line of invoice.items) {
    const item = line.productId ? catalog.get(line.productId) : undefined
    if (!line.productId || !item) { left.push({ name: line.name, reason: "noItem" }); continue }
    if (item.kind === "services") { left.push({ name: line.name, reason: "service" }); continue }
    lines.push({
      itemId: line.productId, itemName: item.name, unit: item.unit, quantity: exact(line.quantity, SCALE.quantity),
      price: salePrice(line, invoice), vatRate: rateOf(line, invoice),
    })
  }
  return { priceMode: "on_top", lines, left }
}

/** What the posted sales of an invoice have taken of an item. */
export interface ShippedLine { itemId: string; quantity: string; total: string }
/** The lines that are not shipped yet, each with what is left of it (rule CH-07a): of two lines with one item the first is shipped first. */
export function notShipped(lines: readonly FilledLine[], shipped: readonly ShippedLine[]): FilledLine[] {
  const gone = new Map(shipped.map((one) => [one.itemId, toUnits(one.quantity, SCALE.quantity)]))
  return lines.flatMap((line) => {
    const asked = toUnits(line.quantity, SCALE.quantity), before = gone.get(line.itemId) ?? 0n
    const taken = before < asked ? before : asked
    gone.set(line.itemId, before - taken)
    return asked === taken ? [] : [{ ...line, quantity: fromUnits(asked - taken, SCALE.quantity) }]
  })
}

/** «Итог накладной», with the other sales of the invoice, less «Итог счёта» (rule CH-06): "0.00" — they agree; null — the invoice is in another currency. */
export function totalDifference(saleTotal: string, invoice: Pick<InvoiceGlance, "total" | "currency" | "shipped">): string | null {
  if (invoice.currency !== BOOK_CURRENCY) return null
  return fromUnits(toUnits(saleTotal, SCALE.money) + toUnits(invoice.shipped ?? "0", SCALE.money) - toUnits(invoice.total, SCALE.money), SCALE.money)
}
