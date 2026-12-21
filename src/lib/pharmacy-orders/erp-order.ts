import { dirname, join } from "node:path"
import { z } from "zod"

import { postOutboundResource } from "@/lib/integrations/webhook-url-guard"
import { parseZeytunBalanceConfig, zeytunBalanceScopeKey } from "@/lib/voice-agent/pharmacy/zeytun-balance-client"
import { ZEYTUN_CONNECTION_FILE } from "@/lib/voice-agent/pharmacy/zeytun-catalog-refresh"
import { inboundPilotConfigSchema, isLineGrant } from "@/lib/voice-agent/pharmacy/zeytun-inbound-pilot"
import { readMetroShops } from "@/lib/voice-agent/pharmacy/zeytun-metro-shops"
import { readPrivate } from "@/lib/voice-agent/pharmacy/zeytun-private-file"

/**
 * A confirmed phone order as Zeytun's 1C «Заказ покупателя» (owner,
 * 2026-10-30: «давай с нашей стороны сделаем»). The contract is the one
 * Zeytun's 1C programmer built and named on 2026-12-01
 * (docs/zeytun-1c-create-order-request.md): one HTTP method beside
 * AvailableBalances, `…/hs/zeytun_pharm/AcceptOrderPharmstore`, the same
 * login, a body of the pharmacy, the warehouse, the goods and the order's
 * sum; `code` 0 in the answer is a written order.
 *
 * 1C has no key of ours and no status method. What it has instead: a second
 * order of the same sum within five minutes is taken for a repeat and not
 * written. So after an answer that was not clear the CRM never sends again by
 * itself — a person decides on the card (orders.ts), and two orders of one
 * pharmacy for one sum are kept five minutes apart (ERP_REPEAT_WINDOW_MS).
 *
 * The connection is one more private file beside the line's grant. Without it
 * nothing here runs and «Подтвердить» works as before. The warehouse is the
 * catalog connection's: the line sells from that warehouse. Plain HTTP only
 * when the file says so, as the catalog's own connection does: Zeytun's
 * service has no TLS.
 */
export const ZEYTUN_ORDERS_CONNECTION_FILE = "zeytun-1c-orders.json"

/** 1C takes a second order of the same sum inside this for a repeat and writes nothing (Zeytun, 2026-12-01). */
export const ERP_REPEAT_WINDOW_MS = 5 * 60_000

const connectionSchema = z.strictObject({
  organizationId: z.string().trim().min(1).max(128),
  createEndpoint: z.url(),
  username: z.string().min(1).max(256).regex(/^[^:\r\n]+$/),
  password: z.string().min(1).max(1024).regex(/^[^\r\n]+$/),
  allowPlainHttp: z.boolean().default(false),
})

export type ErpConnection = {
  createEndpoint: string; authorization: string; warehouse: string; allowHttp: boolean
  /** GUIDs of Zeytun's «Aptek Metro» shops (zeytun-metro-shops.ts): their orders go with `METRO: true`. */
  metroShops: ReadonlySet<string>
}

export class ErpConnectionError extends Error {
  constructor() { super("erp_connection_invalid"); this.name = "ErpConnectionError" }
}

function endpointOf(raw: string, allowPlainHttp: boolean) {
  const url = new URL(raw)
  const scheme = url.protocol === "https:" || (url.protocol === "http:" && allowPlainHttp)
  if (!scheme || url.username || url.password || url.hash) throw new ErpConnectionError()
  return url.toString()
}

async function readOptional(path: string): Promise<unknown | null> {
  try { return await readPrivate(path, 16_384) }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null
    throw new ErpConnectionError()
  }
}

/**
 * Is the catalog connection the warehouse this organization's orders are
 * priced from? Either it is the organization's own, or the line's grant takes
 * this organization's orders from exactly this catalog. On prod the second:
 * the 1C source is its own organization (zeytun-api-inspection) and the orders
 * are Zeytun's — a plain "same organization" check would have refused every
 * confirm through 1C as a broken connection (found 2026-12-01, PR #1847).
 */
async function sellsFrom(orgId: string, grantFile: string, balance: ReturnType<typeof parseZeytunBalanceConfig>) {
  if (balance.organizationId === orgId) return true
  const grant = inboundPilotConfigSchema.safeParse(await readOptional(grantFile))
  return grant.success && isLineGrant(grant.data) && grant.data.orderOrganizationId === orgId
    && grant.data.approvedSource.organizationId === balance.organizationId
    && grant.data.approvedSource.scopeKey === zeytunBalanceScopeKey(balance)
}

