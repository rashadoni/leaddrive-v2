// @vitest-environment jsdom
import { act } from "react"
import { cleanup, fireEvent, render, screen } from "./helpers/dom"
import { NextIntlClientProvider } from "next-intl"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { bandActs, bestPrices, bestQuote, coveredLines, daysTo, refusalKey, requestGroup, type RequestDetail, type RequestOrder, type RequestQuote } from "@/components/procurement/request-card/model"
import type { InquiryCard } from "@/lib/procurement/inquiry/rules"
import az from "../../messages/az.json"
import en from "../../messages/en.json"
import ru from "../../messages/ru.json"

/** The card of a purchase request: the real page and the real words; only the server and the neighbours are replaced. */
const push = vi.fn()
const said = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))
const session = vi.hoisted(() => ({ data: { user: { organizationId: "org-1", role: "procurement" } } }))
vi.mock("sonner", () => ({ toast: said }))
vi.mock("next/navigation", () => ({ useParams: () => ({ id: "r1" }), useRouter: () => ({ push }) }))
vi.mock("next-auth/react", () => ({ useSession: () => session }))
vi.mock("@/components/help/help-button", () => ({ HelpButton: () => null }))
vi.mock("@/components/mcp-connect/made-through", () => ({ MadeThrough: () => null }))

import PurchaseRequestPage from "@/app/(dashboard)/procurement/requests/[id]/page"

const ALL = { az, en, ru } as unknown as Record<string, Record<string, unknown>>
const at = (shift: number) => { const day = new Date(); day.setDate(day.getDate() + shift); return `${day.toLocaleDateString("en-CA")}T00:00:00.000Z` }
const today = () => new Date().toLocaleDateString("en-CA")
const ITEMS = [{ id: "i1", name: "Stand", quantity: "1", unit: null, note: "matte" }, { id: "i2", name: "Banner", quantity: "4", unit: "pcs", note: null }]
const quote = (id: string, prices: [number, number | null], over: Partial<RequestQuote> = {}): RequestQuote => ({
  id, status: "received", currency: "AZN", leadTimeDays: 5, validUntil: null, terms: null, supplier: { id: `s-${id}`, name: `Supplier ${id}` },
  items: [{ requestItemId: "i1", quantity: "1", unitPrice: String(prices[0]), leadTimeDays: null }, ...(prices[1] === null ? [] : [{ requestItemId: "i2", quantity: "4", unitPrice: String(prices[1]), leadTimeDays: null }])], ...over,
})
const order = (over: Partial<RequestOrder> = {}): RequestOrder => ({ id: "o1", number: "PO-0001", status: "sent", quoteId: "a", totalAmount: "1800", currency: "AZN", expectedDeliveryAt: at(4), overdueAt: null, supplier: { id: "s-a", name: "Supplier a" }, ...over })
const BASE: RequestDetail = {
  id: "r1", number: "PR-0001", title: "Fair stand", status: "in_progress", neededBy: at(10), note: null, createdAt: at(-3), submittedAt: at(-2), dealChangedAt: null,
  requestedBy: "Aynur", assignedTo: null, deal: { id: "d1", name: "Fair" }, items: ITEMS, quotes: [], orders: [],
}

let row: RequestDetail
let status: number
let inquiries: InquiryCard[] = []
let sent: { url: string; method: string; body: unknown }[]
let refuse: { status: number; body: unknown } | null
beforeEach(() => {
  inquiries = []; row = BASE; status = 200; sent = []; refuse = null; session.data.user.role = "procurement"
  push.mockReset(); said.success.mockReset(); said.error.mockReset()
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? "GET"
    if (url.includes("/suppliers")) return new Response(JSON.stringify({ data: { suppliers: [] } }))
    if (method === "GET" && url.endsWith("/inquiries")) return new Response(JSON.stringify({ success: true, data: { inquiries, files: [] } }))
    if (method === "GET") return new Response(JSON.stringify({ success: true, data: row }), { status })
    sent.push({ url, method, body: init?.body ? JSON.parse(String(init.body)) : null })
    if (refuse) return new Response(JSON.stringify(refuse.body), { status: refuse.status })
    return new Response(JSON.stringify({ success: true, data: { id: "o9" } }))
  }))
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

