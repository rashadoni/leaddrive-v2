// @vitest-environment jsdom
/**
 * «Biz ödəyirik» on the real screens with the real Azerbaijani words (owner 2026-12-27, docs/mockups/we-pay — «Давай,
 * строй»): one list, one button a row, whether the money is enough, the consent, the payment written down, and the form
 * that a file or an e-qaimə fills in. What the server answers is pay-postgres.test.ts.
 */
import { act, createElement, type ComponentType } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import az from "../../messages/az.json"
import type { PayRow } from "@/lib/finance/pay/board"
import type { PayCard } from "@/lib/finance/pay/card"
import type { PayBoardAnswer } from "@/lib/finance/pay/store"

vi.mock("next-intl", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next-intl")>()
  const translators = new Map<string, unknown>()
  return {
    ...actual, useLocale: () => "az",
    useTranslations: (namespace: string) => {
      if (!translators.has(namespace)) translators.set(namespace, actual.createTranslator({ locale: "az", messages: az as never, namespace: namespace as never }))
      return translators.get(namespace)
    },
  }
})
const session = { data: { user: { id: "u-1", organizationId: "org-1", role: "admin", modules: {} as Record<string, boolean> } }, status: "authenticated" }
vi.mock("next-auth/react", () => ({ useSession: () => session }))
const place = vi.hoisted(() => ({ id: "", pushed: [] as string[] }))
// The address is the state of the screen: what it writes is what it reads.
vi.mock("next/navigation", async () => {
  const { useEffect, useState } = await import("react")
  const router = { push: (to: string) => { place.pushed.push(to) }, replace: (to: string) => { place.pushed.push(to) } }
  return {
    useRouter: () => router, usePathname: () => "/finance/pay", useParams: () => ({ id: place.id }),
    useSearchParams: () => {
      const [query, setQuery] = useState(() => window.location.search)
      useEffect(() => { const read = () => setQuery(window.location.search); window.addEventListener("address", read); return () => window.removeEventListener("address", read) }, [])
      return new URLSearchParams(query)
    },
  }
})
vi.mock("@/components/help/help-button", () => ({ HelpButton: () => null }))
vi.mock("@/components/ai/advisor-record-widget", () => ({ AdvisorRecordWidget: () => null }))
// jsdom has no pdf.js: the document says it is not shown here, and nothing waits for it.
vi.mock("@/lib/client/pdf-view", () => ({ canvasDensity: () => 1, openPdf: async () => { throw new Error("no pdf.js") }, openPdfBytes: async () => { throw new Error("no pdf.js") } }))
const said = vi.hoisted(() => [] as { text: string; action?: { label: string; onClick: () => void } }[])
vi.mock("sonner", () => { const say = (text: string, options?: { action?: { label: string; onClick: () => void } }) => { said.push({ text, action: options?.action }) }; return { toast: { error: say, success: say, warning: say } } })

import { PayBoard } from "@/components/finance/pay/pay-board"
import { PayCardPage } from "@/components/finance/pay/pay-card"
import { PaymentForm } from "@/components/finance/pay/payment-form"

const w = az.payBoard
const row = (key: string, over: Partial<PayRow> = {}): PayRow => ({
  key: `bill-${key}`, kind: "bill", number: `N-${key}`, title: `İş ${key}`, party: { companyId: `c-${key}`, name: `Şirkət ${key}`, phone: "+994505550122" }, currency: "AZN", total: 100, paid: 0, balance: 100, dueDate: "2026-12-20", day: "2026-12-01",
  source: "hand", group: "late", late: 8, bucket: 0, consent: { state: "none", by: null, at: null, reason: null }, own: false, payment: null, books: null, ...over,
})
const LATE = row("late", { total: 7800, paid: 3000, balance: 4800, consent: { state: "given", by: "Kamal Əliyev", at: "2026-12-10T08:00:00.000Z", reason: null } })
const ASK = row("ask", { group: "ask", late: -2, bucket: 1, total: 5900, balance: 5900, consent: { state: "asked", by: null, at: null, reason: null } })
const WEEK = row("week", { group: "week", late: 0, bucket: 1 })
const USD = row("usd", { group: "later", late: -9, bucket: 2, currency: "USD", total: 320, balance: 320 })
const NEW = row("new", { key: "eqaime-e1", kind: "eqaime", source: "eqaime", group: "new", late: null, bucket: 3, dueDate: null, total: 236.5, balance: 236.5 })
const PAID = row("paid", { group: "paid", balance: 0, paid: 100, payment: { at: "2026-12-05", confirmed: true } })
const NO = row("no", { group: "no", consent: { state: "refused", by: "Kamal Əliyev", at: "2026-12-22T08:00:00.000Z", reason: "Büdcədə yoxdur" } })
const CARD = { name: "Şirkət late", voen: "1701445512", account: "AZ21NABZ00000000137010001944", bank: "Nümunə Bank", bankCode: "805722", swift: null, phone: "+994505550122", companyId: "c-late", note: null }
const board = (over: Partial<PayBoardAnswer> = {}): PayBoardAnswer => ({
  today: "2026-12-28", currency: "AZN", rows: [LATE, ASK, WEEK, USD, NEW, PAID, NO],
  dues: [{ currency: "AZN", total: 10800, count: 3, late: 4800, lateCount: 1, buckets: [4800, 6000, 0, 0] }, { currency: "USD", total: 320, count: 1, late: 0, lateCount: 0, buckets: [0, 0, 320, 0] }],
  accounts: [{ id: "acc-1", name: "Nümunə Bank ··4821", currency: "AZN", amount: 6000, on: "2026-12-26" }, { id: "acc-2", name: "Dollar hesabı", currency: "USD", amount: null, on: null }],
  money: { cash: 6000, on: "2026-12-26", unknown: [], left: -4800, shortOn: "2026-12-30" }, rule: 1000, mayRule: true, approver: "Kamal Əliyev", requisites: { "c-late": CARD }, empty: false, earlier: true, truncated: false, books: null, envelopes: [], ...over,
})
const card = (of: PayRow, over: Partial<PayCard> = {}): PayCard => ({
  row: of, version: "2026-12-20T00:00:00.000Z", today: "2026-12-28", own: "AZN", rule: 1000, approver: "Kamal Əliyev", accounts: board().accounts, requisites: CARD, envelopes: [], files: [], eqaime: null, payments: [], history: [{ at: "2026-12-01T08:00:00.000Z", kind: "came", by: "Aynur", note: null, amount: null }],
  category: null, notes: null, addedBy: "Aynur Həsənova", addedAt: "2026-12-01T08:00:00.000Z", issueDate: "2026-12-01", monthlyId: null, supplier: { year: 1180, last: { amount: 1180, at: "2026-11-05" } }, ...over,
})

