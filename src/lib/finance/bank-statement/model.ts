/**
 * A bank statement as the CRM reads it, whatever file it came in (owner 2026-12-15, «Да, начни» to the bank statement:
 * the only way the CRM can know how much money there is, and the way payments come in without being typed). No
 * database and no React here: the readers (mt940.ts, onec.ts, table.ts) and the screen share it.
 */
import { createHash } from "node:crypto"

export type Direction = "in" | "out"

/** One movement on the account, as the bank wrote it. */
export interface StatementLine {
  /** YYYY-MM-DD, the day the bank booked it. */
  bookedAt: string
  direction: Direction
  /** Plain decimal, more than zero: "1250.5". */
  amount: string
  counterpartyName: string | null
  /** VÖEN (or ИНН) of the other side, when the bank names it. */
  counterpartyTaxId: string | null
  /** The other side's account (IBAN), when the bank names it. */
  counterpartyAccount: string | null
  purpose: string | null
  /** The bank's own number of the movement, when there is one. */
  bankReference: string | null
}

export type StatementFormat = "mt940" | "1c" | "table"

export interface ReadStatement {
  format: StatementFormat
  /** Our account as the file names it; null when it does not. */
  account: string | null
  /** The currency the file names; null when it does not (the bank account's own is then meant). */
  currency: string | null
  openingBalance: string | null
  closingBalance: string | null
  /** The period the file says it covers; the lines' own days otherwise. */
  periodFrom: string | null
  periodTo: string | null
  lines: StatementLine[]
}

/** What a reader could not make out — said to the person in their words by the screen. */
export type StatementRefusal =
  | "FILE_TYPE"
  | "FILE_TOO_BIG"
  | "FILE_EMPTY"
  /** A PDF: the bank's Excel or text file says the same and is read exactly. */
  | "FILE_PDF"
  /** An old Excel file (.xls): ExcelJS reads .xlsx only. */
  | "FILE_XLS"
  | "UNREADABLE"
  /** A table whose columns are not recognized: the person names them (table.ts). */
  | "COLUMNS_UNKNOWN"
  | "NO_LINES"
  | "TOO_MANY_LINES"

export class StatementReadError extends Error {
  constructor(readonly code: StatementRefusal, readonly details: Record<string, unknown> = {}) {
    super(code)
  }
}

export const STATEMENT_MAX_BYTES = 8 * 1024 * 1024
export const STATEMENT_MAX_LINES = 5000

/** Lower case without the marks Azerbaijani, Turkish and Russian put on letters, for comparing words. */
export function foldText(text: string): string {
  return text
    .toLocaleLowerCase("tr")
    .replace(/[əä]/g, "e").replace(/ı/g, "i").replace(/ö/g, "o").replace(/ü/g, "u")
    .replace(/ş/g, "s").replace(/ç/g, "c").replace(/ğ/g, "g").replace(/ё/g, "е")
    .normalize("NFD").replace(/\p{M}/gu, "")
    .replace(/\s+/g, " ")
    .trim()
}

/**
 * A sum as banks print it: «1 234,56», «1,234.56», «1.234,56», «-500», «(500.00)». A lone separator followed by exactly
 * three digits groups thousands («1,500» is fifteen hundred): a bank writes cents with two. Null — not a sum.
 */