const settle = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) }) }
async function show(over: Partial<RequestDetail> = {}, locale = "en") {
  row = { ...row, ...over }
  render(<NextIntlClientProvider locale={locale} messages={ALL[locale]} timeZone="Asia/Baku" onError={(error) => { throw error }}><PurchaseRequestPage /></NextIntlClientProvider>)
  await settle()
}
/** The comparison is drawn twice, for a wide screen and for a phone: the first is enough here. */
const all = (id: string) => [...document.querySelectorAll<HTMLElement>(`[data-testid="${id}"]`)]
const press = async (id: string) => { fireEvent.click(all(id)[0]); await settle() }
const text = (id: string) => all(id)[0].textContent ?? ""
const acts = () => [...document.querySelectorAll("[data-testid^=request-act-]")].map((one) => one.getAttribute("data-testid")!.slice(12))

describe("which supplier is cheaper", () => {
  it("never compares two currencies, and marks nothing where there is one price", () => {
    expect([...bestPrices([quote("a", [1200, 150]), quote("b", [900, 200])], today())].sort()).toEqual(["a:i2", "b:i1"])
    expect(bestPrices([quote("a", [1200, 150]), quote("b", [700, 90], { currency: "USD" })], today()).size).toBe(0)
    expect(bestPrices([quote("a", [1200, 150])], today()).size).toBe(0)
  })

  it("does not take a quote that lacks a line, offers fewer pieces, is rejected or out of date for the cheapest", () => {
    const whole = quote("a", [1200, 150])
    const short = quote("b", [100, 1]); short.items[1].quantity = "2"
    const best = (...quotes: RequestQuote[]) => bestQuote({ items: ITEMS, quotes }, today())?.id ?? null
    expect(best(whole, quote("b", [900, null]))).toBe("a")
    expect(coveredLines(short, ITEMS)).toBe(1)
    expect(best(whole, short)).toBe("a")
    expect(best(whole, quote("b", [1, 1], { status: "rejected" }))).toBe("a")
    expect(best(whole, quote("b", [1, 1], { validUntil: at(-1) }))).toBe("a")
    expect(best(whole, quote("b", [1, 1], { validUntil: at(0) }))).toBe("b")
    // Two currencies, or two equal sums: a person decides.
    expect(best(whole, quote("b", [700, 90], { currency: "USD" }))).toBeNull()
    expect(best(whole, quote("b", [1200, 150]))).toBeNull()
  })
})

describe("how a request stands", () => {
  const of = (over: Partial<RequestDetail>) => requestGroup({ ...BASE, ...over }, today())
  it("follows the quotes and the orders, not the status alone", () => {
    expect(of({ status: "draft", dealChangedAt: at(0) })).toBe("draft")
    expect(of({ status: "submitted" })).toBe("submitted")
    expect(of({})).toBe("quotes")
    expect(of({ quotes: [quote("a", [1, 1], { status: "rejected" })] })).toBe("quotes")
    expect(of({ quotes: [quote("a", [1, 1])] })).toBe("choose")
    expect(of({ status: "ordered", orders: [order()] })).toBe("ordered")
    expect(of({ status: "ordered", orders: [order({ status: "received", overdueAt: at(-1) }), order({ id: "o2", overdueAt: at(-1) })] })).toBe("late")
    expect(of({ status: "ordered", orders: [order({ status: "received", overdueAt: at(-1) }), order({ id: "o2", status: "cancelled" })] })).toBe("received")
    // The only order was cancelled: the supplier is to be chosen again.
    expect(of({ status: "ordered", quotes: [quote("a", [1, 1])], orders: [order({ status: "cancelled" })] })).toBe("choose")
    expect(of({ status: "ordered", orders: [order()], dealChangedAt: at(0) })).toBe("changed")
    expect(of({ status: "closed", dealChangedAt: at(0) })).toBe("closed")
  })
  it("offers only what the person may do", () => {
    const none = { request: false, purchase: false, readOrders: false, best: true }
    for (const group of ["draft", "changed", "submitted", "quotes", "choose", "ordered", "late", "received", "closed", "cancelled"] as const) expect(bandActs(group, none)).toEqual([])
    expect(bandActs("choose", { ...none, purchase: true, best: false })).toEqual(["compare", "quote"])
    expect(daysTo(at(-2), today())).toBe(-2)
    expect(refusalKey(403)).toBe("right"); expect(refusalKey(409, "STALE")).toBe("moved"); expect(refusalKey(500)).toBe("other")
  })
})

