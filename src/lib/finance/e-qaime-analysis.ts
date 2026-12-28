/**
 * «Analysis» of the e-qaimə tab (owner 2026-12-24: «делай всё что выше указано»): what was bought and sold, from whom
 * and to whom, which goods, and whose prices went up. Pure: the store reads the rows, this file decides the figures, and
 * the screen shows them as they are.
 *
 *  - An invoice that was cancelled, refused or deleted is in no figure.
 *  - A return is written by the side that gives the goods back: ours to a supplier is outgoing and makes purchases
 *    smaller, a customer's is incoming and makes sales smaller.
 *  - An advance is money, not goods, and goods handed over on commission are not sold yet: such invoices are counted in
 *    `leftOut` and in no sum, so the goods are not counted twice.
 *  - The period is compared with the same days of the period before: the 1st–24th of a month with the 1st–24th.
 *  - Sums are kept in whole millionths (the portal writes six decimals) and leave here rounded to a qəpik.
 */

export const DEAD_E_QAIME_STATUSES = ["cancelled", "canceled", "cancelledBySystem", "taxInvoiceCancelled", "rejected", "deleted", "deactivated"]
/** What the portal waits for a person to accept. */
export const WAITING_E_QAIME_STATUSES = ["onApproval", "onApprovalEdited", "updateApproval"]
const SUPPLY = new Set<string | null>([null, "defaultInvoice", "exportNoteInvoice", "resale"])
const RETURNS = new Set<string | null>(["returnInvoice"])

/** «2026-12» — a month, «2026» — a year: the same words as the chips over the list of invoices. */
export type AnalysisPeriod = string
const PERIOD = /^(\d{4})(?:-(0[1-9]|1[0-2]))?$/
export const readPeriod = (asked: string | null | undefined, today: string): AnalysisPeriod => (asked && PERIOD.test(asked) ? asked : today.slice(0, 7))

export interface AnalysisInvoice {
  id: string
  serialNumber: string
  direction: string
  kind: string | null
  status: string
  /** `YYYY-MM-DD` on the organization's calendar. */
  day: string
  counterpartyVoen: string | null
  counterpartyName: string
  net: string
  vat: string
  items: Array<Record<string, string | null | undefined>>
}

export interface DayRange { from: string; to: string }
export interface SideFigures { net: number; vat: number; count: number; before: number; change: number | null }
export interface PartyFigures { voen: string | null; name: string; net: number; count: number; share: number; before: number; change: number | null }
export interface ProductFigures { name: string; unit: string; net: number; quantity: number; share: number }
export interface PriceRise {
  product: string
  unit: string
  supplier: string
  supplierVoen: string | null
  before: number
  beforeDay: string
  now: number
  nowDay: string
  /** Per cent, one decimal; below zero — cheaper. */
  change: number
  /** What the period's purchases of it cost more (below zero — less) than at the earlier price. */
  extra: number
}
export interface MonthFigures { month: string; bought: number; sold: number }
export interface EQaimeAnalysis {
  range: DayRange
  previous: DayRange
  bought: SideFigures
  sold: SideFigures
  suppliers: PartyFigures[]
  customers: PartyFigures[]
  supplierCount: number
  customerCount: number
  boughtProducts: ProductFigures[]
  soldProducts: ProductFigures[]
  prices: PriceRise[]
  months: MonthFigures[]
  leftOut: number
}

export const LIST_LENGTH = 8
export const MONTHS_SHOWN = 12
/** A price that moved less than this is the same price. */
const PRICE_STEP = 1

// ─── Days ────────────────────────────────────────────────────────────────────

const pad = (n: number) => String(n).padStart(2, "0")
const lastOf = (year: number, month: number) => new Date(Date.UTC(year, month, 0)).getUTCDate()
/** The same day some months away; the 31st of a shorter month is its last day. */
export function shiftMonths(day: string, by: number): string {
  const [y, m, d] = day.split("-").map(Number)
  const at = y * 12 + (m - 1) + by
  const year = Math.floor(at / 12)
  const month = (at % 12) + 1
  return `${year}-${pad(month)}-${pad(Math.min(d, lastOf(year, month)))}`
}
const monthStart = (day: string) => `${day.slice(0, 7)}-01`
const monthEnd = (day: string) => {
  const [y, m] = day.split("-").map(Number)
  return `${day.slice(0, 7)}-${pad(lastOf(y, m))}`
}

