/**
 * The printed sheets of a document (ERP card 037; rules D-41, D-42, B-901, D-1.1): «Приходный кассовый ордер», «Расходный кассовый ордер»,
 * «Приходная накладная», «Расходная накладная». A sheet speaks one language from its first word to its last — the one the person chose
 * for the paper, not the one of the screen. This file says what stands on a sheet; print-forms-pdf.ts draws it.
 */
import { WITHOUT_CONTRACT } from "@/lib/erp/contracts"
import { formatFigure, SCALE, toUnits, fromUnits } from "@/lib/erp/document-math"
import type { StockKind } from "@/lib/erp/documents"
import { isServices } from "@/lib/erp/documents"
import type { PrintSigners } from "@/lib/erp/legal-entity"
import type { MoneyKind } from "@/lib/erp/money-documents"
import { sheetNumber } from "@/lib/erp/operations"
import type { PaymentCard } from "@/lib/erp/payments-store"
import { cashDayText } from "@/lib/erp/cash-book"
import { cashFigure, sumInWords, type PrintLanguage } from "@/lib/erp/sum-words"

export type PrintForm = "cashIn" | "cashOut" | "receipt" | "sale"
/** The goods of a return go with a paper too (card 040). */
export type SheetForm = PrintForm | "customerReturn" | "supplierReturn"
/** «Печать»: which sheet a document has; null — none in this version (rule B-904 waits to be seen). */
export function printFormOf(kind: StockKind | MoneyKind, operation?: string | null): SheetForm | null {
  if (kind === "cash_in") return "cashIn"
  if (kind === "cash_out") return "cashOut"
  if (kind === "sale") return "sale"
  if (kind === "customer_return") return "customerReturn"
  if (kind === "supplier_return") return "supplierReturn"
  return kind === "receipt" && !isServices(kind, operation === "services" ? "services" : "goods") ? "receipt" : null
}

export interface PrintParty { name: string; requisites: string }

const WORDS = {
  az: {
    names: { cashIn: "Kassa mədaxil orderi", cashOut: "Kassa məxaric orderi", receipt: "Mədaxil qaiməsi", sale: "Məxaric qaiməsi", customerReturn: "Alıcıdan qaytarma qaiməsi", supplierReturn: "Təchizatçıya qaytarma qaiməsi" } as Record<SheetForm, string>,
    title: (name: string, number: string, day: string) => `${name} № ${number}, ${day}`, stub: "Kassa mədaxil orderinə qəbz", debit: "Debet", credit: "Kredit", amount: "Məbləğ, AZN", from: "Qəbul olunub", to: "Verilsin", basis: "Əsas", sum: "Məbləğ", vat: "O cümlədən ƏDV", attached: "Əlavə",
    director: "Rəhbər", accountant: "Baş mühasib", cashierTook: "Kassir qəbul etdi", cashierGave: "Kassir verdi", got: "Aldım", contract: "Müqavilə", stamp: "M.Y.",
    supplier: "Təchizatçı", buyer: "Alıcı", columns: { n: "№", item: "Mal", places: "Yer", quantity: "Miqdar", price: "Qiymət", total: "Məbləğ" }, total: "Cəmi", vatSum: "ƏDV məbləği", count: (count: number, sum: string) => (sum ? `Cəmi ${count} ad mal, ${sum} AZN məbləğində` : `Cəmi ${count} ad mal`), gave: "Təhvil verdi", took: "Qəbul etdi", more: "davamı",
  },
  ru: {
    names: { cashIn: "Приходный кассовый ордер", cashOut: "Расходный кассовый ордер", receipt: "Приходная накладная", sale: "Расходная накладная", customerReturn: "Накладная на возврат от покупателя", supplierReturn: "Накладная на возврат поставщику" } as Record<SheetForm, string>,
    title: (name: string, number: string, day: string) => `${name} № ${number} от ${day} г.`, stub: "Квитанция к приходному кассовому ордеру", debit: "Дебет", credit: "Кредит", amount: "Сумма, AZN", from: "Принято от", to: "Выдать", basis: "Основание", sum: "Сумма", vat: "В том числе НДС", attached: "Приложение",
    director: "Руководитель", accountant: "Главный бухгалтер", cashierTook: "Получил кассир", cashierGave: "Выдал кассир", got: "Получил", contract: "Договор", stamp: "М.П.",
    supplier: "Поставщик", buyer: "Покупатель", columns: { n: "№", item: "Товар", places: "Мест", quantity: "Количество", price: "Цена", total: "Сумма" }, total: "Итого", vatSum: "Сумма НДС", count: (count: number, sum: string) => (sum ? `Всего наименований ${count}, на сумму ${sum} AZN` : `Всего наименований ${count}`), gave: "Отпустил", took: "Получил", more: "продолжение",
  },
} as const satisfies Record<PrintLanguage, unknown>
export const printName = (form: SheetForm, language: PrintLanguage) => WORDS[language].names[form]

// Orders of the cash desk (rule D-41)

