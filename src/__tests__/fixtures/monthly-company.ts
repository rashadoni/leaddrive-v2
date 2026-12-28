/**
 * A company whose invoices write themselves — invented customers and sums — as the server of «Hər ay» answers for it: the
 * list, a card, a price from a month on, a month passed over, a stop, a new one. The days and sums come from the rules of
 * the finance job (src/lib/invoices/schedule.ts), so a screen test here presses what the job would make.
 */
import { calculateItemTotal } from "@/lib/invoice-calculations"
import type { MonthlyAnswer, MonthlyCard, MonthlyRow, MonthTile } from "@/lib/invoices/monthly"
import { addDays } from "@/lib/invoices/reminder-plan"
import { comingRuns, invoiceTerms, isoOf, itemsOn, priceMonths, pricesFor, raisedTotal, resumeDay, totalOf, type NextPrices } from "@/lib/invoices/schedule"
import { getPaymentTermsDays } from "@/lib/invoice-calculations"

interface Item { id: string; productId: string | null; name: string; description: string | null; quantity: number; unitPrice: number; discount: number; sortOrder: number }
export interface FakeRule {
  id: string; customer: string | null; companyId: string | null; companyEmail: string | null; title: string; titleTemplate: string | null; frequency: string; intervalCount: number; startDate: string; endDate: string | null; nextRunDate: string | null; lastRunDate: string | null
  totalGenerated: number; maxOccurrences: number | null; isActive: boolean; currency: string; includeVat: boolean; taxRate: number; voen: string | null; paymentTerms: string; notes: string | null; termsAndConditions: string | null; recipientEmail: string | null; autoSend: boolean; dayOfMonth: number | null
  skippedDays: string[]; nextPrices: NextPrices | null; items: Item[]
  /** Invoices it has made: the day, and whether it is paid. */
  made: { day: string; state: "paid" | "late" | "draft" | "wait" }[]
}

const SELLER = { name: "«Nümunə Servis» MMC", voen: "1701234561", address: "Bakı, Nümunə küçəsi 12", phone: "+994 12 555 01 10", email: "hesab@numune.example", bank: "Nümunə Bank ASC", account: "AZ00NMBK00000000001944000123", bankCode: "000000", bankSwift: "NMBKAZ22", bankVoen: "", bankCorr: "", signer: "Aysel Nümunə", signerTitle: "Direktor", logo: "", color: "#c8450c", terms: "", footer: "" }
const at = (day: string) => new Date(`${day}T00:00:00.000Z`)

