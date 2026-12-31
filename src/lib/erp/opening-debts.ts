/**
 * The balances of settlements from a table (ERP card 042, rules A-79, A-82): whom we owe or who owes us, each unpaid invoice and each advance in a row of its
 * own. Pure: the columns of the blank and what each row of a filled one becomes — a row of the document, or the reason it is not one.
 */
import { column, fold, type BlankColumn, type RowProblem } from "@/lib/erp/nomenclature"
import { CURRENCIES, signOf } from "@/lib/erp/currency"
import { MAX_AMOUNT, SCALE, fromUnits, readNumber, toUnits } from "@/lib/erp/document-math"
import type { BadRow } from "@/lib/erp/opening-stock"
import type { DebtKind } from "@/lib/erp/opening-balances"

export const DEBT_COLUMNS: readonly BlankColumn[] = [
  column("Kontragent", ["Контрагент", "Counterparty"], "party", true),
  column("VÖEN", ["ИНН", "VOEN", "TIN"], "voen"),
  column("Borc və ya avans", ["Долг или аванс", "Debt or advance"], "kind"),
  column("Sənədin nömrəsi", ["Номер документа", "Document number"], "number"),
  column("Sənədin tarixi", ["Дата документа", "Document date"], "date"),
  column("Qalıq", ["Остаток", "Balance"], "amount", true),
  column("ƏDV 18% daxildir", ["Включая НДС 18%", "Including VAT 18%"], "vat"),
  // Of a supplier abroad (card 047q): the currency and how much of it; «Qalıq» left empty is counted by the rate.
  column("Valyuta", ["Валюта", "Currency"], "currency"),
  column("Məbləğ (valyuta)", ["Сумма (валюта)", "Amount (currency)"], "currencyAmount"),
]
export const DEBT_TABLE = { name: "debts", columns: DEBT_COLUMNS } as const

/** The day of a paper as people and spreadsheets write it; null — it is none. */
export function readPaperDay(text: string): string | null {
  const said = /^(\d{4})-(\d{2})-(\d{2})/.exec(text.trim())
  const typed = /^(\d{1,2})[./-](\d{1,2})[./-](\d{4})$/.exec(text.trim())
  const [year, month, day] = said ? [said[1], said[2], said[3]] : typed ? [typed[3], typed[2], typed[1]] : ["", "", ""]
  const iso = `${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`
  const at = new Date(`${iso}T00:00:00Z`)
  return Number.isNaN(at.getTime()) || at.toISOString().slice(0, 10) !== iso ? null : iso
}
const ADVANCE = ["avans", "аванс", "advance", "предоплата"].map(fold)
const DEBT = ["borc", "долг", "debt"].map(fold)
const MANATS = ["azn", "manat", "манат", "₼"].map(fold)
/** The code or the sign of a currency; "" — manats, null — neither. */
const currencyOf = (text: string): string | null => (!text || MANATS.includes(fold(text)) ? "" : CURRENCIES.find((one) => fold(one) === fold(text) || signOf(one) === text.trim()) ?? null)
const YES = ["hə", "bəli", "да", "yes", "true", "+", "1", "18", "18%"].map(fold)
const NO = ["yox", "xeyr", "нет", "no", "false", "-", "0"].map(fold)

export interface DebtRow { counterpartyId: string; counterpartyName: string; debtKind: DebtKind; paperNumber: string; paperDate: string | null; /** "" — of a row in currency: by the rate. */ amount: string; includesVat: boolean; currency: string; currencyAmount: string }
export function debtRows(rows: readonly { row: number; values: Record<string, string> }[], parties: readonly { id: string; name: string; voen: string }[], /** Whose debts: a buyer owes manats alone. */ side: "suppliers" | "customers" = "suppliers"): { lines: DebtRow[]; bad: BadRow[] } {
  const by = (key: (one: { name: string; voen: string }) => string) => {
    const found = new Map<string, { id: string; name: string }[]>()
    for (const one of parties) { const at = fold(key(one)); if (at) found.set(at, [...(found.get(at) ?? []), one]) }
    return found
  }
  const byName = by((one) => one.name), byVoen = by((one) => one.voen)
  const lines: DebtRow[] = []
  const bad: BadRow[] = []
  for (const { row, values } of rows) {
    const { party = "", voen = "", kind = "", number = "", date = "", amount = "", vat = "", currency = "", currencyAmount = "" } = values
    const problems: RowProblem[] = []
    // The VÖEN says it for certain; two companies of one name are told apart by it.
    const found = voen ? byVoen.get(fold(voen)) ?? [] : byName.get(fold(party)) ?? []
    if (!party && !voen) problems.push({ column: "Kontragent", problem: "required" })
    else if (found.length !== 1) problems.push({ column: voen ? "VÖEN" : "Kontragent", problem: found.length ? "ambiguous" : "unknownParty" })
    const advance = ADVANCE.includes(fold(kind))
    if (kind && !advance && !DEBT.includes(fold(kind))) problems.push({ column: "Borc və ya avans", problem: "unknownDebtKind" })
    const day = date ? readPaperDay(date) : null
    if (date && !day) problems.push({ column: "Sənədin tarixi", problem: "badDate" })
    if (number.length > 40) problems.push({ column: "Sənədin nömrəsi", problem: "tooLong" })
    const code = currencyOf(currency)
    if (code === null) problems.push({ column: "Valyuta", problem: "unknownCurrency" })
    else if (code && side === "customers") problems.push({ column: "Valyuta", problem: "buyerInManats" })
    const read = (text: string, of: string, needed: boolean): string => {
      const sum = readNumber(text || "0")
      if (!text) { if (needed) problems.push({ column: of, problem: "required" }) }
      else if (sum === null || toUnits(sum, SCALE.money) <= 0n || toUnits(sum, SCALE.money) > toUnits(MAX_AMOUNT, SCALE.money)) problems.push({ column: of, problem: "badNumber" })
      return text && sum !== null ? fromUnits(toUnits(sum, SCALE.money), SCALE.money) : ""
    }
    const sum = read(amount, "Qalıq", !code), own = code ? read(currencyAmount, "Məbləğ (valyuta)", true) : ""
    if (vat && !YES.includes(fold(vat)) && !NO.includes(fold(vat))) problems.push({ column: "ƏDV 18% daxildir", problem: "yesOrNo" })
    if (problems.length || code === null) { bad.push({ row, problems }); continue }
    lines.push({ counterpartyId: found[0].id, counterpartyName: found[0].name, debtKind: advance ? "advance" : "debt", paperNumber: number, paperDate: day, amount: sum, includesVat: !code && YES.includes(fold(vat)), currency: code, currencyAmount: own })
  }
  return { lines, bad }
}
