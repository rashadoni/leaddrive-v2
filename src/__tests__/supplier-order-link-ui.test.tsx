// @vitest-environment jsdom
/** Stage 2 of docs/module-plans/procurement-merge.md on the screen: the supplier's page of an order, and what the card says of it, of the goods and of the bill. The real components and words; the server is `fetch`. */
import { act } from "react"
import { NextIntlClientProvider } from "next-intl"
import { cleanup, fireEvent, render } from "./helpers/dom"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { bandActs, orderGroup, type OrderDetail } from "@/components/procurement/order-card/model"
import { SupplierOrder } from "@/components/procurement/supplier/supplier-order"
import { checkBills } from "@/lib/finance/order-check"
import { readOrderWord, type SupplierOrderView } from "@/lib/procurement/order-link/rules"
import { spreadOver, statusAfterReceipt } from "@/lib/procurement/receipt-rules"
import az from "../../messages/az.json"

const push = vi.hoisted(() => vi.fn())
const session = vi.hoisted(() => ({ data: { user: { id: "u1", organizationId: "o", role: "admin", modules: { procurement: true, warehouse: true, finance: true } } } }))
vi.mock("next/navigation", () => ({ useParams: () => ({ id: "o1" }), useRouter: () => ({ push }) }))
vi.mock("next-auth/react", () => ({ useSession: () => session }))
vi.mock("@/components/help/help-button", () => ({ HelpButton: () => null }))
vi.mock("@/components/mcp-connect/made-through", () => ({ MadeThrough: () => null }))
import PurchaseOrderPage from "@/app/(dashboard)/procurement/orders/[id]/page"

