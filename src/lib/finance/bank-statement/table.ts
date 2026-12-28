/**
 * A statement as a table — the Excel or CSV file an internet bank exports. Banks put their name, the account and the
 * balances above the header and a total under the movements, so the header is looked for, not assumed to be the first
 * row; a row whose day cannot be read is not a movement.
 */
import { readSpreadsheet, SpreadsheetError } from "@/lib/imports/spreadsheet"
import { columnsSuffice, foldHeader, guessColumns, headerSignature, type ColumnMap } from "./columns"
import {
  accountIn, AZ_IBAN, bankDay, bankNumber, compactAccount, periodOf, positiveAmount, StatementReadError, STATEMENT_MAX_LINES,
  taxIdIn, taxIdOf, type ReadStatement, type StatementLine,
} from "./model"

// «Açılış qalığı», «Bağlanış qalığı», «Sona qalıq»: the balance word takes its ending in Azerbaijani (qalıq → qalığı),
// and until 2026-12-15 only the bare word was read — a statement written so gave no balance at all.
const OPENING = /acilis|ilkin|evvel|начальн|входящ|opening|beginning/
const CLOSING = /baglanis|\bson\b|sonda|\bsona\b|конечн|исходящ|closing|ending/
const BALANCE = /qaliq|qalig|остаток|saldo|balance/

export interface TableShape {
  /** The header row, as the bank wrote it. */
  header: string[]
  /** The first rows under it: what the person sees when naming the columns. */
  sample: string[][]
  guess: ColumnMap
  signature: string
}

/**
 * A CSV of a bank often begins with a title, and its first line does not say how the cells are divided: the division under
 * which the columns are recognized is the right one; failing that — the one that makes the most rows of a table.
 */
export async function tableOf(fileName: string, bytes: Buffer): Promise<string[][]> {
  try {
    const read = async (delimiter?: string) => {
      const sheet = await readSpreadsheet(fileName, bytes, delimiter)
      return [sheet.headers.map((cell) => (/^#\d+$/.test(cell) ? "" : cell)), ...sheet.rows]
    }
    const first = await read()
    if (fileName.toLowerCase().endsWith(".xlsx") || headerIndex(first) >= 0) return first
    const others = await Promise.all([";", ",", "\t"].map((one) => read(one)))
    const laidOut = (table: string[][]) => table.filter((row) => row.filter(Boolean).length >= 3).length
    return others.find((table) => headerIndex(table) >= 0) ?? others.reduce((best, table) => (laidOut(table) > laidOut(best) ? table : best), first)
  } catch (error) {
    if (error instanceof SpreadsheetError) {
      throw new StatementReadError(error.code === "TOO_BIG" ? "FILE_TOO_BIG" : error.code === "TOO_MANY_ROWS" ? "TOO_MANY_LINES" : error.code === "EMPTY" ? "FILE_EMPTY" : "UNREADABLE")
    }
    throw error
  }
}

/** The row that names the columns: the first of the top forty that names a day and money. */
function headerIndex(table: string[][]): number {
  for (let index = 0; index < Math.min(table.length, 40); index++) {
    if (columnsSuffice(guessColumns(table[index]))) return index
  }
  return -1
}

export function shapeOf(table: string[][]): TableShape {
  const index = Math.max(0, headerIndex(table))
  const header = table[index] ?? []
  return { header, sample: table.slice(index + 1, index + 6), guess: guessColumns(header), signature: headerSignature(header) }
}

/** A balance named beside its word, above or under the table: the last sum in its row. */
function balanceIn(rows: string[][], word: RegExp): string | null {
  for (const row of rows) {
    const text = foldHeader(row.join(" "))
    if (!BALANCE.test(text) || !word.test(text)) continue
    const sums = row.map((cell) => bankNumber(cell)).filter((value): value is string => value !== null)
    if (sums.length > 0) return sums[sums.length - 1]
  }
  return null
}

/** Our account, as the rows above the header name it. */
function accountAbove(rows: string[][]): string | null {
  for (const row of rows) {
    // Each cell by itself: a number never runs into the word or the number beside it.
    const found = accountIn(row.join(" | "))
    if (found) return found
  }
  return null
}

/** Money in and out of a cell that may hold «D»/«C» or a word instead of a sign. */
function signedSum(row: string[], columns: ColumnMap): { direction: "in" | "out"; amount: string } | null {
  const cell = (index: number | undefined) => (index === undefined ? "" : row[index] ?? "")
  const credit = positiveAmount(bankNumber(cell(columns.credit)))
  const debit = positiveAmount(bankNumber(cell(columns.debit)))
  if (credit && !debit) return { direction: "in", amount: credit }
  if (debit && !credit) return { direction: "out", amount: debit }
  if (credit && debit) return null
  const amount = bankNumber(cell(columns.amount))
  if (!amount) return null
  if (amount.startsWith("-")) return positiveAmount(amount.slice(1)) ? { direction: "out", amount: amount.slice(1) } : null
  return positiveAmount(amount) ? { direction: "in", amount } : null
}

export function readTable(table: string[][], columns: ColumnMap): ReadStatement {
  if (!columnsSuffice(columns)) throw new StatementReadError("COLUMNS_UNKNOWN")
  const index = headerIndex(table)
  const headerAt = index < 0 ? 0 : index
  const above = table.slice(0, headerAt)
  const lines: StatementLine[] = []
  const after: string[][] = []
  for (const row of table.slice(headerAt + 1)) {
    const day = bankDay(row[columns.date!] ?? "")
    const money = day ? signedSum(row, columns) : null
    if (!day || !money) { after.push(row); continue }
    const text = (role: keyof ColumnMap) => (columns[role] === undefined ? null : (row[columns[role]!] ?? "").trim() || null)
    const purpose = text("purpose")
    lines.push({
      bookedAt: day,
      direction: money.direction,
      amount: money.amount,
      counterpartyName: text("counterparty"),
      counterpartyTaxId: taxIdOf(text("taxId")) ?? (purpose ? taxIdIn(purpose) : null),
      counterpartyAccount: compactAccount(text("account")) || (purpose ? AZ_IBAN.exec(purpose)?.[0] ?? null : null),
      purpose,
      bankReference: text("reference"),
    })
    if (lines.length > STATEMENT_MAX_LINES) throw new StatementReadError("TOO_MANY_LINES")
  }
  if (lines.length === 0) throw new StatementReadError("NO_LINES")
  const period = periodOf(lines)
  return {
    format: "table",
    account: accountAbove(above),
    currency: null,
    openingBalance: balanceIn([...above, ...after], OPENING),
    closingBalance: balanceIn([...above, ...after], CLOSING),
    periodFrom: period.from,
    periodTo: period.to,
    lines,
  }
}

export { headerSignature }