let container: HTMLDivElement
let root: Root
let answers: Record<string, unknown>
let sent: { method: string; path: string; body: unknown }[]
let refuse: { path: string; status: number; body: Record<string, unknown> } | null
const pushState = window.history.pushState.bind(window.history)
// A day of another year is written with its year: the page is read on the day its answers are of.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-28T08:00:00.000Z") })
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  pushState(null, "", "/finance/pay")
  window.history.pushState = (...args) => { pushState(...args); window.dispatchEvent(new Event("address")) }
  sent = []; refuse = null; said.length = 0; place.pushed.length = 0; session.data.user.role = "admin"; session.data.user.modules = {}
  answers = {
    "GET /api/finance/pay": board(), "GET /api/finance/pay/offer": { currency: "AZN", rule: 1000, approver: "Kamal Əliyev", mine: false, recent: [{ id: "c-plaza", name: "«Mərkəz Plaza» MMC", title: "Ofis kirayəsi" }] },
    "GET /api/finance/pay/monthly": [], "POST /api/finance/pay": { key: "bill-made" },
  }
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} })
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), "http://localhost")
    const method = init?.method ?? "GET"
    const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })
    if (method !== "GET") sent.push({ method, path: url.pathname, body: init?.body instanceof FormData ? [...init.body.values()].map((one) => (one as File).name) : init?.body ? JSON.parse(String(init.body)) : null })
    if (refuse && url.pathname === refuse.path && method !== "GET") return json(refuse.body, refuse.status)
    const answer = answers[`${method} ${url.pathname}`]
    return answer === undefined ? method === "GET" ? json({ error: "none" }, 404) : json({ data: { paymentId: "p-1", done: [{}], failed: [] } }) : json({ data: answer })
  }))
  container = document.createElement("div")
  document.body.append(container)
  root = createRoot(container)
})
afterEach(async () => {
  vi.useRealTimers()
  await act(async () => root.unmount())
  container.remove()
  window.history.pushState = pushState
  vi.unstubAllGlobals()
})

const settle = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((done) => setTimeout(done, 0)) }) }
const show = async (screen: ComponentType) => {
  await act(async () => root.render(createElement(QueryClientProvider, { client: new QueryClient() }, createElement(screen))))
  await settle()
}
const at = (id: string, within: ParentNode = document) => within.querySelector<HTMLElement>(`[data-testid="${id}"]`)
const all = (id: string, within: ParentNode = document) => [...within.querySelectorAll<HTMLElement>(`[data-testid="${id}"]`)]
const press = async (element: Element | null | undefined) => { expect(element, "nothing to press").toBeTruthy(); await act(async () => { (element as HTMLElement).click() }); await settle() }
const type = async (element: Element | null, value: string) => {
  const input = element as HTMLInputElement
  await act(async () => { Object.getOwnPropertyDescriptor(input.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype, "value")!.set!.call(input, value); input.dispatchEvent(new Event("input", { bubbles: true })) })
}
const text = (element: Element | null | undefined) => (element?.textContent ?? "").replace(/\u00a0/g, " ")
const payRow = (key: string) => document.querySelector<HTMLElement>(`[data-pay="${key}"]`)!