export function bankNumber(text: string): string | null {
  let bare = text.replace(/[\s '’]/g, "").replace(/[A-Za-z₼$€£]+$|^[A-Za-z₼$€£]+/g, "")
  if (bare === "") return null
  let negative = false
  if (/^\(.*\)$/.test(bare)) { negative = true; bare = bare.slice(1, -1) }
  if (/^[-−–]/.test(bare)) { negative = true; bare = bare.slice(1) }
  if (/-$/.test(bare)) { negative = true; bare = bare.slice(0, -1) }
  if (!/^[\d.,]+$/.test(bare) || !/\d/.test(bare)) return null
  const comma = bare.lastIndexOf(",")
  const point = bare.lastIndexOf(".")
  let normal: string
  if (comma >= 0 && point >= 0) {
    const decimal = comma > point ? "," : "."
    normal = bare.split(decimal === "," ? "." : ",").join("").replace(decimal, ".")
  } else if (comma >= 0 || point >= 0) {
    const mark = comma >= 0 ? "," : "."
    const parts = bare.split(mark)
    normal = parts.length > 2 || parts[parts.length - 1].length === 3 ? parts.join("") : parts.join(".")
  } else {
    normal = bare
  }
  if (!/^\d+(\.\d+)?$/.test(normal)) return null
  const [whole, cents = ""] = normal.split(".")
  const trimmed = `${whole.replace(/^0+(?=\d)/, "")}${cents.replace(/0+$/, "") ? `.${cents.replace(/0+$/, "")}` : ""}`
  return negative && trimmed !== "0" ? `-${trimmed}` : trimmed
}

const pad = (value: number) => String(value).padStart(2, "0")

/**
 * A day as banks print it: «05.12.2026», «05/12/26», «2026-12-05», «20261205», an ISO moment. Day first — as everyone
 * here writes it — unless the first number cannot be a month's day and the second can. Null — not a day.
 */
export function bankDay(text: string): string | null {
  const value = text.trim()
  let year: number, month: number, day: number
  let match = /^(\d{4})-(\d{2})-(\d{2})(?:[T ].*)?$/.exec(value)
  if (match) {
    ;[year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])]
  } else if ((match = /^(\d{4})(\d{2})(\d{2})$/.exec(value))) {
    ;[year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])]
  } else if ((match = /^(\d{1,2})[./-](\d{1,2})[./-](\d{2}|\d{4})(?:[ T,].*)?$/.exec(value))) {
    day = Number(match[1])
    month = Number(match[2])
    year = Number(match[3].length === 2 ? `20${match[3]}` : match[3])
    if (month > 12 && day <= 12) [day, month] = [month, day]
  } else {
    return null
  }
  const date = new Date(Date.UTC(year, month - 1, day))
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day || year < 2000 || year > 2100) return null
  return `${year}-${pad(month)}-${pad(day)}`
}

/** An Azerbaijani account: AZ, two check digits, four letters of the bank, twenty characters. */
export const AZ_IBAN = /\bAZ\d{2}[A-Z]{4}[A-Z0-9]{20}\b/

export const compactAccount = (text: string | null | undefined) => (text ?? "").replace(/[\s-]/g, "").toUpperCase()

/** A VÖEN is ten digits; an ИНН ten or twelve. */
export function taxIdOf(text: string | null | undefined): string | null {
  const digits = (text ?? "").replace(/\D/g, "")
  return digits.length === 10 || digits.length === 12 ? digits : null
}

/** A VÖEN named in free text: ten digits after the word, or ten digits standing alone. */
export function taxIdIn(text: string): string | null {
  const named = /(?:v[oö]en|инн|tin|vergi)\D{0,12}(\d{10}(?:\d{2})?)\b/i.exec(text)
  return named ? named[1] : null
}

/**
 * Which movement this is, for telling it apart on the next upload of an overlapping period: the account, the day, the
 * direction, the sum, the bank's number and what the bank wrote about it. Two identical movements on one day with no
 * number of their own are told apart by `occurrence` — the reader's count of the same key so far in the file.
 */
export function lineKey(account: string, line: StatementLine, occurrence: number): string {
  const text = [
    compactAccount(account), line.bookedAt, line.direction, line.amount, line.bankReference ?? "",
    compactAccount(line.counterpartyAccount), foldText(line.purpose ?? "").slice(0, 300), String(occurrence),
  ].join("|")
  return createHash("sha256").update(text).digest("hex").slice(0, 40)
}

/** Keys for every line of a file: the same movement twice in one file is two movements. */
export function lineKeys(account: string, lines: StatementLine[]): string[] {
  const seen = new Map<string, number>()
  return lines.map((line) => {
    const base = lineKey(account, line, 0)
    const count = seen.get(base) ?? 0
    seen.set(base, count + 1)
    return count === 0 ? base : lineKey(account, line, count)
  })
}

/** The period of a statement when the file does not name it. */
export function periodOf(lines: StatementLine[]): { from: string | null; to: string | null } {
  const days = lines.map((line) => line.bookedAt).sort()
  return { from: days[0] ?? null, to: days[days.length - 1] ?? null }
}

/** «0.30» is a sum, «0» or a negative is not a movement. */
export function positiveAmount(value: string | null): string | null {
  if (!value || value.startsWith("-") || !/[1-9]/.test(value)) return null
  return value
}

export { pad as padDay }
