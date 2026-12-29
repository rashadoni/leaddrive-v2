// @vitest-environment jsdom
/** Stage 5 of docs/module-plans/procurement-merge.md on the screen: how papers stand, the stars, the card of a supplier with its papers and prices, one question about the goods, and the page where a supplier sends papers. The real components and words; the server is `fetch`. */
import { act } from "react"
import { NextIntlClientProvider } from "next-intl"
import { cleanup, fireEvent, render } from "./helpers/dom"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { SupplierPapers as PapersPage } from "@/components/procurement/supplier/supplier-papers"
import { SupplierCardPage } from "@/components/procurement/supplier-card/card"
import { OnlyApproved } from "@/components/procurement/supplier-card/only-approved"
import { OrderQuality } from "@/components/procurement/supplier-card/quality"
import { blockOf, coveredBy, doubtsOf, isAsked, paperState, ratingOf, supplierGroup, type StandingPrice } from "@/lib/procurement/supplier-card/rules"
import az from "../../messages/az.json"

const push = vi.hoisted(() => vi.fn())
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }))
vi.mock("@/components/help/help-button", () => ({ HelpButton: () => null }))

const settle = async () => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) }) }
const get = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`)!
const press = async (id: string) => { fireEvent.click(get(id)); await settle() }
const type = async (id: string, value: string) => { fireEvent.change(get(id), { target: { value } }); await settle() }
const attach = async (id: string) => { Object.defineProperty(get(id), "files", { configurable: true, value: [new File(["%PDF-1.4"], "sened.pdf", { type: "application/pdf" })] }); await act(async () => { get(id).dispatchEvent(new Event("change", { bubbles: true })) }); await settle() }
const show = async (node: React.ReactNode) => { render(<NextIntlClientProvider locale="az" messages={az as never} timeZone="Asia/Baku" onError={(error) => { throw error }}>{node}</NextIntlClientProvider>); await settle() }
let answers: (url: string, method: string, body: unknown) => { status?: number; data?: unknown; code?: string }, sent: { url: string; method: string; body: Record<string, unknown> }[]
beforeEach(() => {
  sent = []; push.mockReset()
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? "GET", body = typeof init?.body === "string" ? JSON.parse(init.body) : init?.body instanceof FormData ? Object.fromEntries([...init.body.entries()].map(([key, value]) => [key, value instanceof File ? value.name : value])) : null
    if (method !== "GET") sent.push({ url, method, body })
    const out = answers(url, method, body)
    return new Response(JSON.stringify({ data: out.data, code: out.code }), { status: out.status ?? 200 })
  }))
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

const T = "2027-01-10", facts = { sentAt: "2027-01-01T00:00:00Z", acceptedAt: "2027-01-02T00:00:00Z", refusedReason: null, validUntil: null as string | null, wantedAt: null as string | null }
const price = (over: Partial<StandingPrice>): StandingPrice => ({ id: "p", supplierId: "s", name: "Kağız", unit: "qutu", productId: null, price: 5, currency: "AZN", validUntil: "2027-02-01", ...over })

describe("the rules of a supplier", () => {
  it("tells how a paper stands and whether it is waited for", () => {
    const states = [{ ...facts, sentAt: null, acceptedAt: null }, { ...facts, acceptedAt: null }, { ...facts, acceptedAt: null, refusedReason: "x" }, facts, { ...facts, validUntil: "2027-02-09" }, { ...facts, validUntil: "2027-02-10" }, { ...facts, validUntil: "2027-01-10" }, { ...facts, validUntil: "2027-01-09" }]
    expect(states.map((one) => paperState(one, T))).toEqual(["wanted", "fresh", "refused", "ok", "expiring", "ok", "expiring", "expired"])
    expect(states.map((one) => isAsked(one, T))).toEqual([true, false, true, false, false, false, false, true]); expect(isAsked({ ...facts, wantedAt: "2027-01-03T00:00:00Z" }, T)).toBe(true)
    expect(doubtsOf({ taxBad: true, checked: true, papers: ["ok", "fresh"] })).toEqual(["tax", "papers"]); expect(doubtsOf({ taxBad: false, checked: true, papers: ["ok", "expiring"] })).toEqual([])
    expect([blockOf("closed", false), blockOf(null, false), blockOf(null, true), blockOf("approved", true)]).toEqual(["SUPPLIER_CLOSED", null, "SUPPLIER_NOT_APPROVED", null])
    expect(supplierGroup({ decision: "approved", checked: true, papers: ["fresh"] })).toBe("papers"); expect(supplierGroup({ decision: null, checked: false, papers: ["wanted"] })).toBe("new")
  })
  it("gives stars only from three facts on, and never counts what nobody measured", () => {
    const order = (received: string | null, mark: number | null = null) => ({ expected: "2027-01-05", received, closed: received !== null, mark })
    expect(ratingOf("s", [], [], T)).toEqual({ onTime: null, price: null, quality: null, stars: null })
    expect(ratingOf("s", [order("2027-01-05"), order("2027-01-06")], [], T)).toMatchObject({ onTime: { good: 1, of: 2 }, stars: null })
    // The third is late and has not come at all.
    expect(ratingOf("s", [order("2027-01-05"), order("2027-01-04"), order(null)], [], T)).toMatchObject({ onTime: { good: 2, of: 3 }, stars: 3.7 })
    // Alone in a line there is nobody to be compared with; another currency is another line.
    expect(ratingOf("s", [], [{ supplierId: "s", currency: "AZN", itemId: "a", price: 9 }, { supplierId: "x", currency: "USD", itemId: "a", price: 1 }], T).price).toBeNull()
  })
  it("covers a request only by whole, valid prices of one currency", () => {
    const lines = [{ id: "1", name: "KAĞIZ", unit: "qutu", productId: null, quantity: 3 }, { id: "2", name: "Lift", unit: null, productId: "lift", quantity: 1 }]
    const lift = price({ id: "l", name: "başqa ad", unit: null, productId: "lift", price: 100 })
    expect(coveredBy(lines, [price({}), lift], T)).toEqual([{ supplierId: "s", currency: "AZN", total: 115 }])
    expect([coveredBy(lines, [price({})], T), coveredBy(lines, [price({ validUntil: "2027-01-09" }), lift], T), coveredBy(lines, [price({ currency: "USD" }), lift], T), coveredBy([], [lift], T)]).toEqual([[], [], [], []])
  })
})

const paper = (kind: string, state: string, more: object = {}) => ({ id: kind, kind, name: "", state, asked: state === "wanted" || state === "refused", bySupplier: true, sentAt: state === "wanted" ? null : "2027-01-02T08:00:00Z", validUntil: null, refusedReason: null, files: state === "wanted" ? [] : [{ id: `f-${kind}`, name: "sened.pdf" }], ...more })
const card = (over: object = {}) => ({
  id: "s1", name: "Nümunə Təchizat MMC", voen: "1234567890", director: "Rauf", phone: "+994501112233", email: "info@numune.example", website: null, address: "Bakı", city: "Bakı", description: null, status: "active",
  group: "decide", decision: null, decisionReason: null, decidedAt: null, decidedBy: null, doubts: ["papers"], block: null, check: null, papers: [paper("registration", "ok"), paper("licence", "fresh", { validUntil: "2027-03-01" }), paper("bank", "wanted")], papersLink: "https://x.example/supplier/papers/1", papersAskedAt: null, papersEmailedAt: null, papersOpenedAt: null,
  rating: { onTime: { good: 4, of: 5 }, price: { above: 3, of: 12 }, quality: { good: 3, of: 4 }, stars: 4.3 }, prices: [{ ...price({ id: "p1", validUntil: "2099-01-01" }), expired: false }, { ...price({ id: "p2", name: "Qələm", price: 0.75, validUntil: "2020-01-01" }), expired: true }], bought: [{ name: "Toner", unit: "ədəd", price: 45, currency: "AZN" }],
  orders: [{ id: "o1", number: "PO-0001", status: "received", currency: "AZN", totalAmount: 500, at: "2027-01-02T08:00:00Z", mark: 3 }], spend: [{ currency: "AZN", totalAmount: 12500 }], today: T, mayWrite: true, sums: true, ...over,
})

describe("the screens of a supplier", () => {
  it("approves over a doubt only with a reason, and closes with one", async () => {
    answers = (_url, method) => (method === "GET" ? { data: card() } : { data: {} }); await show(<SupplierCardPage id="s1" />)
    expect(get("supplier-state").textContent).toBe("Bu təchizatçı ilə işləyək?"); expect(get("supplier-stars").textContent).toMatch(/4,3.*12.500,00/); expect(get("rate-onTime").textContent).toContain("4 / 5"); expect(get("rate-price").textContent).toContain("+3%")
    await press("supplier-act-approve"); expect(get("supplier-doubts").textContent).toContain("Bütün sənədlər"); expect((get("supplier-ask-yes") as HTMLButtonElement).disabled).toBe(true)
    await type("supplier-why", "Köhnə tərəfdaş"); await press("supplier-ask-yes")
    expect(sent.at(-1)).toMatchObject({ method: "PATCH", body: { act: "decide", decision: "approved", reason: "Köhnə tərəfdaş" } })
  })
  it("asks for papers, takes one and sends one back with words", async () => {
    answers = (_url, method) => (method === "GET" ? { data: card({ group: "papers" }) } : { data: { emailed: true } }); await show(<SupplierCardPage id="s1" />)
    expect(get("supplier-state").textContent).toBe("1 sənədə baxın")
    await press("papers-ask"); expect(["registration", "tax", "bank"].map((one) => get(`papers-kind-${one}`).getAttribute("aria-pressed"))).toEqual(["false", "true", "true"])
    await press("papers-kind-other"); await press("papers-send"); expect(get("papers-problem").textContent).toContain("Sənədin adını"); await type("papers-other", "Etibarnamə"); await press("papers-send")
    expect(sent.at(-1)!.body).toMatchObject({ act: "ask_papers", papers: [{ kind: "tax" }, { kind: "bank" }, { kind: "other", name: "Etibarnamə" }], email: "info@numune.example", lang: "az" })
    await press("paper-accept-licence"); expect(sent.at(-1)!.body).toEqual({ act: "accept_paper", paperId: "licence" })
    await press("paper-refuse-licence"); await type("paper-why", "Oxunmur"); await press("paper-refuse-yes"); expect(sent.at(-1)!.body).toEqual({ act: "refuse_paper", paperId: "licence", reason: "Oxunmur" })
    await press("papers-add"); await press("papers-kind-contract"); await press("papers-until"); expect((get("papers-pick") as HTMLButtonElement).disabled).toBe(true); await type("papers-until-day", "2099-05-01"); await attach("papers-file")
    expect(sent.at(-1)).toMatchObject({ url: "/api/v1/procurement/suppliers/s1/papers", body: { kind: "contract", validUntil: "2099-05-01", file: "sened.pdf" } })
  })
  it("agrees a price from what was bought and orders by prices with one press", async () => {
    answers = (url, method) => (method === "GET" ? { data: card({ group: "approved", decision: "approved" }) } : url.endsWith("/order") ? { data: { id: "o9" } } : { data: {} }); await show(<SupplierCardPage id="s1" />)
    fireEvent.click(get("price-bought").querySelector("button")!); await settle(); expect((get("price-name") as HTMLInputElement).value).toBe("Toner"); await type("price-sum", "42,50"); await press("price-save")
    expect(sent.at(-1)!.body).toMatchObject({ act: "agree_price", name: "Toner", unit: "ədəd", price: 42.5, currency: "AZN" })
    expect(get("price-more-Qələm")).toBeNull(); await press("price-more-Kağız"); await type("price-count-Kağız", "12"); expect(get("price-order").textContent).toContain("60,00")
    await press("price-order-yes"); expect(sent.at(-1)!.body).toEqual({ lines: [{ priceId: "p1", quantity: 12 }] }); expect(push).toHaveBeenCalledWith("/procurement/orders/o9")
  })
  it("shows a reader neither papers nor prices, and a new supplier what to do first", async () => {
    answers = () => ({ data: card({ mayWrite: false, sums: false, papers: [], prices: [], bought: [], spend: [], group: "new" }) }); await show(<SupplierCardPage id="s1" />)
    expect(get("supplier-papers")).toBeNull(); expect(get("supplier-prices")).toBeNull(); expect(document.querySelectorAll('[data-testid^="supplier-act-"]')).toHaveLength(0); expect(document.body.textContent).not.toContain("₼"); cleanup()
    answers = () => ({ data: card({ voen: null, group: "new", papers: [], rating: { onTime: null, price: null, quality: null, stars: null } }) }); await show(<SupplierCardPage id="s1" />)
    await press("supplier-act-voen"); await type("supplier-field-voen", "1234567891"); await press("supplier-save"); expect(sent.at(-1)!.body).toEqual({ act: "contact", voen: "1234567891" })
  })
  it("asks one question about the goods; a bad answer may say what was wrong", async () => {
    answers = () => ({}); const changed = vi.fn()
    await show(<OrderQuality order={{ id: "o1", status: "sent" }} mayMark onChanged={changed} />); expect(get("order-quality")).toBeNull(); cleanup()
    await show(<OrderQuality order={{ id: "o1", status: "received" }} mayMark onChanged={changed} />); await press("quality-1"); await type("quality-note", "Sınıq"); await press("quality-send"); await press("quality-3")
    expect(sent.map((one) => one.body)).toEqual([{ mark: 1, note: "Sınıq" }, { mark: 3 }]); expect(changed).toHaveBeenCalledTimes(2)
  })
  it("takes a paper from the supplier with its last day and says what is left", async () => {
    let papers = [{ id: "a", kind: "licence", name: "", asked: true, state: "refused", validUntil: null, refusedReason: "Oxunmur", file: null }, { id: "b", kind: "tax", name: "", asked: false, state: "ok", validUntil: null, refusedReason: null, file: null }]
    answers = (_url, method) => { if (method === "POST") { papers = papers.map((one) => ({ ...one, asked: false, state: "fresh" })); return {} } return { data: { buyer: { name: "«Nümunə» MMC", phone: "+994501112233", email: null, person: "Aynur" }, supplier: "Təchizat", lang: "az", today: T, papers } } }
    await show(<PapersPage token={"a".repeat(64)} initialLang={null} />)
    expect(get("papers-page-title").textContent).toContain("sənədlərinizi gözləyir"); expect(get("papers-page-licence").textContent).toContain("Oxunmur"); expect(get("papers-page-tax")).toBeNull()
    await press("papers-page-end-a"); await press("papers-page-send-a"); expect(get("papers-page-problem").textContent).toContain("Bitmə gününü")
    await type("papers-page-day-a", "2027-06-01"); await press("papers-page-send-a"); await attach("papers-page-file")
    expect(sent.at(-1)!.body).toEqual({ file: "sened.pdf", paperId: "a", validUntil: "2027-06-01" }); expect(get("papers-page-title").textContent).toContain("Təşəkkür")
  })
  it("lets an administrator say from whom one may buy", async () => {
    answers = () => ({ data: {} }); const saved = vi.fn(); await show(<OnlyApproved value={false} canEdit onSaved={saved} />); await press("only-approved-on")
    expect(sent[0].body).toEqual({ onlyApprovedSuppliers: true }); expect(saved).toHaveBeenCalledWith(true)
  })
})
