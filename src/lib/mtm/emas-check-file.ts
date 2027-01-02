/**
 * «Qüvvədə olan əmək müqavilələri» as ƏMAS saves it to Excel → contracts (src/lib/mtm/emas-check.ts). The names of the
 * columns were read off the register's own page on 2027-01-02. A column is found by its name wherever it stands, the header
 * in the first rows; what does not read is counted and left empty, never guessed. The file is read and dropped.
 */
import type ExcelJS from "exceljs"
import { loadExcelWorkbook, valueFromCell } from "@/lib/mtm/excel-contract"
import { importDate } from "@/lib/mtm/attendance-employee-import"
import { EMAS_MAX_ROWS, foldEmas, type EmasRow } from "@/lib/mtm/emas-check"
import { normaliseFin } from "@/lib/mtm/employee-dossier"
import { readPay } from "@/lib/mtm/positions"

export const EMAS_MAX_BYTES = 8 * 1024 * 1024
const COLUMNS = {
  fin: ["FİN"], name: ["Tam adı", "Soyad, Ad, Ata adı"], birthDate: ["Doğum tarixi"], ssn: ["SSN"], docNumber: ["Seriya nömrəsi"], position: ["Vəzifənin adı"], unit: ["Struktur bölmə"],
  payCents: ["İşçinin aylıq əmək haqqı"], contractNumber: ["Sənədin nömrəsi"], signedOn: ["Müqavilənin bağlanma tarixi"], startedOn: ["İşçinin işə başlama tarixi"], endsOn: ["Müqavilənin bitmə tarixi"],
  workplace: ["İş yeri: əsas və ya əlavə"], regime: ["İş rejimi"], leaveDays: ["Məzuniyyət günlərinin sayı (Ümumi)"], extraDays: ["Əlavə məzuniyyət günlərinin sayı"],
} as const
export type EmasColumn = keyof typeof COLUMNS
const BY_NAME = new Map<string, EmasColumn>(Object.entries(COLUMNS).flatMap(([key, names]) => names.map((name) => [foldEmas(name), key as EmasColumn] as const)))
/** The ones whose absence is said: a comparison is missing without them. */
const COMPARED: readonly EmasColumn[] = ["position", "payCents", "startedOn", "leaveDays"]

export interface EmasFile {
  rows: EmasRow[]
  error: "NOT_EMAS" | "EMPTY" | "TOO_MANY_ROWS" | null
  absent: EmasColumn[]
  unread: { fin: number; pay: number; dates: number }
}

const text = (value: unknown) => (value === null || value === undefined ? "" : String(value).replace(/\s+/g, " ").trim())
const orNull = (value: string, max: number) => (value && value !== "-" ? value.slice(0, max) : null)

/** «1 200,50», «1200.5 AZN», a number: qəpik. A sum two readers would read differently is not read. */
export function emasPay(value: unknown): number | null | "UNREAD" {
  if (typeof value === "number") { const read = readPay(value); return read.ok ? read.cents : "UNREAD" }
  const raw = text(value).replace(/AZN|₼|man(?:at)?\.?/gi, "").trim()
  if (!raw || raw === "-") return null
  const read = readPay(raw)
  return read.ok ? read.cents : "UNREAD"
}
const days = (value: unknown): number | null => { const read = Number(text(value).replace(",", ".")); return text(value) && Number.isFinite(read) && read >= 0 && read <= 366 && read * 2 === Math.round(read * 2) ? read : null }

export async function readEmasFile(bytes: Buffer): Promise<EmasFile> {
  const none = (error: EmasFile["error"]): EmasFile => ({ rows: [], error, absent: [], unread: { fin: 0, pay: 0, dates: 0 } })
  let workbook: ExcelJS.Workbook
  try { workbook = await loadExcelWorkbook(bytes) } catch { return none("NOT_EMAS") }
  for (const sheet of workbook.worksheets) {
    for (let at = 1; at <= Math.min(10, sheet.rowCount); at += 1) {
      const columns = new Map<EmasColumn, number>()
      sheet.getRow(at).eachCell((cell, index) => { const key = BY_NAME.get(foldEmas(text(valueFromCell(cell)))); if (key && !columns.has(key)) columns.set(key, index) })
      if (columns.has("fin") && columns.has("name")) return readRows(sheet, at, columns, none)
    }
  }
  return none("NOT_EMAS")
}

function readRows(sheet: ExcelJS.Worksheet, header: number, columns: ReadonlyMap<EmasColumn, number>, none: (error: EmasFile["error"]) => EmasFile): EmasFile {
  const rows: EmasRow[] = [], unread = { fin: 0, pay: 0, dates: 0 }
  for (let number = header + 1; number <= sheet.rowCount; number += 1) {
    const line = sheet.getRow(number), of = (key: EmasColumn) => { const at = columns.get(key); return at === undefined ? undefined : valueFromCell(line.getCell(at)) }
    const name = text(of("name")), written = text(of("fin"))
    if (!name && !written) continue
    const fin = normaliseFin(written)
    // A foreigner's contract has no FİN of seven signs: there is nothing to know the person by, and HR are told how many.
    if (!fin || !name) { unread.fin += 1; continue }
    const day = (key: EmasColumn): string | null | undefined => {
      const value = of(key)
      if (value === undefined) return undefined
      const read = importDate(typeof value === "string" ? value.trim().replace(/[T ]\d{1,2}:\d{2}.*$/, "").replace(/^-$/, "") : value)
      if (read === "INVALID") { unread.dates += 1; return null }
      return read
    }
    const short = (key: EmasColumn, max: number) => { const value = of(key); return value === undefined ? undefined : orNull(text(value), max) }
    const sum = columns.has("payCents") ? emasPay(of("payCents")) : undefined
    if (sum === "UNREAD") unread.pay += 1
    const place = foldEmas(text(of("workplace"))), regime = foldEmas(text(of("regime")))
    rows.push({
      row: number, fin, name: name.slice(0, 200), birthDate: day("birthDate"), ssn: short("ssn", 40), docNumber: short("docNumber", 40), position: short("position", 120), unit: short("unit", 120),
      payCents: sum === "UNREAD" ? null : sum, contractNumber: short("contractNumber", 60), signedOn: day("signedOn"), startedOn: day("startedOn"), endsOn: day("endsOn"),
      workplace: place.includes("əlavə") ? "additional" : place.includes("əsas") ? "main" : null,
      regime: /natamam|qism|yarım/.test(regime) ? "part" : regime.includes("tam") ? "full" : null,
      leaveDays: columns.has("leaveDays") ? days(of("leaveDays")) : undefined, extraDays: columns.has("extraDays") ? days(of("extraDays")) : undefined,
    })
    if (rows.length > EMAS_MAX_ROWS) return none("TOO_MANY_ROWS")
  }
  return { rows, error: rows.length ? null : "EMPTY", absent: COMPARED.filter((key) => !columns.has(key)), unread }
}