/**
 * The 1C order connection of this organization: null when there is none (the
 * file is absent, or names another organization), ErpConnectionError when the
 * file is there but cannot be used — then a confirm must not quietly skip 1C.
 */
export async function erpConnection(orgId: string, grantFile = process.env.ZEYTUN_INBOUND_PILOT_FILE): Promise<ErpConnection | null> {
  if (!grantFile) return null
  const raw = await readOptional(join(dirname(grantFile), ZEYTUN_ORDERS_CONNECTION_FILE))
  if (raw === null) return null
  const parsed = connectionSchema.safeParse(raw)
  if (!parsed.success) throw new ErpConnectionError()
  if (parsed.data.organizationId !== orgId) return null
  const catalog = await readOptional(join(dirname(grantFile), ZEYTUN_CONNECTION_FILE))
  if (catalog === null) throw new ErpConnectionError()
  let balance
  try { balance = parseZeytunBalanceConfig(catalog) } catch { throw new ErpConnectionError() }
  if (!(await sellsFrom(orgId, grantFile, balance))) throw new ErpConnectionError()
  // A Metro shop's order with the wrong METRO would be another contract's document: an unreadable list stops the send.
  let metroShops
  try { metroShops = new Set((await readMetroShops(grantFile)).map(shop => shop.guid)) } catch { throw new ErpConnectionError() }
  const { username, password, allowPlainHttp } = parsed.data
  return {
    createEndpoint: endpointOf(parsed.data.createEndpoint, allowPlainHttp),
    authorization: `Basic ${Buffer.from(`${username}:${password}`, "utf8").toString("base64")}`,
    warehouse: balance.request.Warehouse, allowHttp: allowPlainHttp, metroShops,
  }
}

/* ─── Request ─────────────────────────────────────────────────────── */

export type ErpOrderInput = {
  pharmacyGuid: string
  lines: Array<{ externalId: string; quantity: number; unitPrice: string }>
}

/** The order's sum as 1C gets it: whole ten-thousandths added up, then two decimals. */
export function erpOrderAmount(lines: ErpOrderInput["lines"]) {
  const tenThousandths = lines.reduce((sum, line) => sum + Math.round(Number(line.unitPrice) * 10_000) * line.quantity, 0)
  return Math.round(tenThousandths / 100) / 100
}

/**
 * The body as Zeytun's programmer gave it (2026-12-01), key for key. METRO is
 * true for a Metro shop and false for every other pharmacy (Samir,
 * 2026-12-02: «для аптек метро true а для других false»; the day before,
 * before the Metro shops came up, «ты всегда false отправляй»). `Amount` is
 * what 1C tells a repeat by, so it is the sum of exactly these lines.
 */
export function erpOrderPayload(order: ErpOrderInput, connection: Pick<ErpConnection, "warehouse" | "metroShops">) {
  return {
    GUID: order.pharmacyGuid,
    METRO: connection.metroShops.has(order.pharmacyGuid.toLowerCase()),
    Goods: order.lines.map(line => ({ GUID: line.externalId, Количество: line.quantity })),
    Amount: erpOrderAmount(order.lines),
    Warehouse: connection.warehouse,
  }
}

/* ─── Answer ──────────────────────────────────────────────────────── */

/**
 * What a document 1C wrote is known by. 1C's answer beyond `code` was not
 * shown to us before the first order (2026-12-01): a number or a GUID is kept
 * when the answer carries one under a name we know, and an order is written
 * without them all the same. `manual`: a manager said the order is in 1C
 * after an answer that was not clear.
 */
export type ErpDocument = { guid: string | null; number: string | null; date: string | null; total: string | null; existing: boolean; manual?: boolean }
export type ErpGoods = Array<{ externalId: string; quantity: number; price: number | null }>
export type ErpError = { code: string; externalId: string | null; text: string | null }
export type ErpOutcome =
  | { kind: "created"; document: ErpDocument; goods: ErpGoods }
  | { kind: "refused"; errors: ErpError[] }
  /** Nothing definite came back: the document may or may not be in 1C. */
  | { kind: "unknown"; error: string }

type Post = typeof postOutboundResource

const record = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null

/** The first short text or number under one of these names, in the answer or in its `data` / `Документ`. */
function named(answer: Record<string, unknown>, names: string[]) {
  const data = record(answer.data)
  for (const place of [answer, data, record(answer.Документ), data ? record(data.Документ) : null]) {
    if (!place) continue
    for (const name of names) {
      const value = place[name]
      if (typeof value === "string" && value.trim() && value.trim().length <= 64) return value.trim()
      if (typeof value === "number" && Number.isFinite(value)) return String(value)
    }
  }
  return null
}

