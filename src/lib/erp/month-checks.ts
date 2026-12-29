/**
 * What a person looks at before a month is closed (ERP card 045; rules D-5.10–D-5.11, E-09): each check says what was found and where it is put right. Almost all
 * of them only warn; a document without an account, and the books of goods, money and debts beside the entries, make the state of the month. Pure.
 */
import { fromUnits, SCALE, toUnits } from "@/lib/erp/document-math"
import type { BookKind } from "@/lib/erp/documents"
import { monthStateOf, type OperationState } from "@/lib/erp/month-close"

/** In the order of the rule: the program's list, then ours. The last one is of the workshop alone (card 047b, rule D-5.17). */
export const MONTH_CHECKS = ["drafts", "negative", "eqaime", "money", "accounts", "books", "vat", "returns", "output"] as const
export type MonthCheckKey = (typeof MONTH_CHECKS)[number]
/** «look» only warns; «stops» — the month is not «Выполнено» until it is put right; «error» — «Выполнено с ошибками». */
export type CheckState = "fine" | "look" | "stops" | "error"
export interface CheckDocument { id: string; kind: BookKind; number: string; date: string; counterpartyName: string }
export interface MonthCheck {
  key: MonthCheckKey
  state: CheckState
  count: number
  /** The money it is about, where it is about money. */
  sum: string | null
  /** The last day it can be put right in time. */
  day: string | null
  /** What was found, so many as the screen opens; `count` is all of them. */
  documents: CheckDocument[]
  /** Goods below zero, or whose books do not agree; groups of the workshop that spent and made nothing. */
  names: string[]
}
export const SHOWN_IN_CHECK = 20

/** The state of a month with its operations and its checks (rules D-5.10.6, D-5.10.7): what is not carried out weighs more than an error. */
export function stateWithChecks(operations: readonly { state: OperationState }[], checks: readonly Pick<MonthCheck, "state">[]): OperationState {
  const state = monthStateOf(operations)
  return state === "done" && checks.some((one) => one.state === "stops" || one.state === "error") ? "failed" : state
}
/** «В порядке 4 проверки из 7», and what asks to be looked at first. */
export const fineOf = (checks: readonly Pick<MonthCheck, "state">[]) => checks.filter((one) => one.state === "fine").length
const WEIGHT: Record<CheckState, number> = { stops: 0, error: 1, look: 2, fine: 3 }
export const hotFirst = (checks: readonly MonthCheck[]): MonthCheck[] => [...checks].sort((a, b) => WEIGHT[a.state] - WEIGHT[b.state] || MONTH_CHECKS.indexOf(a.key) - MONTH_CHECKS.indexOf(b.key))

// Bank and cash beside the statement (rules D-5.10.4, D-5.10.5)

export interface MoneyPlace {
  /** "" — the cash desk. */
  bankAccountId: string
  name: string
  kind: string
  number: string
  /** «Начало», «Поступило», «Списано», «Конец» of the month, by the book of money. */
  opening: string; came: string; went: string; closing: string
  /** «Остаток по выписке на конец месяца», written by a person; null — not written yet. */
  said: string | null
  saidBy: string
  saidAt: string | null
  /** What the loaded statement gives for that day. */
  offered: string | null
  /** Lines of the statement that are not in the books, and what they would change. */
  waiting: { count: number; sum: string }
  /** Payments of the month nobody ticked as confirmed by the statement. */
  unconfirmed: number
}
const units = (sum: string) => toUnits(sum, SCALE.money)
/** What the statement has more than the books; null — nothing to compare with. */
export const differenceOf = (place: Pick<MoneyPlace, "said" | "closing">): string | null => (place.said === null ? null : fromUnits(units(place.said) - units(place.closing), SCALE.money))
export const differs = (place: Pick<MoneyPlace, "said" | "closing">) => { const left = differenceOf(place); return left !== null && units(left) !== 0n }

// «Сверка данных оперативного и бухгалтерского учета» (rules D-5.10.7, D-5.10.8)

export const BOOK_SECTIONS = ["money", "goods", "suppliers", "customers"] as const
export type BookSection = (typeof BOOK_SECTIONS)[number]
/** The settlement roles of the entries and the section each is of; a debt to a supplier and an advance of a buyer are ours to pay: they stand on the credit. */
export const ROLE_OF_BOOK = { money: { section: "money", credit: false }, stock: { section: "goods", credit: false }, supplier: { section: "suppliers", credit: true }, advanceOut: { section: "suppliers", credit: false }, customer: { section: "customers", credit: false }, advanceIn: { section: "customers", credit: true } } as const satisfies Record<string, { section: BookSection; credit: boolean }>
export type BookRole = keyof typeof ROLE_OF_BOOK
export const isBookRole = (role: string): role is BookRole => role in ROLE_OF_BOOK

