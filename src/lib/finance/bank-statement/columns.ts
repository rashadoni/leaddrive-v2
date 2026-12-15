/**
 * The columns of a bank's table (Excel or CSV): which says what. Read by the server (table.ts) and by the screen, where
 * a person names the columns the CRM did not recognize — once for each account: the answer is kept with it.
 */
export const COLUMN_ROLES = ["date", "credit", "debit", "amount", "counterparty", "taxId", "account", "purpose", "reference"] as const
export type ColumnRole = (typeof COLUMN_ROLES)[number]
/** The column index of each role; a role the table does not have is absent. */
export type ColumnMap = Partial<Record<ColumnRole, number>>

/** Lower case without diacritics: the same words, however the bank's program spelled them. */
export function foldHeader(text: string): string {
  return text
    .toLocaleLowerCase("tr")
    .replace(/[əä]/g, "e").replace(/ı/g, "i").replace(/ö/g, "o").replace(/ü/g, "u")
    .replace(/ş/g, "s").replace(/ç/g, "c").replace(/ğ/g, "g").replace(/ё/g, "е")
    .normalize("NFD").replace(/\p{M}/gu, "")
    .replace(/\s+/g, " ")
    .trim()
}

/**
 * Checked in this order: «Mədaxil məbləği» is money in before it is a sum, «Valyuta tarixi» a day before a currency,
 * «Счёт контрагента» an account before a counterparty.
 */
/** A word boundary that knows Cyrillic and Azerbaijani letters: JS's `\b` knows Latin ones only. */
const EDGE = String.raw`(?:(?<![\p{L}\d])(?=[\p{L}\d])|(?<=[\p{L}\d])(?![\p{L}\d]))`
/** A pattern whose `§` is that boundary. */
const u = (source: string) => new RegExp(source.replace(/§/g, EDGE), "u")
const WORDS: Array<[ColumnRole | "skip", RegExp]> = [
  ["taxId", u(String.raw`§(voen|инн|tin)§|vergi`)],
  ["date", u(String.raw`tarix|дата|§date§|§gun§`)],
  ["debit", u(String.raw`debet|дебет|§debit|mexaric|§xerc|cixis|списан|расход|withdraw|§out§`)],
  ["credit", u(String.raw`kredit|кредит|§credit|medaxil|daxilolma|giris|поступ|приход|deposit|§in§`)],
  ["skip", u(String.raw`valyuta|валюта|currency|qaliq|остаток|balance|komissiya|комисс`)],
  ["purpose", u(String.raw`teyinat|назначен|purpose|description|aciqlama|§qeyd|detal|melumat|mezmun|описан|коммент|narrative|izah`)],
  ["account", u(String.raw`iban|hesab|сч[её]т|account`)],
  ["counterparty", u(String.raw`qarsi|контрагент|counterpart|odeyici|§alan§|benefisiar|плательщик|получател|payer|beneficiar|kontragent|§teref|§musteri|§ad§|наименован|§name§`)],
  ["reference", u(String.raw`sened|№|номер|referans|reference|§ref§|document|nomre|§id§`)],
  ["amount", u(String.raw`mebleg|сумма|amount|§sum§`)],
]

export function roleOfHeader(text: string): ColumnRole | null {
  const folded = foldHeader(text)
  if (!folded || /^#\d+$/.test(folded)) return null
  for (const [role, words] of WORDS) if (words.test(folded)) return role === "skip" ? null : role
  return null
}

/** The roles a header row says; the first column of a role wins. */
export function guessColumns(header: string[]): ColumnMap {
  const map: ColumnMap = {}
  header.forEach((cell, index) => {
    const role = roleOfHeader(cell)
    if (role && map[role] === undefined) map[role] = index
  })
  return map
}

/** Enough to read movements: a day, and money either in two columns or in one signed one. */
export function columnsSuffice(map: ColumnMap): boolean {
  return map.date !== undefined && ((map.credit !== undefined && map.debit !== undefined) || map.amount !== undefined || map.credit !== undefined || map.debit !== undefined)
}

/** The header as words, for knowing it again next time: the same bank writes the same header. */
export const headerSignature = (header: string[]) => header.map((cell) => (/^#\d+$/.test(cell.trim()) ? "" : foldHeader(cell))).join("|")

/** What is kept with a bank account: the columns a person named for a header. */
export interface SavedColumns { signature: string; columns: ColumnMap }

export function readSavedColumns(value: unknown): SavedColumns | null {
  if (!value || typeof value !== "object") return null
  const { signature, columns } = value as Record<string, unknown>
  if (typeof signature !== "string" || !columns || typeof columns !== "object") return null
  const map: ColumnMap = {}
  for (const role of COLUMN_ROLES) {
    const index = (columns as Record<string, unknown>)[role]
    if (typeof index === "number" && Number.isInteger(index) && index >= 0 && index < 200) map[role] = index
  }
  return { signature, columns: map }
}