export function monthlyCompany(today: string) {
  const [year, month] = today.split("-").map(Number)
  /** A day of the month so many months away. */
  const on = (shift: number, day: number) => isoOf(new Date(Date.UTC(year, month - 1 + shift, day)))
  let ids = 0
  const rule = (id: string, customer: string, title: string, net: number, day: number, over: Partial<FakeRule> = {}): FakeRule => {
    const first = day > Number(today.slice(8)) ? 0 : 1
    return {
      id, customer, companyId: `c-${id}`, companyEmail: `hesab@${id}.example`, title, titleTemplate: `${title} — {month} {year}`, frequency: "monthly", intervalCount: 1, startDate: on(-12 + first, day), endDate: null, nextRunDate: on(first, day), lastRunDate: on(first - 1, day),
      totalGenerated: 12, maxOccurrences: null, isActive: true, currency: "AZN", includeVat: true, taxRate: 0.18, voen: null, paymentTerms: "net15", notes: null, termsAndConditions: null, recipientEmail: `hesab@${id}.example`, autoSend: true, dayOfMonth: day, skippedDays: [], nextPrices: null,
      items: [{ id: `i-${id}`, productId: null, name: title, description: null, quantity: 1, unitPrice: net, discount: 0, sortOrder: 0 }],
      made: Array.from({ length: 12 }, (_, index) => ({ day: on(first - 12 + index, day), state: "paid" as const })), ...over,
    }
  }
  const world = {
    rules: [
      rule("sahil", "«Sahil Kafe» MMC", "Avadanlığa aylıq xidmət", 200, 1),
      rule("plaza", "«Mərkəz Plaza» MMC", "Bina sistemlərinə nəzarət", 1000, 1, { autoSend: false }),
      rule("nar", "Nar Mebel", "Saytın saxlanması", 300, 5),
      rule("dalga", "«Dalğa Servis» MMC", "Proqram abunəsi", 100, 15, { items: [{ id: "i-dalga", productId: null, name: "Proqram abunəsi", description: null, quantity: 5, unitPrice: 100, discount: 0, sortOrder: 0 }] }),
      rule("lale", "Lalə Çiçək Evi", "Saytın saxlanması", 100, 5, { isActive: false }),
    ] as FakeRule[],
    /** «Bərəkət Market»: a contract with a monthly part, billed on the 25th. */
    contracts: [{ id: "bereket", customer: "«Bərəkət Market» MMC", number: "2026-014", title: "Dəstək", amount: 472, day: 25, end: on(12, 28) }],
    sent: [] as { method: string; path: string; body: unknown }[],
    refuse: null as string | null,
    raised: null as { changed: number; told: number; noEmail: number; failed: number; nowhere: boolean } | null,
  }
  world.rules[1].made[11].state = "late"
  const lale = world.rules[4]
  lale.made = lale.made.slice(0, 9); lale.nextRunDate = isoOf(at(on(-2, 5)))

  const amountOn = (one: FakeRule, day: string) => totalOf(itemsOn(one.items, one.nextPrices, day), one.taxRate, one.includeVat)
  const runsOf = (one: FakeRule, take = 4) => comingRuns({ ...one, startDate: at(one.startDate), endDate: one.endDate ? at(one.endDate) : null, nextRunDate: one.nextRunDate ? at(one.nextRunDate) : null }, take).map(isoOf)
  const lateDays = (day: string) => Math.round((at(today).getTime() - at(addDays(day, 15)).getTime()) / 86_400_000)

  function rowOf(one: FakeRule): MonthlyRow {
    const runs = runsOf(one)
    const last = one.made.at(-1)
    const state = one.isActive && runs[0] ? "runs" : !one.isActive && one.nextRunDate ? "stopped" : "over"
    return {
      kind: "schedule", id: one.id, customer: one.customer, what: one.title, contract: null, currency: one.currency, amount: amountOn(one, runs[0] ?? today), frequency: one.frequency, intervalCount: one.intervalCount, state, next: runs[0] ?? null, sends: one.autoSend,
      change: one.nextPrices ? { from: one.nextPrices.from, amount: amountOn(one, one.nextPrices.from), toldAt: one.nextPrices.told?.at ?? null } : null,
      skipped: one.skippedDays.find((day) => day >= today && (!runs[0] || day < runs[0])) ?? null, email: one.recipientEmail || one.companyEmail, days: runs.filter((day) => day.startsWith(monthOf())),
      last: last ? { id: `inv-${one.id}-${last.day}`, number: `INV-${last.day.slice(0, 4)}-${last.day.slice(5, 7)}${one.id.length}`, day: last.day, group: last.state, late: last.state === "late" ? Math.max(1, lateDays(last.day)) : 0 } : null,
    }
  }
  const contractRow = (one: (typeof world.contracts)[number]): MonthlyRow => {
    const next = on(one.day > Number(today.slice(8)) ? 0 : 1, one.day)
    return { kind: "contract", id: one.id, customer: one.customer, what: one.title, contract: one.number, currency: "AZN", amount: one.amount, frequency: "monthly", intervalCount: 1, state: "runs", next, sends: false, change: null, skipped: null, last: { id: `inv-${one.id}`, number: "INV-2026-00140", day: on(-1, one.day), group: "paid", late: 0 }, email: null, days: next.startsWith(monthOf()) ? [next] : [] }
  }
  const monthOf = () => (world.rules.flatMap((one) => runsOf(one, 1)).sort()[0] ?? today).slice(0, 7)

  function list(): MonthlyAnswer {
    const rows = [...world.rules.map(rowOf), ...world.contracts.map(contractRow)].sort((a, b) => Number(a.state !== "runs") - Number(b.state !== "runs") || (a.next ?? "").localeCompare(b.next ?? ""))
    const sums = new Map<string, MonthlyAnswer["sums"][number]>()
    for (const row of rows) for (const day of row.days) {
      const sum = sums.get(row.currency) ?? { currency: row.currency, total: 0, count: 0, made: 0, days: [] }
      const own = sum.days.find((one) => one.day === day) ?? sum.days[sum.days.push({ day, amount: 0, count: 0, made: 0 }) - 1]
      own.amount += row.amount; own.count += 1; sum.total += row.amount; sum.count += 1
      sums.set(row.currency, sum)
    }
    const nearest = rows.find((row) => row.kind === "schedule" && row.next)?.next ?? today
    return { month: monthOf(), today, rows, sums: [...sums.values()].sort((a, b) => Number(b.currency === "AZN") - Number(a.currency === "AZN")), priceMonths: [0, 1, 2].map((shift) => isoOf(new Date(Date.UTC(Number(nearest.slice(0, 4)), Number(nearest.slice(5, 7)) - 1 + shift, 1)))), letter: { company: SELLER.name, language: "az" } }
  }

  function card(key: string): MonthlyCard | null {
    if (key.startsWith("c-")) {
      const one = world.contracts.find((row) => `c-${row.id}` === key)
      if (!one) return null
      const row = contractRow(one)
      const tiles: MonthTile[] = [...Array.from({ length: 6 }, (_, index) => ({ day: on(index - 6, one.day), state: "paid" as const, amount: one.amount, late: 0, invoice: { id: `inv-c${index}`, number: `INV-2026-001${index}`, dueDate: on(index - 6, one.day), paidAt: on(index - 6, one.day) } })), ...[0, 1, 2].map((shift) => ({ day: on(Number(row.next!.slice(5, 7)) - month + (Number(row.next!.slice(0, 4)) - year) * 12 + shift, one.day), state: "coming" as const, amount: one.amount, late: 0, invoice: null }))]
      return { ...row, title: one.title, tiles, received: { count: 6, amount: one.amount * 6, paid: 6, late: 0 }, dueDays: 15, endDate: one.end, maxOccurrences: null, totalGenerated: 6, companyEmail: null, recipientEmail: null, priceMonths: [], canSkip: false, seller: SELLER, sheet: { language: "az", day: row.next!, dueDate: addDays(row.next!, 15), lines: [{ name: "Dəstək", description: null, quantity: 1, unitPrice: 400, discount: 0, total: 400 }], subtotal: 400, discount: 0, vat: 18, tax: 72, total: 472, notes: null, terms: null } }
    }
    const one = world.rules.find((row) => row.id === key)
    if (!one) return null
    const row = rowOf(one)
    const runs = runsOf(one)
    const known = new Set([...one.made.map((made) => made.day.slice(0, 7)), ...runs.map((day) => day.slice(0, 7))])
    const stood: MonthTile[] = one.isActive || !one.made.length ? [] : [-2, -1, 0].map((shift) => on(shift, one.dayOfMonth ?? 1)).filter((day) => day < today && !known.has(day.slice(0, 7))).map((day) => ({ day, state: "none", amount: 0, late: 0, invoice: null }))
    const tiles: MonthTile[] = [
      ...one.made.map((made): MonthTile => ({ day: made.day, state: made.state, amount: amountOn(one, "2000-01-01"), late: made.state === "late" ? Math.max(1, lateDays(made.day)) : 0, invoice: { id: `inv-${one.id}-${made.day}`, number: `INV-${made.day.slice(0, 4)}-${made.day.slice(5, 7)}${one.id.length}`, dueDate: addDays(made.day, 15), paidAt: made.state === "paid" ? addDays(made.day, 8) : null } })), ...stood,
      ...one.skippedDays.filter((day) => day >= today).map((day): MonthTile => ({ day, state: "passes", amount: 0, late: 0, invoice: null })), ...runs.slice(0, 3).map((day): MonthTile => ({ day, state: "coming", amount: amountOn(one, day), late: 0, invoice: null })),
    ].sort((a, b) => a.day.localeCompare(b.day))
    const past = tiles.filter((tile) => tile.day < today).slice(-12)
    const day = row.next ?? today
    const items = itemsOn(one.items, one.nextPrices, day)
    const dueDays = getPaymentTermsDays(invoiceTerms(one.paymentTerms).paymentTerms, invoiceTerms(one.paymentTerms).paymentTermsDays)
    const total = totalOf(items, one.taxRate, one.includeVat)
    const net = totalOf(items, 0, false)
    const paid = one.made.filter((made) => made.state === "paid").length
    return {
      ...row, title: one.title, tiles: [...past, ...tiles.filter((tile) => tile.day >= today).slice(0, 3)], received: { count: one.made.length, amount: paid * amountOn(one, "2000-01-01"), paid, late: one.made.filter((made) => made.state === "late").length }, dueDays, endDate: one.endDate, maxOccurrences: one.maxOccurrences,
      totalGenerated: one.totalGenerated, companyEmail: one.companyEmail, recipientEmail: one.recipientEmail, priceMonths: priceMonths(runs.slice(0, 3).map(at)), canSkip: row.state === "runs" && runs.length > 1, seller: SELLER,
      sheet: { language: "az", day, dueDate: addDays(day, dueDays), lines: items.map((item) => ({ ...item, total: calculateItemTotal(item) })), subtotal: net, discount: 0, vat: one.includeVat ? 18 : null, tax: Math.round((total - net) * 100) / 100, total, notes: one.notes, terms: one.termsAndConditions },
    }
  }

  /** What the server says to a request of these screens; null — the request is not theirs. */
  function answer(method: string, path: string, body: Record<string, unknown> | null): { status: number; body: unknown } | null {
    const url = new URL(path, "http://x").pathname
    const ok = (data: unknown = null) => ({ status: 200, body: { success: true, data } })
    const mine = /^\/api\/v1\/(invoices\/monthly|recurring-invoices)/.test(url)
    if (!mine) return null
    if (method !== "GET") { world.sent.push({ method, path: url, body }); if (world.refuse) return { status: 409, body: { error: world.refuse, code: world.refuse } } }
    if (url === "/api/v1/invoices/monthly") return ok(list())
    const key = /^\/api\/v1\/invoices\/monthly\/([^/]+)$/.exec(url)?.[1]
    if (key) { const drawn = card(decodeURIComponent(key)); return drawn ? ok(drawn) : { status: 404, body: { error: "Not found", code: "NOT_FOUND" } } }
    if (url === "/api/v1/recurring-invoices/generate") return ok({ generated: 1 })
    if (url === "/api/v1/recurring-invoices/prices") {
      const { ids, percent, from, tell } = body as { ids: string[]; percent: number; from: string; tell: boolean }
      const told = { changed: ids.length, told: 0, noEmail: 0, failed: 0, nowhere: false }
      for (const one of world.rules.filter((row) => ids.includes(row.id))) {
        one.nextPrices = { from, prices: pricesFor(one.items, raisedTotal(amountOn(one, "2000-01-01"), percent), one.taxRate, one.includeVat)!.prices }
        if (tell) { if (one.recipientEmail || one.companyEmail) { told.told += 1; one.nextPrices.told = { at: `${today}T09:00:00.000Z`, to: "x" } } else told.noEmail += 1 }
      }
      return ok(world.raised ?? told)
    }
    if (url === "/api/v1/recurring-invoices" && method === "POST") {
      const id = `new-${++ids}`
      const start = String(body!.startDate)
      world.rules.push({ ...rule(id, "Günəş Kliniki", String(body!.title), 0, Number(start.slice(8))), ...(body as unknown as Partial<FakeRule>), customer: "Günəş Kliniki", startDate: start, nextRunDate: start, lastRunDate: null, totalGenerated: 0, made: [], items: (body!.items as Item[]).map((item, index) => ({ ...item, id: `i-${id}-${index}` })) })
      return { status: 201, body: { success: true, data: { id, nextRunDate: `${start}T00:00:00.000Z` } } }
    }
    const [, id, rest] = /^\/api\/v1\/recurring-invoices\/([^/]+)(\/next)?$/.exec(url) ?? []
    const one = world.rules.find((row) => row.id === id)
    if (!one) return { status: 404, body: { error: "Not found", code: "NOT_FOUND" } }
    const schedule = () => ({ ...one, startDate: at(one.startDate), endDate: one.endDate ? at(one.endDate) : null })
    if (rest) {
      const act = body as { act: string; day?: string; total?: number; from?: string }
      if (act.act === "price-off") one.nextPrices = null
      if (act.act === "price") one.nextPrices = { from: act.from!, prices: pricesFor(one.items, act.total!, one.taxRate, one.includeVat)!.prices }
      if (act.act === "skip") { one.skippedDays = [...one.skippedDays, act.day!]; one.nextRunDate = isoOf(resumeDay(schedule(), at(act.day!))!) }
      if (act.act === "unskip") { one.skippedDays = one.skippedDays.filter((day) => day !== act.day); one.nextRunDate = act.day! }
      return ok()
    }
    if (method === "DELETE") { world.rules = world.rules.filter((row) => row !== one); return ok() }
    if (method === "PUT") {
      const { items, ...plain } = body as Partial<FakeRule>
      Object.assign(one, plain)
      if (items) { one.items = items.map((item, index) => ({ ...item, id: `i-${one.id}-${index}` })); one.nextPrices = null }
      if (plain.isActive === true) one.nextRunDate = isoOf(resumeDay(schedule(), at(today)) ?? at(today))
    }
    return ok({ ...one, startDate: `${one.startDate}T00:00:00.000Z`, endDate: one.endDate && `${one.endDate}T00:00:00.000Z`, nextRunDate: one.nextRunDate && `${one.nextRunDate}T00:00:00.000Z`, lastRunDate: one.lastRunDate && `${one.lastRunDate}T06:00:00.000Z`, invoices: one.made.map((made) => ({ recurringRunAt: `${made.day}T00:00:00.000Z` })) })
  }
  return { world, answer, list, card, on }
}
