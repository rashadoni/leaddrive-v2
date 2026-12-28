// @vitest-environment jsdom
import { act } from "react"
import { cleanup, fireEvent, render, screen } from "./helpers/dom"
import { NextIntlClientProvider } from "next-intl"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { allowedActs, bandActs, dueOf, orderGroup, refusalKey, wayOf, type OrderDetail, type OrderStep } from "@/components/procurement/order-card/model"
import { isLate } from "@/lib/procurement/orders"
import az from "../../messages/az.json"
import en from "../../messages/en.json"
import ru from "../../messages/ru.json"

/** The card of a supplier order: the real page and the real words; only the server and the neighbours are replaced. */
const said = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))
const session = vi.hoisted(() => ({ data: { user: { id: "u-buyer", organizationId: "org-1", role: "procurement" } } }))
vi.mock("sonner", () => ({ toast: said }))
vi.mock("next/navigation", () => ({ useParams: () => ({ id: "o1" }), useRouter: () => ({ push: vi.fn() }) }))
vi.mock("next-auth/react", () => ({ useSession: () => session }))
vi.mock("@/components/help/help-button", () => ({ HelpButton: () => null }))
vi.mock("@/components/mcp-connect/made-through", () => ({ MadeThrough: () => null }))

import PurchaseOrderPage from "@/app/(dashboard)/procurement/orders/[id]/page"

const ALL = { az, en, ru } as unknown as Record<string, Record<string, unknown>>
const at = (shift: number) => { const day = new Date(); day.setDate(day.getDate() + shift); return `${day.toLocaleDateString("en-CA")}T00:00:00.000Z` }
const step = (over: Partial<OrderStep> = {}): OrderStep => ({ id: "s1", stepNo: 1, revision: 1, approverRole: "manager", approverUserId: null, status: "pending", actedById: null, actedAt: null, comment: null, ...over })
const BASE: OrderDetail = {
  id: "o1", number: "PO-0001", status: "draft", currency: "AZN", totalAmount: "1800", revision: 1, createdAt: at(-5), submittedAt: null, approvedAt: null, sentAt: null, receivedAt: null,
  expectedDeliveryAt: at(6), late: false, dealChangedAt: null, note: null, cancelReason: null, createdById: "u-buyer",
  supplier: { id: "s1", name: "Wood Workshop", email: "wood@example.com", phone: "+994 12 000 00 00" }, people: { "u-buyer": "Aynur", "u-boss": "Kamran" },
  deal: { id: "d1", name: "Fair" }, request: { id: "r1", number: "PR-0001", title: "Stand" },
  items: [{ id: "i1", name: "Stand", unit: null, quantity: "1", unitPrice: "1200", total: "1200", receivedQuantity: "0", requestItemId: null, dealLineItemId: null }, { id: "i2", name: "Banner", unit: "pcs", quantity: "4", unitPrice: "150", total: "600", receivedQuantity: "0", requestItemId: null, dealLineItemId: null }],
  approvals: [], approvalHistory: [], events: [{ id: "e1", type: "created", fromStatus: null, toStatus: "draft", actorId: "u-buyer", data: null, createdAt: at(-5) }],
}
const BUYER = { purchase: true, prices: true, decide: false }, READER = { purchase: false, prices: false, decide: false }

let row: OrderDetail
let status: number
let sent: { url: string; method: string; body: unknown }[]
let answer: { status: number; body: unknown }
beforeEach(() => {
  row = BASE; status = 200; sent = []; answer = { status: 200, body: { success: true, data: {} } }; Object.assign(session.data.user, { id: "u-buyer", role: "procurement" })
  said.success.mockReset(); said.error.mockReset()
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? "GET"
    if (method === "GET") return new Response(JSON.stringify({ success: true, data: row }), { status })
    sent.push({ url, method, body: init?.body ? JSON.parse(String(init.body)) : null })
    return new Response(JSON.stringify(answer.body), { status: answer.status })
  }))
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

