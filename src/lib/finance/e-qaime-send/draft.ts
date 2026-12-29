/**
 * An invoice of the CRM as an e-qaimə of the tax portal (owner 2026-12-29, docs/mockups/e-qaime-send — «Давай»). Pure: the
 * page, the server and the tests ask the same functions.
 *
 * The body is the one the portal's own screen makes when a person copies an invoice («Dublikat»): POST /v2/invoice writes a
 * DRAFT, and nothing leaves until that draft is signed. Read from the portal's page code on 2026-12-29; there is no
 * published API.
 */
import { vatPercent } from "@/lib/invoices/vat-rate"

export const E_QAIME_SEND_FEATURE = "e_qaime_send"
/** One signature covers a list of drafts; more than this in one go is hard to look through before signing. */
export const SEND_MAX = 50
/** The portal's own limits of a line. */
const NAME_MAX = 4000
const UNIT_MAX = 20

/** `GET /api/po/dictionary/public/v1/units` of the portal, 2026-12-29. A unit outside the list goes as words, without a code. */
const UNITS: Record<string, string> = { ədəd: "666", km: "391836", kq: "529937", l: "581879", m: "207201", m2: "6666", m3: "839111", q: "525166", sm: "116094", sm3: "864211", t: "544580" }
const UNIT_WORDS: Record<string, string> = { eded: "ədəd", шт: "ədəd", штук: "ədəd", pcs: "ədəd", piece: "ədəd", кг: "kq", kg: "kq", л: "l", litr: "l", м: "m", metr: "m", "м2": "m2", "m²": "m2", "м²": "m2", "м3": "m3", "m³": "m3", г: "q", т: "t", ton: "t", см: "sm" }

const lower = (text: string) => text.trim().replace(/\s+/g, " ").toLocaleLowerCase("az")
/** Under what a name is remembered: the same good written with other capitals or spaces is the same good. */
export const codeKey = (name: string): string => lower(name).slice(0, 300)
export const isTaxCode = (code: string): boolean => /^\d{10}$/.test(code)
const isVoen = (voen: string | null | undefined): voen is string => /^\d{10}$/.test((voen ?? "").trim())

/** Services of the tax classifier begin with 99; everything else there is a good. */
export const isServiceCode = (code: string): boolean => code.startsWith("99")
export function unitOf(unit: string | null | undefined, code: string | null): { unit: string; unitCode: string | null } {
  const said = lower(unit ?? "").replace(/\.$/, "")
  const name = UNIT_WORDS[said] ?? (said || (code && isServiceCode(code) ? "xidmət" : "ədəd"))
  return { unit: name.slice(0, UNIT_MAX), unitCode: UNITS[name] ?? null }
}

export interface SendLine {
  id: string
  name: string
  quantity: number
  /** As the invoice keeps it: after the line's own discount, before the invoice's. */
  total: number
  unit: string | null
  code: string | null
}
export interface SendInvoice {
  id: string
  number: string
  status: string
  currency: string
  day: string
  customer: { id: string | null; name: string; voen: string | null }
  includeVat: boolean
  taxRate: number
  subtotal: number
  discount: number
  vat: number
  total: number
  lines: readonly SendLine[]
}
export interface Own { name: string; voen: string }

/** What keeps an invoice from the portal. `line` — which good or service is asked about. */
export type SendGap =
  | { kind: "own" | "voen" | "self" | "currency" | "rate" | "sum" | "lines" | "status" }
  | { kind: "code"; line: string; name: string }
export interface PortalLine { id: string; name: string; code: string | null; unit: string; unitCode: string | null; quantity: number; price: number; cost: number; /** Without the tax, to the cent, as a person reads it. */ net: number }

const cents = (sum: number) => Math.round((sum + Number.EPSILON) * 100)
const six = (value: number) => Math.round((value + Number.EPSILON) * 1e6) / 1e6
/** An invoice the customer has: a draft may still change, a cancelled one is nobody's sale. */
export const SENDABLE_STATUSES = ["sent", "viewed", "partially_paid", "paid", "overdue"] as const

/**
 * The lines as the portal takes them. The discount of the whole invoice is divided between the lines, the last takes what
 * is left, so they add up to the invoice. The portal multiplies the price itself, hence `cost` is price × quantity.
 */
