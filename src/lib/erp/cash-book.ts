/**
 * «Kassa kitabı» (ERP card 037; rules D-39, D-40): the book of the cash desk makes itself of its documents — a sheet for every day that
 * has one, what stood in the morning, who gave the money and who took it, what is left in the evening. The words of the sheet are of
 * the sheet's own language; the PDF draws each day in two copies beside each other.
 */
import { cashFigure, numberInWords, type PrintLanguage } from "@/lib/erp/sum-words"
import { fromUnits, SCALE, toUnits } from "@/lib/erp/document-math"
import type { BookKind } from "@/lib/erp/documents"
import { formatDate } from "@/lib/format-date"

export interface CashBookRow {
  documentId: string
  kind: BookKind
  number: string
  way: "in" | "out"
  /** Who gave or took: a counterparty, a person, our bank. */
  party: string
  /** A storno: the row stands below zero. */
  reversal: boolean
  /** The accounts on the other side. */
  accounts: string[]
  amount: string
  /** For wages, social payments and scholarships. */
  wages: boolean
}
export interface CashBookDay { day: string; opening: string; rows: CashBookRow[]; came: string; went: string; closing: string; wages: string }
export interface CashBook {
  legalEntityId: string
  organization: string
  period: { from: string; to: string }
  days: CashBookDay[]
  opening: string
  closing: string
  cashier: string
  accountant: string
}

const units = (text: string) => toUnits(text, SCALE.money)
const money = (sum: bigint) => fromUnits(sum, SCALE.money)

/** The days that have a document, each beginning with what the one before it ended with. */
export function cashBookDays(opening: string, rows: readonly { day: string; row: CashBookRow }[]): CashBookDay[] {
  let left = units(opening)
  return [...new Set(rows.map((one) => one.day))].sort().map((day) => {
    const of = rows.filter((one) => one.day === day).map((one) => one.row)
    const sum = (list: readonly CashBookRow[]) => list.reduce((all, row) => all + units(row.amount), 0n)
    const [came, went, start] = [sum(of.filter((row) => row.way === "in")), sum(of.filter((row) => row.way === "out")), left]
    left = start + came - went
    return { day, opening: money(start), rows: of, came: money(came), went: money(went), closing: money(left), wages: money(sum(of.filter((row) => row.way === "out" && row.wages))) }
  })
}

const WORDS = {
  az: {
    book: "Kassa kitabı", day: (day: string) => `${day} üçün kassa`, columns: ["Sənədin nömrəsi", "Kimdən alınıb və kimə verilib", "Müxbirləmə hesabının, subhesabının nömrəsi", "Mədaxil, man, qəp.", "Məxaric, man, qəp."],
    opening: "Günün əvvəlinə qalıq", took: (party: string) => `Qəbul olunub ${party}`, gave: (party: string) => `Verilib ${party}`, reversal: "storno", total: "Cəmi gün ərzində", closing: "Günün sonuna qalıq",
    wages: "O cümlədən əmək haqqı, sosial ödənişlər və təqaüdlər üçün", cashier: "Kassir", accountant: "Mühasib", signature: "imza", name: "adı, soyadı",
    checked: (came: string, went: string) => `Kassa kitabında qeydləri və sənədləri ${came} mədaxil və ${went} məxaric sayda yoxladı`, more: "davamı",
  },
  ru: {
    book: "Кассовая книга", day: (day: string) => `Касса за ${day}`, columns: ["Номер документа", "От кого получено или кому выдано", "Номер корреспондирующего счёта, субсчёта", "Приход, ман. гяп.", "Расход, ман. гяп."],
    opening: "Остаток на начало дня", took: (party: string) => `Принято от ${party}`, gave: (party: string) => `Выдано ${party}`, reversal: "сторно", total: "Итого за день", closing: "Остаток на конец дня",
    wages: "В том числе на заработную плату, выплаты социального характера и стипендии", cashier: "Кассир", accountant: "Бухгалтер", signature: "подпись", name: "имя, фамилия",
    checked: (came: string, went: string) => `Записи в кассовой книге проверил и документы получил: приходных — ${came}, расходных — ${went}`, more: "продолжение",
  },
} as const satisfies Record<PrintLanguage, unknown>

/** A day as it is written on its sheet: five cells of every row, and the words around them. */
export interface CashSheet {
  title: string
  organization: string
  columns: readonly string[]
  rows: { cells: [string, string, string, string, string]; bold?: boolean }[]
  checked: string
  cashier: { word: string; name: string }
  accountant: { word: string; name: string }
  signature: string
  name: string
  more: string
}
export const cashDayText = (day: string, language: PrintLanguage) => formatDate(`${day}T00:00:00Z`, language, { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).replace(/\s?г\.$/, "")

export function cashSheet(book: Pick<CashBook, "organization" | "cashier" | "accountant">, day: CashBookDay, language: PrintLanguage): CashSheet {
  const words = WORDS[language]
  const count = (way: "in" | "out") => numberInWords(BigInt(day.rows.filter((row) => row.way === way).length), language)
  const none = (sum: string) => (/[1-9]/.test(sum) ? cashFigure(sum) : "")
  return {
    title: words.day(cashDayText(day.day, language)), organization: book.organization, columns: words.columns,
    rows: [
      { cells: ["", words.opening, "", cashFigure(day.opening), ""], bold: true },
      ...day.rows.map((row): CashSheet["rows"][number] => ({
        cells: [row.number, `${row.way === "in" ? words.took(row.party) : words.gave(row.party)}${row.reversal ? ` (${words.reversal})` : ""}`.trim(), row.accounts.join(", "), row.way === "in" ? cashFigure(row.amount) : "", row.way === "out" ? cashFigure(row.amount) : ""],
      })),
      { cells: ["", words.total, "", none(day.came) || cashFigure("0"), none(day.went) || cashFigure("0")], bold: true }, { cells: ["", words.closing, "", cashFigure(day.closing), ""], bold: true }, { cells: ["", words.wages, "", "", none(day.wages)] },
    ],
    checked: words.checked(count("in"), count("out")), cashier: { word: words.cashier, name: book.cashier }, accountant: { word: words.accountant, name: book.accountant }, signature: words.signature, name: words.name, more: words.more,
  }
}
export const cashBookName = (language: PrintLanguage) => WORDS[language].book