const day = (shift: number) => { const date = new Date(); date.setDate(date.getDate() + shift); return date.toLocaleDateString("en-CA") }
const settle = async () => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) }) }
const get = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`)!
const press = async (id: string) => { fireEvent.click(get(id)); await settle() }
const type = async (id: string, value: string) => { fireEvent.change(get(id), { target: { value } }); await settle() }

let view: SupplierOrderView, row: OrderDetail, money: unknown, receiving: unknown, sent: { url: string; method: string; body: unknown }[]
const ITEM = { unit: "ədəd", total: "600", requestItemId: null, dealLineItemId: null }
const ORDER = {
  id: "o1", number: "PO-0007", status: "sent", currency: "AZN", totalAmount: "1000", revision: 1, createdAt: `${day(-4)}T08:00:00Z`, submittedAt: `${day(-4)}T08:00:00Z`, approvedAt: `${day(-3)}T08:00:00Z`, sentAt: `${day(-3)}T08:00:00Z`, receivedAt: null, expectedDeliveryAt: `${day(6)}T00:00:00Z`,
  late: false, dealChangedAt: null, note: null, cancelReason: null, createdById: "u1", supplier: { id: "s", name: "Nümunə Mebel MMC", email: null, phone: "0501112233" }, people: { u1: "Aynur" }, deal: null, request: null, linked: true, files: [],
  items: [{ ...ITEM, id: "a", name: "Ofis stulu", quantity: "10", unitPrice: "60", receivedQuantity: "0" }, { ...ITEM, id: "b", name: "Masa 140x70", quantity: "4", unitPrice: "100", total: "400", receivedQuantity: "0" }], approvals: [], approvalHistory: [], events: [],
} as unknown as OrderDetail
beforeEach(() => {
  sent = []; push.mockReset()
  view = { state: "open", number: "PO-0007", buyer: { name: "«Nümunə Ofis» MMC", phone: "+994501112233", email: "b@n.example", person: "Aynur", address: "Bakı, Nizami 12" }, supplier: "Nümunə Mebel MMC", lang: "az", note: "Lift var", day: day(6), today: day(0), currency: "AZN", total: 1000, items: [{ id: "a", name: "Ofis stulu", unit: "ədəd", quantity: 10, price: 60, total: 600, received: 0 }, { id: "b", name: "Masa", unit: null, quantity: 4, price: 100, total: 400, received: 0 }], answer: null, shippedAt: null, files: [] }
  row = ORDER; money = { order: { currency: "AZN", ordered: 1000, received: 0, billed: 0, paid: 0 }, bills: [], likely: [] }
  receiving = { mayWrite: true, refusal: null, documents: [], warehouses: [{ id: "w1", name: "Əsas anbar" }, { id: "w2", name: "Mağaza" }], organizations: [{ id: "l", name: "Nümunə" }], lines: [{ id: "a", name: "Ofis stulu", unit: "ədəd", due: 10, item: { id: "p1", name: "Stul ofis", unit: "ədəd" }, sure: true }, { id: "b", name: "Masa 140x70", unit: "ədəd", due: 4, item: null, sure: false }] }
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? "GET", json = (data: unknown, status = 200) => new Response(JSON.stringify({ success: true, data }), { status })
    if (method === "GET") return json(url.includes("supplier-orders") ? view : url.endsWith("/receipt") ? receiving : url.includes("/payables/orders/") ? money : url.includes("nomenclature") ? { items: [{ id: "p2", name: "İş masası", unit: "ədəd" }] } : row)
    const body = JSON.parse(String(init?.body ?? "null")); sent.push({ url, method, body })
    if (url.includes("supplier-orders")) { if (body.action === "ship") view = { ...view, shippedAt: new Date().toISOString() }; else view = { ...view, answer: { what: body.action === "confirm" ? "confirmed" : body.action === "refuse" ? "refused" : "other_day", at: new Date().toISOString(), day: body.day, contact: body.contact, note: body.note } } }
    return json(url.endsWith("/receipt") ? { id: "d", href: "/warehouse/receipts/d" } : { ok: true })
  }))
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })
const card = async (over: Partial<OrderDetail> = {}) => { row = { ...ORDER, ...over }; render(<NextIntlClientProvider locale="az" messages={az as never} timeZone="Asia/Baku" onError={(error) => { throw error }}><PurchaseOrderPage /></NextIntlClientProvider>); await settle() }

describe("the supplier's page of an order", () => {
  const show = async (lang: "az" | "ru" | "en" | null = null) => { render(<SupplierOrder token={"a".repeat(64)} initialLang={lang} />); await settle() }
  it("confirms by one press, then says that the goods have left", async () => {
    await show()
    expect(get("order-page-title").textContent).toBe("«Nümunə Ofis» MMC sizə sifariş verir"); expect(get("order-page-total").textContent).toContain("1\u00a0000,00")
    await press("order-page-confirm")
    expect(sent[0].body).toMatchObject({ action: "confirm" }); expect(get("order-page-title").textContent).toBe("Sifarişi təsdiq etmisiniz"); expect(get("order-page-ask")).toBeNull()
    await press("order-page-ship")
    expect(sent[1].body).toMatchObject({ action: "ship" }); expect(get("order-page").dataset.state).toBe("shipped"); expect(get("order-page-ship")).toBeNull()
  })
  it("asks for the day or the reason before it sends, and lets the answer be changed", async () => {
    await show("ru")
    await press("order-page-other_day"); await press("order-page-send")
    expect(get("order-page-problem").textContent).toContain("Выберите день"); expect(sent).toEqual([])
    await press("order-page-days-7"); await press("order-page-send")
    expect(sent[0].body).toMatchObject({ action: "other_day", day: day(7) })
    await press("order-page-again"); await press("order-page-refuse"); await press("order-page-send")
    expect(get("order-page-problem").textContent).toBe("Напишите причину.")
    await type("order-page-why", "Нет товара"); await press("order-page-send")
    expect(sent[1].body).toMatchObject({ action: "refuse", note: "Нет товара" })
  })
  it("only reads once the order is closed", async () => {
    view = { ...view, state: "cancelled" }; await show("en")
    expect(get("order-page-title").textContent).toBe("The order is cancelled"); for (const id of ["ask", "attach", "ship"]) expect(get(`order-page-${id}`)).toBeNull()
  })
})

describe("the card of the order", () => {
  it("says first what the supplier waits for, and agrees to their day with one press", async () => {
    await card({ supplierAnswer: "other_day", supplierAnsweredAt: `${day(0)}T08:00:00Z`, supplierDay: `${day(9)}T00:00:00.000Z`, supplierContact: "Leyla", supplierNote: "Yol bağlıdır" })
    expect(get("order-state").textContent).toBe("Təchizatçı başqa gün istəyir"); expect(get("order-supplier-state").dataset.state).toBe("other_day"); expect(get("order-supplier").textContent).toContain("«Yol bağlıdır»")
    await press("order-act-agree_day")
    expect(sent[0]).toMatchObject({ method: "PATCH", body: { expectedDeliveryAt: `${day(9)}T00:00:00.000Z`, deliveryNote: "Təchizatçının dediyi gün" } })
    expect(orderGroup({ ...ORDER, supplierAnswer: "refused" }, { purchase: false, prices: false, decide: false })).toBe("sent")
  })
  it("takes the goods onto the warehouse: an item nobody has named is asked about, the rest stands", async () => {
    await card()
    expect(bandActs(ORDER, { purchase: true, prices: true, decide: false, stock: true })).toEqual(["stock", "in_production", "in_transit"])
    await press("order-act-stock"); await press("to-warehouse-save")
    expect(get("to-warehouse-b").textContent).toContain("Bu malın anbarda hansı olduğunu seçin."); expect(sent).toEqual([])
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 300)) }); await settle()
    await press("item-p2"); await type("to-warehouse-quantity-a", "7,5"); await act(async () => { const place = get("to-warehouse-place") as HTMLSelectElement; place.value = "w2"; place.dispatchEvent(new Event("change", { bubbles: true })) }); await press("to-warehouse-save")
    expect(sent[0].body).toEqual({ warehouseId: "w2", legalEntityId: "l", lines: [{ orderItemId: "a", itemId: "p1", quantity: 7.5 }, { orderItemId: "b", itemId: "p2", quantity: 4 }] })
    expect(push).toHaveBeenCalledWith("/warehouse/receipts/d")
  })
  it("shows the bill that is stopped and offers one that may belong here", async () => {
    money = { order: { currency: "AZN", ordered: 1000, received: 0, billed: 600, paid: 0 }, bills: [{ id: "x", number: "F-1", day: day(-1), total: 600, paid: 0, currency: "AZN", status: "pending", problem: "early", excess: 600, blocked: true }], likely: [{ kind: "eqaime", id: "e", number: "MT1", day: day(-1), total: 400, currency: "AZN" }, { kind: "bill", id: "y", number: "F-2", day: day(-1), total: 100, currency: "AZN" }] }
    await card()
    expect(get("papers-stopped").textContent).toContain("gələn maldan 600"); expect(get("papers-open-stopped").getAttribute("href")).toBe("/finance/pay/bill-x")
    expect(get("papers-take-e").getAttribute("href")).toBe("/finance/pay/new?of=eqaime-e&order=o1"); expect(get("papers-new-bill").getAttribute("href")).toBe("/finance/pay/new?order=o1")
    await press("papers-take-y"); expect(sent[0]).toMatchObject({ url: "/api/finance/payables/y/order", method: "PUT", body: { orderId: "o1" } })
  })
  it("draws neither the warehouse nor the money where the company has no such module", async () => {
    session.data.user.modules = { procurement: true } as never
    try { await card(); expect(get("order-papers")).toBeNull(); expect(get("order-act-receive")).not.toBeNull() } finally { session.data.user.modules = { procurement: true, warehouse: true, finance: true } }
  })
})

describe("the rules", () => {
  it("lets a delivery be billed once: of two bills the later one is stopped", () => {
    const bill = (id: string, total: number, over = {}) => ({ id, total, currency: "AZN", supplierId: "s", draft: false, allowed: null as number | null, ...over })
    const of = (received: number, ...bills: ReturnType<typeof bill>[]) => [...checkBills({ currency: "AZN", supplierId: "s", ordered: 1000, received }, bills).values()].map((one) => [one.problem, one.excess, one.blocked])
    expect(of(600, bill("a", 600), bill("b", 600))).toEqual([[null, 0, false], ["over", 200, true]])
    expect(of(600, bill("a", 600), bill("b", 400))).toEqual([[null, 0, false], ["early", 400, true]])
    expect(of(1000, bill("a", 1000.03))).toEqual([[null, 0, false]])
    expect(of(0, bill("a", 500, { allowed: 500 }))).toEqual([["early", 500, false]]); expect(of(0, bill("a", 700, { allowed: 500 }))).toEqual([["early", 700, true]])
    expect(of(1000, bill("a", 100, { currency: "USD" }), bill("b", 1000))).toEqual([["currency", 100, true], [null, 0, false]])
  })
  it("spreads a document over the lines and never above the order", () => {
    const line = (id: string, quantity: number, byHand = 0, productId: string | null = "p") => ({ id, productId, quantity, byHand })
    expect([...spreadOver([line("a", 5), line("b", 5, 2), line("c", 3, 0, null)], new Map([["p", 9]]))]).toEqual([["a", 5], ["b", 3], ["c", 0]])
    expect(statusAfterReceipt([{ quantity: 1, received: 0 }], { shippedAt: null, sentAt: new Date() })).toBe("sent"); expect(statusAfterReceipt([{ quantity: 1, received: 0 }], { shippedAt: null, sentAt: null })).toBe("approved")
  })
  it("reads only words it knows", () => {
    expect(readOrderWord({ action: "delete" }, "2026-12-29")).toEqual({ ok: false, code: "BAD_REQUEST" }); expect(readOrderWord({ action: "other_day", day: "2026-13-40" }, "2026-12-29")).toEqual({ ok: false, code: "DAY" })
    expect(readOrderWord({ action: "confirm", day: "2027-01-01", note: " ok " }, "2026-12-29")).toEqual({ ok: true, word: { action: "confirm", day: null, contact: null, note: "ok" } })
  })
})