/** The days of a month or of a year. */
export function periodDays(period: AnalysisPeriod): DayRange {
  return period.length === 4 ? { from: `${period}-01-01`, to: `${period}-12-31` } : { from: `${period}-01`, to: monthEnd(`${period}-01`) }
}

/** This month and the three before it, this year, and the earlier years that have invoices. */
export function periodsOf(today: string, years: readonly number[]): AnalysisPeriod[] {
  const year = Number(today.slice(0, 4))
  return [
    ...[0, -1, -2, -3].map((by) => shiftMonths(monthStart(today), by).slice(0, 7)),
    String(year), ...[...new Set(years)].filter((one) => one < year).sort((a, b) => b - a).slice(0, 2).map(String),
  ]
}

/** The period up to today, and the same stretch before it: a month not over yet is held against as many days of the last one. */
export function analysisRanges(period: AnalysisPeriod, today: string): { range: DayRange; previous: DayRange } {
  const whole = periodDays(period)
  const step = period.length === 4 ? 12 : 1
  const going = today >= whole.from && today < whole.to
  const from = shiftMonths(whole.from, -step)
  return { range: going ? { from: whole.from, to: today } : whole, previous: { from, to: going ? shiftMonths(today, -step) : period.length === 4 ? shiftMonths(whole.to, -step) : monthEnd(from) } }
}

/** The first day the figures need: twelve months for the chart, and the earlier period. */
export function analysisSince(period: AnalysisPeriod, today: string): string {
  const chart = shiftMonths(monthStart(today), -(MONTHS_SHOWN - 1))
  const { previous } = analysisRanges(period, today)
  return previous.from < chart ? previous.from : chart
}

// ─── Sums ────────────────────────────────────────────────────────────────────

const micros = (value: unknown) => {
  const n = Number(value ?? 0)
  return Number.isFinite(n) ? Math.round(n * 1e6) : 0
}
const money = (value: number) => Math.round(value / 1e4) / 100
const inside = (day: string, range: DayRange) => day >= range.from && day <= range.to
/** One decimal; null — there was nothing before to compare with. */
const changeOf = (now: number, before: number) => (before > 0 ? Math.round(((now - before) / before) * 1000) / 10 : null)
const shareOf = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 1000) / 10 : 0)
const words = (text: string | null | undefined) => (text ?? "").normalize("NFC").trim().replace(/\s+/g, " ")
const key = (text: string | null | undefined) => words(text).toLocaleLowerCase("az")

type Side = "bought" | "sold"
/** Which side the invoice belongs to and with which sign; null — in no figure. */
export function sideOf(invoice: Pick<AnalysisInvoice, "direction" | "kind">): { side: Side; sign: 1 | -1 } | null {
  const incoming = invoice.direction === "inbox"
  if (SUPPLY.has(invoice.kind)) return { side: incoming ? "bought" : "sold", sign: 1 }
  if (RETURNS.has(invoice.kind)) return { side: incoming ? "sold" : "bought", sign: -1 }
  return null
}

/** Whether an invoice can become a supplier's bill: the server refuses by it and the screen draws no button. */
export function billRefusalOf(invoice: { direction: string; kind: string | null; status: string }): "NOT_A_PURCHASE" | "INVOICE_DEAD" | null {
  if (DEAD_E_QAIME_STATUSES.includes(invoice.status)) return "INVOICE_DEAD"
  const place = sideOf(invoice)
  return place?.side === "bought" && place.sign === 1 && invoice.kind !== "exportNoteInvoice" ? null : "NOT_A_PURCHASE"
}

export const partyKey = (invoice: Pick<AnalysisInvoice, "counterpartyVoen" | "counterpartyName">) => invoice.counterpartyVoen || key(invoice.counterpartyName)

