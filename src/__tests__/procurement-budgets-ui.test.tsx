// @vitest-environment jsdom
/** Stage 3 of docs/module-plans/procurement-merge.md on the screen: the rules of a budget, the board, a new budget, its card, and what an order says of it. The real components and words; the server is `fetch`. */
import { act } from "react"
import { NextIntlClientProvider } from "next-intl"
import { cleanup, fireEvent, render } from "./helpers/dom"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { BudgetBoard } from "@/components/procurement/budget/board"
import { BudgetCardPage } from "@/components/procurement/budget/card"
import { NewBudget, readSum } from "@/components/procurement/budget/new-budget"
import { PurposeFields } from "@/components/procurement/budget/purpose"
import { budgetFigures, budgetFor, nextPeriod, periodOf, type BudgetTerms } from "@/lib/procurement/budget/rules"
import az from "../../messages/az.json"

const push = vi.hoisted(() => vi.fn())
vi.mock("next/navigation", () => ({ useParams: () => ({ id: "o1" }), useRouter: () => ({ push }) }))
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: { user: { id: "u1", organizationId: "o", role: "admin", modules: { procurement: true } } } }) }))
vi.mock("@/components/help/help-button", () => ({ HelpButton: () => null }))
vi.mock("@/components/mcp-connect/made-through", () => ({ MadeThrough: () => null }))
import PurchaseOrderPage from "@/app/(dashboard)/procurement/orders/[id]/page"