/** Owner 2027-01-02, docs/mockups/agent-on-the-way-and-payment-card: four sizes of letters, where there were twelve. */
describe("the card's letters", () => {
  const SIZES = /(?<![\w-])text-(?:xs|sm|base|lg|xl|\dxl|\[[\d.]+(?:px|rem)\])(?![\w-])/gu
  it("come in four sizes, however the payment stands, and the sum is the largest of them", async () => {
    for (const of of [LATE, ASK, WEEK, PAID, NO]) {
      place.id = of.key
      answers[`GET /api/finance/pay/${of.key}`] = card(of)
      await show(PayCardPage)
      const sizes = new Set([...at("pay-card")!.querySelectorAll("[class]")].flatMap((one) => one.getAttribute("class")!.match(SIZES) ?? []))
      expect([...sizes].filter((size) => !["text-sm", "text-base", "text-xl", "text-5xl"].includes(size)), of.key).toEqual([])
      expect(at("card-rest")!.className, of.key).toContain("text-5xl")
    }
  })
})

it("without a file the words about it fill the document's place: no grey strip is left under them", async () => {
  place.id = WEEK.key
  answers[`GET /api/finance/pay/${WEEK.key}`] = card(WEEK)
  await show(PayCardPage)
  expect(at("no-document")!.parentElement!.className).not.toContain("content-start")
})

