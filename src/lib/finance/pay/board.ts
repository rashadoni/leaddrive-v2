/**
 * «Biz ödəyirik» — the rules of the screen (owner 2026-12-27, docs/mockups/we-pay — «Давай, строй»): in which group a
 * payment stands, whether somebody must agree to it, and until which day the money on the accounts lasts. Pure functions
 * over rows the store reads, so the list, the band above it, the card and the Excel file cannot say different things.
 *
 * One list holds three things that used to live in three places: suppliers' bills, payment orders that pay no bill (a
 * salary, a colleague's expense), and incoming e-qaimə nobody has looked at yet.
 */
import { cents, OPEN_BILL_STATUSES } from "@/lib/finance/open-items"

export const PAY_GROUPS = ["ask", "late", "week", "new", "later", "paid", "no", "off"] as const
export type PayGroup = (typeof PAY_GROUPS)[number]
/** What is to be paid: the rest is not yet, or no longer, the company's to pay. */
export const OWED_GROUPS: readonly PayGroup[] = ["ask", "late", "week", "later"]
/** Who gives consents reads what waits for them first; who pays — what burns. */
export const groupOrder = (approves: boolean): readonly PayGroup[] => (approves ? ["ask", "late", "week", "later", "new", "paid", "no", "off"] : ["late", "week", "new", "ask", "later", "paid", "no", "off"])

/** Late · this week · next week · later. */
export type PayBucket = 0 | 1 | 2 | 3
export type PayKind = "bill" | "order" | "eqaime"
export type PaySource = "file" | "eqaime" | "monthly" | "hand" | "order"

export interface PayRow {
  /** «bill-…», «order-…», «eqaime-…»: the address of its page. */
  key: string
  kind: PayKind
  number: string
  title: string
  party: { companyId: string | null; name: string; phone: string | null }
  currency: string
  total: number
  paid: number
  balance: number
  dueDate: string | null
  /** The day it came: of the document. */
  day: string
  source: PaySource
  group: PayGroup
  /** Whole days past the due day; negative — so many days left; null — no due day. */
  late: number | null
  bucket: PayBucket
  consent: { state: ConsentState; by: string | null; at: string | null; reason: string | null }
  /** This person raised it, and somebody else is to agree. */
  own: boolean
  payment: { at: string; confirmed: boolean } | null
  /**
   * Its debt is kept in «Бухгалтерия»: the receipt it was taken by, what is left on it there, and where it is paid. The
   * balance above is what both agree is still owed (lib/invoices/books-link.ts).
   */
  books: { number: string; href: string; payHref: string; left: number } | null
}

// ─── The consent ─────────────────────────────────────────────────────────────

/** From which sum a payment needs somebody's consent; 0 — every one; null — none does. */
export type PayApproval = number | null
export const PAY_APPROVAL_STEPS: readonly PayApproval[] = [null, 500, 1000, 5000, 0]

export function readPayApproval(settings: unknown): PayApproval {
  const from = (settings as { payApproval?: { from?: unknown } } | null)?.payApproval?.from
  return typeof from === "number" && Number.isFinite(from) && from >= 0 ? from : null
}

/** There are no exchange rates in the program: a sum in another currency cannot be held against the limit, so it is asked. */
export const needsConsent = (bill: { total: number; currency: string }, from: PayApproval, own: string): boolean =>
  from !== null && (bill.currency !== own || bill.total >= from)

export type ConsentState = "none" | "asked" | "given" | "refused"

export function consentState(row: { total: number; currency: string; approvedAt: unknown; refusedAt: unknown; orderPending?: boolean }, from: PayApproval, own: string): ConsentState {
  if (row.refusedAt) return "refused"
  if (row.approvedAt) return "given"
  return row.orderPending || needsConsent(row, from, own) ? "asked" : "none"
}

// ─── Where it stands ─────────────────────────────────────────────────────────

const DAY_MS = 86_400_000
const dayOf = (date: Date): number => Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate())

/** Days past the due day, negative while there is time; null — no due day. `today` — the organization's own day. */
export const lateBy = (dueDate: Date | null, today: Date): number | null => (dueDate ? Math.round((today.getTime() - dayOf(dueDate)) / DAY_MS) : null)

/** The week is the calendar's: until Sunday. With no due day — whenever there is money. */
export function bucketOf(late: number | null, today: Date): PayBucket {
  if (late === null) return 3
  if (late > 0) return 0
  const toSunday = (7 - today.getUTCDay()) % 7
  return -late <= toSunday ? 1 : -late <= toSunday + 7 ? 2 : 3
}

export function groupOf(row: { kind: PayKind; status: string; balance: number; consent: ConsentState; bucket: PayBucket }): PayGroup {
  if (row.kind === "eqaime" || row.status === "draft") return "new"
  if (row.status === "cancelled") return "off"
  if (row.status === "paid" || row.status === "executed") return "paid"
  if (row.kind === "bill" && row.balance <= 0 && OPEN_BILL_STATUSES.includes(row.status)) return "paid"
  if (row.consent === "refused" || row.status === "rejected") return "no"
  if (row.kind === "bill" && !OPEN_BILL_STATUSES.includes(row.status)) return "off"
  if (row.balance <= 0) return "paid"
  if (row.consent === "asked") return "ask"
  return row.bucket === 0 ? "late" : row.bucket === 1 ? "week" : "later"
}

/** In the order a person works: the nearest day first; what is paid — the latest first. */
export function sortRows(rows: readonly PayRow[]): PayRow[] {
  const at = (row: PayRow) => (row.group === "paid" ? row.payment?.at ?? row.day : row.dueDate ?? "9999")
  return [...rows].sort((a, b) => (a.group === "paid" && b.group === "paid" ? at(b).localeCompare(at(a)) : at(a).localeCompare(at(b))) || a.day.localeCompare(b.day) || a.key.localeCompare(b.key))
}