/** Why 1C refused, in its own words, wherever its answer keeps them. */
function refusalText(answer: Record<string, unknown>) {
  for (const name of ["Текст", "Описание", "Сообщение", "message", "Message", "error", "Error", "description", "data"]) {
    const value = answer[name]
    if (typeof value === "string" && value.trim()) return value.trim().slice(0, 300)
  }
  return null
}

function outcomeOf(json: unknown): ErpOutcome {
  const answer = record(json)
  const code = answer ? answer.code : undefined
  if (!answer || (typeof code !== "number" && typeof code !== "string")) return { kind: "unknown", error: "invalid_response" }
  if (code === 0 || code === "0") {
    const total = named(answer, ["Сумма", "Amount"])
    return { kind: "created", goods: [], document: { guid: named(answer, ["Guid", "GUID", "Ссылка"]),
      number: named(answer, ["Номер", "НомерДокумента", "Number", "number"]), date: named(answer, ["Дата", "Date"]),
      total: total !== null && Number.isFinite(Number(total)) ? Number(total).toFixed(2) : null, existing: false } }
  }
  const listed = Array.isArray(answer.Ошибки) ? answer.Ошибки.map(record).filter((row): row is Record<string, unknown> => row !== null).slice(0, 500) : []
  const text = (value: unknown) => typeof value === "string" && value.trim() ? value.trim() : null
  if (listed.length) {
    return { kind: "refused", errors: listed.map(row => ({ code: (text(row.Код) ?? `1c_${String(code)}`).slice(0, 64),
      externalId: text(row.Номенклатура)?.toLowerCase().slice(0, 64) ?? null, text: text(row.Текст)?.slice(0, 300) ?? null })) }
  }
  return { kind: "refused", errors: [{ code: `1c_${String(code).slice(0, 32)}`, externalId: null, text: refusalText(answer) }] }
}

/**
 * One POST of the order. A wrong login wrote nothing (refused); any other
 * failure to get 1C's own answer is "maybe": the document is posted on
 * arrival, so a lost answer may be a written order.
 */
export async function sendErpOrder(connection: ErpConnection, payload: ReturnType<typeof erpOrderPayload>,
  post: Post = postOutboundResource): Promise<ErpOutcome> {
  let response
  try {
    response = await post(connection.createEndpoint, {
      allowHttp: connection.allowHttp,
      allowedHosts: [new URL(connection.createEndpoint).hostname],
      maxRedirects: 0,
      // A posted document is quick next to the 29 s catalog read, and the manager's click waits for it.
      timeoutMs: 20_000,
      maxBodyBytes: 256 * 1024,
      maxResponseBytes: 1024 * 1024,
      body: JSON.stringify(payload),
      headers: { Accept: "application/json", "Content-Type": "application/json", "Accept-Encoding": "identity",
        Authorization: connection.authorization },
    })
  } catch {
    return { kind: "unknown", error: "no_answer" }
  }
  // Refused at the door: the request never reached the method.
  if (response.status === 401 || response.status === 403) return { kind: "refused", errors: [{ code: `http_${response.status}`, externalId: null, text: null }] }
  if (response.status !== 200) return { kind: "unknown", error: `http_${response.status}` }
  try { return outcomeOf(JSON.parse(Buffer.from(response.bodyBytes).toString("utf8"))) }
  catch { return { kind: "unknown", error: "invalid_response" } }
}

/**
 * Where 1C wrote something else than was sent: the manager sees it on the
 * card. Per product, summed on both sides: an order may name a product on two
 * lines, and 1C may write a promotion's free units as a row of their own.
 */
export function erpDifferences(sent: Array<{ position: number; externalId: string; quantity: number; unitPrice: string }>, goods: ErpGoods) {
  if (!goods.length) return []
  const products = [...new Set(sent.map(line => line.externalId.toLowerCase()))]
  return products.flatMap(product => {
    const lines = sent.filter(line => line.externalId.toLowerCase() === product)
    const rows = goods.filter(item => item.externalId === product)
    const sentQuantity = lines.reduce((sum, line) => sum + line.quantity, 0)
    const quantity = rows.reduce((sum, row) => sum + row.quantity, 0)
    // The price of the units charged for: a free row carries 0.
    const price = rows.find(row => row.price !== null && row.price > 0)?.price ?? null
    const priceMoved = price !== null && Math.abs(price - Number(lines[0].unitPrice)) >= 0.005
    if (quantity === sentQuantity && !priceMoved) return []
    return [{ position: lines[0].position, sentQuantity, quantity, sentPrice: lines[0].unitPrice, price: price === null ? null : price.toFixed(2) }]
  })
}