export function analyseEQaime(invoices: readonly AnalysisInvoice[], period: AnalysisPeriod, today: string): EQaimeAnalysis {
  const { range, previous } = analysisRanges(period, today)
  const alive = invoices.filter((invoice) => !DEAD_E_QAIME_STATUSES.includes(invoice.status)).sort((a, b) => a.day.localeCompare(b.day) || a.serialNumber.localeCompare(b.serialNumber))

  const firstMonth = shiftMonths(monthStart(today), -(MONTHS_SHOWN - 1)).slice(0, 7)
  const months = new Map(Array.from({ length: MONTHS_SHOWN }, (_, i) => [shiftMonths(`${firstMonth}-01`, i).slice(0, 7), { bought: 0, sold: 0 }]))
  const sums = { bought: { net: 0, vat: 0, count: 0, before: 0 }, sold: { net: 0, vat: 0, count: 0, before: 0 } }
  type Party = { voen: string | null; name: string; net: number; count: number; before: number }
  const parties = { bought: new Map<string, Party>(), sold: new Map<string, Party>() }
  type Product = { name: string; unit: string; net: number; quantity: number }
  const products = { bought: new Map<string, Product>(), sold: new Map<string, Product>() }
  let leftOut = 0

  for (const invoice of alive) {
    const now = inside(invoice.day, range)
    const place = sideOf(invoice)
    if (!place) {
      if (now) leftOut += 1
      continue
    }
    const { side, sign } = place
    const net = micros(invoice.net) * sign
    const month = months.get(invoice.day.slice(0, 7))
    if (month) month[side] += net
    const then = inside(invoice.day, previous)
    if (!now && !then) continue

    const at = partyKey(invoice)
    const party = parties[side].get(at) ?? { voen: invoice.counterpartyVoen, name: invoice.counterpartyName, net: 0, count: 0, before: 0 }
    parties[side].set(at, party)
    if (then) {
      sums[side].before += net
      party.before += net
      continue
    }
    party.name = invoice.counterpartyName
    party.net += net
    party.count += 1
    sums[side].net += net
    sums[side].vat += micros(invoice.vat) * sign
    sums[side].count += 1
    for (const line of invoice.items) {
      const name = words(line.name)
      if (!name) continue
      const id = `${key(name)}|${key(line.unit)}`
      const product = products[side].get(id) ?? { name, unit: words(line.unit), net: 0, quantity: 0 }
      product.net += micros(line.cost) * sign
      product.quantity += micros(line.quantity) * sign
      products[side].set(id, product)
    }
  }

  const figures = (side: Side): SideFigures => ({
    net: money(sums[side].net), vat: money(sums[side].vat), count: sums[side].count, before: money(sums[side].before), change: changeOf(sums[side].net, sums[side].before),
  })
  const partyList = (side: Side) => [...parties[side].values()].filter((party) => party.count > 0).sort((a, b) => b.net - a.net || a.name.localeCompare(b.name))
  const shown = (side: Side) => partyList(side).slice(0, LIST_LENGTH).map((party): PartyFigures => ({
    voen: party.voen, name: party.name, net: money(party.net), count: party.count, share: shareOf(party.net, sums[side].net), before: money(party.before), change: changeOf(party.net, party.before),
  }))
  const goods = (side: Side) => [...products[side].values()].filter((product) => product.net > 0).sort((a, b) => b.net - a.net || a.name.localeCompare(b.name)).slice(0, LIST_LENGTH)
    .map((product): ProductFigures => ({ name: product.name, unit: product.unit, net: money(product.net), quantity: Math.round(product.quantity / 1e3) / 1e3, share: shareOf(product.net, sums[side].net) }))

  return {
    range, previous,
    bought: figures("bought"), sold: figures("sold"),
    suppliers: shown("bought"), customers: shown("sold"),
    supplierCount: partyList("bought").length, customerCount: partyList("sold").length,
    boughtProducts: goods("bought"), soldProducts: goods("sold"),
    prices: priceChanges(alive, range),
    months: [...months].map(([month, sum]) => ({ month, bought: money(sum.bought), sold: money(sum.sold) })),
    leftOut,
  }
}