// ─── «Pul çatırmı?» ──────────────────────────────────────────────────────────

export interface CurrencyDue { currency: string; total: number; count: number; late: number; lateCount: number; buckets: [number, number, number, number] }

/** What is to be paid, a currency each: never added. The company's own first. */
export function duesOf(rows: readonly Pick<PayRow, "group" | "balance" | "currency" | "bucket">[], own: string): CurrencyDue[] {
  const dues = new Map<string, CurrencyDue>()
  for (const row of rows) {
    if (!OWED_GROUPS.includes(row.group)) continue
    const due = dues.get(row.currency) ?? { currency: row.currency, total: 0, count: 0, late: 0, lateCount: 0, buckets: [0, 0, 0, 0] as CurrencyDue["buckets"] }
    due.total = cents(due.total + row.balance)
    due.count += 1
    due.buckets[row.bucket] = cents(due.buckets[row.bucket] + row.balance)
    if (row.bucket === 0) { due.late = cents(due.late + row.balance); due.lateCount += 1 }
    dues.set(row.currency, due)
  }
  return [...dues.values()].sort((a, b) => Number(b.currency === own) - Number(a.currency === own) || b.count - a.count || a.currency.localeCompare(b.currency))
}

export interface PayAccount { id: string; name: string; currency: string; amount: number | null; on: string | null }

export interface MoneyAhead {
  /** null — no statement tells what is on the accounts of this currency. */
  cash: number | null
  /** The newest statement's day. */
  on: string | null
  /** Accounts no statement speaks for. */
  unknown: string[]
  /** What is left when all of it is paid; below zero — so much is missing. */
  left: number | null
  /** The day the money no longer covers; `now` — already the late ones. */
  shortOn: string | "now" | null
}

/** Paying in the order of the days: where the money ends. What has no day comes last. */
export function moneyAhead(accounts: readonly PayAccount[], rows: readonly Pick<PayRow, "group" | "balance" | "currency" | "bucket" | "dueDate">[], currency: string): MoneyAhead {
  const mine = accounts.filter((account) => account.currency === currency)
  const known = mine.filter((account) => account.amount !== null)
  const unknown = mine.filter((account) => account.amount === null).map((account) => account.name)
  if (known.length === 0) return { cash: null, on: null, unknown, left: null, shortOn: null }
  const cash = cents(known.reduce((sum, account) => sum + account.amount!, 0))
  const on = known.reduce<string | null>((last, account) => (account.on && (!last || account.on > last) ? account.on : last), null)
  let left = cash
  let shortOn: MoneyAhead["shortOn"] = null
  const owed = rows.filter((row) => row.currency === currency && OWED_GROUPS.includes(row.group)).sort((a, b) => (a.dueDate ?? "9999").localeCompare(b.dueDate ?? "9999"))
  for (const row of owed) {
    left = cents(left - row.balance)
    if (left < 0 && !shortOn) shortOn = row.bucket === 0 ? "now" : row.dueDate
  }
  return { cash, on, unknown, left, shortOn }
}

// ─── «Təchizatçılar» ─────────────────────────────────────────────────────────

export interface SupplierDue { key: string; name: string; phone: string | null; rows: PayRow[]; sums: { currency: string; amount: number }[]; late: number | null }

export const partyKey = (party: PayRow["party"]): string => party.companyId ?? `name:${party.name.trim().toLocaleLowerCase("az")}`

/** Whom we owe, the most pressing first. */
export function suppliersOf(rows: readonly PayRow[]): SupplierDue[] {
  const suppliers = new Map<string, SupplierDue>()
  for (const row of sortRows(rows.filter((one) => OWED_GROUPS.includes(one.group)))) {
    const key = partyKey(row.party)
    const supplier = suppliers.get(key) ?? { key, name: row.party.name, phone: row.party.phone, rows: [], sums: [], late: null }
    supplier.rows.push(row)
    const sum = supplier.sums.find((one) => one.currency === row.currency)
    if (sum) sum.amount = cents(sum.amount + row.balance)
    else supplier.sums.push({ currency: row.currency, amount: row.balance })
    if (row.late !== null && (supplier.late === null || row.late > supplier.late)) supplier.late = row.late
    suppliers.set(key, supplier)
  }
  return [...suppliers.values()].sort((a, b) => (b.late ?? -1e6) - (a.late ?? -1e6) || a.name.localeCompare(b.name, "az"))
}

const LETTERS: Record<string, string> = { ə: "e", ı: "i", ö: "o", ü: "u", ğ: "g", ş: "s", ç: "c" }
/** «cap» finds «Rəngli Çap»: the letters of a keyboard without Azerbaijani ones. */
export const foldText = (text: string): string => text.toLocaleLowerCase("az").replace(/[əıöüğşç]/g, (letter) => LETTERS[letter])
export const matches = (row: Pick<PayRow, "number" | "title" | "party">, query: string): boolean => {
  const words = foldText(query).split(/\s+/).filter(Boolean)
  const text = foldText(`${row.party.name} ${row.number} ${row.title}`)
  return words.every((word) => text.includes(word))
}

/** The address of a payment's page read back; null — not one of ours. */
export function readKey(key: string): { kind: PayKind; id: string } | null {
  const match = /^(bill|order|eqaime)-([A-Za-z0-9_-]{1,64})$/.exec(key)
  return match ? { kind: match[1] as PayKind, id: match[2] } : null
}
export const payPath = (kind: PayKind, id: string): string => `/finance/pay/${kind}-${id}`