const settle = async () => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) }) }
const get = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`)!
const press = async (id: string) => { fireEvent.click(get(id)); await settle() }
const type = async (id: string, value: string) => { fireEvent.change(get(id), { target: { value } }); await settle() }
const show = async (node: React.ReactNode) => { render(<NextIntlClientProvider locale="az" messages={az as never} timeZone="Asia/Baku" onError={(error) => { throw error }}>{node}</NextIntlClientProvider>); await settle() }

let answers: (url: string, method: string, body: unknown) => { status?: number; data?: unknown; extra?: object } | undefined, sent: { url: string; method: string; body: unknown }[]
beforeEach(() => {
  sent = []; push.mockReset()
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? "GET", body = typeof init?.body === "string" ? JSON.parse(init.body) : null
    if (method !== "GET") sent.push({ url, method, body })
    const out = answers(url, method, body) ?? { status: 404 }
    return new Response(JSON.stringify({ data: out.data, ...out.extra }), { status: out.status ?? 200 })
  }))
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

const TERMS: BudgetTerms = { amount: 1000, warnPct: 80, onOver: "ask", status: "open", start: "2027-01-01", end: "2027-03-31" }
const row = (over: object = {}) => ({ id: "b1", department: { id: "d1", name: "Ofis" }, category: "", start: "2027-01-01", end: "2027-03-31", currency: "AZN", warnPct: 80, onOver: "ask", status: "open", amount: 1000, asked: 100, promised: 200, spent: 300, free: 400, usedPct: 60, state: "ok", unknown: 0, endsOn: null, ...over })
const board = (over: object = {}) => ({ budgets: [row()], today: "2027-02-01", currency: "AZN", departments: [{ id: "d1", name: "Ofis" }], categories: ["Mebel"], mayWrite: true, ...over })

describe("the money of a budget", () => {
  it("stands in one place at a time and comes back from a refused order", () => {
    const of = (orders: { status: string; sum: number | null; arrived: number }[], today = "2027-02-15") => budgetFigures(TERMS, orders, today)
    expect(of([{ status: "draft", sum: 500, arrived: 0 }, { status: "rejected", sum: 500, arrived: 0 }, { status: "cancelled", sum: 500, arrived: 0.5 }])).toMatchObject({ free: 1000, state: "ok" })
    expect(of([{ status: "pending_approval", sum: 100, arrived: 0 }, { status: "sent", sum: 200, arrived: 0.25 }, { status: "received", sum: 300, arrived: 0.9 }])).toMatchObject({ asked: 100, promised: 150, spent: 350, free: 400 })
    expect(of([{ status: "sent", sum: 800, arrived: 0 }])).toMatchObject({ state: "low", usedPct: 80 })
    expect(of([{ status: "sent", sum: 1000.01, arrived: 0 }])).toMatchObject({ state: "over", free: -0.01 })
    // An order without a rate is named, never taken for a zero.
    expect(of([{ status: "sent", sum: null, arrived: 0 }])).toMatchObject({ free: 1000, unknown: 1 })
    expect(of([], "2026-12-31").state).toBe("ahead"); expect(of([], "2027-04-01").state).toBe("past")
  })
  it("says when the money ends at this pace, but not from the first days", () => {
    expect(budgetFigures(TERMS, [{ status: "received", sum: 500, arrived: 1 }], "2027-01-20").endsOn).toBe("2027-02-10")
    expect(budgetFigures(TERMS, [{ status: "received", sum: 500, arrived: 1 }], "2027-01-03").endsOn).toBeNull()
    expect(budgetFigures(TERMS, [{ status: "received", sum: 100, arrived: 1 }], "2027-02-20").endsOn).toBeNull()
  })
  it("finds the budget of the kind first, then the one of the department; periods follow each other whole", () => {
    const all = { id: "all", departmentId: "d", category: "", start: "2027-01-01", end: "2027-12-31", status: "open" }, own = { ...all, id: "own", category: "Mebel" }
    expect(budgetFor([all, own], { departmentId: "d", category: " MEBEL ", day: "2027-02-01" })?.id).toBe("own")
    expect(budgetFor([all, own], { departmentId: "d", category: "Kağız", day: "2027-02-01" })?.id).toBe("all")
    expect(budgetFor([all, own], { departmentId: "x", category: null, day: "2027-02-01" })).toBeNull()
    expect(budgetFor([{ ...all, status: "closed" }], { departmentId: "d", category: null, day: "2027-02-01" })).toBeNull()
    expect(periodOf("quarter", "2027-11-20")).toEqual({ start: "2027-10-01", end: "2027-12-31" })
    expect(nextPeriod("2027-01-01", "2027-01-31")).toEqual({ start: "2027-02-01", end: "2027-02-28" })
    expect(nextPeriod("2027-10-01", "2027-12-31")).toEqual({ start: "2028-01-01", end: "2028-03-31" })
    expect(nextPeriod("2027-01-10", "2027-01-19")).toEqual({ start: "2027-01-20", end: "2027-01-29" })
    expect([readSum("12 500,50"), readSum("0.5"), readSum("on min"), readSum("")]).toEqual([12500.5, 0.5, null, null])
  })
})

describe("the screens of budgets", () => {
  it("shows what is left of all of them and of each department", async () => {
    answers = () => ({ data: board({ budgets: [row(), row({ id: "b2", category: "Mebel", amount: 100, asked: 0, promised: 150, spent: 0, free: -50, state: "over" }), row({ id: "b3", start: "2027-04-01", end: "2027-06-30", state: "ahead" })] }) })
    await show(<BudgetBoard />)
    // The next quarter is not money of today.
    expect(get("budgets-free").textContent).toMatch(/^350,00/)
    expect(get("budgets-hero").textContent).toContain("1 büdcə azalıb və ya bitib")
    expect(get("budget-b1").textContent).toContain("2027, I rüb")
    expect(get("budget-b2").textContent).toMatch(/50,00.*artıq/)
  })
  it("explains itself while empty, and offers nothing to whom the server would refuse", async () => {
    answers = () => ({ data: board({ budgets: [], mayWrite: false }) })
    await show(<BudgetBoard />)
    expect(get("budgets-empty").textContent).toContain("Satınalmaya nə qədər pul var?")
    expect(get("budget-new")).toBeNull()
  })
  it("opens a budget by three answers, making the department on the way", async () => {
    answers = (url, method) => method === "GET" ? { data: board({ departments: [], budgets: [] }) } : url.endsWith("/departments") ? { data: { id: "d9", name: "Sex" } } : { data: { id: "b9" } }
    await show(<NewBudget />)
    await press("budget-save"); expect(get("budget-problem-who").textContent).toContain("Kim")
    await type("budget-department-name", "Sex"); await press("budget-save"); expect(get("budget-problem-sum")).toBeTruthy()
    await press("budget-kind-month"); await press("budget-when-1"); await type("budget-amount", "10 000")
    expect(get("budget-preview").textContent).toMatch(/Sex.*Mart 2027.*10.000,00.*8.000,00/)
    await press("budget-over-warn"); await press("budget-save")
    expect(sent.at(-1)!.body).toEqual({ departmentId: "d9", category: "", start: "2027-03-01", end: "2027-03-31", amount: 10000, warnPct: 80, onOver: "warn" })
    expect(push).toHaveBeenCalledWith("/procurement/budgets/b9")
  })
  it("changes the sum with a reason and carries the rest over; a refusal is said in words and keeps what was typed", async () => {
    let refuse = true
    answers = (_url, method) => method === "GET" ? { data: { ...row(), orders: [{ id: "o1", number: "PO-0007", supplier: "Nümunə Mebel", status: "sent", sum: 200, at: "2027-01-20T08:00:00Z" }], events: [{ id: "e", kind: "over", by: "Aynur", was: null, amount: 50, reason: "Təcili", order: { id: "o1", number: "PO-0007" }, at: "2027-01-20T08:00:00Z" }], mayWrite: true } }
      : refuse ? { status: 409, extra: { code: "ORDERS_WAIT" } } : { data: { id: "b1" } }
    await show(<BudgetCardPage id="b1" />)
    expect(get("budget-event-over").textContent).toMatch(/PO-0007 büdcədən 50,00.*Təcili.*Aynur/)
    await press("budget-act-amount"); await type("budget-ask-amount", "1 500"); await press("budget-ask-yes")
    expect(sent).toEqual([]); expect(get("budget-ask-problem").textContent).toBe("Səbəbi yazın.")
    await type("budget-ask-reason", "Yeni ofis"); await press("budget-ask-yes")
    expect(get("budget-ask-problem").textContent).toContain("Təsdiq gözləyən sifariş var"); expect((get("budget-ask-reason") as HTMLInputElement).value).toBe("Yeni ofis")
    refuse = false; await press("budget-ask-yes")
    expect(sent.at(-1)!.body).toEqual({ act: "amount", amount: 1500, reason: "Yeni ofis" }); expect(get("budget-ask")).toBeNull()
    await press("budget-act-carry"); expect(get("budget-ask").textContent).toMatch(/400,00.*2027, II rüb/)
  })
  it("tells whoever asks for a purchase how the budget stands, and draws nothing where there are no departments", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    answers = () => ({ data: { departments: [], categories: [], hint: null } })
    const wait = async () => { await act(async () => { await vi.advanceTimersByTimeAsync(400) }) }
    await show(<PurposeFields value={{ departmentId: null, category: "" }} onChange={() => {}} />); await wait()
    expect(get("purpose")).toBeNull(); cleanup()
    answers = () => ({ data: { departments: [{ id: "d1", name: "Ofis" }], categories: [], hint: { state: "low", usedPct: 85, category: "" } } })
    await show(<PurposeFields value={{ departmentId: "d1", category: "" }} onChange={() => {}} />); await wait()
    expect(get("budget-hint").textContent).toBe("Büdcə azalır: 85% istifadə olunub")
    vi.useRealTimers()
  })
  it("asks an order for a reason when the budget is not enough", async () => {
    const day = "2027-01-20T08:00:00Z"
    const order = { id: "o1", number: "PO-0007", status: "draft", currency: "AZN", totalAmount: "700", revision: 1, createdAt: day, submittedAt: null, approvedAt: null, sentAt: null, receivedAt: null, expectedDeliveryAt: null, late: false, dealChangedAt: null, note: null, cancelReason: null, createdById: "u1", supplier: { id: "s", name: "Nümunə Mebel", email: null, phone: null }, people: {}, deal: null, request: null, approvals: [], events: [],
      items: [{ id: "a", name: "Stul", unit: null, quantity: "10", unitPrice: "70", total: "700", receivedQuantity: "0", requestItemId: null, dealLineItemId: null }], department: { id: "d1", name: "Ofis" }, category: null, budget: { state: "ok", usedPct: 40, category: "", free: 600, amount: 1000, currency: "AZN", sum: 700 } }
    answers = (url, method, body) => method === "GET" ? url.endsWith("/orders/o1") ? { data: order } : undefined : (body as { budgetReason?: string }).budgetReason ? { data: {} } : { status: 409, extra: { code: "BUDGET_OVER", budget: { over: 100, currency: "AZN", name: "Ofis" } } }
    await show(<PurchaseOrderPage />)
    expect(get("order-budget").textContent).toMatch(/600,00.*100,00.*çatmır/)
    await press("order-act-submit")
    expect(get("order-ask").getAttribute("data-ask")).toBe("budget"); expect(get("order-ask").textContent).toMatch(/«Ofis».*100,00/)
    await type("order-ask-text", "Stullar sınıb"); await press("order-ask-yes")
    expect(sent.at(-1)!.body).toEqual({ action: "submit", budgetReason: "Stullar sınıb" })
  })
})