const settle = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) }) }
async function show(over: Partial<OrderDetail> = {}, locale = "en") {
  row = { ...BASE, ...over }
  render(<NextIntlClientProvider locale={locale} messages={ALL[locale]} timeZone="Asia/Baku" onError={(error) => { throw error }}><PurchaseOrderPage /></NextIntlClientProvider>)
  await settle()
}
const press = async (id: string) => { fireEvent.click(screen.getByTestId(id)); await settle() }
const type = async (box: HTMLElement, value: string) => { fireEvent.change(box, { target: { value } }); await settle() }
const text = (id: string) => screen.getByTestId(id).textContent ?? ""
const acts = () => [...document.querySelectorAll("[data-testid^=order-act-]")].map((one) => one.getAttribute("data-testid")!.slice(10))
const URL_ = "/api/v1/procurement/orders/o1"

describe("how an order stands", () => {
  const of = (over: Partial<OrderDetail>, may = BUYER) => orderGroup({ ...BASE, ...over }, may)
  it("follows the status, the deal and the date", () => {
    expect(of({})).toBe("draft"); expect(of({ totalAmount: "0" })).toBe("empty"); expect(of({ totalAmount: null })).toBe("draft")
    expect(of({ status: "pending_approval" })).toBe("waiting"); expect(of({ status: "pending_approval" }, { ...READER, decide: true })).toBe("decide")
    expect(of({ status: "in_transit", late: true })).toBe("late")
    // It waits for us to send it: the supplier is not late.
    expect(of({ status: "approved", late: true })).toBe("approved")
    expect(of({ status: "sent", dealChangedAt: at(0) })).toBe("changed"); expect(of({ status: "sent", dealChangedAt: at(0) }, READER)).toBe("sent")
    expect(of({ status: "received", dealChangedAt: at(0) })).toBe("received")
  })
  it("offers what the server would take, first what to do now", () => {
    const band = (over: Partial<OrderDetail>, may = BUYER) => bandActs({ ...BASE, ...over }, may)
    expect(band({})).toEqual(["submit"]); expect(band({ totalAmount: "0" })).toEqual(["lines"])
    expect(band({ status: "rejected" })).toEqual(["lines", "submit"])
    expect(band({ status: "sent" })).toEqual(["receive", "in_production", "in_transit"])
    expect(band({ status: "sent", dealChangedAt: at(0) })).toEqual(["seen", "receive", "in_production", "in_transit"])
    // Someone who approves without being a purchaser is not stopped by a change in the deal.
    expect(band({ status: "pending_approval", dealChangedAt: at(0) }, { ...READER, decide: true })).toEqual(["approve", "reject"])
    for (const one of ["draft", "pending_approval", "approved", "sent", "partially_received", "received", "cancelled"]) expect([...allowedActs({ ...BASE, status: one }, READER)]).toEqual([])
    expect(allowedActs({ ...BASE, status: "partially_received" }, BUYER).has("cancel")).toBe(false)
    expect(allowedActs({ ...BASE, status: "sent" }, { ...BUYER, prices: false }).has("email")).toBe(false)
    expect(dueOf({ quantity: "0.3", receivedQuantity: "0.1" })).toBe(0.2)
    expect(refusalKey(403, "NOT_YOUR_STEP")).toBe("notYours"); expect(refusalKey(409, "OVER_RECEIPT")).toBe("over"); expect(refusalKey(409, "NOT_RECEIVABLE")).toBe("moved")
  })
  it("ticks only the steps the order went through", () => {
    // Received straight after approval: nobody pressed «sent».
    expect(wayOf({ ...BASE, status: "received", submittedAt: at(-4), approvedAt: at(-3), receivedAt: at(0) }).passed).toEqual([true, true, true, false, false, false])
    expect(wayOf({ ...BASE, status: "draft", submittedAt: at(-4) })).toMatchObject({ current: 0, at: [BASE.createdAt, null, null, null, null, null] })
  })
  it("is not late on the expected day itself", () => {
    const due = new Date("2026-12-28T00:00:00Z"), late = (now: string) => isLate({ status: "sent", expectedDeliveryAt: due }, new Date(now))
    expect(late("2026-12-28T09:00:00Z")).toBe(false); expect(late("2026-12-28T23:59:00Z")).toBe(false); expect(late("2026-12-29T00:00:01Z")).toBe(true)
  })
})