describe("the list", () => {
  it("an administrator is told first what waits for their consent, and agrees to it at once", async () => {
    await show(PayBoard)
    expect(text(at("pay-hero"))).toContain(w.hero.waitsForYou)
    expect(text(at("hero-total"))).toBe("5 900,00 ₼")
    expect(all("pay-row").map((one) => one.dataset.group)).toEqual(["ask", "late", "week", "later", "new", "paid", "no"])
    await press(at("hero-agree"))
    expect(all("pick-one")).toHaveLength(1)
    await press(at("pick-go"))
    expect(sent).toEqual([{ method: "POST", path: "/api/finance/pay/consent", body: { keys: ["bill-ask"] } }])
  })

  it("an accountant is told what is to be paid; each row has one button for its state", async () => {
    session.data.user.role = "manager"
    answers["GET /api/finance/pay"] = board({ mayRule: false, rows: board().rows.map((one) => (one.key === "bill-ask" ? { ...one, own: true } : one)) })
    await show(PayBoard)
    expect(text(at("hero-total"))).toBe("10 800,00 ₼")
    expect(text(at("pay-hero"))).toContain("4 800,00 ₼ gecikir: 1 ödəniş.")
    expect(text(at("hero-other"))).toContain("Dollarla ayrıca 320,00 $")
    expect(all("pay-row").map((one) => one.dataset.group)).toEqual(["late", "week", "new", "ask", "later", "paid", "no"])
    const buttons = Object.fromEntries(all("pay-row").map((one) => [one.dataset.group, text(one.querySelector("a[class*=h-10], button"))]))
    expect(buttons).toEqual({ late: w.act.pay, week: w.act.pay, new: w.act.check, ask: w.act.open, later: w.act.pay, paid: w.act.open, no: w.act.fix })
    // The rule is read by everyone and changed by an administrator only.
    expect(text(at("pay-rule"))).toContain("1 000 ₼ və ondan çox ödənişə rəhbərin razılığı lazımdır.")
    expect(at("rule-change")).toBeNull()
  })

  it("a reader is offered nothing that writes", async () => {
    session.data.user.role = "viewer"
    answers["GET /api/finance/pay"] = board({ mayRule: false })
    await show(PayBoard)
    for (const id of ["pay-new", "row-pay", "row-agree", "row-check", "hero-agree", "hero-pay", "rule-change"]) expect(at(id), id).toBeNull()
    expect(at("pay-file")!.getAttribute("href")).toContain("/api/finance/pay/export?lang=az")
  })

  it("whether the money is enough: what is on the accounts, what it goes to, and the day it ends", async () => {
    await show(PayBoard)
    expect(text(at("ahead-cash"))).toBe("6 000")
    expect([0, 1, 2, 3].map((index) => text(at(`bucket-${index}`)!.querySelector("b")))).toEqual(["−4 800", "−6 000", "0", "0"])
    expect(text(at("ahead-verdict"))).toContain("Pul 30 dekabr tarixinə qədər çatır. Hamısını ödəmək üçün daha 4 800,00 ₼ lazımdır.")
    await press(at("bucket-0"))
    expect(window.location.search).toBe("?bucket=0")
    expect(all("pay-row").map((one) => one.dataset.pay)).toEqual(["bill-late"])
  })

  it("with no statement the band says so instead of a zero", async () => {
    answers["GET /api/finance/pay"] = board({ money: { cash: null, on: null, unknown: [], left: null, shortOn: null } })
    await show(PayBoard)
    expect(at("ahead-cash")).toBeNull()
    expect(at("ahead-verdict")).toBeNull()
    expect(at("ahead-unknown")!.querySelector("a")!.getAttribute("href")).toBe("/finance/bank?job=bank-statement")
  })

  it("a payment is written from the row, from an account, and can be taken back at once", async () => {
    await show(PayBoard)
    const late = payRow("bill-late")
    expect(text(late)).toContain("4 800,00 ₼")
    expect(text(late)).toContain("7 800,00 ₼ məbləğindən qalıb")
    expect(text(late)).toContain("Kamal Əliyev razıdır")
    await press(at("row-pay", late))
    expect(text(at("requisites"))).toContain("AZ21NABZ00000000137010001944")
    expect((at("pay-sum") as HTMLInputElement).value.replace(/\u00a0/g, " ")).toBe("4 800,00")
    expect([...at("pay-now")!.querySelectorAll("[data-choice]")].map((one) => text(one)).slice(0, 2)).toEqual(["Nümunə Bank ··4821 · 6 000,00 ₼", w.pay.cash])
    await type(at("pay-sum"), "4 900")
    await press(at("pay-go"))
    expect(text(at("field-problem"))).toBe("Qalıqdan çoxdur: 4 800,00 ₼ qalıb")
    expect(sent).toEqual([])
    await type(at("pay-sum"), "1 200,50")
    await press(at("pay-go"))
    expect(sent[0]).toMatchObject({ method: "POST", path: "/api/finance/pay/bill-late/payments", body: { amount: 1200.5, place: "acc-1" } })
    expect(said[0].text.replace(/\u00a0/g, " ")).toBe("1 200,50 ₼ yazıldı, 3 599,50 ₼ qalıb")
    await act(async () => said[0].action!.onClick())
    await settle()
    expect(sent.at(-1)).toMatchObject({ method: "DELETE", path: "/api/finance/pay/bill-late/payments/p-1" })
  })

  it("says the money is set aside, takes it from the envelope with the payment, and from another only when pressed", async () => {
    const kept = [{ id: "f-late", name: "Şirkət late", kind: "other" as const, currency: "AZN", sum: 3000, due: null }, { id: "f-tax", name: "Vergilər", kind: "tax" as const, currency: "AZN", sum: 900, due: null }]
    answers["GET /api/finance/pay"] = board({ envelopes: kept })
    answers["POST /api/finance/pay/bill-late/payments"] = { paymentId: "p-1", taken: { name: "Şirkət late", amount: 3000, left: 0 } }
    answers["POST /api/finance/pay/bill-week/payments"] = { paymentId: "p-2", taken: null }
    await show(PayBoard)
    expect([...document.querySelectorAll('[data-testid="set-aside"]')].map((one) => text(one))).toEqual(["3 000 ₼ «Şirkət late» zərfindədir, 1 800 ₼ sərbəst puldan gedəcək."])
    await press(at("row-pay", payRow("bill-late")))
    await press(at("pay-go"))
    expect(sent[0]).toMatchObject({ path: "/api/finance/pay/bill-late/payments", body: { amount: 4800, envelope: "f-late" } })
    await press(at("row-pay", payRow("bill-week")))
    expect(at("pay-envelope")).toBeNull()
    await press(at("pay-envelope-open"))
    await press(at("pay-go"))
    expect(sent.at(-1)!.body).not.toHaveProperty("envelope")
  })

  it("says that an account is short, and a refusal in words where it was asked", async () => {
    answers["GET /api/finance/pay"] = board({ accounts: [{ id: "acc-1", name: "Hesab", currency: "AZN", amount: 1000, on: "2026-12-26" }] })
    refuse = { path: "/api/finance/pay/bill-late/payments", status: 409, body: { code: "NEEDS_APPROVAL" } }
    await show(PayBoard)
    await press(at("row-pay", payRow("bill-late")))
    expect(text(at("pay-shortage"))).toBe("Bu hesabda 3 800,00 ₼ çatmır")
    await press(at("pay-go"))
    expect(text(at("field-problem"))).toBe(w.refused.NEEDS_APPROVAL)
  })

  it("a supplier with no account number gets it written right there", async () => {
    answers["GET /api/finance/pay"] = board({ requisites: {} })
    await show(PayBoard)
    await press(at("row-pay", payRow("bill-late")))
    expect(text(at("requisites-missing"))).toContain(w.requisites.missing)
    await press(at("requisites-write"))
    await type(at("requisites-bankAccount"), "AZ21NABZ00000000137010001944")
    await press(at("requisites-save"))
    expect(sent[0]).toMatchObject({ method: "PUT", path: "/api/finance/pay/requisites/c-late", body: { bankAccount: "AZ21NABZ00000000137010001944" } })
  })

  it("this week's are paid by one press, with the list for the bank beside it; one refused is named", async () => {
    session.data.user.role = "manager"
    answers["GET /api/finance/pay"] = board({ mayRule: false })
    answers["POST /api/finance/pay/payments"] = { done: [{}], failed: [{ key: "bill-week", code: "BILL_PAID" }] }
    await show(PayBoard)
    await press(at("hero-pay"))
    expect(all("pick-one")).toHaveLength(2)
    expect(at("pick-file")!.getAttribute("href")).toBe("/api/finance/pay/export?for=bank&lang=az&keys=bill-late,bill-week")
    await press(at("pick-go"))
    expect(sent[0]).toMatchObject({ path: "/api/finance/pay/payments", body: { keys: ["bill-late", "bill-week"], place: "acc-1" } })
    expect(said.at(-1)!.text).toContain("Şirkət week")
  })

  it("the rule is changed where it is read", async () => {
    await show(PayBoard)
    await press(at("rule-change"))
    expect([...at("pay-rule")!.querySelectorAll("[data-choice]")].map((one) => text(one))).toEqual([w.rule.pickNone, "500 ₼ və çox", "1 000 ₼ və çox", "5 000 ₼ və çox", w.rule.pickEvery])
    await press(at("pay-rule")!.querySelector('[data-choice="none"]'))
    expect(sent).toEqual([{ method: "PUT", path: "/api/finance/pay/rule", body: { from: null } }])
  })

  it("search, the groups, the suppliers and the earlier months", async () => {
    await show(PayBoard)
    await type(at("pay-search"), "sirket late")
    expect(all("pay-row")).toHaveLength(1)
    await type(at("pay-search"), "zzz")
    expect(at("pay-none")).toBeTruthy()
    await type(at("pay-search"), "")
    await press(at("group-paid"))
    expect(all("pay-row").map((one) => one.dataset.group)).toEqual(["paid"])
    expect(text(at("part-paid"))).toContain(w.group.paidThisMonth)
    await press(at("pay-earlier"))
    expect(vi.mocked(fetch).mock.calls.map(([url]) => String(url))).toContain("/api/finance/pay?paid=all")
    await press(at("view-suppliers"))
    expect(all("supplier-row")).toHaveLength(4)
    await press(at("supplier-open"))
    expect(text(at("suppliers"))).toContain("N-late")
  })

  it("every month: a switch, the sum and the day", async () => {
    answers["GET /api/finance/pay/monthly"] = [{ id: "m-1", companyId: "c-1", name: "«Mərkəz Plaza» MMC", title: "Ofis kirayəsi", amount: 2400, currency: "AZN", dayOfMonth: 1, isActive: true, nextOn: "2027-02-01", appearsOn: "2027-01-25" }]
    pushState(null, "", "/finance/pay?view=monthly")
    await show(PayBoard)
    expect(text(at("monthly-row"))).toContain("Hər ayın 1-i")
    expect(text(at("monthly-row"))).toContain("25 yanvar")
    await press(at("monthly-row")!.querySelector('[role="switch"]'))
    expect(sent[0]).toEqual({ method: "PUT", path: "/api/finance/pay/monthly/m-1", body: { isActive: false } })
    await press(at("monthly-change"))
    await type(at("monthly-day"), "45")
    await press(at("monthly-save"))
    expect(text(at("field-problem"))).toBe(w.monthly.dayWrong)
    await type(at("monthly-day"), "31")
    await type(at("monthly-sum"), "2 500")
    await press(at("monthly-save"))
    expect(sent.at(-1)).toMatchObject({ body: { title: "Ofis kirayəsi", amount: 2500, dayOfMonth: 31 } })
  })

  it("an empty company sees three ways to begin and what the list will look like", async () => {
    answers["GET /api/finance/pay"] = board({ rows: [], dues: [], empty: true, earlier: false })
    await show(PayBoard)
    expect(["first-file", "first-eqaime", "first-hand"].map((id) => at(id)!.getAttribute("href"))).toEqual(["/finance/pay/new?read=1", "/finance/e-qaime", "/finance/pay/new"])
    expect(text(container)).toContain(w.first.sampleText)
    expect(at("pay-hero")).toBeNull()
  })

  it("Da Vinci's job opens the form with the file asked for", async () => {
    pushState(null, "", "/finance/pay?job=bill-file")
    await show(PayBoard)
    expect(place.pushed).toEqual(["/finance/pay/new?read=1"])
  })
})