export interface CashOrderSheet {
  form: "cashIn" | "cashOut"
  title: string
  organization: PrintParty
  accounts: { debit: { word: string; code: string }; credit: { word: string; code: string }; amount: { word: string; figure: string } }
  /** The lines of the order; a line without words is left to be filled in by hand. */
  lines: { word: string; text: string }[]
  signs: { word: string; name: string }[]
  /** The stub the one who brought the money takes away. */
  stub: { title: string; signs: { word: string; name: string }[] } | null
  stamp: string
}
export function cashOrderSheet(card: PaymentCard, organization: PrintParty, signers: PrintSigners, account: { debit: string; credit: string }, bank: string, language: PrintLanguage): CashOrderSheet {
  const words = WORDS[language]
  const form = card.kind === "cash_in" ? "cashIn" : "cashOut"
  const contracts = [...new Set(card.lines.map((line) => line.contractName).filter((name) => name && name !== WITHOUT_CONTRACT))]
  const vat = fromUnits(card.lines.reduce((sum, line) => sum + toUnits(line.vatAmount || "0", SCALE.money), 0n), SCALE.money)
  const basis = card.orderWords.basis.trim() || (contracts.length ? `${words.contract} ${contracts.join(", ")}` : "")
  const name = (role: keyof PrintSigners) => signers[role]?.fullName ?? ""
  const title = words.title(words.names[form], sheetNumber(card.number), cashDayText(card.date.slice(0, 10), language))
  const accountant = { word: words.accountant, name: name("chief_accountant") }
  return {
    form, title, organization, stamp: words.stamp,
    accounts: { debit: { word: words.debit, code: account.debit }, credit: { word: words.credit, code: account.credit }, amount: { word: words.amount, figure: cashFigure(card.amount) } },
    lines: [
      { word: form === "cashIn" ? words.from : words.to, text: card.orderWords.person.trim() || card.counterpartyName || card.personName || bank }, { word: words.basis, text: basis }, { word: words.sum, text: sumInWords(card.amount, language) },
      ...(/[1-9]/.test(vat) ? [{ word: words.vat, text: formatFigure(vat, SCALE.money) }] : []), { word: words.attached, text: card.orderWords.attached.trim() },
    ],
    signs: form === "cashIn" ? [accountant, { word: words.cashierTook, name: name("cashier") }] : [{ word: words.director, name: name("director") }, accountant, { word: words.got, name: "" }, { word: words.cashierGave, name: name("cashier") }],
    stub: form === "cashIn" ? { title: `${words.stub} № ${sheetNumber(card.number)}`, signs: [accountant, { word: words.cashierTook, name: name("cashier") }] } : null,
  }
}

// «Приходная накладная», «Расходная накладная» (rule B-901)

export interface GoodsSheet {
  title: string
  supplier: { word: string; party: PrintParty }
  buyer: { word: string; party: PrintParty }
  columns: { word: string; right?: boolean; width: number }[]
  rows: string[][]
  /** «Итого», «Сумма НДС»: none on a sheet for whoever sees no sums. */
  totals: { word: string; figure: string }[]
  count: string
  inWords: string
  signs: [string, string]
  more: string
}
const quantity = (figure: string, unit: string) => [formatFigure(figure, SCALE.quantity).replace(/,?0+$/, ""), unit].filter(Boolean).join(" ")
/** What a sheet of goods needs of its document. */
export interface GoodsPaper { kind: StockKind; number: string; date: string; totals: { amount: string; vat: string; total: string }; lines: readonly { itemName: string; quantity: string; unit: string; price: string; amount: string }[] }
/** `sums` — whether the person who prints sees what the goods cost: without it the sheet has the goods and the quantities alone. */
export function goodsSheet(card: GoodsPaper, ours: PrintParty, theirs: PrintParty, sums: boolean, language: PrintLanguage): GoodsSheet {
  const words = WORDS[language]
  const [supplier, buyer] = card.kind === "sale" || card.kind === "customer_return" ? [ours, theirs] : [theirs, ours]
  const { columns } = words
  return {
    title: words.title(words.names[printFormOf(card.kind) ?? "receipt"], sheetNumber(card.number), cashDayText(card.date.slice(0, 10), language)), supplier: { word: words.supplier, party: supplier }, buyer: { word: words.buyer, party: buyer },
    columns: [
      { word: columns.n, width: 10 }, { word: columns.item, width: 0 }, { word: columns.places, width: 16 }, { word: columns.quantity, right: true, width: 30 }, ...(sums ? [{ word: columns.price, right: true, width: 28 }, { word: columns.total, right: true, width: 32 }] : []),
    ],
    rows: card.lines.map((line, index) => [String(index + 1), line.itemName, "", quantity(line.quantity, line.unit), ...(sums ? [formatFigure(line.price, SCALE.price), formatFigure(line.amount, SCALE.money)] : [])]),
    totals: sums ? [{ word: words.total, figure: formatFigure(card.totals.amount, SCALE.money) }, { word: words.vatSum, figure: formatFigure(card.totals.vat, SCALE.money) }] : [],
    count: words.count(card.lines.length, sums ? formatFigure(card.totals.total, SCALE.money) : ""), inWords: sums ? sumInWords(card.totals.total, language) : "", signs: [words.gave, words.took], more: words.more,
  }
}