/** A line without a quantity has no price. */
function priceOf(line: AnalysisInvoice["items"][number]): { name: string; quantity: number; price: number } | null {
  const name = words(line.name)
  const quantity = Number(line.quantity ?? 0)
  const price = Number(line.cost ?? 0) / quantity
  return name && quantity > 0 && price > 0 && Number.isFinite(price) ? { name, quantity, price } : null
}
const goodsKey = (line: AnalysisInvoice["items"][number]) => `${key(line.name)}|${key(line.unit)}`
const changed = (before: number, now: number) => Math.round(((now - before) / before) * 1000) / 10

export interface PriceNews { product: string; unit: string; before: number; beforeDay: string; now: number; change: number }
/** What of this purchase costs otherwise than the last time from the same supplier; what moved most stands first. */
export function priceNews(invoice: Pick<AnalysisInvoice, "items" | "day" | "direction" | "kind">, earlier: readonly AnalysisInvoice[]): PriceNews[] {
  if (sideOf(invoice)?.side !== "bought" || sideOf(invoice)?.sign !== 1) return []
  const last = new Map<string, { price: number; day: string }>()
  const before = earlier.filter((one) => one.day < invoice.day && !DEAD_E_QAIME_STATUSES.includes(one.status) && sideOf(one)?.side === "bought" && sideOf(one)?.sign === 1)
  for (const one of [...before].sort((a, b) => a.day.localeCompare(b.day))) for (const line of one.items) { const price = priceOf(line)?.price; if (price) last.set(goodsKey(line), { price, day: one.day }) }
  const news = new Map<string, PriceNews>()
  for (const line of invoice.items) {
    const now = priceOf(line)
    const was = last.get(goodsKey(line))
    if (!now || !was) continue
    const change = changed(was.price, now.price)
    if (Math.abs(change) >= PRICE_STEP) news.set(goodsKey(line), { product: now.name, unit: words(line.unit), before: was.price, beforeDay: was.day, now: now.price, change })
  }
  return [...news.values()].sort((a, b) => Math.abs(b.change) - Math.abs(a.change))
}

/**
 * The same goods from the same supplier: the last price before the period (without one — the first price in it) against
 * the last price in the period.
 */
function priceChanges(alive: readonly AnalysisInvoice[], range: DayRange): PriceRise[] {
  interface Bought { day: string; price: number; quantity: number }
  const history = new Map<string, { product: string; unit: string; supplier: string; supplierVoen: string | null; rows: Bought[] }>()
  for (const invoice of alive) {
    if (invoice.day > range.to) continue
    const place = sideOf(invoice)
    if (!place || place.side !== "bought" || place.sign < 0) continue
    for (const line of invoice.items) {
      const bought = priceOf(line)
      if (!bought) continue
      const { name, quantity, price } = bought
      const id = `${partyKey(invoice)}|${goodsKey(line)}`
      const one = history.get(id) ?? { product: name, unit: words(line.unit), supplier: invoice.counterpartyName, supplierVoen: invoice.counterpartyVoen, rows: [] }
      one.rows.push({ day: invoice.day, price, quantity })
      history.set(id, one)
    }
  }
  const out: PriceRise[] = []
  for (const { rows, ...about } of history.values()) {
    const inPeriod = rows.filter((row) => row.day >= range.from)
    const base = rows.filter((row) => row.day < range.from).at(-1) ?? inPeriod[0]
    const last = inPeriod.at(-1)
    if (!last || !base || base === last) continue
    const change = changed(base.price, last.price)
    if (Math.abs(change) < PRICE_STEP) continue
    const extra = inPeriod.reduce((sum, row) => sum + (row.price - base.price) * row.quantity, 0)
    out.push({ ...about, before: base.price, beforeDay: base.day, now: last.price, nowDay: last.day, change, extra: Math.round(extra * 100) / 100 })
  }
  return out.sort((a, b) => b.extra - a.extra || b.change - a.change).slice(0, LIST_LENGTH)
}
