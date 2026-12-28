/**
 * A company that reconciles with its customers — invented names and sums — as the server of «Üzləşmə» answers for it: the
 * list, a card, a letter with the act, a reminder, a transfer written on an invoice, and the customer's own page. The
 * figures come from the very rules of the server (src/lib/invoices/reconcile/{rules,rows}.ts).
 */
import { inTurn, rowOfAct, type ActSeen } from "@/lib/invoices/reconcile/rows"
import { keyFromAddress, keyInAddress, monthEnds, periodOf, periodsOf, firstPeriod, readActAnswer, statementOf, type Move } from "@/lib/invoices/reconcile/rules"
import type { PublicAct } from "@/lib/invoices/reconcile/acts"
import type { ReconcileAnswer, ReconcileCard } from "@/lib/invoices/reconcile/store"

type Raw = [day: string, kind: "i" | "p" | "a", number: string, amount: number]
export interface FakeCustomer { key: string; currency: string; name: string; email: string | null; moves: Move[]; acts: Record<string, FakeAct> }
export type FakeAct = (ActSeen & { to: string; lines: Move[]; opening: number; file: string | null; reply: { text: string; at: string } | null; period: string; token: string })

const SELLER = { name: "«Nümunə Servis» MMC", voen: "1701234561", address: "Bakı, Nümunə küçəsi 12", phone: "+994 12 555 01 10", email: "hesab@numune.example", bank: "", account: "", bankCode: "", bankSwift: "", bankVoen: "", bankCorr: "", signer: "Aysel Nümunəzadə", signerTitle: "Direktor", logo: "", color: "#b8430f", terms: "", footer: "" }

