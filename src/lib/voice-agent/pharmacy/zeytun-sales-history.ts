import type { PrismaClient } from "@prisma/client"
import { createHash, randomUUID } from "node:crypto"
import { constants } from "node:fs"
import { lstat, mkdir, open, rename, unlink } from "node:fs/promises"
import { dirname, isAbsolute, join } from "node:path"
import { TextDecoder } from "node:util"
import { SaxesParser } from "saxes"
import { z } from "zod"

import { postOutboundResource } from "../../integrations/webhook-url-guard"
import { runWithTenant } from "../../rls-context"
import { ZEYTUN_CLIENTS_CONNECTION_FILE } from "./zeytun-catalog-refresh"
import { parseZeytunClientsConfig, zeytunClientsScopeKey } from "./zeytun-clients-client"
import { ZeytunClientsDirectory } from "./zeytun-clients-directory"
import type { AssortmentSource } from "./zeytun-pharmacy-assortment"
import { readPrivate } from "./zeytun-private-file"
import { ZeytunSnapshotStore } from "./zeytun-snapshot-store"

/**
 * What a pharmacy buys from Zeytun, as 1C's own sales say (owner 2026-11-11:
 * «Да, подключай»; Zeytun's programmer documented Get_Sales the same day).
 * Until now the line knew a pharmacy's products only from the phone orders its
 * managers confirmed in the CRM: a few. 1C has every sale: a large pharmacy has
 * ~90 a month, each with its products.
 *
 * Get_Sales (SOAP, `GetSales`, operation `Sales`) answers two questions:
 * - `TypeOperation = "Взаиморасчеты"`: the pharmacy's settlement documents, one
 *   row each (registrar text with the document number, period). `Date` must be a
 *   date: 1C's empty one, 0001-01-01, gives the whole list; "" is refused.
 * - `TypeOperation = "Реализация"` and `CodeSales = <number>`: one sale, its
 *   products (`ГуидНоменклатуры` = the catalog's product GUID) and quantities.
 *
 * A background job (POST /api/cron/zeytun-sales-history, the jobs process)
 * reads the sales of the last HISTORY_DAYS per pharmacy, Saturday night in Baku only,
 * one request every REQUEST_GAP_MS, standing down until the next Saturday night when 1C
 * is slow or refuses, and keeps per pharmacy only which products each sale
 * held: no prices, no sums. The line reads that file when a call starts
 * (salesHistorySource) and never calls 1C itself.
 */

export const ZEYTUN_SALES_CONNECTION_FILE = "zeytun-1c-sales.json"
/** Sales older than this are dropped: what a pharmacy buys now, not two years ago. */
// Owner 2026-11-20: three months, not six — the night reads reach every pharmacy about twice as fast.
export const HISTORY_DAYS = 90
/** The most sales kept per pharmacy, the newest. */
const MAX_DOCS = 500
const DAY_MS = 24 * 60 * 60_000
const MAX_RESPONSE_BYTES = 20 * 1024 * 1024
const MAX_FILE_BYTES = 2 * 1024 * 1024

const SOAP = "http://schemas.xmlsoap.org/soap/envelope/"
const SERVICE = "GetSales"
const CORE = "http://v8.1c.ru/8.1/data/core"
const XSI = "http://www.w3.org/2001/XMLSchema-instance"
const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const EMPTY_GUID = "00000000-0000-0000-0000-000000000000"
/** A sale's number as 1C writes it ("ZN002988985"): it goes back into a request, so letters and digits only. */
const DOC_NUMBER = /^[0-9A-Za-zА-Яа-я]{3,32}$/u
const SALE_REGISTRAR = /^Реализация товаров и услуг\s+(\S+)\s+от\s/u

// ---- Connection ----

const configSchema = z.strictObject({
  organizationId: z.string().trim().min(1).max(128), endpoint: z.url(),
  username: z.string().min(1).max(256).regex(/^[^:\r\n]+$/),
  password: z.string().min(1).max(1024).regex(/^[^\r\n]+$/),
  allowPlainHttp: z.boolean().default(false),
})
export type ZeytunSalesConfig = z.infer<typeof configSchema>

export class ZeytunSalesReadError extends Error {
  /**
   * `detail`, for invalid_response: which check refused 1C's answer, as "<list|sale>:<check>". Our own words and
   * 1C's tag names (Latin letters only) — never a value: the answer holds a customer's sales.
   */
  constructor(readonly code: "invalid_configuration" | "https_required" | "authentication_required" | "upstream_unavailable" | "invalid_response",
    readonly detail = "") {
    super(code); this.name = "ZeytunSalesReadError"
  }
}

/** Why an answer was refused, in words that cannot hold a record. Anything else thrown while parsing reads as "xml". */
class Refused extends Error { constructor(readonly why: string) { super("refused") } }
const tagName = (local: string) => /^[A-Za-z][A-Za-z0-9]{0,31}$/.test(local) ? local : "other"
const refusedWhy = (error: unknown) => error instanceof Refused ? error.why : "xml"
/**
 * Characters XML 1.0 has no place for, raw or as a character reference. 1C writes a stray control character of a
 * comment or a name as it is, and one such character made the whole answer unreadable.
 */
const XML_FORBIDDEN = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]|&#(?:x0*(?:[0-8BCEF]|1[0-9A-F])|0*(?:[0-8]|1[124-9]|2[0-9]|3[01]));/gi

export function parseZeytunSalesConfig(input: unknown): ZeytunSalesConfig {
  const result = configSchema.safeParse(input)
  if (!result.success) throw new ZeytunSalesReadError("invalid_configuration")
  const url = new URL(result.data.endpoint)
  if (url.username || url.password || url.hash || url.search || !["http:", "https:"].includes(url.protocol)) {
    throw new ZeytunSalesReadError("invalid_configuration")
  }
  if (url.protocol === "http:" && !result.data.allowPlainHttp) throw new ZeytunSalesReadError("https_required")
  return { ...result.data, endpoint: url.toString() }
}