describe("one payment", () => {
  it("who agrees sees who sent it and what was paid last time, and agrees or says why not", async () => {
    place.id = "bill-ask"
    answers["GET /api/finance/pay/bill-ask"] = card(ASK)
    await show(PayCardPage)
    expect(text(at("card-state"))).toBe(w.card.yourConsent)
    expect(text(at("card-sub"))).toBe("Göndərən: Aynur Həsənova. Son gün: 20 dekabr. Bu təchizatçıya əvvəlki ödəniş 1 180,00 ₼ olub, 5 noyabr.")
    await press(at("card-refuse"))
    await press(at("refuse-go"))
    expect(text(at("field-problem"))).toBe(w.refused.REASON_NEEDED)
    await press(at("refuse-form")!.querySelector('[data-choice="price"]'))
    await press(at("refuse-go"))
    expect(sent).toEqual([{ method: "POST", path: "/api/finance/pay/bill-ask/consent", body: { answer: "no", reason: "Bahadır" } }])
    await press(at("card-agree"))
    expect(sent.at(-1)!.body).toEqual({ answer: "yes" })
  })

  it("who raised it waits and may remind; nobody agrees to their own", async () => {
    session.data.user.role = "manager"
    place.id = "bill-ask"
    answers["GET /api/finance/pay/bill-ask"] = card({ ...ASK, own: true })
    refuse = { path: "/api/finance/pay/bill-ask/consent", status: 409, body: { code: "TOO_SOON" } }
    await show(PayCardPage)
    expect(text(at("card-state"))).toBe(w.card.waits)
    expect(text(at("card-sub"))).toBe("Kamal Əliyev hələ cavab verməyib. Son gün: 20 dekabr.")
    expect(at("card-agree")).toBeNull()
    await press(at("card-remind"))
    expect(said.at(-1)!.text).toBe(w.refused.TOO_SOON)
  })

  it("shows the way, the requisites, the payments and what the bank confirms; an administrator takes one back", async () => {
    place.id = "bill-late"
    answers["GET /api/finance/pay/bill-late"] = card(LATE, { files: [{ id: "f-1", name: "hesab.pdf", mime: "application/pdf", size: 10 }], payments: [
      { id: "p-2", amount: 1000, currency: "AZN", at: "2026-12-12", account: "Nümunə Bank ··4821", cash: false, reference: null, by: "Aynur", confirmed: null },
      { id: "p-1", amount: 2000, currency: "AZN", at: "2026-12-08", account: "Nümunə Bank ··4821", cash: false, reference: null, by: "Aynur", confirmed: { at: "2026-12-09", account: "Nümunə Bank ··4821" } },
    ] })
    await show(PayCardPage)
    expect(text(at("card-state"))).toBe("Ödəniş 8 gün gecikir")
    expect(text(at("card-sub"))).toBe("Kamal Əliyev 10 dekabr tarixində razılıq verib.")
    expect(text(at("card-rest"))).toBe("4 800,00 ₼")
    expect(all("card-payment").map((one) => text(one))).toEqual([expect.stringContaining(w.paid.waits), expect.stringContaining("Bank təsdiqləyib, 9 dekabr")])
    expect(text(at("pay-document"))).toContain("hesab.pdf")
    expect(at("pay-document")!.querySelector("a")!.getAttribute("href")).toBe("/api/finance/payables/late/files/f-1")
    await press(at("take-back"))
    expect(sent[0]).toMatchObject({ method: "DELETE", path: "/api/finance/pay/bill-late/payments/p-2" })
    await press(at("card-pay"))
    expect(at("pay-now")).toBeTruthy()
  })

  it("what the supplier was sent ahead pays this bill by one press", async () => {
    answers["GET /api/finance/pay/bill-late"] = card(LATE, { advance: { total: LATE.balance + 40, currency: "AZN", parts: [{ id: "a", amount: 40, on: "2026-12-01" }, { id: "b", amount: LATE.balance, on: "2026-12-12" }] } })
    answers["POST /api/finance/payables/late/advance"] = { used: LATE.balance, currency: "AZN" }
    place.id = "bill-late"
    await show(PayCardPage)
    expect(text(at("advance-strip"))).toContain("2 köçürmədən yığılıb, heç bir hesaba yazılmayıb. Avansdan 40,00 ₼ qalacaq.")
    refuse = { path: "/api/finance/payables/late/advance", status: 409, body: { error: "TARGET_GONE", code: "TARGET_GONE" } }
    await press(at("advance-use"))
    expect(sent).toEqual([{ method: "POST", path: "/api/finance/payables/late/advance", body: null }])
    expect(said.at(-1)!.text).toContain(az.finance.bank.refused.TARGET_GONE)
  })

  it("a manager is not offered to take a payment back, nor to delete", async () => {
    session.data.user.role = "manager"
    place.id = "bill-late"
    answers["GET /api/finance/pay/bill-late"] = card(LATE, { payments: [{ id: "p-1", amount: 3000, currency: "AZN", at: "2026-12-08", account: null, cash: true, reference: null, by: null, confirmed: null }] })
    await show(PayCardPage)
    expect(at("take-back")).toBeNull()
    await press(at("record-more"))
    expect(at("more-delete")).toBeNull()
    // Money is written on it: it is not cancelled either.
    expect(at("more-cancel")).toBeNull()
  })

  it("a refused one is put right by who raised it; the refusal can be taken back", async () => {
    place.id = "bill-no"
    answers["GET /api/finance/pay/bill-no"] = card(NO)
    await show(PayCardPage)
    expect(text(at("card-sub"))).toBe("Kamal Əliyev, 22 dekabr: Büdcədə yoxdur")
    expect(at("card-fix")!.getAttribute("href")).toBe("/finance/pay/new?of=bill-no")
    await press(at("card-back", at("card-hero")!))
    expect(sent[0].body).toEqual({ answer: "back" })
  })

  it("an e-qaimə nobody checked is checked in the form, or said to need no payment", async () => {
    place.id = "eqaime-e1"
    answers["GET /api/finance/pay/eqaime-e1"] = card(NEW, { version: null, eqaime: { id: "e1", number: "MT01", day: "2026-12-26", seller: "Şirkət new", sellerVoen: "1700992143", buyer: "Biz", buyerVoen: "1701234561", net: 200.42, vat: 36.08, total: 236.5, pdf: false, lines: [{ name: "Kağız", quantity: "4 qutu", amount: 200.42 }] } })
    await show(PayCardPage)
    expect(text(at("eqaime-sheet"))).toContain("Kağız")
    expect(at("card-check")!.getAttribute("href")).toBe("/finance/pay/new?of=eqaime-e1")
    await press(at("record-more"))
    await press(at("more-hide"))
    await press([...document.querySelectorAll("button")].filter((one) => text(one) === w.more.hide).at(-1))
    expect(sent[0]).toEqual({ method: "POST", path: "/api/finance/pay/eqaime-e1/move", body: { to: "hide" } })
  })

  it("one that is not there says so", async () => {
    place.id = "bill-gone"
    await show(PayCardPage)
    expect(text(at("card-none"))).toContain(w.card.none)
  })
})

