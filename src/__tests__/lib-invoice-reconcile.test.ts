/**
 * The rules of «Üzləşmə» (owner 2026-12-28, docs/mockups/customer-reconciliation): the balance an act begins and ends with,
 * the periods, how an act stands after an answer and after new money, what a customer's answer comes to — and the words and
 * the file they are said with.
 */
import { readFileSync } from "node:fs"
import path from "node:path"
import { describe, expect, it } from "vitest"
import { inTurn, rowOfAct, type ActSeen } from "@/lib/invoices/reconcile/rows"
import { balanceOn, firstPeriod, keyFromAddress, keyInAddress, mayRemind, monthEnds, outgrown, periodOf, periodsOf, readActAnswer, running, standingOf, statementOf, type Move } from "@/lib/invoices/reconcile/rules"
import { actLetter, actPeriod, actReplyLetter, actResult, answerWords, moveName } from "@/lib/invoices/reconcile/words"

const move = (day: string, kind: Move["kind"], amount: number, number: string | null = null): Move => ({ id: `${day}-${kind}-${amount}`, day, kind, number, amount })
const MOVES = [move("2025-12-15", "invoice", 354, "A-1"), move("2026-01-12", "payment", 354, "A-1"), move("2026-03-05", "invoice", 1180.1, "A-2"), move("2026-03-05", "payment", 1180.1, "A-2"), move("2026-10-10", "invoice", 0.2, "A-3"), move("2026-11-02", "advance", 100)]
const plain = (text: string) => text.replace(/\u00a0/g, " ")

describe("the act of a period", () => {
  it("begins with what was owed before it and ends with what is owed after its last line", () => {
    const act = statementOf(MOVES, "2026-01-01", "2026-12-28")
    expect(act).toMatchObject({ opening: 354, charged: 1180.3, paid: 1634.1, closing: -99.8 })
    // The invoice of a day stands before its payment.
    expect(act.lines.map((line) => line.kind)).toEqual(["payment", "invoice", "payment", "invoice", "advance"])
    expect(running(act)).toEqual([0, 1180.1, 0, 0.2, -99.8])
  })

  it("carries a quarter on from the one before it, so that the acts of a year join", () => {
    const third = statementOf(MOVES, "2026-07-01", "2026-09-30"), fourth = statementOf(MOVES, "2026-10-01", "2026-12-28")
    expect(third.lines).toEqual([])
    expect(third.closing).toBe(third.opening)
    expect(fourth.opening).toBe(third.closing)
  })

  it("draws the end of every month that has begun, the running one as of today", () => {
    expect(monthEnds(MOVES, "2026-11-01")).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 0, 0.2, 0.2, null])
    expect(balanceOn(MOVES, "2026-11-02")).toBe(-99.8)
  })

  it("ends a running period today and an old one on its last day; the future is no period", () => {
    expect(periodOf("2026", "2026-12-28")).toMatchObject({ from: "2026-01-01", to: "2026-12-28" })
    expect(periodOf("2026-3", "2026-12-28")).toMatchObject({ from: "2026-07-01", to: "2026-09-30" })
    for (const none of ["2027", "2026-5", "2026-Q4", "", "2020"]) expect(periodOf(none, "2026-12-28")).toBeNull()
    expect(periodsOf("2026-12-28").map((one) => one.id)).toEqual(["2026", "2026-4", "2026-3", "2025"])
    expect(periodsOf("2027-02-03").map((one) => one.id)).toEqual(["2027", "2027-1", "2026-4", "2026"])
    // In the first months everybody reconciles the year that has ended.
    expect(firstPeriod("2027-02-03").id).toBe("2026")
    expect(firstPeriod("2027-04-01").id).toBe("2027")
  })
})