// ---- 1C's answer: a ValueTable inside a SOAP string ----

export type Cell = string | null | ValueTable
export type ValueTable = { columns: string[]; rows: Cell[][] }

/** The `return` string of a GetSales SalesResponse; namespace-aware, no DTD or entities. */
export function decodeSalesSoap(payload: Uint8Array): string {
  try {
    if (!payload.byteLength) throw new Refused("empty")
    if (payload.byteLength > MAX_RESPONSE_BYTES) throw new Refused("too_large")
    let xml: string
    try { xml = new TextDecoder("utf-8", { fatal: true }).decode(payload) } catch { throw new Refused("not_utf8") }
    xml = xml.replace(XML_FORBIDDEN, "")
    if (/<!DOCTYPE|<!ENTITY/.test(xml)) throw new Refused("doctype")
    const parser = new SaxesParser({ xmlns: true })
    const expected = [[SOAP, "Envelope"], [SOAP, "Body"], [SERVICE, "SalesResponse"], [SERVICE, "return"]]
    let depth = 0, opened = 0
    const parts: string[] = []
    parser.on("error", () => { throw new Refused("xml") })
    parser.on("doctype", () => { throw new Refused("doctype") })
    parser.on("processinginstruction", () => { throw new Refused("instruction") })
    parser.on("opentag", (tag) => {
      if (opened !== depth || depth >= expected.length || tag.uri !== expected[depth][0] || tag.local !== expected[depth][1]) {
        throw new Refused(`envelope_tag_${depth}_${tagName(tag.local)}`)
      }
      depth++; opened++
    })
    parser.on("closetag", () => { depth-- })
    const text = (value: string) => {
      if (depth === 4) parts.push(value)
      else if (value.trim()) throw new Refused(`envelope_text_${depth}`)
    }
    parser.on("text", text)
    parser.on("cdata", text)
    parser.write(xml).close()
    if (opened !== 4 || depth !== 0) throw new Refused("envelope_incomplete")
    return parts.join("")
  } catch (error) {
    // An XML error can quote a customer's record: never propagate it, only which check refused.
    throw new ZeytunSalesReadError("invalid_response", refusedWhy(error))
  }
}

/** 1C's ValueTable XML (http://v8.1c.ru/8.1/data/core), nested tables included. */
export function parseValueTable(input: string): ValueTable {
  try {
    const xml = input.replace(XML_FORBIDDEN, "")
    if (/<!DOCTYPE|<!ENTITY/.test(xml)) throw new Refused("doctype")
    type Frame =
      | { kind: "table"; table: ValueTable; set?: (table: ValueTable) => void }
      | { kind: "column" | "row" | "skip" }
      | { kind: "name" | "value"; text: string[]; nil: boolean; set: (value: string | null) => void }
    const stack: Frame[] = []
    let root: ValueTable | null = null
    const parser = new SaxesParser({ xmlns: true })
    parser.on("error", () => { throw new Refused("table_xml") })
    parser.on("doctype", () => { throw new Refused("doctype") })
    parser.on("processinginstruction", () => { throw new Refused("instruction") })
    parser.on("opentag", (tag) => {
      const top = stack.at(-1)
      if (!top) {
        if (root) throw new Refused("table_second_root")
        if (tag.uri !== CORE || tag.local !== "ValueTable") throw new Refused(`table_root_${tagName(tag.local)}`)
        root = { columns: [], rows: [] }
        stack.push({ kind: "table", table: root })
        return
      }
      if (top.kind === "skip") { stack.push({ kind: "skip" }); return }
      // A value that holds elements and is no table (a structure, a list): nothing this reader uses.
      // It reads as an empty cell instead of refusing every row of the answer.
      if (top.kind === "value") { top.nil = true; stack.push({ kind: "skip" }); return }
      if (top.kind === "name") throw new Refused("table_name_holds_tag")
      if (tag.uri !== CORE) throw new Refused(`table_foreign_${top.kind}_${tagName(tag.local)}`)
      if (top.kind === "table" && tag.local === "column") { stack.push({ kind: "column" }); return }
      if (top.kind === "table" && tag.local === "row") { top.table.rows.push([]); stack.push({ kind: "row" }); return }
      if (top.kind === "column" && tag.local === "Name") {
        const table = (stack.at(-2) as { table: ValueTable }).table
        stack.push({ kind: "name", text: [], nil: false, set: (value) => table.columns.push(value ?? "") })
        return
      }
      if (top.kind === "column") { stack.push({ kind: "skip" }); return }
      if (top.kind === "row" && tag.local === "Value") {
        const table = (stack.at(-2) as { table: ValueTable }).table
        const row = table.rows.at(-1)!
        const xsiType = Object.values(tag.attributes).find(attr => attr.uri === XSI && attr.local === "type")?.value ?? ""
        const nil = Object.values(tag.attributes).some(attr => attr.uri === XSI && attr.local === "nil" && attr.value === "true")
        if (xsiType === "ValueTable" || xsiType.endsWith(":ValueTable")) {
          const nested: ValueTable = { columns: [], rows: [] }
          row.push(nested)
          stack.push({ kind: "table", table: nested })
          return
        }
        const index = row.length
        row.push(null)
        stack.push({ kind: "value", text: [], nil, set: (value) => { row[index] = value } })
        return
      }
      throw new Refused(`table_tag_${top.kind}_${tagName(tag.local)}`)
    })
    const text = (value: string) => {
      const top = stack.at(-1)
      if (top && (top.kind === "name" || top.kind === "value")) top.text.push(value)
    }
    parser.on("text", text)
    parser.on("cdata", text)
    parser.on("closetag", () => {
      const top = stack.pop()
      if (top && (top.kind === "name" || top.kind === "value")) top.set(top.nil ? null : top.text.join(""))
    })
    parser.write(xml).close()
    if (!root || stack.length) throw new Refused("table_incomplete")
    return root
  } catch (error) {
    throw new ZeytunSalesReadError("invalid_response", refusedWhy(error))
  }
}