describe("a new payment", () => {
  it("asks three questions, says what is left, and sends a big sum for consent", async () => {
    await show(PaymentForm)
    expect(text(at("form-missing"))).toBe("Qalıb: kimə, nəyə görə, məbləğ")
    await press(at("form-save"))
    expect(all("field-problem").map((one) => text(one))).toEqual([w.form.problem.who, w.form.problem.title, w.pay.sumNeeded])
    expect(sent).toEqual([])
    await press(at("form-recent")!.querySelector("button"))
    await type(at("pay-title"), "Ofis kirayəsi, yanvar")
    await type(at("pay-amount"), "999")
    expect(text(at("form-save"))).toBe(w.form.add)
    await type(at("pay-amount"), "2 400,50")
    expect(text(at("form-total"))).toBe("2 400,50 ₼")
    expect(text(at("form-save"))).toBe(w.form.send)
    expect(text(at("form-asks"))).toContain("Kamal Əliyev")
    await press(document.querySelector("#pay-monthly"))
    await press(at("form-save"))
    expect(sent[0]).toMatchObject({ method: "POST", path: "/api/finance/pay", body: { vendorId: "c-plaza", vendorName: "«Mərkəz Plaza» MMC", title: "Ofis kirayəsi, yanvar", amount: 2400.5, currency: "AZN", number: null, draft: false, monthly: true } })
    expect(place.pushed).toEqual(["/finance/pay/bill-made"])
  })

  it("a file fills the fields in, says which, and is attached to what is saved", async () => {
    answers["POST /api/finance/payables/read-file"] = { values: { vendorName: "Nümunə MMC", billNumber: "NT-118", issueDate: "2026-12-18", totalAmount: "342.20", currency: "USD", title: "Printer kağızı" }, gaps: {}, vendor: { id: "c-9", name: "«Nümunə» MMC" } }
    await show(PaymentForm)
    const input = at("file-input") as HTMLInputElement
    Object.defineProperty(input, "files", { value: [new File(["%PDF"], "hesab.pdf", { type: "application/pdf" })], configurable: true })
    await act(async () => { input.dispatchEvent(new Event("change", { bubbles: true })) })
    await settle()
    expect(at("read-file")!.dataset.step).toBe("done")
    expect(text(at("form-supplier"))).toContain("«Nümunə» MMC")
    expect(all("from-document")).toHaveLength(2)
    expect((at("pay-amount") as HTMLInputElement).value).toBe("342,20")
    await type(at("pay-title"), "Kağız")
    await type(at("pay-amount"), "342")
    expect(all("from-document"), "a corrected field is the person's").toHaveLength(1)
    await press(at("form-draft"))
    expect(sent.map((one) => one.path)).toEqual(["/api/finance/payables/read-file", "/api/finance/pay", "/api/finance/payables/made/files"])
    expect(sent[1].body).toMatchObject({ currency: "USD", number: "NT-118", issueDate: "2026-12-18", draft: true, amount: 342 })
    expect(sent[2].body).toEqual(["hesab.pdf"])
    expect(place.pushed).toEqual(["/finance/pay"])
  })

  it("a file that is not read says why, and the payment is still written by hand", async () => {
    refuse = { path: "/api/finance/payables/read-file", status: 503, body: { error: "x", code: "AI_UNAVAILABLE" } }
    await show(PaymentForm)
    const input = at("file-input") as HTMLInputElement
    Object.defineProperty(input, "files", { value: [new File(["x"], "foto.jpg", { type: "image/jpeg" })], configurable: true })
    await act(async () => { input.dispatchEvent(new Event("change", { bubbles: true })) })
    await settle()
    expect(text(at("read-file"))).toContain(w.refused.AI_UNAVAILABLE)
    expect(at("form-save")!.hasAttribute("disabled")).toBe(false)
  })

  it("an e-qaimə is laid out by itself; a purchase already in the list is asked about, not written twice", async () => {
    pushState(null, "", "/finance/pay/new?of=eqaime-e1")
    answers["GET /api/finance/pay/eqaime-e1"] = card(NEW, { version: null, eqaime: { id: "e1", number: "MT01", day: "2026-12-26", seller: "Şirkət new", sellerVoen: null, buyer: "Biz", buyerVoen: "1", net: 200, vat: 36.5, total: 236.5, pdf: false, lines: [] } })
    refuse = { path: "/api/finance/pay", status: 409, body: { code: "SIMILAR_BILL", details: { bills: [{ id: "b-7", number: "15", title: "Kağız", day: "2026-12-20T00:00:00.000Z" }] } } }
    await show(PaymentForm)
    expect((at("pay-amount") as HTMLInputElement).value).toBe("236,50")
    await press(at("form-save"))
    expect(sent[0].body).toMatchObject({ eqaimeId: "e1", evenIfSimilar: false, number: "N-new" })
    expect(text(at("similar-bills"))).toContain("20 dekabr")
    await press(at("similar-another"))
    expect(sent[1].body).toMatchObject({ evenIfSimilar: true })
    await press(at("similar-same"))
    expect(sent[2]).toEqual({ method: "POST", path: "/api/finance/e-qaime/e1/bill", body: { billId: "b-7" } })
    expect(place.pushed).toEqual(["/finance/pay/bill-b-7"])
  })

  it("a correction carries the version it was read from, and a number that is taken is said at the number", async () => {
    pushState(null, "", "/finance/pay/new?of=bill-late")
    answers["GET /api/finance/pay/bill-late"] = card(LATE)
    refuse = { path: "/api/finance/pay/bill-late", status: 409, body: { code: "NUMBER_TAKEN" } }
    await show(PaymentForm)
    expect((at("pay-number") as HTMLInputElement).value).toBe("N-late")
    expect((at("pay-due") as HTMLInputElement).value).toBe("2026-12-20")
    expect(at("form-draft")).toBeNull()
    await type(at("pay-number"), "15")
    await press(at("form-save"))
    expect(sent[0]).toMatchObject({ method: "PUT", path: "/api/finance/pay/bill-late", body: { number: "15", amount: 7800, version: "2026-12-20T00:00:00.000Z" } })
    expect(text(at("field-problem"))).toBe(w.refused.NUMBER_TAKEN)
    refuse = null
    answers["PUT /api/finance/pay/bill-late"] = { key: "bill-late" }
    await press(at("form-save"))
    expect(place.pushed).toEqual(["/finance/pay/bill-late"])
  })

  it("«the same again» takes the supplier and the sum, not the number and the day", async () => {
    pushState(null, "", "/finance/pay/new?copy=bill-paid")
    answers["GET /api/finance/pay/bill-paid"] = card(PAID)
    await show(PaymentForm)
    expect((at("pay-amount") as HTMLInputElement).value).toBe("100")
    expect((at("pay-number") as HTMLInputElement).value).toBe("")
    await press(at("form-save"))
    expect(sent[0]).toMatchObject({ method: "POST", path: "/api/finance/pay" })
  })

  it("is not for a reader", async () => {
    session.data.user.role = "viewer"
    await show(PaymentForm)
    expect(at("payment-form")).toBeNull()
    expect(text(container)).toContain(w.form.readOnly)
  })
})