describe("how an act stands", () => {
  const act = { state: "differs", closing: 826, theirs: 590 }
  it("does not match until our own balance has become what the customer said", () => {
    expect(standingOf(act, 826)).toEqual({ state: "differs", settled: false, stale: false, difference: 236 })
    expect(standingOf(act, 590)).toEqual({ state: "agreed", settled: true, stale: true, difference: 0 })
    expect(standingOf(act, 700)).toMatchObject({ state: "differs", stale: true, difference: 110 })
  })

  it("says that the figures have changed since an answer or since it was sent", () => {
    expect(standingOf({ state: "agreed", closing: 826, theirs: null }, 826)).toMatchObject({ state: "agreed", stale: false })
    expect(standingOf({ state: "agreed", closing: 826, theirs: null }, 700)).toMatchObject({ state: "agreed", stale: true })
    expect(standingOf({ state: "sent", closing: 826, theirs: null }, 700)).toMatchObject({ state: "waiting", stale: true })
  })

  it("is not sent while its letter has not left, or when the period went on without it", () => {
    for (const state of ["made", "failed"]) expect(standingOf({ state, closing: 1, theirs: null }, 1).state).toBe("none")
    const year = statementOf(MOVES, "2026-01-01", "2026-12-31")
    expect(outgrown("2026-10-31", year, "2027-01-15")).toBe(true)
    // While the year runs an act of October is an act of October.
    expect(outgrown("2026-10-31", year, "2026-12-31")).toBe(false)
    expect(standingOf({ state: "agreed", closing: 1, theirs: null }, 1, true).state).toBe("none")
    expect(standingOf(act, 826, true).state).toBe("differs")
  })

  it("reminds once a day, and only who has a letter and has not answered", () => {
    const now = new Date("2026-12-28T10:00:00Z"), sent = { state: "sent", email: "a@b.example", sentAt: "2026-12-27T10:00:00Z", remindedAt: null }
    expect(mayRemind(sent, now)).toBe(true)
    expect(mayRemind({ ...sent, remindedAt: "2026-12-28T09:00:00Z" }, now)).toBe(false)
    expect(mayRemind({ ...sent, sentAt: "2026-12-28T09:00:00Z" }, now)).toBe(false)
    expect(mayRemind({ ...sent, email: null }, now)).toBe(false)
    expect(mayRemind({ ...sent, state: "agreed" }, now)).toBe(false)
  })

  it("weighs the answer against the last day of the act, not against today", () => {
    const seen: ActSeen & { to: string } = { id: "a", state: "agreed", sentAt: null, email: null, openedAt: null, remindedAt: null, answeredAt: null, answeredBy: "x", answer: null, closing: 0.2, theirs: null, to: "2026-10-31" }
    const row = rowOfAct({ key: "c:1", currency: "AZN", name: "Nar", email: null, moves: MOVES }, statementOf(MOVES, "2026-01-01", "2026-12-28"), seen, "2026-12-28")
    // An advance came in November: they still agreed with October.
    expect(row).toMatchObject({ state: "agreed", stale: false, ours: 0.2, closing: -99.8 })
    const other = rowOfAct({ key: "c:2", currency: "AZN", name: "Bağ", email: null, moves: MOVES }, statementOf(MOVES, "2026-01-01", "2026-12-28"), null, "2026-12-28")
    expect([row, other].sort(inTurn).map((one) => one.customer)).toEqual(["Bağ", "Nar"])
  })
})

describe("the customer's answer", () => {
  const act = { closing: 826, lines: MOVES }, name = " Orxan  Əliyev, mühasib "
  it("comes to what the customer owes by their own books", () => {
    expect(readActAnswer({ kind: "yes", name }, act)).toEqual({ kind: "yes", name: "Orxan Əliyev, mühasib" })
    expect(readActAnswer({ kind: "payment", name, amount: 236 }, act)).toMatchObject({ theirs: 590, amount: 236 })
    expect(readActAnswer({ kind: "invoice", name, invoice: "2025-12-15-invoice-354" }, act)).toMatchObject({ theirs: 472, invoice: "A-1", amount: 354 })
    expect(readActAnswer({ kind: "balance", name, amount: 0 }, act)).toMatchObject({ theirs: 0 })
    // Where the company owes the customer, their balance is what is owed to them.
    expect(readActAnswer({ kind: "balance", name, amount: 50 }, { closing: -99.8, lines: [] })).toMatchObject({ theirs: -50 })
  })

  it("is refused without a name, a sum or an invoice of this act, and when nothing is different", () => {
    expect(readActAnswer({ kind: "maybe", name }, act)).toBe("KIND")
    expect(readActAnswer({ kind: "yes", name: " " }, act)).toBe("NAME")
    for (const amount of [undefined, Number.NaN, -1, 0, 1e12]) expect(readActAnswer({ kind: "payment", name, amount }, act)).toBe("SUM")
    expect(readActAnswer({ kind: "invoice", name, invoice: "2026-01-12-payment-354" }, act)).toBe("INVOICE")
    expect(readActAnswer({ kind: "balance", name, amount: 826 }, act)).toBe("SAME")
  })
})

