/**
 * An invented printing house and its electronic invoices, answered as the routes of «E-qaimə» answer: the groups, the
 * sums, the prices and the checks are the real rules, only the database is a list. e-qaime-screens-ui.test.ts opens the
 * screens on it; e-qaime-postgres.test.ts holds the same routes against a database.
 */
import { analyseEQaime, periodDays, periodsOf, priceNews, readPeriod, type AnalysisInvoice } from "@/lib/finance/e-qaime-analysis"
import { INBOX_GROUPS, OUTBOX_GROUPS, byGroup, daysSince, eQaimeGroup, isLive, monthSides, similarBill, type MaybeBill } from "@/lib/finance/e-qaime-board"
import type { EQaimeBoard, EQaimeCard, EQaimeRow } from "@/lib/finance/e-qaime-board-store"
import { eQaimeRisks, stateOf } from "@/lib/finance/e-qaime-risks"
import type { StoredTaxCheck } from "@/lib/clm/counterparty-check-store"
import type { PayRow } from "@/lib/finance/pay/board"
import { AUTO_OFF, autoState, nextReading, ribbonOf, type AutoSettings } from "@/lib/finance/e-qaime-auto/rules"
import type { AutoView } from "@/lib/finance/e-qaime-auto/store"

export const TODAY = "2026-12-28"
const OWN = { voen: "1700987651", name: "Nümunə Reklam MMC" }
const PARTIES: Record<string, [name: string, voen: string | null]> = {
  paper: ["Poliqraf Kağız MMC", "1701200318"], print: ["Rəngli Çap MMC", "1701200426"], led: ["İşıq LED MMC", "1701200534"], net: ["Sürət Net MMC", "1701200642"],
  clean: ["Təmiz Ofis MMC", "1701200750"], rent: ["Bina İdarə MMC", "1701200868"], cloth: ["Nərgiz Tekstil MMC", "1701200976"], cafe: ["Sahil Kafe MMC", "1701100237"],
  school: ["Günəş Tədris Mərkəzi MMC", "1701100129"], market: ["Bərəkət Market MMC", "1701100021"],
}
type Line = [name: string, unit: string, quantity: number, price: number]
interface Invoice extends AnalysisInvoice { party: string; hidden: boolean; bill: PayRow | null; comment: string | null; receipt: { id: string; number: string } | null }

function invoice(id: string, direction: "inbox" | "outbox", party: string, day: string, status: string, lines: Line[], over: Partial<Invoice> = {}): Invoice {
  const net = lines.reduce((sum, [, , quantity, price]) => sum + quantity * price, 0)
  return {
    id, direction, party, day, status, kind: "defaultInvoice", serialNumber: `MT2612004${id.replace(/\D/g, "").padStart(5, "0")}`, counterpartyVoen: PARTIES[party][1], counterpartyName: PARTIES[party][0],
    net: net.toFixed(2), vat: (net * 0.18).toFixed(2), items: lines.map(([name, unit, quantity, price]) => ({ name, unit, quantity: String(quantity), cost: String(quantity * price) })),
    hidden: false, bill: null, comment: null, receipt: null, ...over,
  }
}
export function payment(over: Partial<PayRow> & { total: number }): PayRow {
  return {
    key: "bill-b1", kind: "bill", number: "MT1", title: "", party: { companyId: null, name: "", phone: null }, currency: "AZN", paid: 0, balance: over.total, dueDate: "2027-01-08", day: TODAY, source: "eqaime",
    group: "later", late: -11, bucket: 0, consent: { state: "none", by: null, at: null, reason: null }, own: false, payment: null, books: null, ...over,
  }
}
const check = (voen: string, at: string, over: object = {}): StoredTaxCheck => ({
  voen, checkedAt: `${at}T09:00:00Z`, questions: 0, checkedBy: null,
  facts: { voen, card: { active: true, vatPayer: true, director: "Əli Əliyev" }, risky: { listed: false, since: null }, changes: [], debt: { amount: 0, asOf: at }, ...over } as unknown as StoredTaxCheck["facts"],
})