describe("beside «Mühasibat»", () => {
  const b = az.financeBooks
  const HELD = { number: "LD00-000041", href: "/warehouse/receipts/r1", payHref: "/accounting/bank/out/new?operation=supplier_payment&invoice=r1", left: 4800 }

  it("a bill the books have taken is paid there: its row leads there, and it is not among those paid at one press", async () => {
    session.data.user.modules = { accounting: true }
    session.data.user.role = "manager"
    answers["GET /api/finance/pay"] = board({ mayRule: false, rows: [{ ...LATE, books: HELD }, WEEK], books: { count: 4, amount: 18430.6 } })
    await show(PayBoard)
    const late = payRow("bill-late")
    expect(text(late)).toContain(b.pay.there)
    expect(at("row-pay-there", late)!.getAttribute("href")).toBe(HELD.payHref)
    expect(at("row-pay", late)).toBeNull()
    expect(text(at("pay-books"))).toContain("«Mühasibat»da təchizatçılara daha 4 borc var: 18 430,60 ₼")
    expect(at("pay-books-go")!.getAttribute("href")).toBe("/accounting/contracts")
    await press(at("hero-pay"))
    expect(all("pick-one")).toHaveLength(1)
  })

  it("its card says whose debt it is; one paid here first is still to be written there; one paid there says so", async () => {
    session.data.user.modules = { accounting: true }
    place.id = "bill-late"
    answers["GET /api/finance/pay/bill-late"] = card({ ...LATE, books: HELD })
    await show(PayCardPage)
    expect(text(at("card-books"))).toContain("LD00-000041 mədaxili")
    expect([at("card-pay-there")!.getAttribute("href"), text(at("card-pay-there")), at("card-pay")]).toEqual([HELD.payHref, b.pay.cardAct, null])

    await act(async () => root.unmount()); root = createRoot(container)
    answers["GET /api/finance/pay/bill-late"] = card({ ...PAID, key: "bill-late", books: { ...HELD, left: 100 } }, { payments: [{ id: "p", amount: 100, currency: "AZN", at: "2026-12-05", account: null, cash: false, reference: null, by: null, confirmed: null }] })
    await show(PayCardPage)
    expect(text(at("card-books"))).toContain("hələ 100,00 ₼ borc görünür")
    expect(text(at("card-pay-there"))).toBe(b.pay.cardWrite)

    await act(async () => root.unmount()); root = createRoot(container)
    answers["GET /api/finance/pay/bill-late"] = card({ ...PAID, key: "bill-late", books: { ...HELD, left: 0 } })
    await show(PayCardPage)
    expect(at("card-pay-there")).toBeNull()
    expect(text(at("card-payments"))).toContain(b.pay.paidThere)
    expect(at("paid-there")!.getAttribute("href")).toBe(HELD.href)
  })

  it("a person the books are closed to reads whose work it is, and is led nowhere", async () => {
    answers["GET /api/finance/pay"] = board({ rows: [{ ...LATE, books: HELD }], books: { count: 1, amount: 100 } })
    await show(PayBoard)
    expect([at("row-pay-there"), at("row-pay"), at("pay-books-go")]).toEqual([null, null, null])
    expect(text(at("pay-books-closed"))).toBe(b.accountant)
  })
})