describe("the words of the act", () => {
  const sides = { company: "«Nümunə Servis» MMC", customer: "«Dalğa Servis» MMC" }
  it("puts the names after a colon and never owes a case to them", () => {
    const owes = actResult({ to: "2026-12-31", closing: 826 }, sides, "AZN", "az")
    expect([plain(owes.text), owes.debtor]).toEqual(["31 dekabr 2026: borc 826,00 ₼.", "Borclu tərəf: «Dalğa Servis» MMC"])
    // The file says the code of the currency: its letters have no «₼», and the sum would stand without one.
    expect(plain(actResult({ to: "2026-12-31", closing: 826 }, sides, "AZN", "az", true).text)).toBe("31 dekabr 2026: borc 826,00 AZN.")
    expect(actResult({ to: "2026-12-31", closing: -5 }, sides, "AZN", "ru").debtor).toBe("Должник: «Nümunə Servis» MMC")
    expect(actResult({ to: "2026-12-31", closing: 0 }, sides, "AZN", "en")).toEqual({ text: "31 December 2026: neither side owes the other.", debtor: null })
    expect(actPeriod({ from: "2026-01-01", to: "2026-12-28" }, "az")).toBe("1 yanvar – 28 dekabr 2026")
    expect(moveName({ kind: "payment", number: "A-2" }, "az")).toBe("Ödəniş, A-2")
  })

  it("writes the letter in the customer's language with the way to the answer, and says a reminder is one", () => {
    const facts = { company: "Nümunə & Co", closing: 826, to: "2026-12-31", currency: "AZN", url: "https://app.example.test/portal/act/t?lang=ru" }
    const letter = actLetter("act", facts, "ru", { color: "orange" })
    expect(letter.subject).toBe("Акт сверки — Nümunə & Co")
    expect(plain(letter.text)).toContain("на 31 декабря 2026 ваш долг: 826,00 ₼")
    expect(letter.html).toContain('href="https://app.example.test/portal/act/t?lang=ru"')
    expect(letter.html).toContain("Открыть акт и ответить")
    expect(actLetter("reminder", { ...facts, closing: -10 }, "az", { color: null }).text).toContain("hələ cavab almamışıq")
    expect(plain(actLetter("act", { ...facts, closing: -10 }, "az", { color: null }).text)).toContain("sizə borcumuz: 10,00 ₼")
    const reply = actReplyLetter({ company: "Nümunə", text: "Tapdıq <b>", said: answerWords({ kind: "payment", amount: 236, invoice: null }, "AZN", "az"), url: facts.url }, "az", { color: null })
    expect(plain(reply.html)).toContain("Sizin cavabınız: ödənişimiz görünmür, 236,00 ₼")
    expect(reply.html).toContain("Tapdıq &lt;b&gt;")
  })

  it("keeps a customer's name of any letters in an address, and takes nothing that is not one", () => {
    for (const key of ["c:cmabc-1", "p:contact_9", "n:«Günəş» Kliniki / Bakı?"]) {
      expect(keyInAddress(key)).toMatch(/^[cpn]-[\w-]+$/)
      expect(keyFromAddress(keyInAddress(key))).toBe(key)
    }
    for (const bad of ["", "x-1", "c-", "c-a b", "act-1", "n-%%%"]) expect(keyFromAddress(bad)).toBeNull()
  })
})

describe("the file of the act", () => {
  it("holds a long year on numbered pages, and the result never stands alone on one", async () => {
    const { generateActPdf, actPdfFilename } = await import("@/lib/invoices/reconcile/act-pdf")
    const lines = Array.from({ length: 90 }, (_, index) => move(`2026-${String(1 + Math.floor(index / 8)).padStart(2, "0")}-${String(1 + (index % 28)).padStart(2, "0")}`, index % 2 ? "payment" : "invoice", 100 + index, `INV-2026-${index}`))
    const make = (moves: Move[], agreed: { by: string; at: string } | null = null) => Buffer.from(generateActPdf({ statement: statementOf(moves, "2026-01-01", "2026-12-31"), currency: "AZN", language: "az", customer: "«Dalğa Servis» MMC", orgName: "Nümunə", settings: { companyName: "«Nümunə Servis» MMC", companyVoen: "1701234561" }, agreed }))
    const pages = (file: Buffer) => file.toString("latin1").match(/\/Type \/Page\b(?!s)/g)?.length
    expect(make([]).subarray(0, 5).toString()).toBe("%PDF-")
    expect(pages(make([], { by: "Orxan Əliyev", at: "2026-12-31T00:00:00.000Z" }))).toBe(1)
    expect(pages(make(lines))).toBeGreaterThan(2)
    expect(actPdfFilename("ru", "2026-12-31")).toBe("akt-sverki-2026-12-31.pdf")
  })
})

it("has a migration that adds one table and nothing else", () => {
  const sql = readFileSync(path.join(process.cwd(), "prisma/migrations/20270423090000_customer_reconciliations/migration.sql"), "utf8").replace(/--.*$/gm, "")
  expect(sql.match(/CREATE TABLE/g)).toHaveLength(1)
  expect(sql).not.toMatch(/ALTER TABLE "(?!customer_reconciliations)|DROP|UPDATE "/)
})
