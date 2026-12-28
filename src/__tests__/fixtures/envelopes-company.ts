/**
 * An invented company and its «Ayrılmış pul» for the checks of the screen: the answers of the server, kept in memory, so
 * that a press changes what the next answer says. The real routes are checked in envelopes-postgres.test.ts.
 */
import { isEnvelopeKind, nextDue } from "@/lib/finance/envelopes/plan"
import type { EnvelopeAsk, EnvelopeBoard, EnvelopeCard, EnvelopeMove, EnvelopeView, FreeMoney } from "@/lib/finance/envelopes/types"
import { addDays } from "@/lib/finance/forecast/weeks"
import { cents } from "@/lib/finance/open-items"

export interface EnvelopeWorld { today: string; envelopes: EnvelopeView[]; closed: EnvelopeBoard["closed"]; moves: EnvelopeMove[]; asks: EnvelopeAsk[]; cash: number | null; usd: boolean; perDay: number; hints: EnvelopeBoard["hints"]; refuse: { code: string; status: number; details?: object } | null }

export function envelopesCompany(today = new Date().toISOString().slice(0, 10)) {
  const on = (days: number) => addDays(today, days)
  const view = (over: Partial<EnvelopeView> & Pick<EnvelopeView, "id" | "name" | "kind" | "sum">): EnvelopeView => ({ currency: "AZN", goal: null, paid: 0, due: over.dueOn ?? null, dueOn: null, repeats: false, rules: [], ...over })
  const world: EnvelopeWorld = {
    today, cash: 48650, usd: false, perDay: 640, refuse: null, closed: [{ id: "f-old", name: "Yeni il korporativi", kind: "bonus", on: on(-40) }],
    envelopes: [
      view({ id: "f-tax", name: "Vergilər", kind: "tax", sum: 6200, goal: 7431, dueOn: on(23), repeats: true, rules: [{ id: "r-tax", share: 0.15, monthly: null, active: true }] }),
      view({ id: "f-pay", name: "Maaş", kind: "salary", sum: 9000, goal: 14500, dueOn: on(8), repeats: true, rules: [{ id: "r-pay", share: 0.2, monthly: null, active: true }] }),
      view({ id: "f-res", name: "Ehtiyat", kind: "reserve", sum: 5000, goal: 20000, rules: [{ id: "r-res", share: null, monthly: 1000, active: true }] }),
      view({ id: "f-prn", name: "Yeni printer", kind: "purchase", sum: 2600, goal: 2600, dueOn: on(60) }),
    ],
    moves: [
      { id: "m-1", envelopeId: "f-tax", on: on(0), amount: 354, how: { kind: "share", who: "«Sahil Kafe» MMC", sum: 2360, percent: 15, number: "INV-2026-00131" } },
      { id: "m-2", envelopeId: "f-pay", on: on(0), amount: 472, how: { kind: "share", who: "«Sahil Kafe» MMC", sum: 2360, percent: 20, number: "INV-2026-00131" } },
      { id: "m-3", envelopeId: "f-prn", on: on(-2), amount: 600, how: { kind: "hand", by: "Aynur Həsənova", mine: false } },
      { id: "m-4", envelopeId: "f-tax", on: on(-8), amount: -5120, how: { kind: "bank", who: "Dövlət Vergi Xidməti", category: "tax", on: on(-8) } },
      { id: "m-5", envelopeId: "f-pay", on: on(-23), amount: -1180, how: { kind: "paid", who: "«Rəngli Çap» MMC", what: "Mükafat kartları", href: "/finance/pay/bill-b1" } },
      { id: "m-6", envelopeId: "f-res", on: on(-27), amount: 1000, how: { kind: "month", month: today.slice(0, 7) } },
      { id: "m-7", envelopeId: "f-tax", on: on(-29), amount: -90, how: { kind: "lost" } },
    ],
    asks: [{ lineId: "l-1", envelopeId: "f-tax", envelope: "Vergilər", sum: 1840, take: 1840, currency: "AZN", on: on(-1), who: "Dövlət Vergi Xidməti", category: "tax", what: "ƏDV ödənişi" }],
    hints: { tax: { sum: 7431, month: on(-30).slice(0, 7), due: on(23) }, salary: { sum: 14500, day: Number(on(8).slice(8, 10)), due: on(8) } },
  }
  const setAside = (currency: string) => cents(world.envelopes.filter((one) => one.currency === currency).reduce((sum, one) => sum + one.sum, 0))
  const money = (currency: string): FreeMoney => {
    const cash = currency === "AZN" ? world.cash : 3000
    return { currency, cash, on: cash === null ? null : on(-1), unknown: 0, desk: currency === "AZN" && cash !== null, setAside: setAside(currency), free: cash === null ? null : cents(cash - setAside(currency)) }
  }
  const pace = { perDay: 0, monthly: 0 }
  const paceOf = () => ({ ...pace, perDay: world.perDay, monthly: cents(world.perDay * 30.4) })
  const board = (): EnvelopeBoard => ({ today, money: world.usd ? [money("AZN"), money("USD")] : [money("AZN")], envelopes: world.envelopes, pace: { AZN: paceOf(), USD: pace }, asks: world.asks, moves: world.moves, closed: world.closed, hints: world.hints })
  const card = (id: string): EnvelopeCard | null => {
    const gone = world.closed.find((one) => one.id === id)
    const envelope = world.envelopes.find((one) => one.id === id) ?? (gone ? view({ id, name: gone.name, kind: gone.kind, sum: 0, goal: 3000 }) : null)
    if (!envelope) return null
    const past = [0.35, 0.8, 0.12, 0.55, 0.9].map((part, index) => ({ on: on(-30 * (5 - index)).slice(0, 7), sum: cents(envelope.sum * part) }))
    return { today, envelope, open: !gone, money: money(envelope.currency), pace: paceOf(), asks: world.asks.filter((one) => one.envelopeId === id), moves: world.moves.filter((one) => one.envelopeId === id), thisMonth: envelope.rules.some((one) => one.active) ? { sum: 2870, count: 9 } : { sum: 0, count: 0 }, past, hints: world.hints }
  }
  let made = 0
  const refused = (code: string, status = 409, details: object = {}): [number, unknown] => [status, { error: code, code, details }]
  /** What the server would answer: the status and the body. */
  const answer = (method: string, path: string, body?: Record<string, unknown>): [number, unknown] => {
    const parts = path.replace(/^\/api\/finance\/envelopes\/?/, "").split("/").filter(Boolean).map(decodeURIComponent)
    if (method !== "GET" && world.refuse) return refused(world.refuse.code, world.refuse.status, world.refuse.details)
    if (parts[0] === "asks") {
      if (method === "GET") return [200, { data: world.asks }]
      const ask = world.asks.find((one) => one.lineId === parts[1])
      if (!ask) return refused("MOVED")
      world.asks = world.asks.filter((one) => one !== ask)
      if (body?.answer !== "take") return [200, { data: null }]
      return move(ask.envelopeId, -ask.take, { kind: "bank", who: ask.who, category: ask.category, on: ask.on })
    }
    if (parts.length === 0) {
      if (method === "GET") return [200, { data: board() }]
      const id = `f-new-${++made}`
      world.envelopes = [...world.envelopes, { ...written(body!), id, currency: String(body!.currency), sum: 0 }]
      return [201, { data: { id } }]
    }
    const [id, act] = parts
    const envelope = world.envelopes.find((one) => one.id === id)
    if (method === "GET") { const one = card(id); return one ? [200, { data: one }] : refused("NOT_FOUND", 404) }
    if (!envelope) return refused("NOT_FOUND", 404)
    if (method === "DELETE") { world.envelopes = world.envelopes.filter((one) => one !== envelope); world.closed = [{ id, name: envelope.name, kind: envelope.kind, on: today }, ...world.closed]; return [200, { data: { id } }] }
    if (method === "PUT") { world.envelopes = world.envelopes.map((one) => (one === envelope ? { ...one, ...written(body!) } : one)); return [200, { data: { id } }] }
    if (act === "rule") { world.envelopes = world.envelopes.map((one) => (one === envelope ? { ...one, rules: one.rules.map((rule) => (rule.id === body!.ruleId ? { ...rule, active: body!.active === true } : rule)) } : one)); return [200, { data: { id } }] }
    if (act === "move") return move(id, body!.direction === "in" ? Number(body!.amount) : -Number(body!.amount), { kind: "hand", by: null, mine: true })
    if (act === "undo") { const gone = world.moves.find((one) => one.id === body!.moveId); if (!gone) return refused("MOVED"); return move(id, -gone.amount, { kind: "hand", by: null, mine: true }) }
    return refused("NOT_FOUND", 404)
  }
  const move = (id: string, amount: number, how: EnvelopeMove["how"]): [number, unknown] => {
    const moveId = `m-new-${++made}`
    world.envelopes = world.envelopes.map((one) => (one.id === id ? { ...one, sum: cents(one.sum + amount) } : one))
    world.moves = [{ id: moveId, envelopeId: id, on: today, amount: cents(amount), how }, ...world.moves]
    return [200, { data: { moveId, envelopeId: id } }]
  }
  const written = (body: Record<string, unknown>): Omit<EnvelopeView, "id" | "currency" | "sum"> => ({
    name: String(body.name), kind: isEnvelopeKind(body.kind) ? body.kind : "other", goal: Number(body.goal), paid: 0, dueOn: (body.dueOn as string | null) ?? null, due: nextDue((body.dueOn as string | null) ?? null, body.repeats === true, today), repeats: body.repeats === true,
    rules: body.how === "hand" ? [] : [{ id: `r-new-${++made}`, share: body.how === "share" ? Number(body.percent) / 100 : null, monthly: body.how === "monthly" ? Number(body.monthly) : null, active: true }],
  })
  return { world, board, card, answer }
}