describe("the card", () => {
  it("sends a draft for approval and names who decides", async () => {
    await show(); await press("order-act-submit")
    expect(sent).toEqual([{ url: `${URL_}/actions`, method: "POST", body: { action: "submit" } }])
    cleanup(); await show({ status: "pending_approval", approvals: [step({ status: "approved", actedById: "u-boss", actedAt: at(0) }), step({ id: "s2", stepNo: 2, approverRole: "finance" })] })
    expect(text("order-sub")).toContain("Finance. Step 2 of 2"); expect(text("order-sub")).toContain("another person")
    expect(acts()).toEqual([]); expect(text("order-step-s1")).toContain("Kamran")
  })

  it("rejects only with a reason", async () => {
    Object.assign(session.data.user, { id: "u-boss", role: "manager" })
    await show({ status: "pending_approval", approvals: [step()] })
    expect(acts()).toEqual(["approve", "reject"])
    await press("order-act-reject")
    expect(screen.getByTestId<HTMLButtonElement>("order-ask-yes").disabled).toBe(true)
    await type(screen.getByTestId("order-ask-text"), "Too dear")
    await press("order-ask-yes")
    expect(sent[0].body).toEqual({ action: "reject", comment: "Too dear" })
    cleanup(); await show({ status: "rejected", approvals: [step({ status: "rejected", actedById: "u-boss", actedAt: at(0), comment: "Too dear" })] })
    expect(text("order-sub")).toContain("Kamran: “Too dear”")
  })

  it("asks why the date moved once the supplier has the order, and not before", async () => {
    await show({ status: "sent" }); await press("record-more"); await press("order-more-date")
    expect(screen.getByTestId<HTMLButtonElement>("order-ask-yes").disabled).toBe(true)
    await type(screen.getByTestId("order-ask-day"), "2030-01-15"); await type(screen.getByTestId("order-ask-text"), "Fabric")
    await press("order-ask-yes")
    expect(sent[0]).toEqual({ url: URL_, method: "PATCH", body: { expectedDeliveryAt: "2030-01-15", deliveryNote: "Fabric" } })
    cleanup(); await show({ status: "approved" }); await press("record-more"); await press("order-more-date")
    expect(screen.queryByTestId("order-ask-text")).toBeNull()
  })

  it("receives what is still due, and no more", async () => {
    await show({ status: "in_transit", items: [BASE.items[0], { ...BASE.items[1], receivedQuantity: "1" }] })
    await press("order-act-receive")
    const yes = () => screen.getByTestId<HTMLButtonElement>("order-receive-yes")
    expect(yes().disabled).toBe(true)
    await type(document.getElementById("receive-i2")!, "4"); expect(yes().disabled).toBe(true)
    await press("order-receive-all"); await press("order-receive-yes")
    expect(sent).toEqual([{ url: `${URL_}/receive`, method: "POST", body: { items: [{ itemId: "i1", quantity: 1 }, { itemId: "i2", quantity: 3 }] } }])
  })

  it("sends with a letter or without, and says when the letter did not leave", async () => {
    await show({ status: "approved" }); await press("order-act-send"); await press("order-send-mail"); await press("order-send-yes")
    expect(sent[0].body).toEqual({ action: "send" })
    await press("order-act-send"); answer = { status: 200, body: { data: { status: "sent", emailed: false } } }; await press("order-send-yes")
    expect(sent[1].body).toEqual({ action: "send", emailTo: "wood@example.com", emailLang: "en" })
    expect(said.error).toHaveBeenLastCalledWith("The order is marked sent, but the e-mail did not go")
    cleanup(); await show({ status: "sent" }); await press("record-more"); await press("order-more-email")
    answer = { status: 502, body: { success: false, data: { emailed: false } } }; await press("order-send-yes")
    expect(sent[2].url).toBe(`${URL_}/email`)
    expect(said.error).toHaveBeenLastCalledWith("The letter did not go. Check the address and try again.")
  })

  it("says a refusal in the reader's words, never the server's", async () => {
    answer = { status: 409, body: { error: "A received order cannot become in_transit", code: "BAD_TRANSITION" } }
    await show({ status: "in_production" }, "ru"); await press("order-act-in_transit")
    expect(said.error).toHaveBeenCalledWith("Заказ уже изменил кто-то другой. Показываю, как он стоит сейчас.")
  })

  it("the history says who, what came and why", async () => {
    await show({ status: "cancelled", cancelReason: "Found cheaper", events: [
      { id: "e3", type: "status", fromStatus: "sent", toStatus: "cancelled", actorId: "u-boss", data: { comment: "Found cheaper" }, createdAt: at(0) },
      { id: "e2", type: "receipt", fromStatus: "sent", toStatus: "partially_received", actorId: "u-buyer", data: { items: [{ itemId: "i2", quantity: 2 }], note: null }, createdAt: at(-1) },
      ...BASE.events] })
    expect(text("order-event-status")).toMatch(/Cancelled.*Found cheaper.*Kamran/)
    expect(text("order-event-receipt")).toContain("Banner: 2 pcs")
    expect(text("order-sub")).toBe("Found cheaper"); expect(acts()).toEqual([])
  })

  it("sales follows the order without a price or a button", async () => {
    Object.assign(session.data.user, { id: "u-sales", role: "sales" })
    await show({ status: "sent", totalAmount: null, items: BASE.items.map((item) => ({ ...item, unitPrice: null, total: null })) })
    expect(document.body.textContent).not.toMatch(/₼|0\.00/)
    expect(acts()).toEqual([]); expect(screen.queryByTestId("order-pdf")).toBeNull(); expect(screen.queryByTestId("record-more")).toBeNull()
  })

  it("tells an order that is not there from one that did not open, and opens it on a press", async () => {
    status = 404; await show(); expect(screen.getByTestId("order-missing")).toBeTruthy(); cleanup()
    status = 500; await show(); status = 200
    fireEvent.click(screen.getByTestId("order-failed").querySelector("button")!); await settle()
    expect(screen.getByTestId("order-hero")).toBeTruthy()
  })

  it.each(["az", "ru", "en"])("has every word in %s", async (locale) => {
    const step2 = [step({ approverRole: null, approverUserId: "gone" })]
    for (const over of [{}, { totalAmount: "0" }, { status: "pending_approval", approvals: step2 }, { status: "rejected", approvals: [step({ status: "rejected", actedAt: at(0) })] }, { status: "approved", revision: 2, approvalHistory: [step({ status: "rejected", actedAt: at(-1), comment: "No" })] }, { status: "sent" }, { status: "in_production" }, { status: "in_transit", expectedDeliveryAt: null },
      { status: "partially_received", events: [{ id: "x", type: "overdue", fromStatus: null, toStatus: null, actorId: null, data: {}, createdAt: at(0) }, { id: "y", type: "emailed", fromStatus: null, toStatus: null, actorId: null, data: { to: "a@example.com", ok: false }, createdAt: at(0) }, { id: "z", type: "delivery_date", fromStatus: null, toStatus: null, actorId: null, data: { to: at(3), note: "x" }, createdAt: at(0) }, { id: "w", type: "approval", fromStatus: null, toStatus: null, actorId: null, data: { stepNo: 1, decision: "approve" }, createdAt: at(0) }] },
      { status: "sent", late: true, expectedDeliveryAt: at(-3) }, { status: "received", receivedAt: at(0) }, { status: "cancelled" }, { status: "sent", dealChangedAt: at(0) }] as Partial<OrderDetail>[]) {
      await show(over, locale)
      expect(document.body.textContent).not.toContain("procurement.")
      cleanup()
    }
  })
})