/** The table's rows as objects by column name. */
export function tableRows(table: ValueTable): Array<Record<string, Cell>> {
  return table.rows.map(row => Object.fromEntries(table.columns.map((name, index) => [name, row[index] ?? null])))
}

export type SaleRef = { number: string; date: string }

/** The pharmacy's sales among its settlement documents, newest first. */
export function salesFromSettlements(table: ValueTable): SaleRef[] {
  const sales = new Map<string, SaleRef>()
  for (const row of tableRows(table)) {
    const registrar = row["Регистратор"], period = row["Период"]
    if (typeof registrar !== "string" || typeof period !== "string") continue
    const number = SALE_REGISTRAR.exec(registrar.trim())?.[1]
    const at = Date.parse(period.endsWith("Z") || /[+-]\d\d:\d\d$/.test(period) ? period : `${period}Z`)
    if (!number || !DOC_NUMBER.test(number) || !Number.isFinite(at)) continue
    sales.set(number, { number, date: new Date(at).toISOString().slice(0, 10) })
  }
  return [...sales.values()].sort((a, b) => b.date.localeCompare(a.date) || b.number.localeCompare(a.number))
}

/**
 * What a sale line's «ХарактеристикаНоменклатуры» holds, read as the expiry date of the series it shipped
 * (owner 2026-11-30: «проверь, 1С API должен выдавать срок годности… клиент хочет, чтоб ИИ говорил срок»; «Да,
 * сохраняй»). The stock export has no such date; the sales have this column, and in the sample of 2026-11-11 it
 * was a date. Whether it always is one is what the counts answer: "empty" — 1C gave nothing (or its empty date),
 * "other" — something that is not a date. A date is YYYY-MM-DD; «10.2029» is the last day of that month.
 */