export interface BookFigures { opening: string; came: string; went: string; closing: string }
/** One object of a book: what the book itself says before the period and at its end. */
export interface RegisterSum { role: BookRole; objectId: string; opening: string; closing: string }
/** One side of an entry; `role` of what was written by hand is "manual". */
export interface EntrySide { role: BookRole | "manual"; account: string; objectId: string; before: boolean; side: "debit" | "credit"; amount: string }
export interface BookRow {
  role: BookRole; section: BookSection; objectId: string; accounts: string[]
  /** «ОУ», «БУ», «ОУ-БУ». */
  book: BookFigures; entries: BookFigures; difference: BookFigures
  /** «Операции, введенные вручную»: apart, and never a difference (rule D-4.3). */
  manual: BookFigures | null
  differsAtEnd: boolean; differsInPeriod: boolean
}

const figures = (opening: bigint, came: bigint, went: bigint): BookFigures => ({ opening: fromUnits(opening, SCALE.money), came: fromUnits(came, SCALE.money), went: fromUnits(went, SCALE.money), closing: fromUnits(opening + came - went, SCALE.money) })
const minus = (a: BookFigures, b: BookFigures): BookFigures => { const of = (key: keyof BookFigures) => fromUnits(units(a[key]) - units(b[key]), SCALE.money); return { opening: of("opening"), came: of("came"), went: of("went"), closing: of("closing") } }

/**
 * Both books by the account and the object. The book of settlements keeps a sum and not a side, so of the period it knows the change alone: its turnovers are
 * those of the entries, and what the change has over them stands on the side it went to — the difference is that and nothing else.
 */
export function bookCheck(registers: readonly RegisterSum[], sides: readonly EntrySide[]): BookRow[] {
  const accounts = new Map<string, Set<string>>()
  const entries = new Map<string, { opening: bigint; came: bigint; went: bigint }>()
  const keyOf = (role: BookRole, objectId: string) => `${role}|${objectId}`
  const add = (to: Map<string, { opening: bigint; came: bigint; went: bigint }>, key: string, side: EntrySide, credit: boolean) => {
    const one = to.get(key) ?? { opening: 0n, came: 0n, went: 0n }
    const amount = units(side.amount), grows = (side.side === "credit") === credit
    if (side.before) one.opening += grows ? amount : -amount
    else if (grows) one.came += amount
    else one.went += amount
    to.set(key, one)
  }
  for (const side of sides) {
    if (side.role === "manual") continue
    const key = keyOf(side.role, side.objectId)
    accounts.set(key, (accounts.get(key) ?? new Set<string>()).add(side.account))
    add(entries, key, side, ROLE_OF_BOOK[side.role].credit)
  }
  const byHand = new Map<string, { opening: bigint; came: bigint; went: bigint }>()
  const roleOfAccount = new Map([...accounts].flatMap(([key, some]) => [...some].map((account) => [account, key.split("|")[0] as BookRole])))
  for (const side of sides) {
    const role = side.role === "manual" ? roleOfAccount.get(side.account) : undefined
    if (role) add(byHand, keyOf(role, side.objectId), side, ROLE_OF_BOOK[role].credit)
  }
  const registerOf = new Map(registers.map((one) => [keyOf(one.role, one.objectId), one]))
  return [...new Set([...registerOf.keys(), ...entries.keys(), ...byHand.keys()])].map((key): BookRow => {
    const cut = key.indexOf("|"), role = key.slice(0, cut) as BookRole
    const said = registerOf.get(key), entry = entries.get(key) ?? { opening: 0n, came: 0n, went: 0n }, hand = byHand.get(key)
    const opening = units(said?.opening ?? "0"), change = units(said?.closing ?? "0") - opening
    const over = change - (entry.came - entry.went)
    const book = figures(opening, entry.came + (over > 0n ? over : 0n), entry.went + (over < 0n ? -over : 0n))
    const kept = figures(entry.opening, entry.came, entry.went), difference = minus(book, kept)
    return {
      role, section: ROLE_OF_BOOK[role].section, objectId: key.slice(cut + 1), accounts: [...(accounts.get(key) ?? [])].sort(), book, entries: kept, difference,
      manual: hand ? figures(hand.opening, hand.came, hand.went) : null, differsAtEnd: units(difference.closing) !== 0n, differsInPeriod: over !== 0n,
    }
  }).filter((row) => [row.book, row.entries, ...(row.manual ? [row.manual] : [])].some((one) => units(one.opening) !== 0n || units(one.came) !== 0n || units(one.went) !== 0n))
    .sort((a, b) => BOOK_SECTIONS.indexOf(a.section) - BOOK_SECTIONS.indexOf(b.section) || (a.accounts[0] ?? "").localeCompare(b.accounts[0] ?? ""))
}
