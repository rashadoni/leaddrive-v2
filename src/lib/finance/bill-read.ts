/**
 * «Счёт поставщика из файла» (owner 2026-12-21, after a competitor's «purchase from a PDF»; mock
 * `docs/mockups/menu-setup-davinci` — «Давай»): a supplier's bill — a PDF or a photo — laid out over the fields of
 * the bill's own form. Nothing here is written: the person sees what was read, corrects it and presses the form's
 * own «Save», with the form's own checks and rights. The file is not stored by the reading; the form attaches it to
 * the bill it saves.
 *
 * Pure: the route (src/app/api/finance/payables/read-file) and the bill's window both use it.
 *
 * What a value must pass before it is put into the form:
 *  - a sum — a number above zero, as the form itself reads sums (`typedNumber`);
 *  - a day — a real calendar day, not later than a year ahead; the day to pay by is never earlier than the bill's day;
 *  - a VÖEN — ten digits; a currency — one the form knows.
 * A value that fails is not put in: the field stays empty and says the file did not give it. A bill is read from a
 * picture, so there is no text of ours to hold the values against — the person checks them against the file beside.
 */
import { typedNumber } from "@/lib/clm/contract-documents"
import { CURRENCY_SYMBOLS } from "@/lib/currency"

export const BILL_READ_FIELDS = ["vendorName", "vendorVoen", "billNumber", "issueDate", "dueDate", "totalAmount", "vatAmount", "currency", "title"] as const
export type BillReadField = (typeof BILL_READ_FIELDS)[number]
export type BillReadValues = Partial<Record<BillReadField, string>>

/** Why a field of the form was left as it is. */
export type BillReadGap = "absent" | "unreadable"

const CURRENCY_WORDS: Record<string, string> = {
  "₼": "AZN", MANAT: "AZN", MAN: "AZN", AZN: "AZN", "$": "USD", USD: "USD", DOLLAR: "USD", "€": "EUR", EUR: "EUR", EURO: "EUR",
  "₽": "RUB", RUB: "RUB", RUR: "RUB", "£": "GBP", GBP: "GBP", "₺": "TRY", TRY: "TRY", TL: "TRY",
}

/** A calendar day as a date field holds it, or null: `2026-12-18`, `18.12.2026`, `18/12/2026`. */
export function readDay(raw: string): string | null {
  const text = raw.trim()
  let year: number, month: number, day: number
  let match = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(text)
  if (match) [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])]
  else {
    match = /^(\d{1,2})[./-](\d{1,2})[./-](\d{4})$/.exec(text)
    if (!match) return null
    ;[day, month, year] = [Number(match[1]), Number(match[2]), Number(match[3])]
  }
  const date = new Date(Date.UTC(year, month - 1, day))
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null
  if (year < 2000) return null
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`
}

/** A sum as the form holds it — `2360.00` — or null. «2 360,00 ₼» and «2,360.00» both read. */
export function readSum(raw: string): string | null {
  const number = typedNumber(raw.replace(/[^\d.,\s-]/g, "").trim())
  if (number === null || Number.isNaN(number) || number <= 0 || number > 1_000_000_000) return null
  return number.toFixed(2)
}

export function readCurrency(raw: string): string | null {
  const word = raw.trim().toUpperCase().replace(/\.$/, "")
  const code = CURRENCY_WORDS[word] ?? word
  return code in CURRENCY_SYMBOLS ? code : null
}

function readLine(raw: string, max: number): string | null {
  const value = raw.normalize("NFC").replace(/\s+/g, " ").trim()
  return value && value.length <= max ? value : null
}

/**
 * What the reader returned, as the form can hold it. A value that does not pass its check is dropped and named in
 * `unreadable`; a field the reader left out is simply absent. `today` — the reader's calendar day, `YYYY-MM-DD`.
 */
export function normaliseBillRead(raw: Record<string, unknown>, today: string): { values: BillReadValues; unreadable: BillReadField[] } {
  const values: BillReadValues = {}
  const unreadable: BillReadField[] = []
  const take = (field: BillReadField, read: (text: string) => string | null) => {
    const given = raw[field]
    if (typeof given !== "string" || !given.trim()) return
    const value = read(given)
    if (value) values[field] = value
    else unreadable.push(field)
  }
  take("vendorName", (text) => readLine(text, 200))
  take("vendorVoen", (text) => (/^\d{10}$/.test(text.replace(/\s+/g, "")) ? text.replace(/\s+/g, "") : null))
  take("billNumber", (text) => readLine(text, 50))
  take("title", (text) => readLine(text, 300))
  take("totalAmount", readSum)
  take("vatAmount", readSum)
  take("currency", readCurrency)
  const yearAhead = `${Number(today.slice(0, 4)) + 1}${today.slice(4)}`
  take("issueDate", (text) => { const day = readDay(text); return day && day <= yearAhead ? day : null })
  take("dueDate", (text) => { const day = readDay(text); return day && day <= `${Number(today.slice(0, 4)) + 5}${today.slice(4)}` ? day : null })
  // A day to pay by before the bill's own day is a misread, whichever of the two it is: the form keeps the bill's day.
  if (values.issueDate && values.dueDate && values.dueDate < values.issueDate) {
    delete values.dueDate
    unreadable.push("dueDate")
  }
  // The tax inside the sum cannot be more than the sum.
  if (values.vatAmount && values.totalAmount && Number(values.vatAmount) >= Number(values.totalAmount)) {
    delete values.vatAmount
    unreadable.push("vatAmount")
  }
  return { values, unreadable }
}

/** The fields of the bill's form the reading fills, and why each of the others was left: absent in the file, or unreadable. */
export const BILL_FORM_FIELDS = ["vendorName", "billNumber", "title", "totalAmount", "currency", "issueDate", "dueDate"] as const
export type BillFormField = (typeof BILL_FORM_FIELDS)[number]

export function billReadGaps(values: BillReadValues, unreadable: readonly BillReadField[]): Partial<Record<BillFormField, BillReadGap>> {
  const gaps: Partial<Record<BillFormField, BillReadGap>> = {}
  for (const field of BILL_FORM_FIELDS) {
    if (values[field]) continue
    gaps[field] = unreadable.includes(field) ? "unreadable" : "absent"
  }
  return gaps
}