describe("the card", () => {
  it("orders from the cheapest whole quote after a question, and opens the order", async () => {
    await show({ quotes: [quote("a", [1200, 150]), quote("b", [900, null])] })
    expect(text("request-sub")).toContain("Supplier a")
    expect(text("request-quotes")).toContain("1 of 2 lines")
    await press("request-act-order")
    expect(sent).toEqual([])
    expect(text("request-ask")).toContain("1,800.00")
    await press("request-ask-yes")
    expect(sent).toEqual([{ url: "/api/v1/procurement/orders", method: "POST", body: { quoteId: "a" } }])
    expect(push).toHaveBeenCalledWith("/procurement/orders/o9")
  })

  it("asks about the supplier picked in the comparison, not about the cheapest", async () => {
    await show({ quotes: [quote("a", [1200, 150]), quote("b", [1300, 150])] })
    await press("quote-order-b"); expect(text("request-ask")).toContain("Supplier b")
    await press("request-ask-no"); expect(screen.queryByTestId("request-ask")).toBeNull()
    await press("quote-reject-b")
    expect(sent).toEqual([{ url: "/api/v1/procurement/quotes/b", method: "PATCH", body: { status: "rejected" } }])
  })

  it("does not order twice from one quote", async () => {
    await show({ status: "ordered", quotes: [quote("a", [1200, 150], { status: "selected" }), quote("b", [1300, 150])], orders: [order()] })
    expect(acts()).toEqual(["openOrder"])
    expect(all("quote-order-a")).toHaveLength(0)
    expect(text("quote-ordered-a")).toContain("PO-0001")
    expect(all("quote-order-b").length).toBeGreaterThan(0)
    expect(text("request-spent")).toContain("1,800.00")
  })

  it("says a refusal in the reader's words, never the server's", async () => {
    refuse = { status: 409, body: { error: "A closed request cannot become in_progress", code: "BAD_TRANSITION" } }
    await show({ status: "submitted" }, "ru")
    await press("request-act-take")
    expect(sent[0].body).toEqual({ status: "in_progress" })
    expect(said.error).toHaveBeenCalledWith("Заявку уже изменил кто-то другой. Показываю, как она стоит сейчас.")
  })

  it("closes and cancels only after a question", async () => {
    await show({ status: "submitted" })
    await press("record-more"); await press("request-more-cancel")
    expect(sent).toEqual([])
    await press("request-ask-yes")
    expect(sent[0].body).toEqual({ status: "cancelled" })
    await press("record-more"); await press("request-more-close"); await press("request-ask-yes")
    expect(sent[1].body).toEqual({ status: "closed" })
  })

  it("the deal changed: purchasing marks it seen", async () => {
    await show({ dealChangedAt: at(0) })
    await press("request-act-seen")
    expect(sent[0].body).toEqual({ acknowledgeDealChange: true })
  })

  it("sales follows the request without a price or a button of purchasing", async () => {
    session.data.user.role = "sales"
    const blind = (one: RequestQuote): RequestQuote => ({ ...one, items: one.items.map((line) => ({ ...line, unitPrice: null })) })
    await show({ status: "ordered", quotes: [blind(quote("a", [1, 1])), blind(quote("b", [2, 2]))], orders: [order({ totalAmount: null })] })
    expect(document.body.textContent).not.toMatch(/₼|0\.00/)
    expect(document.querySelectorAll("[data-testid^=quote-order-], [data-testid=request-add-quote], [data-lowest]")).toHaveLength(0)
    expect(acts()).toEqual(["openOrder"])
    cleanup(); await show({ status: "submitted", quotes: [], orders: [] })
    expect(acts()).toEqual([])
    expect(text("request-sub")).toContain("Nobody has taken it yet")
  })

  const invite = (id: string, over: Partial<InquiryCard["invites"][number]> = {}): InquiryCard["invites"][number] => ({
    id, supplier: { id: `s-${id}`, name: `Firm ${id}` }, state: "sent", email: `${id}@s.example`, phone: "050 123 45 67", link: `https://x.example/supplier/offer/${id}`,
    openedAt: null, answeredAt: null, declinedAt: null, declineReason: null, contactName: null, remindedAt: null, files: [], ...over,
  })
  const asking = (over: Partial<InquiryCard> = {}): InquiryCard => ({
    id: "q1", state: "open", dueAt: `${at(3).slice(0, 10)}T18:59:00.000Z`, message: null, lang: "az", createdAt: at(-1), createdBy: "Aynur",
    invites: [invite("a", { state: "answered", answeredAt: at(0), contactName: "Leyla" }), invite("b"), invite("c", { state: "by_hand", email: null })], ...over,
  })

  it("asks suppliers for prices in three questions and says who gets a letter", async () => {
    const suppliers = [{ id: "s1", name: "Əla Mebel", email: "ela@s.example", phone: null }, { id: "s2", name: "Beta", email: null, phone: null }]
    const plain = globalThis.fetch
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => (url.includes("/suppliers") ? new Response(JSON.stringify({ data: { suppliers } })) : plain(url, init))))
    await show()
    expect(acts()).toEqual(["ask", "quote"])
    await press("request-act-ask")
    await press("ask-next"); expect(text("ask-problem")).toContain("Pick at least one")
    const find = document.querySelector<HTMLInputElement>("[data-testid=ask-suppliers] input")!
    fireEvent.change(find, { target: { value: "ela" } }); await settle()
    expect(all("ask-supplier-s1")).toHaveLength(1); expect(all("ask-supplier-s2")).toHaveLength(0)
    fireEvent.change(find, { target: { value: "" } }); await settle()
    await press("ask-supplier-s1"); await press("ask-supplier-s2")
    await press("ask-next"); await press("ask-due-7"); await press("ask-next")
    expect(text("ask-summary")).toContain("1 letter goes at once"); expect(text("ask-summary")).toContain("1 supplier")
    await press("ask-lang-ru"); await press("ask-next")
    expect(sent[0].url).toBe("/api/v1/procurement/requests/r1/inquiries")
    const week = new Date(); week.setDate(week.getDate() + 7)
    expect(sent[0].body).toEqual({ suppliers: [{ supplierId: "s1", email: "ela@s.example" }, { supplierId: "s2", email: null }], dueDay: week.toLocaleDateString("en-CA"), message: null, lang: "ru" })
  })

  it("shows who answered and what to do about the silent", async () => {
    inquiries = [asking()]
    await show()
    expect(document.querySelector("[data-group]")!.getAttribute("data-group")).toBe("asked")
    expect(text("inquiry-progress")).toContain("1 of 3")
    expect(text("invite-a")).toContain("Leyla"); expect(all("invite-remind-a")).toHaveLength(0)
    await press("invite-remind-b")
    expect(sent[0]).toEqual({ url: "/api/v1/procurement/inquiries/q1/invites/b", method: "POST", body: {} })
    expect(all("invite-whatsapp-c")[0].getAttribute("href")).toMatch(/^https:\/\/wa\.me\/994501234567\?text=.*offer%2Fc/)
    await press("inquiry-enough")
    expect(sent[1]).toEqual({ url: "/api/v1/procurement/inquiries/q1", method: "PATCH", body: { status: "closed" } })
  })

  it("sales sees who was asked, without links or buttons", async () => {
    session.data.user.role = "sales"
    inquiries = [asking({ invites: [invite("b", { link: null })] })]
    await show()
    expect(text("invite-b")).toContain("Firm b")
    expect(document.querySelectorAll("[data-testid^=invite-remind], [data-testid^=invite-whatsapp], [data-testid^=inquiry-m]")).toHaveLength(0)
  })

  it("tells a request that is not there from one that did not open, and opens it on a press", async () => {
    status = 404; await show(); expect(screen.getByTestId("request-missing")).toBeTruthy(); cleanup()
    status = 500; await show(); status = 200
    fireEvent.click(screen.getByTestId("request-failed").querySelector("button")!); await settle()
    expect(screen.getByTestId("request-hero")).toBeTruthy()
  })

  it.each(["az", "ru", "en"])("has every word in %s", async (locale) => {
    for (const over of [{ status: "draft" }, { status: "submitted" }, {}, { quotes: [quote("a", [0.0351, 1], { validUntil: at(-2), terms: "Prepaid" }), quote("b", [2, 2], { status: "rejected", leadTimeDays: 0 })] }, { quotes: [quote("a", [1, 1])] }, { status: "ordered", orders: [order({ overdueAt: at(-1) })] }, { status: "ordered", orders: [order({ status: "received" })] }, { status: "closed" }, { status: "cancelled" }, { dealChangedAt: at(0), neededBy: null }, { neededBy: at(-4) }] as Partial<RequestDetail>[]) {
      row = BASE; await show(over, locale)
      expect(document.body.textContent).not.toContain("procurement.")
      cleanup()
    }
    for (const over of [{}, { state: "ended" }, { state: "cancelled" }, { invites: [invite("a", { state: "declined", declinedAt: at(0), declineReason: "No" }), invite("b", { state: "opened", openedAt: at(0) }), invite("c", { state: "mail_failed" })] }] as Partial<InquiryCard>[]) {
      row = BASE; inquiries = [asking(over), asking({ id: "q0", state: "ended" })]; await show({}, locale)
      expect(document.body.textContent).not.toContain("procurement.")
      cleanup()
    }
  })
})
