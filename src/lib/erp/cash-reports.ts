/**
 * The reports on money (ERP card 037; rules T-05–T-07): «Остатки денежных средств» on a day and «Анализ движений денежных средств» for a
 * period. Pure: the store reads the book of money. A balance below zero is said as it is — the program does not hold a payment back.
 */
import { fromUnits, SCALE, toUnits } from "@/lib/erp/document-math"
import type { DebtPaper } from "@/lib/erp/debt-reports"

const units = (text: string) => toUnits(text, SCALE.money)
const money = (sum: bigint) => fromUnits(sum, SCALE.money)
const summed = (list: readonly string[]) => money(list.reduce((all, one) => all + units(one), 0n))

// «Остатки денежных средств» (rule T-05)

/** `accountId` "" — the cash desk of the organization. */
export interface MoneyPlace { legalEntityId: string; accountId: string; name: string; number: string; amount: string }
export interface MoneyStanding { cash: MoneyPlace[]; bank: MoneyPlace[]; cashTotal: string; bankTotal: string; total: string }
/** «Деньги в кассе», «Деньги на расчетных счетах» with each account under it. */
export function moneyStanding(places: readonly MoneyPlace[]): MoneyStanding {
  const [cash, bank] = [places.filter((one) => !one.accountId), places.filter((one) => one.accountId)]
  const largest = (a: MoneyPlace, b: MoneyPlace) => { const [one, two] = [units(a.amount), units(b.amount)]; return one === two ? a.name.localeCompare(b.name, "az") : one > two ? -1 : 1 }
  const [cashTotal, bankTotal] = [summed(cash.map((one) => one.amount)), summed(bank.map((one) => one.amount))]
  return { cash: [...cash].sort(largest), bank: [...bank].sort(largest), cashTotal, bankTotal, total: summed([cashTotal, bankTotal]) }
}

/** The cash desk among the places of a report; a bank account is named by its id, "" — everything together. */
export const CASH_PLACE = "cash"

// «Анализ движений денежных средств» (rule T-06)

export type MoneyWay = "in" | "out"
export const isMoneyWay = (text: string): text is MoneyWay => text === "in" || text === "out"
/** The operations that move money between our own places: it came from nowhere and went nowhere. */
export const INSIDE: readonly string[] = ["own_transfer", "to_bank", "from_bank"]
/** What the book says of one document in one place, with the lines of the document: a payment divided by lines may name an article in each. */
export interface MoneyMove { documentId: string; accountId: string; way: MoneyWay; amount: string; operation: string; itemId: string; parts: readonly { itemId: string; amount: string }[] }
export interface MoneyDocument { id: string; amount: string }
export interface MoneyItem { way: MoneyWay; id: string; amount: string; inside: boolean; documents: MoneyDocument[] }
export interface MoneyFlow {
  opening: string
  came: string
  went: string
  /** «Чистый денежный поток». */
  net: string
  closing: string
  items: MoneyItem[]
  /** What moved between our own places and stands in both `came` and `went`. */
  inside: string
}

/** A sum by the articles of the lines, to the last qəpik: the last of them takes what is left. */
export function byArticles({ amount, itemId, parts }: Pick<MoneyMove, "amount" | "itemId" | "parts">): { itemId: string; amount: bigint }[] {
  const all = units(amount)
  const whole = parts.reduce((sum, one) => sum + units(one.amount), 0n)
  if (!parts.length || whole === 0n) return [{ itemId, amount: all }]
  let left = all
  return parts.map((one, index) => {
    const share = index === parts.length - 1 ? left : (all * units(one.amount)) / whole
    left -= share
    return { itemId: one.itemId || itemId, amount: share }
  })
}

/** «Остаток на начало», what came and what went by articles, «Чистый денежный поток», «Остаток на конец». */
export function moneyFlow(opening: string, moves: readonly MoneyMove[]): MoneyFlow {
  const items = new Map<string, { way: MoneyWay; id: string; inside: boolean; amount: bigint; documents: Map<string, bigint> }>()
  let [came, went, inside] = [0n, 0n, 0n]
  for (const move of moves) {
    const within = INSIDE.includes(move.operation)
    for (const part of byArticles(move)) {
      const key = `${move.way}|${part.itemId}|${within}`
      const item = items.get(key) ?? { way: move.way, id: part.itemId, inside: within, amount: 0n, documents: new Map<string, bigint>() }
      item.amount += part.amount
      item.documents.set(move.documentId, (item.documents.get(move.documentId) ?? 0n) + part.amount)
      items.set(key, item)
      if (move.way === "in") came += part.amount
      else { went += part.amount; if (within) inside += part.amount }
    }
  }
  const rows = [...items.values()].filter((one) => one.amount !== 0n || [...one.documents.values()].some((sum) => sum !== 0n))
    .sort((a, b) => (a.way !== b.way ? (a.way === "in" ? -1 : 1) : a.amount === b.amount ? (a.id < b.id ? -1 : 1) : a.amount > b.amount ? -1 : 1))
  return {
    opening: money(units(opening)), came: money(came), went: money(went), net: money(came - went), closing: money(units(opening) + came - went), inside: money(inside),
    items: rows.map((one) => ({ way: one.way, id: one.id, inside: one.inside, amount: money(one.amount), documents: [...one.documents].filter(([, sum]) => sum !== 0n).map(([id, sum]) => ({ id, amount: money(sum) })) })),
  }
}
/** The same without the money that only changed its place — for whoever asks where it came from and where it went. */
export function withoutInside(flow: MoneyFlow): MoneyFlow {
  const less = (sum: string) => money(units(sum) - units(flow.inside))
  return { ...flow, came: less(flow.came), went: less(flow.went), items: flow.items.filter((one) => !one.inside), inside: "0.00" }
}

/** A document of an article with who it was with, for the list under it. */
export interface MoneyPaper extends DebtPaper { party: string }