export function portalLines(invoice: SendInvoice): PortalLine[] {
  const gross = invoice.lines.map((line) => cents(line.total))
  const all = gross.reduce((sum, one) => sum + one, 0)
  const net = cents(invoice.subtotal) - cents(invoice.discount)
  const last = gross.reduce((found, one, index) => (one > 0 ? index : found), -1)
  let given = 0
  return invoice.lines.map((line, index) => {
    const own = index === last ? net - given : all > 0 ? Math.round((gross[index] * net) / all) : 0
    given += own
    const price = line.quantity > 0 ? six(own / 100 / line.quantity) : 0
    return { id: line.id, name: line.name.trim().slice(0, NAME_MAX), code: line.code, ...unitOf(line.unit, line.code), quantity: line.quantity, price, cost: six(price * line.quantity), net: own / 100 }
  })
}

export function sendGaps(invoice: SendInvoice, own: Own): SendGap[] {
  const gaps: SendGap[] = []
  if (!(SENDABLE_STATUSES as readonly string[]).includes(invoice.status)) gaps.push({ kind: "status" })
  if (!isVoen(own.voen)) gaps.push({ kind: "own" })
  if (!isVoen(invoice.customer.voen)) gaps.push({ kind: "voen" })
  else if (invoice.customer.voen.trim() === own.voen.trim()) gaps.push({ kind: "self" })
  if (invoice.currency !== "AZN") gaps.push({ kind: "currency" })
  const rate = invoice.includeVat ? vatPercent(invoice.taxRate) : 0
  if (rate !== 0 && rate !== 18) gaps.push({ kind: "rate" })
  const lines = portalLines(invoice)
  if (!lines.length || lines.some((line) => !line.name || !(line.quantity > 0) || line.net < 0) || !(invoice.total > 0)) gaps.push({ kind: "lines" })
  else if (rate === 0 || rate === 18) {
    const net = lines.reduce((sum, line) => sum + line.cost, 0)
    if (Math.abs(cents(net * (1 + rate / 100)) - cents(invoice.total)) > 1) gaps.push({ kind: "sum" })
  }
  const asked = new Set<string>()
  for (const line of invoice.lines) {
    const key = codeKey(line.name)
    if ((line.code && isTaxCode(line.code)) || asked.has(key)) continue
    asked.add(key)
    gaps.push({ kind: "code", line: line.id, name: line.name })
  }
  return gaps
}

/** What POST /v2/invoice of the portal takes. The number is the portal's own and is put in by the extension. */
export function portalDraft(invoice: SendInvoice): Record<string, unknown> {
  const taxed = invoice.includeVat && vatPercent(invoice.taxRate) === 18
  return {
    kind: "defaultInvoice", type: "current", resaleType: null, modificationReasonCode: null,
    receiver: { tin: invoice.customer.voen!.trim(), name: invoice.customer.name, objectName: "" },
    senderObjectCode: "", senderObjectName: "", vehicleRegistrationNumber: "",
    invoiceComment: invoice.number, invoiceComment2: "",
    items: portalLines(invoice).filter((line) => line.net > 0).map((line) => ({
      productName: line.name, productGroupCode: line.code, unit: line.unit, unitCode: line.unitCode, quantity: line.quantity, pricePerUnit: line.price, cost: line.cost,
      vat18: taxed ? line.cost : 0, vat0: 0, vatFree: taxed ? 0 : line.cost, exempt: 0, exciseRate: 0, excise: 0, roadTax: 0, commission: 0,
      barcode: null, serviceCost: null, packagingGoodsNumber: null, returnReasonCode: null, sourceInvoiceItemId: null, sourceInvoiceSerialNumber: null,
    })),
  }
}

/** Where an e-qaimə of an invoice has come to. `waits` — signed, the customer has not answered. */
export type SendStage = "none" | "ready" | "loading" | "loaded" | "refused" | "waits" | "agreed" | "returned"
export function sendStage(send: { state: string } | null, group: "sent" | "agreed" | "refused" | "off" | null): SendStage {
  if (group) return group === "sent" ? "waits" : group === "agreed" ? "agreed" : "returned"
  if (!send || send.state === "dropped") return "none"
  return send.state === "sent" ? "waits" : (send.state as SendStage)
}
/** From these an invoice may be sent (again). */
export const maySend = (stage: SendStage): boolean => stage === "none" || stage === "refused" || stage === "returned"