export function reconcileCompany(today: string) {
  const year = today.slice(0, 4), last = String(Number(year) - 1)
  let ids = 0
  const customer = (id: string, name: string, email: string | null, raw: Raw[]): FakeCustomer => ({
    key: id, currency: "AZN", name, email, acts: {},
    moves: raw.map(([day, kind, number, amount]) => ({ id: `m-${++ids}`, day: day.length === 5 ? `${year}-${day}` : day, kind: kind === "i" ? "invoice" : kind === "p" ? "payment" : "advance", number: number || null, amount })),
  })
  const inv = (number: number) => `INV-${year}-${String(number).padStart(3, "0")}`
  const world = {
    books: false,
    customers: [
      customer("c:sahil", "«Sahil Kafe» MMC", "hesab@sahil.example", [[`${last}-12-15`, "i", `INV-${last}-120`, 354], ["01-12", "p", `INV-${last}-120`, 354], ["03-05", "i", inv(18), 1180], ["03-20", "p", inv(18), 1180], ["05-03", "i", inv(47), 590], ["06-01", "p", inv(47), 590], ["10-10", "i", inv(81), 1180], ["11-02", "p", inv(81), 590], ["12-15", "i", inv(109), 472]]),
      customer("c:plaza", "«Mərkəz Plaza» MMC", "maliyye@plaza.example", [["01-05", "i", inv(3), 1180], ["02-03", "p", inv(3), 1180], ["04-06", "i", inv(31), 1180], ["05-04", "p", inv(31), 1180], ["07-06", "i", inv(58), 1180], ["08-02", "p", inv(58), 1180], ["10-05", "i", inv(79), 1180]]),
      customer("c:nar", "Nar Mebel", "nar@mebel.example", [[`${last}-12-20`, "i", `INV-${last}-131`, 118], ["01-20", "p", `INV-${last}-131`, 118], ["05-11", "i", inv(40), 708], ["06-02", "p", inv(40), 708], ["09-14", "i", inv(72), 354], ["10-01", "p", inv(72), 354]]),
      customer("c:dalga", "«Dalğa Servis» MMC", "hesab@dalga.example", [["02-08", "i", inv(11), 590], ["03-01", "p", inv(11), 590], ["08-12", "i", inv(66), 826], ["09-03", "p", inv(66), 590], ["11-09", "i", inv(93), 590]]),
      customer("c:bereket", "«Bərəkət Market» MMC", "buxgalter@bereket.example", [[`${last}-12-10`, "i", `INV-${last}-118`, 590], ["02-02", "p", `INV-${last}-118`, 590], ["04-18", "i", inv(34), 1416], ["05-22", "p", inv(34), 1416], ["09-25", "i", inv(75), 944], ["10-30", "p", inv(75), 944], ["11-20", "i", inv(97), 1180], ["12-10", "i", inv(106), 944]]),
      customer("n:Günəş Kliniki", "Günəş Kliniki", null, [["07-15", "i", inv(61), 354], ["08-10", "p", inv(61), 354], ["11-28", "i", inv(101), 354]]),
    ],
    /** A transfer in the bank nobody has written on an invoice yet. */
    transfer: { lineId: "line-1", day: `${year}-11-14`, amount: 236, party: "«Dalğa Servis» MMC", purpose: "Xidmət haqqı", key: "c:dalga" } as { lineId: string; day: string; amount: number; party: string | null; purpose: string | null; key: string } | null,
    sent: [] as { method: string; path: string; body: unknown }[],
    refuse: null as string | null,
    noMail: [] as string[],
  }
  const of = (key: string) => world.customers.find((one) => one.key === key)
  const yesterday = (hours: number) => new Date(Date.parse(`${today}T09:00:00.000Z`) - hours * 3_600_000).toISOString()
  const statement = (one: FakeCustomer, id: string) => { const period = periodOf(id, today)!; return statementOf(one.moves, period.from, period.to) }
  function send(key: string, over: Partial<FakeAct> = {}, period = year) {
    const one = of(key)!, now = statement(one, period)
    one.acts[period] = { id: `act-${++ids}`, state: "sent", sentAt: yesterday(0), email: one.email, openedAt: null, remindedAt: null, answeredAt: null, answeredBy: null, answer: null, closing: now.closing, theirs: null, to: now.to, lines: now.lines, opening: now.opening, file: null, reply: null, period, token: `00000000-0000-4000-8000-${String(ids).padStart(12, "0")}`, ...over }
    return one.acts[period]
  }
  const every = () => world.customers.flatMap((one) => Object.values(one.acts).map((act) => ({ one, act })))
  send("c:sahil", { sentAt: yesterday(48), openedAt: yesterday(47), state: "agreed", answeredBy: "Rəna Quliyeva, direktor", answeredAt: yesterday(46) })
  send("c:plaza", { sentAt: yesterday(48), openedAt: yesterday(30), state: "agreed", answeredBy: "Elçin Məmmədov, mühasib", answeredAt: yesterday(28) })
  send("c:nar", { sentAt: yesterday(48), openedAt: yesterday(30), state: "agreed", answeredBy: "Nigar Həsənova, mühasib", answeredAt: yesterday(27) })
  send("c:dalga", { sentAt: yesterday(48), openedAt: yesterday(30), state: "differs", answeredBy: "Orxan Əliyev, mühasib", answeredAt: yesterday(26), answer: { kind: "payment", amount: 236, invoice: null }, theirs: 590, file: "odenis-14-noyabr.pdf" })
  send("c:bereket", { sentAt: yesterday(48), openedAt: yesterday(40) })

  const rowOf = (one: FakeCustomer, id: string) => rowOfAct(one, statement(one, id), one.acts[id] ?? null, today)
  function list(asked: string | null): ReconcileAnswer {
    const period = (asked && periodOf(asked, today)) || firstPeriod(today)
    const rows = world.customers.map((one) => rowOf(one, period.id)).filter((row) => row.closing !== 0 || row.act || statement(of(row.key)!, period.id).lines.length > 0).sort(inTurn)
    const counts = { differs: 0, waiting: 0, none: 0, agreed: 0 }
    for (const row of rows) counts[row.state] += 1
    const total = rows.reduce((sum, row) => sum + Math.max(0, row.closing), 0)
    return { books: world.books, period, periods: periodsOf(today), rows: world.books ? [] : rows, counts, debts: total > 0 ? [{ currency: "AZN", total }] : [], truncated: false }
  }
  function card(key: string, asked: string | null): ReconcileCard | null {
    const one = of(key), period = (asked && periodOf(asked, today)) || firstPeriod(today)
    if (!one) return null
    const row = rowOf(one, period.id), act = one.acts[period.id] ?? null
    const missing = row.state === "differs" && act?.answer?.kind === "payment"
    const found = missing && world.transfer?.key === key ? world.transfer : null
    return {
      ...row, companyId: key.startsWith("c:") ? key.slice(2) : null, language: "az", period, statement: statement(one, period.id), months: monthEnds(one.moves, period.to),
      sent: act && act.state !== "made" ? { closing: act.closing, url: `https://app.example.test/portal/act/${act.token}?lang=az` } : null, file: act?.file ?? null, reply: act?.reply ?? null,
      found: found && { lineId: found.lineId, day: found.day, amount: found.amount, party: found.party, purpose: found.purpose }, bankUntil: missing ? `${year}-12-27` : null, payOn: missing ? "inv-1" : null, seller: SELLER,
    }
  }
  /** What the customer's page shows of the act with this token. */
  function page(token: string): PublicAct | null {
    const found = every().find((row) => row.act.token === token)
    if (!found) return null
    const { one, act } = found
    return {
      seller: SELLER, customer: one.name, currency: one.currency, from: periodOf(act.period, today)!.from, to: act.to, opening: act.opening, closing: act.closing, lines: act.lines, state: act.state === "agreed" || act.state === "differs" ? act.state : "open",
      answeredBy: act.answeredBy, answeredAt: act.answeredAt, answer: act.answer && { ...act.answer, file: act.file }, reply: act.reply,
    }
  }

  /** What the server says to a request of these screens; null — the request is not theirs. */
  function answer(method: string, path: string, body: Record<string, unknown> | FormData | null): { status: number; body: unknown } | null {
    const url = new URL(path, "http://x"), at = url.pathname
    const ok = (data: unknown = null) => ({ status: 200, body: { success: true, data } })
    const no = (code: string, status = 409) => ({ status, body: { success: false, error: code, code } })
    const open = /^\/api\/v1\/public\/reconcile\/([^/]+)$/.exec(at)?.[1]
    if (open) {
      const act = every().find((row) => row.act.token === open)?.act
      if (!act) return no("NOT_FOUND", 404)
      if (method === "GET") return ok(page(open))
      const form = body as FormData, amount = form.get("amount")
      const said = { kind: form.get("kind"), name: form.get("name"), invoice: form.get("invoice"), amount: amount ? Number(amount) : undefined }
      world.sent.push({ method, path: at, body: { ...said, file: (form.get("file") as File | null)?.name ?? null } })
      if (world.refuse) return no(world.refuse, 400)
      const read = readActAnswer(said, act)
      if (typeof read === "string") return no(read, 400)
      Object.assign(act, read.kind === "yes" ? { state: "agreed" } : { state: "differs", answer: { kind: read.kind, amount: read.amount, invoice: read.invoice }, theirs: read.theirs, file: (form.get("file") as File | null)?.name ?? null }, { answeredBy: read.name, answeredAt: yesterday(0) })
      return ok()
    }
    if (!at.startsWith("/api/v1/invoices/reconcile")) return null
    const said = body as Record<string, unknown>
    if (method !== "GET") { world.sent.push({ method, path: at, body: said }); if (world.refuse) return no(world.refuse) }
    if (at === "/api/v1/invoices/reconcile") return ok(list(url.searchParams.get("period")))
    if (at.endsWith("/send")) {
      const targets = said.targets as { key: string; currency: string }[], failed = targets.filter((one) => world.noMail.includes(one.key)).map((one) => ({ ...one, code: "MAIL_FAILED" }))
      for (const one of targets) if (!world.noMail.includes(one.key)) send(one.key, {}, String(said.period))
      return targets.length === 1 && failed[0] ? no("MAIL_FAILED", 502) : ok({ sent: targets.length - failed.length, failed })
    }
    if (at.endsWith("/link")) return ok({ url: `https://app.example.test/portal/act/${send(String(said.key), { email: null }, String(said.period)).token}?lang=az` })
    if (at.endsWith("/remind")) {
      const acts = every().map(({ act }) => act).filter((act) => (said.ids as string[]).includes(act.id))
      for (const act of acts) act.remindedAt = yesterday(0)
      return ok({ sent: acts.length, failed: 0, code: null })
    }
    const [, id, what] = /\/acts\/([^/]+)(\/settle)?$/.exec(at) ?? []
    if (id) {
      const { one, act } = every().find((row) => row.act.id === id)!
      if (!what) { act.reply = { text: String(said.text), at: yesterday(0) }; return ok({ mailedTo: act.email, mailFailed: false }) }
      one.moves.push({ id: `m-${++ids}`, day: world.transfer!.day, kind: "payment", number: inv(66), amount: world.transfer!.amount })
      world.transfer = null
      return ok({ now: rowOf(one, year).ours, settled: rowOf(one, year).settled })
    }
    const key = decodeURIComponent(at.split("/").pop()!)
    const byAct = every().find(({ act }) => key === `act-${act.id}`)
    const drawn = card(byAct?.one.key ?? keyFromAddress(key) ?? "", byAct?.act.period ?? url.searchParams.get("period"))
    return drawn ? ok(drawn) : no("NOT_FOUND", 404)
  }
  return { world, answer, list, card, page, send, of, address: (key: string) => keyInAddress(key), year }
}
