/**
 * Which kind of statement a file is, and reading it. A table whose columns the CRM does not recognize is not guessed:
 * the screen shows its header and asks (`COLUMNS_UNKNOWN` with the shape), and the answer comes back as `columns`.
 */
import { readMt940, looksLikeMt940 } from "./mt940"
import { readOneC, looksLikeOneC } from "./onec"
import { readTable, shapeOf, tableOf, type TableShape } from "./table"
import { columnsSuffice, type ColumnMap, type SavedColumns } from "./columns"
import { StatementReadError, STATEMENT_MAX_BYTES, STATEMENT_MAX_LINES, type ReadStatement } from "./model"

/** UTF-8 when the bytes are UTF-8; otherwise the Windows code page 1C and the old banking programs write. */
export function decodeText(bytes: Buffer): string {
  const text = bytes.toString("utf8").replace(/^\uFEFF/, "")
  if (!text.includes("\uFFFD")) return text
  const windows = new TextDecoder("windows-1251").decode(bytes)
  // 1C names its code page in the head of the file: «Кодировка=DOS» is the old one.
  return /Кодировка=DOS/i.test(windows.slice(0, 600)) ? new TextDecoder("ibm866").decode(bytes) : windows
}

export interface ReadInput {
  fileName: string
  bytes: Buffer
  /** Named by the person for this file. */
  columns?: ColumnMap | null
  /** Kept with the account from the last time. */
  saved?: SavedColumns | null
}

export type ReadOutcome =
  | { kind: "read"; statement: ReadStatement; shape?: TableShape }
  | { kind: "columns"; shape: TableShape }

export async function readStatementFile({ fileName, bytes, columns, saved }: ReadInput): Promise<ReadOutcome> {
  if (bytes.length === 0) throw new StatementReadError("FILE_EMPTY")
  if (bytes.length > STATEMENT_MAX_BYTES) throw new StatementReadError("FILE_TOO_BIG")
  const lower = fileName.toLowerCase()
  if (lower.endsWith(".pdf") || bytes.subarray(0, 5).toString("latin1") === "%PDF-") throw new StatementReadError("FILE_PDF")
  if (lower.endsWith(".xls")) throw new StatementReadError("FILE_XLS")

  if (!lower.endsWith(".xlsx")) {
    if (!/\.(txt|csv|sta|mt940|940|stm|dat)$/.test(lower) && /\.[a-z0-9]+$/.test(lower)) throw new StatementReadError("FILE_TYPE")
    const text = decodeText(bytes)
    const statement = looksLikeOneC(text) ? readOneC(text) : looksLikeMt940(text) ? readMt940(text) : null
    if (statement) {
      if (statement.lines.length > STATEMENT_MAX_LINES) throw new StatementReadError("TOO_MANY_LINES")
      return { kind: "read", statement }
    }
    if (lower.endsWith(".csv") || lower.endsWith(".txt")) {
      return readAsTable(await tableOf("statement.csv", Buffer.from(text, "utf8")), columns, saved)
    }
    throw new StatementReadError("UNREADABLE")
  }
  return readAsTable(await tableOf(fileName, bytes), columns, saved)
}

function readAsTable(rows: string[][], columns: ColumnMap | null | undefined, saved: SavedColumns | null | undefined): ReadOutcome {
  const shape = shapeOf(rows)
  const chosen = columns ?? (saved && saved.signature === shape.signature ? saved.columns : null) ?? shape.guess
  // The CRM reads by itself only what it is sure of: a day, and money in two columns or in one.
  const sure = Boolean(columns) || (saved?.signature === shape.signature) || (shape.guess.date !== undefined && (shape.guess.amount !== undefined || (shape.guess.credit !== undefined && shape.guess.debit !== undefined)))
  if (!sure || !columnsSuffice(chosen)) return { kind: "columns", shape }
  return { kind: "read", statement: readTable(rows, chosen), shape }
}
