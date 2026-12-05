/**
 * What an accepted quote hands to the contract it creates (owner 2026-12-05, «Продукты и КП с
 * подпиской», «Давай»): the price protocol — Əlavə №1 — in the contract's own two sections, so the
 * monthly invoice is made by itself once both are signed (src/lib/clm/contract-billing.ts), and the
 * contract's last day from the quote's term.
 *
 *  - «Every month» lines → the protocol's `monthly` section; «once» lines → `one_time`. A quote with
 *    no monthly line gives a protocol without sections: one invoice for everything, as before.
 *  - «Every year» lines go to `one_time`: the contract's billing knows months, not years, so a
 *    yearly line is invoiced once, for the first year. Said so in CLAUDE.md, not hidden.
 *  - Options and lines «by agreement» are not in the protocol: the customer did not take them.
 *  - Discounts — a line's own and its block's — are inside the price: the protocol has no discount
 *    column, and an invoice made from it must be the sum the customer accepted.
 *  - VAT is the quote's (a fraction on the protocol, as invoices count it).
 *  - A free trial moves the first monthly invoice to the day it ends: `billingDay` is that day, and
 *    the month before it counts as invoiced, so the job (`monthDue`) makes nothing inside the trial.
 *    The 29th–31st do not happen every month (`MAX_BILLING_DAY`): such a day becomes the 1st of the
 *    next month — a few days late, never inside the trial.
 *
 * Pure: the quote route reads and writes, this decides.
 */
import { blockOf, quoteBlocks, toCents, type BlockLine } from "@/lib/cpq/blocks"
import { MAX_BILLING_DAY } from "@/lib/clm/payment-schedule"
import type { DocumentLine } from "@/lib/clm/contract-documents"

type NumIn = number | string | { toString(): string } | null | undefined

export interface AcceptedQuoteLine extends BlockLine {
  productId: string | null
  productName: string
  unit: string | null
  quantity: NumIn
}

export interface AcceptedQuote {
  lines: readonly AcceptedQuoteLine[]
  discountAmount?: NumIn
  discountPct?: NumIn
  monthlyDiscountPct?: NumIn
  yearlyDiscountPct?: NumIn
  vatPct?: NumIn
  termMonths?: number | null
  trialDays?: number | null
}

export interface QuoteProtocol {
  lines: DocumentLine[]
  /** A fraction: 0.18. */
  vatRate: number
  /** The day of the month the monthly invoice is made; null — nothing monthly. */
  billingDay: number | null
  /** The month treated as invoiced already («2026-12»), so the first invoice waits for the trial's end. */
  billedMonth: string | null
  /** The day the protocol's prices start (the acceptance day, 00:00 UTC). */
  validFrom: Date
  /** The contract's last day: the term counted from the acceptance day; null — no term. */
  endDate: Date | null
}

const num = (value: NumIn): number => {
  const n = Number(value?.toString() ?? 0)
  return Number.isFinite(n) ? n : 0
}

const dayStart = (at: Date) => new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate()))

const monthKey = (at: Date) => `${at.getUTCFullYear()}-${String(at.getUTCMonth() + 1).padStart(2, "0")}`

/** The last day of a term of `months` that starts on `start`: 5 Dec + 12 months → 4 Dec next year. */
export function termEndDate(start: Date, months: number): Date {
  const day = dayStart(start)
  const target = new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth() + months, 1))
  const lastOfTarget = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate()
  // 31 Jan + 1 month is the end of February, not 3 March.
  const sameDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth(), Math.min(day.getUTCDate(), lastOfTarget)))
  return new Date(sameDay.getTime() - 86_400_000)
}

export function quoteToProtocol(quote: AcceptedQuote, acceptedAt: Date): QuoteProtocol {
  const blocks = quoteBlocks({
    lines: quote.lines,
    discounts: {
      once: { amount: quote.discountAmount, pct: quote.discountPct },
      month: { pct: quote.monthlyDiscountPct },
      year: { pct: quote.yearlyDiscountPct },
    },
    vatPct: quote.vatPct,
    termMonths: quote.termMonths,
  })
  const taken = quote.lines.filter((line) => blockOf(line) !== "optional")
  const hasMonthly = taken.some((line) => blockOf(line) === "month")

  // Each block's discount is shared over its lines in proportion to their sums, in cents; the last
  // line of a block takes what is left, so the block's lines add up to its net exactly.
  const netCents = new Map<AcceptedQuoteLine, number>()
  for (const key of ["once", "month", "year"] as const) {
    const lines = taken.filter((line) => blockOf(line) === key)
    const gross = lines.reduce((sum, line) => sum + toCents(line.lineTotal), 0)
    const net = Math.round(blocks[key].net * 100)
    let left = net
    lines.forEach((line, index) => {
      const share = index === lines.length - 1 ? left : gross > 0 ? Math.round((toCents(line.lineTotal) * net) / gross) : 0
      netCents.set(line, share)
      left -= share
    })
  }

  const lines: DocumentLine[] = taken.map((line) => {
    const quantity = num(line.quantity) > 0 ? num(line.quantity) : 1
    const net = (netCents.get(line) ?? 0) / 100
    return {
      productId: line.productId,
      name: line.productName,
      unit: line.unit,
      quantity,
      unitPrice: Math.round((net / quantity) * 10_000) / 10_000,
      section: hasMonthly ? (blockOf(line) === "month" ? "monthly" : "one_time") : null,
    }
  })

  const validFrom = dayStart(acceptedAt)
  const trial = typeof quote.trialDays === "number" && quote.trialDays > 0 ? quote.trialDays : 0
  const trialEnd = new Date(validFrom.getTime() + trial * 86_400_000)
  const firstInvoice = trialEnd.getUTCDate() > MAX_BILLING_DAY ? new Date(Date.UTC(trialEnd.getUTCFullYear(), trialEnd.getUTCMonth() + 1, 1)) : trialEnd
  const monthBefore = new Date(Date.UTC(firstInvoice.getUTCFullYear(), firstInvoice.getUTCMonth() - 1, 1))
  return {
    lines,
    vatRate: Math.round(Math.max(0, num(quote.vatPct)) * 100) / 10_000,
    billingDay: hasMonthly ? firstInvoice.getUTCDate() : null,
    billedMonth: hasMonthly ? monthKey(monthBefore) : null,
    validFrom,
    endDate: typeof quote.termMonths === "number" && quote.termMonths > 0 ? termEndDate(validFrom, quote.termMonths) : null,
  }
}