export function printingHouse() {
  const invoices: Invoice[] = [
    invoice("i10733", "inbox", "paper", "2026-12-12", "onApproval", [["Ofset kağızı A3", "paçka", 100, 9.1], ["Karton 300 q", "vərəq", 2000, 0.445], ["Laminasiya plyonkası", "rulon", 4, 75]]),
    invoice("i10920", "inbox", "print", "2026-12-18", "onApproval", [["Vitrin çapı, 34 m²", "m²", 34, 25]]),
    invoice("i10815", "inbox", "led", "2026-12-28", "onApproval", [["LED panel 60×60", "ədəd", 24, 120], ["Quraşdırma", "xidmət", 1, 720]]),
    invoice("i10107", "inbox", "net", "2026-12-20", "approved", [["İnternet, dekabr", "ay", 1, 500], ["Yeni xəttin çəkilişi", "xidmət", 1, 500]]),
    invoice("i10350", "inbox", "clean", "2026-12-22", "approvedBySystem", [["Ofis təmizliyi, dekabr", "ay", 1, 300]]),
    invoice("i10041", "inbox", "rent", "2026-12-03", "approved", [["Ofis icarəsi, 180 m²", "ay", 1, 2000]], { bill: payment({ total: 2360, balance: 0, paid: 2360, group: "paid", payment: { at: "2026-12-05", confirmed: true } }) }),
    invoice("i10906", "inbox", "cloth", "2026-12-09", "approved", [["İş geyimi, dəst", "ədəd", 10, 74]], { bill: payment({ total: 873.2, key: "bill-b2" }) }),
    invoice("i10204", "inbox", "print", "2026-12-02", "canceled", [["Banner çapı", "m²", 20, 25]]),
    invoice("i10001", "inbox", "paper", "2026-11-14", "approved", [["Ofset kağızı A3", "paçka", 80, 8.2], ["Karton 300 q", "vərəq", 1000, 0.445], ["Laminasiya plyonkası", "rulon", 2, 80]], { hidden: true }),
    invoice("o10480", "outbox", "cafe", "2026-12-10", "rejected", [["Menyu dizaynı və çapı", "xidmət", 1, 700]]),
    invoice("o10003", "outbox", "school", "2026-12-21", "onApproval", [["Reklam yerləşdirilməsi, noyabr", "ay", 1, 1200]]),
    invoice("o10816", "outbox", "market", "2026-12-19", "approved", [["Bayram bannerləri", "ədəd", 24, 125]]),
  ]
  const bills: MaybeBill[] = [{ id: "by-hand", number: "A-1158", title: "İnternet və yeni xətt", day: "2026-12-20", vendorId: null, vendorName: "Sürət Net MMC", total: 1180 }]
  const checks = new Map([
    check("1701200318", "2026-12-20"), check("1701200426", TODAY, { debt: { amount: 1840, asOf: "2026-12-27" } }), check("1701200642", "2026-12-20"), check("1701200868", "2026-11-02"),
    check("1701200976", "2026-12-20", { changes: [{ field: "director", date: "2026-10-05" }] }), check("1701100021", "2026-12-21"),
  ].map((one) => [one.voen, one]))
  const state = { empty: false, companies: [OWN], invoices, sent: [] as [method: string, path: string, body: unknown][], refuse: null as null | { status: number; body: object }, auto: AUTO_OFF as AutoSettings, readings: [] as { day?: string; minute: number; fresh: number }[], came: [] as { id: string; minute: number }[] }

  const riskOf = (voen: string | null) => stateOf(checks.get(voen ?? "") ?? null).state
  const row = (one: Invoice): EQaimeRow => {
    const group = eQaimeGroup({ ...one, written: !!one.bill || one.hidden })
    const [net, vat] = [Number(one.net), Number(one.vat)]
    const party = { name: one.counterpartyName, voen: one.counterpartyVoen, companyId: null }
    const total = Math.round((net + vat) * 100) / 100
    const like = group === "pay" ? similarBill({ party, total, day: one.day }, bills) : null
    return {
      id: one.id, direction: one.direction as EQaimeRow["direction"], number: one.serialNumber, day: one.day, days: daysSince(one.day, TODAY), party, what: `${one.items[0].name}${one.items.length > 1 ? ` +${one.items.length - 1}` : ""}`,
      net, vat, total, status: one.status, kind: one.kind, group, pay: one.bill && { ...one.bill, number: one.bill.number === "MT1" ? one.serialNumber : one.bill.number }, similar: like && { id: like.id, number: like.number, title: like.title, day: like.day },
      hidden: one.hidden, receipt: one.receipt, received: false, risk: riskOf(one.counterpartyVoen),
    }
  }
  function board(query: URLSearchParams): EQaimeBoard {
    const direction = query.get("direction") === "outbox" ? "outbox" as const : "inbox" as const
    const [q, period] = [(query.get("q") ?? "").toLowerCase(), readPeriod(query.get("period"), TODAY)]
    const days = periodDays(period)
    const rows = (state.empty ? [] : state.invoices).map(row)
    const view = rows.filter((one) => (q ? `${one.party.name} ${one.party.voen} ${one.number}`.toLowerCase().includes(q) : (one.day >= days.from && one.day <= days.to) || (period === TODAY.slice(0, 7) && ["answer", "pay", "refused"].includes(one.group))))
    const waiting = rows.filter((one) => one.group === "answer")
    const limit = Number(query.get("limit") ?? 20)
    return {
      today: TODAY, direction, period: q ? null : period, periods: periodsOf(TODAY, [2025]),
      groups: (direction === "inbox" ? INBOX_GROUPS : OUTBOX_GROUPS).map((id) => { const all = byGroup(view.filter((one) => one.direction === direction), id); return { id, count: all.length, sum: all.reduce((sum, one) => sum + one.total, 0), rows: all.slice(0, limit) } }).filter((group) => group.count > 0),
      counts: { inbox: view.filter((one) => one.direction === "inbox" && isLive(one.group)).length, outbox: view.filter((one) => one.direction === "outbox" && isLive(one.group)).length },
      waiting: { count: waiting.length, sum: waiting.reduce((sum, one) => sum + one.total, 0), days: Math.max(0, ...waiting.map((one) => one.days)) },
      month: { id: TODAY.slice(0, 7), ...monthSides((state.empty ? [] : state.invoices).filter((one) => one.day.startsWith(TODAY.slice(0, 7)))) },
      risky: { count: 1, name: PARTIES.print[0] }, companies: state.companies,
      lastSync: state.empty ? null : { at: "2026-12-28T05:12:00Z", ownName: OWN.name, ownVoen: OWN.voen, by: "Aynur" }, capped: false,
    }
  }
  function card(id: string): EQaimeCard | null {
    const one = state.invoices.find((each) => each.id === id)
    if (!one) return null
    const [mine, theirs] = [[OWN.name, OWN.voen] as const, [one.counterpartyName, one.counterpartyVoen] as const]
    const [seller, buyer] = one.direction === "inbox" ? [theirs, mine] : [mine, theirs]
    const found = checks.get(one.counterpartyVoen ?? "") ?? null
    const shown = row(one)
    return {
      row: shown, comment: one.comment, check: found, old: found?.checkedAt.startsWith("2026-11") ?? false, prices: priceNews(one, state.invoices), goods: ["paper", "led"].includes(one.party), tied: !!shown.pay && shown.pay.number !== shown.number,
      sheet: {
        id, number: one.serialNumber, day: one.day, seller: seller[0], sellerVoen: seller[1], buyer: buyer[0], buyerVoen: buyer[1], net: shown.net, vat: shown.vat, total: shown.total, more: 0, pdf: true,
        lines: one.items.map((item) => ({ name: item.name ?? "", quantity: `${item.quantity} ${item.unit}`, price: Number(item.cost) / Number(item.quantity), amount: Number(item.cost) })),
      },
    }
  }
  const analysis = (query: URLSearchParams) => { const period = readPeriod(query.get("period"), TODAY); return { ...analyseEQaime(state.invoices, period, TODAY), period, capped: false } }
  const risks = () => ({ ...eQaimeRisks(state.invoices, state.companies, checks, new Date(`${TODAY}T09:00:00Z`)), capped: false })

  const AT = 11 * 60 + 47
  const autoView = (): AutoView => {
    const clock = { day: TODAY, minute: AT, weekday: 1 }
    const last = state.readings.at(-1)
    const spot = last ? { day: last.day ?? TODAY, minute: last.minute } : null
    return {
      settings: state.auto, state: autoState(state.auto, clock, spot), last: spot, next: nextReading(state.auto, clock, spot), today: TODAY, ribbon: ribbonOf(state.auto, clock, state.readings.filter((one) => !one.day)),
      fresh: state.came, people: [{ id: "u-1", name: "Aygün Nəcəfova", role: "manager" }, { id: "u-2", name: "Rauf Quliyev", role: "admin" }],
    }
  }

  /** What the route answers: [status, body]. */
  function answer(method: string, address: string, body?: Record<string, unknown>): [number, object] {
    const url = new URL(address, "http://localhost")
    const path = url.pathname.replace("/api/finance/e-qaime", "")
    if (path === "/auto") {
      if (method === "PUT") { state.sent.push([method, url.pathname, body]); if (state.refuse) return [state.refuse.status, state.refuse.body]; state.auto = body as unknown as AutoSettings }
      return [200, { data: autoView() }]
    }
    if (method === "GET") {
      const data = path === "" ? board(url.searchParams) : path === "/analysis" ? analysis(url.searchParams) : path === "/risks" ? risks() : card(path.slice(1))
      return data ? [200, { data }] : [404, { code: "NOT_FOUND" }]
    }
    state.sent.push([method, url.pathname, body])
    if (state.refuse) return [state.refuse.status, state.refuse.body]
    if (path === "/risks/check") { const voen = String(body?.voen); checks.set(voen, check(voen, TODAY)); return [200, { data: { asked: true } }] }
    const id = /\/(?:e-qaime\/|pay\/(?:eqaime-)?)?([io]\d+)/.exec(url.pathname)?.[1]
    const one = state.invoices.find((each) => each.id === id)
    if (!one) return [404, { code: "NOT_FOUND" }]
    const shown = row(one)
    if (path.endsWith("/bill/undo")) one.bill = null
    else if (path.endsWith("/bill")) {
      if (shown.similar && !body?.billId && !body?.evenIfSimilar) return [409, { code: "SIMILAR_BILL", details: { bills: [shown.similar] } }]
      one.bill = payment({ total: shown.total, balance: shown.total, key: body?.billId ? "bill-by-hand" : `bill-${one.id}`, number: body?.billId ? shown.similar!.number : "MT1", dueDate: (body?.dueDate as string | null | undefined) ?? null })
    } else one.hidden = body?.to === "hide"
    return [200, { success: true, data: { billId: "b1" } }]
  }
  return { state, answer, checks }
}