export function seriesExpiry(cell: Cell | undefined): string {
  if (cell === null || cell === undefined) return "empty"
  if (typeof cell !== "string") return "other"
  const raw = cell.trim()
  if (!raw) return "empty"
  const iso = /^(\d{4})-(\d{2})-(\d{2})(?:T[\d:.]{5,12}(?:Z|[+-]\d{2}:?\d{2})?)?$/.exec(raw)
  const dotted = iso ? null : /^(\d{2})\.(\d{2})\.(\d{4})(?:\s+\d{1,2}:\d{2}(?::\d{2})?)?$/.exec(raw)
  const monthly = iso || dotted ? null : /^(\d{2})[./-](\d{4})$/.exec(raw)
  const year = Number(iso?.[1] ?? dotted?.[3] ?? monthly?.[2]), month = Number(iso?.[2] ?? dotted?.[2] ?? monthly?.[1])
  if (!iso && !dotted && !monthly) return "other"
  // 1C's empty date.
  if (year === 1) return "empty"
  if (year < 2000 || year > 2100 || month < 1 || month > 12) return "other"
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate()
  const day = monthly ? last : Number(iso?.[3] ?? dotted?.[1])
  if (day < 1 || day > last) return "other"
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`
}
const DAY = /^\d{4}-\d\d-\d\d$/

export type SeriesSeen = { dated: number; empty: number; other: number }
export type SaleLines = {
  /** The product GUIDs the sale held (quantity above zero). */
  products: string[]
  /** Per product, the earliest expiry date among the sale's lines of it. */
  shipped: Map<string, string>
  /** The sale's lines by what their characteristic held. */
  seen: SeriesSeen
}

/** One sale's lines; null when 1C did not return that sale. */
export function saleLines(table: ValueTable, number: string): SaleLines | null {
  const doc = tableRows(table).find(row => row["НомерДокумента"] === number)
  const goods = doc?.["ТаблицаТоваров"]
  if (!doc || !goods || typeof goods !== "object") return null
  const ids = new Set<string>(), shipped = new Map<string, string>(), seen: SeriesSeen = { dated: 0, empty: 0, other: 0 }
  for (const line of tableRows(goods)) {
    const id = typeof line["ГуидНоменклатуры"] === "string" ? line["ГуидНоменклатуры"].trim().toLowerCase() : ""
    const quantity = typeof line["Количество"] === "string" ? Number(line["Количество"]) : NaN
    if (!GUID.test(id) || id === EMPTY_GUID || !(quantity > 0)) continue
    ids.add(id)
    const expiry = seriesExpiry(line["ХарактеристикаНоменклатуры"])
    if (!DAY.test(expiry)) { seen[expiry === "empty" ? "empty" : "other"]++; continue }
    seen.dated++
    const known = shipped.get(id)
    if (!known || expiry < known) shipped.set(id, expiry)
  }
  return { products: [...ids], shipped, seen }
}

/** The product GUIDs one sale held (quantity above zero); null when 1C did not return that sale. */
export function productsOfSale(table: ValueTable, number: string): string[] | null {
  return saleLines(table, number)?.products ?? null
}

// ---- Requests ----

export type SalesFetch = typeof postOutboundResource

function salesRequest(params: Array<[string, string]>) {
  const inner = params.map(([name, value]) => `<g:${name}>${value}</g:${name}>`).join("")
  return '<?xml version="1.0" encoding="UTF-8"?>' +
    `<soap:Envelope xmlns:soap="${SOAP}" xmlns:g="${SERVICE}"><soap:Body><g:Sales>${inner}</g:Sales></soap:Body></soap:Envelope>`
}

async function askSales(config: ZeytunSalesConfig, params: Array<[string, string]>, download: SalesFetch, asked: "list" | "sale"): Promise<ValueTable> {
  let response: Awaited<ReturnType<SalesFetch>>
  try {
    response = await download(config.endpoint, {
      allowHttp: config.allowPlainHttp, allowedHosts: [new URL(config.endpoint).hostname],
      maxRedirects: 0, timeoutMs: 60_000, maxBodyBytes: 4096, maxResponseBytes: MAX_RESPONSE_BYTES,
      body: salesRequest(params),
      headers: {
        Accept: "text/xml", "Content-Type": "text/xml; charset=utf-8", "Accept-Encoding": "identity",
        SOAPAction: `"${SERVICE}#${SERVICE}:Sales"`,
        Authorization: `Basic ${Buffer.from(`${config.username}:${config.password}`, "utf8").toString("base64")}`,
      },
    })
  } catch { throw new ZeytunSalesReadError("upstream_unavailable") }
  if (response.status === 401 || response.status === 403) throw new ZeytunSalesReadError("authentication_required")
  if (response.status !== 200) throw new ZeytunSalesReadError("upstream_unavailable")
  try { return parseValueTable(decodeSalesSoap(response.bodyBytes)) } catch (error) {
    // Which of the two questions the refused answer was to: the job writes it down per pharmacy.
    if (error instanceof ZeytunSalesReadError && error.code === "invalid_response") throw new ZeytunSalesReadError("invalid_response", `${asked}:${error.detail || "xml"}`)
    throw error
  }
}

export function readSettlements(config: ZeytunSalesConfig, pharmacyGuid: string, download: SalesFetch = postOutboundResource) {
  if (!GUID.test(pharmacyGuid)) throw new ZeytunSalesReadError("invalid_configuration")
  return askSales(config, [["NodeCode", ""], ["GuidClient", pharmacyGuid], ["Date", "0001-01-01T00:00:00"],
    ["CodeSales", ""], ["TypeOperation", "Взаиморасчеты"]], download, "list").then(salesFromSettlements)
}

/** One sale: its products and the expiry dates of the series it shipped. The same single request readSale makes. */
export function readSaleLines(config: ZeytunSalesConfig, pharmacyGuid: string, number: string, download: SalesFetch = postOutboundResource) {
  if (!GUID.test(pharmacyGuid) || !DOC_NUMBER.test(number)) throw new ZeytunSalesReadError("invalid_configuration")
  return askSales(config, [["NodeCode", ""], ["GuidClient", pharmacyGuid], ["Date", "0001-01-01T00:00:00"],
    ["CodeSales", number], ["TypeOperation", "Реализация"]], download, "sale").then(table => saleLines(table, number))
}

export function readSale(config: ZeytunSalesConfig, pharmacyGuid: string, number: string, download: SalesFetch = postOutboundResource) {
  return readSaleLines(config, pharmacyGuid, number, download).then(lines => lines?.products ?? null)
}

// ---- Storage: one private file per pharmacy ----

const historySchema = z.strictObject({
  format: z.literal(1),
  pharmacy: z.string().regex(GUID),
  /** Product GUIDs; a sale names them by index. */
  items: z.array(z.string().regex(GUID)).max(20_000),
  sales: z.array(z.strictObject({ n: z.string().regex(DOC_NUMBER), d: z.string().regex(/^\d{4}-\d\d-\d\d$/), i: z.array(z.number().int().nonnegative()) }))
    .max(MAX_DOCS),
})
type StoredHistory = z.infer<typeof historySchema>
export type PharmacySales = Map<string, { date: string; products: string[] }>

const indexSchema = z.record(z.string().regex(GUID), z.strictObject({ at: z.number().int().nonnegative(), complete: z.boolean() }))
type HistoryIndex = z.infer<typeof indexSchema>

/**
 * What the job could not read of one pharmacy, in its own file `<guid>.unread.json` (2026-12-13: 190 pharmacies of
 * 1169 — the pilot's among them, 74 of the 94 Pharma Store ones — stood in the index as read with no file at all,
 * and nothing said why). `why` — the list itself was refused; `unread` — sales whose answer was refused or that 1C
 * did not return, by reason. A sale listed here is not asked again by the same READER: 1C is asked once, not every
 * week. Reasons are ZeytunSalesReadError.detail: which check, never a value.
 */
const WHY = z.string().regex(/^[A-Za-z0-9_:]{1,80}$/)
const unreadSchema = z.strictObject({
  format: z.literal(1), reader: z.number().int().positive(), at: z.number().int().nonnegative(),
  why: WHY.optional(),
  unread: z.record(WHY, z.array(z.string().regex(DOC_NUMBER)).max(MAX_DOCS)),
})
/** Raised when the reader learns to read what it refused: every remembered refusal is then asked once more. */
export const READER = 2
/** Sale number to the reason it stayed unread. */
export type UnreadSales = Map<string, string>

/**
 * What the read sales shipped, across every pharmacy: per product the expiry date of the series its latest read
 * sale held (e) and that sale's day (s), and how many lines carried a date, nothing, or something else. No
 * pharmacy, no price, no quantity. It is the batch last shipped, not the stock: nothing tells a caller this date
 * until the owner decides how it may be said.
 */
const shippedSchema = z.strictObject({
  format: z.literal(1),
  products: z.record(z.string().regex(GUID), z.strictObject({ e: z.string().regex(DAY), s: z.string().regex(DAY) })),
  seen: z.strictObject({ dated: z.number().int().nonnegative(), empty: z.number().int().nonnegative(), other: z.number().int().nonnegative() }),
})
export type ShippedExpiry = { products: Map<string, { expiry: string; soldAt: string }>; seen: SeriesSeen }
const SHIPPED_FILE = "shipped-expiry.json"
const SHIPPED_MAX_PRODUCTS = 30_000

export class SalesHistoryStore {
  readonly root: string
  constructor(cacheDir: string, organizationId: string) {
    if (!isAbsolute(cacheDir) || !organizationId.trim() || organizationId.length > 128) throw new Error("invalid_sales_history_root")
    this.root = join(cacheDir, `sales-history-${createHash("sha256").update(organizationId).digest("hex").slice(0, 24)}`)
  }

  async load(pharmacyGuid: string): Promise<PharmacySales | null> {
    if (!GUID.test(pharmacyGuid)) return null
    let raw: unknown
    try { raw = await readPrivate(join(this.root, `${pharmacyGuid}.json`), MAX_FILE_BYTES) } catch { return null }
    const parsed = historySchema.safeParse(raw)
    if (!parsed.success || parsed.data.pharmacy !== pharmacyGuid) return null
    const { items } = parsed.data
    return new Map(parsed.data.sales.map(sale => [sale.n, { date: sale.d, products: sale.i.map(index => items[index]).filter(Boolean) }]))
  }

  async save(pharmacyGuid: string, sales: PharmacySales): Promise<void> {
    const items: string[] = [], index = new Map<string, number>()
    const stored: StoredHistory = { format: 1, pharmacy: pharmacyGuid, items, sales: [] }
    for (const [n, sale] of [...sales].sort(([, a], [, b]) => b.date.localeCompare(a.date)).slice(0, MAX_DOCS)) {
      stored.sales.push({ n, d: sale.date, i: sale.products.map(id => {
        let at = index.get(id)
        if (at === undefined) { at = items.length; items.push(id); index.set(id, at) }
        return at
      }) })
    }
    await this.write(`${pharmacyGuid}.json`, JSON.stringify(stored))
  }

  /** The sales of this pharmacy the current READER already failed to read; empty when none or another reader's. */
  async loadUnread(pharmacyGuid: string): Promise<UnreadSales> {
    const unread: UnreadSales = new Map()
    if (!GUID.test(pharmacyGuid)) return unread
    try {
      const stored = unreadSchema.parse(await readPrivate(join(this.root, `${pharmacyGuid}.unread.json`), MAX_FILE_BYTES))
      if (stored.reader !== READER) return unread
      for (const [why, numbers] of Object.entries(stored.unread)) for (const number of numbers) unread.set(number, why)
    } catch { /* no file, or not ours to read: nothing is remembered */ }
    return unread
  }

  /** Writes what stayed unread, or removes the file when everything was read. */
  async saveUnread(pharmacyGuid: string, at: number, unread: UnreadSales, why?: string): Promise<void> {
    const name = `${pharmacyGuid}.unread.json`
    if (!why && !unread.size) { await unlink(join(this.root, name)).catch(() => undefined); return }
    const byReason: Record<string, string[]> = {}
    for (const [number, reason] of [...unread].slice(0, MAX_DOCS)) (byReason[reason] ??= []).push(number)
    await this.write(name, JSON.stringify({ format: 1, reader: READER, at, ...(why ? { why } : {}), unread: byReason }))
  }

  /** Until when the job stands down (1C slow or failing); 0 when it does not. */
  async loadPause(): Promise<number> {
    try {
      const value = await readPrivate(join(this.root, "pause.json"), 1024) as { until?: unknown }
      return typeof value?.until === "number" && Number.isFinite(value.until) ? value.until : 0
    } catch { return 0 }
  }

  savePause(until: number): Promise<void> { return this.write("pause.json", JSON.stringify({ until })) }

  async loadIndex(): Promise<HistoryIndex> {
    try { return indexSchema.parse(await readPrivate(join(this.root, "index.json"), MAX_FILE_BYTES)) } catch { return {} }
  }

  saveIndex(index: HistoryIndex): Promise<void> { return this.write("index.json", JSON.stringify(index)) }

  /** The expiry dates the read sales shipped; empty until a sale with one was read. */
  async loadShipped(): Promise<ShippedExpiry> {
    try {
      const stored = shippedSchema.parse(await readPrivate(join(this.root, SHIPPED_FILE), MAX_FILE_BYTES))
      return { products: new Map(Object.entries(stored.products).map(([id, entry]) => [id, { expiry: entry.e, soldAt: entry.s }])), seen: stored.seen }
    } catch { return { products: new Map(), seen: { dated: 0, empty: 0, other: 0 } } }
  }

  /**
   * Adds one pharmacy's newly read sales. A product keeps the date of its latest sale; two sales of one day,
   * the earlier expiry (the batch that leaves first).
   */
  async addShipped(sales: Array<{ soldAt: string; lines: SaleLines }>): Promise<void> {
    if (!sales.some(sale => sale.lines.seen.dated + sale.lines.seen.empty + sale.lines.seen.other > 0)) return
    const stored = await this.loadShipped()
    for (const sale of sales) {
      for (const key of ["dated", "empty", "other"] as const) stored.seen[key] += sale.lines.seen[key]
      for (const [id, expiry] of sale.lines.shipped) {
        const known = stored.products.get(id)
        if (!known ? stored.products.size < SHIPPED_MAX_PRODUCTS
          : sale.soldAt > known.soldAt || (sale.soldAt === known.soldAt && expiry < known.expiry)) {
          stored.products.set(id, { expiry, soldAt: sale.soldAt })
        }
      }
    }
    await this.write(SHIPPED_FILE, JSON.stringify({ format: 1,
      products: Object.fromEntries([...stored.products].map(([id, entry]) => [id, { e: entry.expiry, s: entry.soldAt }])), seen: stored.seen }))
  }

  private async write(name: string, body: string): Promise<void> {
    await mkdir(dirname(join(this.root, name)), { recursive: true, mode: 0o700 })
    const dir = await lstat(this.root)
    if (!dir.isDirectory() || dir.isSymbolicLink() || (dir.mode & 0o077)) throw new Error("private_directory_required")
    const temporary = join(this.root, `.${name}.${randomUUID()}.tmp`)
    try {
      const handle = await open(temporary, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600)
      try { await handle.writeFile(body); await handle.sync() } finally { await handle.close() }
      await rename(temporary, join(this.root, name))
    } finally { await unlink(temporary).catch(() => undefined) }
  }
}

/** Products by how many recent sales held them, the most recent first on a tie. */
export function rankSalesProducts(sales: PharmacySales, now = Date.now()): string[] {
  const since = new Date(now - HISTORY_DAYS * DAY_MS).toISOString().slice(0, 10)
  const counts = new Map<string, { count: number; last: string }>()
  for (const sale of sales.values()) {
    if (sale.date < since) continue
    for (const id of sale.products) {
      const known = counts.get(id)
      if (!known) counts.set(id, { count: 1, last: sale.date })
      else { known.count++; if (sale.date > known.last) known.last = sale.date }
    }
  }
  return [...counts].sort(([a, x], [b, y]) => y.count - x.count || y.last.localeCompare(x.last) || a.localeCompare(b)).map(([id]) => id)
}

/**
 * What pharmacies buy most, across every pharmacy the job has read (owner 2026-11-28: the recognizer's
 * hints came only from the line's own orders — a handful — and «Smekta» kept coming back as «Demək
 * olar»). A product counts once per pharmacy that bought it in HISTORY_DAYS; ties by how many sales
 * held it. GUIDs, most bought first; empty when the job has stored nothing. Reads only the job's files.
 */
export async function popularSalesProducts(cacheDir: string, organizationId: string, now = Date.now(), limit = 3000): Promise<string[]> {
  if (!cacheDir || !isAbsolute(cacheDir)) return []
  const store = new SalesHistoryStore(cacheDir, organizationId)
  const since = new Date(now - HISTORY_DAYS * DAY_MS).toISOString().slice(0, 10)
  const counts = new Map<string, { pharmacies: number; sales: number }>()
  for (const pharmacy of Object.keys(await store.loadIndex())) {
    const sales = await store.load(pharmacy)
    if (!sales) continue
    const bought = new Map<string, number>()
    for (const sale of sales.values()) {
      if (sale.date < since) continue
      for (const id of sale.products) bought.set(id, (bought.get(id) ?? 0) + 1)
    }
    for (const [id, times] of bought) {
      const known = counts.get(id) ?? { pharmacies: 0, sales: 0 }
      known.pharmacies++
      known.sales += times
      counts.set(id, known)
    }
  }
  return [...counts].sort(([a, x], [b, y]) => y.pharmacies - x.pharmacies || y.sales - x.sales || a.localeCompare(b))
    .slice(0, limit).map(([id]) => id)
}

/** The line's source (zeytun-pharmacy-assortment.ts): the calling pharmacy's 1C sales, as the job stored them. */
export function salesHistorySource(cacheDir: string, clock: () => number = Date.now): AssortmentSource {
  return {
    name: "1c_sales",
    // Under the 1C source's organization, as the job writes (zeytun-1c-sales.json); until 2026-11-28 this
    // read the order organization's folder, which nothing writes, and found no pharmacy's sales on prod.
    async products({ sourceOrganizationId, pharmacy }) {
      if (!cacheDir || !pharmacy.guid || !sourceOrganizationId) return []
      const sales = await new SalesHistoryStore(cacheDir, sourceOrganizationId).load(pharmacy.guid)
      return sales ? rankSalesProducts(sales, clock()) : []
    },
  }
}

// ---- The job ----

/** A pharmacy that called the line recently is re-read this often; any other, this often. */
const CALLER_EVERY_MS = 6 * 60 * 60_000
const OTHER_EVERY_MS = 3 * DAY_MS
const CALLERS_SINCE_MS = 90 * DAY_MS
const TRUSTED_IDENTIFICATION = ["phone_unique", "phone_shared", "manager_selected"]

// One night a week, one request every two seconds, and it stops itself.
// 2026-11-11 the job read ~4 requests a second in the working day, and within 40 minutes
// Zeytun's own integrations lost 1C («Connection lost with 1C»); their API serves many clients.
// 2026-11-18 (owner «включай») it read every night 22-07; on 2026-11-30 at 01:00 Zeytun's
// programmer saw our session load their database — they work at night too — and allowed only
// «с субботы на воскресенье, тогда ночью никто не работает». Another night needs his word first.
export const NIGHT_FROM_HOUR = 22, NIGHT_TO_HOUR = 7
/** The night starts on this Baku weekday (0 = Sunday): Saturday 22:00 to Sunday 07:00. */
const NIGHT_WEEKDAY = 6
const BAKU_OFFSET_MS = 4 * 3_600_000
/** Between the end of one request to 1C and the start of the next. */
export const REQUEST_GAP_MS = 2_000
/** A request slower than this means 1C is busy: the job stops until the next Saturday night. */
export const SLOW_REQUEST_MS = 8_000
/** A tick runs every 15 minutes; it reads for at most this long. */
const NIGHT_BUDGET_MS = 12 * 60_000

/** Saturday 22:00 to Sunday 07:00 in Baku (UTC+4 all year). */
export function bakuNight(now: number): boolean {
  const local = new Date(now + BAKU_OFFSET_MS)
  const hour = local.getUTCHours(), day = local.getUTCDay()
  return (day === NIGHT_WEEKDAY && hour >= NIGHT_FROM_HOUR) || (day === (NIGHT_WEEKDAY + 1) % 7 && hour < NIGHT_TO_HOUR)
}

/**
 * Whole Baku days named by the owner as non-working: the job also reads through
 * their daytime, at the same pace and with the same stand-down. A date, not a
 * weekday rule, so a working Sunday is never read by accident.
 */
// Owner 2026-11-21: «завтра не рабочий день, включи с утра до вечера».
export const QUIET_DAYS: ReadonlySet<string> = new Set(["2026-11-22"])

/**
 * Single hours outside the Saturday night, each agreed with Zeytun's 1C programmer through the owner and named by
 * its exact start and end: same pace, same stand-down, the line's callers first. An hour that has passed stays
 * closed for good; another one needs his word again.
 */
// Owner 2026-12-13: «сделай… чтоб не занимало больше часа», and on whether the 1C programmer agrees — «Согласен,
// готовь»; then «сейчас читай а не завтра»: the hour was used the same night, Monday 2026-12-14, 02:16-03:12 Baku,
// by a one-off run of this job. It gave the pilot pharmacy 443 its first list. The Tuesday hour named before is gone.
export const AGREED_HOURS: readonly { from: string; until: string }[] = [
  { from: "2026-12-13T22:16:00Z", until: "2026-12-13T23:12:00Z" },
]

/** May the job ask 1C at this moment: on the Saturday night, in an agreed hour, or on a day the owner named. */
export function salesReadOpen(now: number): boolean {
  return bakuNight(now) || AGREED_HOURS.some(({ from, until }) => now >= Date.parse(from) && now < Date.parse(until))
    || QUIET_DAYS.has(new Date(now + BAKU_OFFSET_MS).toISOString().slice(0, 10))
}

/** The next Saturday 22:00 in Baku strictly after `now`. */
export function nextNightStart(now: number): number {
  const local = now + BAKU_OFFSET_MS
  let start = Math.floor(local / DAY_MS) * DAY_MS + NIGHT_FROM_HOUR * 3_600_000
  while (start <= local || new Date(start).getUTCDay() !== NIGHT_WEEKDAY) start += DAY_MS
  return start - BAKU_OFFSET_MS
}

type Env = { grantFile?: string; cacheDir?: string }
export type SalesHistoryRun = {
  outcome: "not_configured" | "outside_hours" | "paused" | "busy" | "done" | "stopped" | "failed"
  error?: ZeytunSalesReadError["code"] | "slow"
  pharmacies?: number; sales?: number; due?: number; failures?: number; until?: string
  /** Sales this run asked for and could not read, and every refusal of the run by its reason (check names only). */
  unread?: number; why?: Record<string, number>
  /** The lines of the sales this run read, by what their characteristic held: a date, nothing, something else. */
  shipped?: SeriesSeen
}

let running = false

/**
 * One tick: the due pharmacies, line callers first, then every other pharmacy
 * of 1C's directory, the longest unread first, until the budget or the night
 * runs out. Only on the Saturday night in Baku, in AGREED_HOURS or on a QUIET_DAYS date, one request at a time with REQUEST_GAP_MS
 * between them: 1C is Zeytun's working system, shared with other clients. A
 * request slower than SLOW_REQUEST_MS, or 1C refusing or down, stands the job
 * down until the next Saturday night. A pharmacy cut off by the budget keeps what was
 * read and goes on next tick.
 */
export async function refreshZeytunSalesHistory(input: {
  db: PrismaClient; env?: Env; now?: () => number; budgetMs?: number; download?: SalesFetch
  sleep?: (ms: number) => Promise<void>
}): Promise<SalesHistoryRun> {
  const env = input.env ?? { grantFile: process.env.ZEYTUN_INBOUND_PILOT_FILE, cacheDir: process.env.ZEYTUN_CACHE_DIR }
  const now = input.now ?? Date.now
  if (!env.grantFile || !env.cacheDir) return { outcome: "not_configured" }
  let raw: unknown
  try { raw = await readPrivate(join(dirname(env.grantFile), ZEYTUN_SALES_CONNECTION_FILE), 16_384) }
  catch { return { outcome: "not_configured" } }
  const config = parseZeytunSalesConfig(raw)
  if (!salesReadOpen(now())) return { outcome: "outside_hours" }
  if (running) return { outcome: "busy" }
  running = true
  try {
    const started = now(), budget = input.budgetMs ?? NIGHT_BUDGET_MS
    const store = new SalesHistoryStore(env.cacheDir, config.organizationId)
    const pausedUntil = await store.loadPause()
    if (pausedUntil > started) return { outcome: "paused", until: new Date(pausedUntil).toISOString() }
    const sleep = input.sleep ?? ((ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms)))
    const download = input.download ?? postOutboundResource
    let last = 0, slow = false
    const paced: SalesFetch = async (url, options) => {
      const wait = last ? last + REQUEST_GAP_MS - now() : 0
      if (wait > 0) await sleep(wait)
      const asked = now()
      try { return await download(url, options) } finally {
        last = now()
        if (last - asked > SLOW_REQUEST_MS) slow = true
      }
    }
    // The next request starts after the gap: it must still fit the budget and the open hours.
    const going = () => !slow && now() + REQUEST_GAP_MS - started < budget && salesReadOpen(now() + REQUEST_GAP_MS)
    const standDown = async () => { await store.savePause(nextNightStart(now())) }
    const index = await store.loadIndex()
    const orders = await orderOrganization(env.grantFile, config.organizationId)
    const callers = orders ? await lineCallers(input.db, orders, started) : []
    const others = await directoryPharmacies(env, config.organizationId)
    const due = (guid: string, every: number) => { const seen = index[guid]; return !seen || !seen.complete || started - seen.at >= every }
    const queue = [...new Set([
      ...callers.filter(guid => due(guid, CALLER_EVERY_MS)),
      ...others.filter(guid => !callers.includes(guid) && due(guid, OTHER_EVERY_MS))
        .sort((a, b) => (index[a]?.at ?? 0) - (index[b]?.at ?? 0)),
    ])]
    let pharmacies = 0, sales = 0, failures = 0, unread = 0
    const shipped: SeriesSeen = { dated: 0, empty: 0, other: 0 }
    const why: Record<string, number> = {}
    const count = (reason: string) => { why[reason] = (why[reason] ?? 0) + 1 }
    const told = () => ({ pharmacies, sales, due: queue.length, failures, unread, ...(Object.keys(why).length ? { why } : {}), shipped })
    for (const guid of queue) {
      if (!going()) break
      const remembered = await store.loadUnread(guid)
      try {
        const read = await refreshPharmacy(config, store, guid, started, going, paced, remembered)
        sales += read.fetched
        for (const key of ["dated", "empty", "other"] as const) shipped[key] += read.seen[key]
        for (const reason of read.refused.values()) { unread++; count(reason) }
        await store.saveUnread(guid, started, read.unread).catch(() => undefined)
        index[guid] = { at: started, complete: read.complete }
        pharmacies++
      } catch (error) {
        failures++
        // Credentials refused or 1C down: the rest would fail the same way, and 1C needs quiet.
        if (error instanceof ZeytunSalesReadError && error.code !== "invalid_response") {
          await store.saveIndex(index)
          await standDown()
          return { outcome: "failed", error: error.code, ...told() }
        }
        // The pharmacy's list was refused, or its file could not be written. It is asked again when next due,
        // as before, and now the reason is on disk and in the run's answer instead of nowhere.
        const reason = error instanceof ZeytunSalesReadError ? error.detail || "list:xml" : "store"
        count(reason)
        await store.saveUnread(guid, started, remembered, reason).catch(() => undefined)
        index[guid] = { at: started, complete: true }
      }
    }
    await store.saveIndex(index)
    if (slow) {
      await standDown()
      return { outcome: "stopped", error: "slow", ...told() }
    }
    return { outcome: "done", ...told() }
  } finally { running = false }
}

async function refreshPharmacy(config: ZeytunSalesConfig, store: SalesHistoryStore, guid: string, now: number,
  inBudget: () => boolean, download: SalesFetch | undefined, remembered: UnreadSales,
): Promise<{ fetched: number; complete: boolean; seen: SeriesSeen; unread: UnreadSales; refused: UnreadSales }> {
  const since = new Date(now - HISTORY_DAYS * DAY_MS).toISOString().slice(0, 10)
  const listed = (await readSettlements(config, guid, download)).filter(sale => sale.date >= since).slice(0, MAX_DOCS)
  const known = await store.load(guid) ?? new Map()
  // 1C's list is the truth: a sale no longer in it (unposted, deleted) goes.
  const kept: PharmacySales = new Map(listed.filter(sale => known.has(sale.number)).map(sale => [sale.number, { ...known.get(sale.number)!, date: sale.date }]))
  // A sale this reader already failed to read stays unread while 1C lists it, and is not asked again.
  const unread: UnreadSales = new Map(listed.filter(sale => remembered.has(sale.number) && !kept.has(sale.number))
    .map(sale => [sale.number, remembered.get(sale.number)!]))
  const refused: UnreadSales = new Map()
  let fetched = 0, complete = true
  const read: Array<{ soldAt: string; lines: SaleLines }> = [], seen: SeriesSeen = { dated: 0, empty: 0, other: 0 }
  try {
    for (const sale of listed) {
      if (kept.has(sale.number) || unread.has(sale.number)) continue
      if (!inBudget()) { complete = false; break }
      let lines: SaleLines | null
      try { lines = await readSaleLines(config, guid, sale.number, download) } catch (error) {
        // One sale 1C answers in a way we cannot read costs that sale, not the pharmacy's whole history.
        if (!(error instanceof ZeytunSalesReadError) || error.code !== "invalid_response") throw error
        fetched++
        refused.set(sale.number, error.detail || "sale:xml")
        continue
      }
      fetched++
      // 1C answered without that sale: until now it was asked again on every read, for ever.
      if (!lines) { refused.set(sale.number, "sale:absent"); continue }
      kept.set(sale.number, { date: sale.date, products: lines.products })
      read.push({ soldAt: sale.date, lines })
      for (const key of ["dated", "empty", "other"] as const) seen[key] += lines.seen[key]
    }
  } catch (error) {
    // 1C went away mid-pharmacy: what was read is kept, so its sales are not asked of 1C again.
    if (read.length) await store.save(guid, kept).catch(() => undefined)
    throw error
  } finally {
    if (read.length) await store.addShipped(read).catch(() => undefined)
  }
  await store.save(guid, kept)
  for (const [number, why] of refused) unread.set(number, why)
  return { fetched, complete, seen, unread, refused }
}

/**
 * The organisation whose phone orders say which pharmacies call the line: the line grant's, when it takes its
 * orders from this 1C source. Until 2026-12-13 the callers were looked for in the 1C source's own organisation,
 * which holds no orders, so no caller was ever read first: the pilot pharmacy waited its turn among 2 000.
 */
const orderGrantSchema = z.object({
  orderOrganizationId: z.string().trim().min(1).max(128),
  approvedSource: z.object({ organizationId: z.string().trim().min(1).max(128) }),
})
async function orderOrganization(grantFile: string, sourceOrganizationId: string): Promise<string | null> {
  try {
    const grant = orderGrantSchema.parse(await readPrivate(grantFile, 16_384))
    return grant.approvedSource.organizationId === sourceOrganizationId ? grant.orderOrganizationId : null
  } catch { return null }
}

/** The 1C pharmacies of the line's recent trusted calls, the latest first. */
async function lineCallers(db: PrismaClient, organizationId: string, now: number): Promise<string[]> {
  const rows = await runWithTenant(organizationId, () => db.pharmacyPhoneOrder.findMany({
    where: { organizationId, pharmacyGuid: { not: null }, pharmacyIdentification: { in: TRUSTED_IDENTIFICATION },
      createdAt: { gte: new Date(now - CALLERS_SINCE_MS) } },
    select: { pharmacyGuid: true }, orderBy: { createdAt: "desc" }, take: 2000,
  }))
  return [...new Set(rows.map(row => row.pharmacyGuid!.toLowerCase()).filter(guid => GUID.test(guid)))]
}

/** Every pharmacy of the stored 1C directory (ListClients); none without it. */
async function directoryPharmacies(env: Env, organizationId: string): Promise<string[]> {
  try {
    const clients = parseZeytunClientsConfig(await readPrivate(join(dirname(env.grantFile!), ZEYTUN_CLIENTS_CONNECTION_FILE), 16_384))
    if (clients.organizationId !== organizationId) return []
    const saved = await new ZeytunSnapshotStore(env.cacheDir!, clients.organizationId, zeytunClientsScopeKey(clients)).load()
    if (!saved) return []
    return new ZeytunClientsDirectory(saved.payload, saved.context).all(organizationId)
      .map(client => client.counterpartyGuid.toLowerCase()).filter(guid => GUID.test(guid))
  } catch { return [] }
}
