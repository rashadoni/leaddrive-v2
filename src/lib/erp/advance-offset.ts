/**
 * The advance an invoice takes when it is posted (ERP card 035; rules R-02–R-04, C-01, C-03, C-06). Pure: what stands on the advances is
 * read at the moment of the invoice itself, so an invoice of an earlier day takes an advance that a later one has already taken,
 * and nothing is said of it — as the program does (rule R-03a).
 */
import { SCALE, fromUnits, toUnits, type VatRate } from "@/lib/erp/document-math"

export const ADVANCE_MODES = ["auto", "document", "none"] as const
export type AdvanceMode = (typeof ADVANCE_MODES)[number]

const units = (text: string) => toUnits(text, SCALE.money)
const text = (sum: bigint) => fromUnits(sum, SCALE.money)
const least = (a: bigint, b: bigint) => (a < b ? a : b)

/**
 * An advance as it stood at the moment of the invoice; `vat` — its VAT that is in the budget and waits for the goods. `bankRate` — «% НДС» of an
 * advance paid to a supplier from the bank: what it closes is paid for «Взаимозачет НДС» (rule P-12); money of the cash desk is not. The earliest first.
 */
export interface StandingAdvance { documentId: string; left: string; vat: string; bankRate?: VatRate | null }
/** What the invoice takes of an advance, and the VAT of that advance it brings back: the whole of it, once (rule R-04). */
export interface TakenAdvance { documentId: string; amount: string; vat: string; bankRate?: VatRate | null }

export function takeAdvances(total: string, standing: readonly StandingAdvance[], mode: AdvanceMode, named: readonly { documentId: string; amount: string }[] = []): TakenAdvance[] {
  if (mode === "none") return []
  let left = units(total)
  const taken: TakenAdvance[] = []
  for (const one of standing) {
    const asked = mode === "document" ? named.filter((row) => row.documentId === one.documentId).reduce((sum, row) => sum + units(row.amount), 0n) : units(one.left)
    const sum = least(least(asked, units(one.left)), left)
    if (sum <= 0n) continue
    left -= sum
    taken.push({ documentId: one.documentId, amount: text(sum), vat: units(one.vat) > 0n ? text(units(one.vat)) : "0.00", ...(one.bankRate ? { bankRate: one.bankRate } : {}) })
  }
  return taken
}

/** Cost and VAT that stand on earlier payments of this counterparty by the settlements with it (rule D-26v): each is taken onto its own kind. */
export interface StandingVat { documentId: string; net: string; vat: string }
/**
 * The invoice divided by the documents of settlement (rule C-03): the part the advances have closed stands on them, the rest on the
 * invoice. An old overpayment is taken here even where there is no advance to take (rule R-03a).
 */
export function divideByAdvances(net: string, vat: string, standing: readonly StandingVat[]): { onAdvances: StandingVat[]; own: { net: string; vat: string } } {
  let [netLeft, vatLeft] = [units(net), units(vat)]
  const onAdvances: StandingVat[] = []
  for (const one of standing) {
    const above = (sum: bigint) => (sum > 0n ? sum : 0n)
    const [n, v] = [least(above(units(one.net)), netLeft), least(above(units(one.vat)), vatLeft)]
    if (n === 0n && v === 0n) continue
    netLeft -= n
    vatLeft -= v
    onAdvances.push({ documentId: one.documentId, net: text(n), vat: text(v) })
  }
  return { onAdvances, own: { net: text(netLeft), vat: text(vatLeft) } }
}

/** The VAT «Счёт-фактура на аванс» charges (rule C-06b): the form is signed «18/118», and the program counts 18/136 — 42,35 of 320,00. */
export const advanceInvoiceVat = (sum: string, rate: string): string => (rate === "18" ? text((units(sum) * 18n * 2n + 136n) / (136n * 2n)) : "0.00")
