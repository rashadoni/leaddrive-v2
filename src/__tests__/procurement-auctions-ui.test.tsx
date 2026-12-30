// @vitest-environment jsdom
/** Stage 6 of docs/module-plans/procurement-merge.md on the screen: the rules of an auction, a new one, its live card and the supplier's page. The real components and words; the server is `fetch`. */
import { act } from "react"
import { NextIntlClientProvider } from "next-intl"
import { cleanup, fireEvent, render } from "./helpers/dom"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { AuctionCardPage } from "@/components/procurement/auction/card"
import { clockText } from "@/components/procurement/auction/clock"
import { NewAuction } from "@/components/procurement/auction/new-auction"
import { bandActs, requestGroup, wantsTender, type RequestDetail } from "@/components/procurement/request-card/model"
import { SupplierOffer } from "@/components/procurement/supplier/supplier-offer"
import { TenderBoard } from "@/components/procurement/tender/board"
import { auctionStage, nextBid, readLines, scaleTo, standings, totalOf, typedMoney, type AuctionCard, type AuctionForSupplier } from "@/lib/procurement/auction/rules"
import type { SupplierOfferView } from "@/lib/procurement/inquiry/rules"
import az from "../../messages/az.json"

const push = vi.hoisted(() => vi.fn())
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }), useSearchParams: () => new URLSearchParams("request=r1") }))
vi.mock("@/components/help/help-button", () => ({ HelpButton: () => null }))

const settle = async () => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) }) }
const get = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`)!
const press = async (id: string) => { fireEvent.click(get(id)); await settle() }
const type = async (id: string, value: string) => { fireEvent.change(get(id), { target: { value } }); await settle() }
const show = async (node: React.ReactNode) => { render(<NextIntlClientProvider locale="az" messages={az as never} timeZone="Asia/Baku" onError={(error) => { throw error }}>{node}</NextIntlClientProvider>); await settle() }
let answers: (url: string, method: string, body: unknown) => { status?: number; data?: unknown; code?: string }, sent: { url: string; method: string; body: Record<string, unknown> }[]
beforeEach(() => {
  sent = []; push.mockReset(); sessionStorage.clear()
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? "GET", body = typeof init?.body === "string" ? JSON.parse(init.body) : null
    if (method !== "GET") sent.push({ url, method, body })
    const out = answers(url, method, body)
    return new Response(JSON.stringify({ data: out.data, code: out.code }), { status: out.status ?? 200 })
  }))
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })
const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString()

describe("the rules of an auction", () => {
  it("goes down by the step, never by less than a qəpik, and keeps the earlier of two equal prices", () => {
    expect([nextBid(1000, 2), nextBid(0.2, 1), nextBid(99.99, 1)]).toEqual([980, 0.19, 98.99])
    const at = (minute: number) => `2027-01-01T10:0${minute}:00Z`
    expect(standings([{ inviteId: "a", total: 900, at: at(2) }, { inviteId: "b", total: 900, at: at(1) }, { inviteId: "a", total: 1000, at: at(0) }]).map((one) => [one.inviteId, one.first, one.count])).toEqual([["b", 900, 1], ["a", 1000, 2]])
  })
  it("spreads a lower total over the lines and never makes the order dearer than the bid", () => {
    for (const total of [999.99, 733.33, 0.07, 1234.56]) for (const items of [[{ requestItemId: "1", quantity: 3, unitPrice: 111.11 }, { requestItemId: "2", quantity: 7, unitPrice: 0.33 }], [{ requestItemId: "1", quantity: 1, unitPrice: 5 }]]) { const own = totalOf(scaleTo(items, total)); expect(own).toBeLessThanOrEqual(total); expect(total - own).toBeLessThanOrEqual(0.01) }
  })
  it("reads what is typed and says when it is", () => {
    expect([typedMoney("1 250,50"), typedMoney(""), typedMoney("beş"), typedMoney("0"), typedMoney("-5")]).toEqual([1250.5, undefined, null, null, null])
    expect(readLines([{ requestItemId: "1", unitPrice: "5" }], [{ id: "1", quantity: 2 }, { id: "2", quantity: 1 }])).toBe("ALL_LINES")
    const of = { status: "set", startAt: "2027-01-01T10:00:00Z", endsAt: "2027-01-01T11:00:00Z", bids: 0 }, at = (hour: string) => Date.parse(`2027-01-01T${hour}:00Z`)
    expect([auctionStage(of, at("09:59")), auctionStage(of, at("10:00")), auctionStage(of, at("11:00")), auctionStage({ ...of, bids: 1 }, at("11:00")), auctionStage({ ...of, status: "decided" }, at("10:30"))]).toEqual(["before", "running", "empty", "ended", "decided"])
    expect([clockText(59_000), clockText(3_725_000), clockText(0)]).toEqual(["0:59", "1:02:05", "0:00"])
  })
  it("takes the request over while it lasts", () => {
    const request = { status: "in_progress", items: [], orders: [], quotes: [], dealChangedAt: null, tenderFrom: null, auction: { stage: "running" } } as unknown as RequestDetail
    expect(requestGroup(request, "2027-01-01")).toBe("auction"); expect(bandActs("auction", { request: true, purchase: true, readOrders: true, best: false })).toEqual(["openAuction"]); expect(wantsTender(request)).toBe(false)
    expect(requestGroup({ ...request, auction: { stage: "empty" } } as unknown as RequestDetail, "2027-01-01")).toBe("quotes")
  })
})

const card = (over: Partial<AuctionCard> & object = {}): AuctionCard & { mayWrite: boolean; sums: boolean } => ({
  id: "a1", number: "AU-0001", title: "Ofis mebeli", stage: "running", startAt: ago(30), endsAt: ago(-12), now: ago(0), asked: 3, bidders: 2, best: 850.5, currency: "AZN", request: { id: "r1", number: "PR-0007" }, inquiryId: "q", stepPct: 2, extendMinutes: 5, extended: 1, saved: 149.5, createdBy: "Aynur", closedBy: null, closedAt: null, reason: null, order: null, contract: null,
  items: [{ name: "Stul", quantity: 10, unit: "ədəd" }, { name: "Masa", quantity: 4, unit: null }],
  suppliers: [{ inviteId: "A", supplierId: "Alfa", name: "Alfa MMC", total: 850.5, first: 1000, bids: 3, place: 1 }, { inviteId: "B", supplierId: "Beta", name: "Beta MMC", total: 900, first: 1100, bids: 2, place: 2 }, { inviteId: "C", supplierId: "Qamma", name: "Qamma MMC", total: null, first: null, bids: 0, place: null }].map((one) => ({ email: null, phone: "+994501112233", opened: true, declined: false, link: "https://x.example/supplier/offer/1", won: false, block: null, ...one })),
  history: [[29, 1000, "Alfa MMC"], [27, 1100, "Beta MMC"], [20, 980, "Alfa MMC"], [11, 900, "Beta MMC"], [4, 850.5, "Alfa MMC"]].map(([minute, total, name]) => ({ at: ago(minute as number), total: total as number, name: name as string })), mayWrite: true, sums: true, ...over,
})

describe("the company's side", () => {
  it("shows the lowest price, the clock and who stands where, and offers no choice before the end", async () => {
    answers = () => ({ data: card() }); await show(<AuctionCardPage id="a1" />)
    expect(get("auction-best").textContent).toContain("850,50"); expect(get("auction-saved").textContent).toContain("149,50"); expect(get("auction-clock").textContent).toMatch(/^1[12]:\d\d$/)
    expect(get("auction-act-decide")).toBeNull(); expect(get("auction-choose-Beta")).toBeNull(); expect(get("auction-chart").querySelectorAll("circle")).toHaveLength(5); expect(get("auction-supplier-Qamma").textContent).toContain("WhatsApp")
  })
  it("orders from the best in two presses, and from another one only with a reason", async () => {
    answers = () => ({ data: card({ stage: "ended", endsAt: ago(1) }) }); await show(<AuctionCardPage id="a1" />)
    await press("auction-act-decide"); expect(get("auction-reason")).toBeNull(); await press("auction-ask-yes")
    expect(sent.at(-1)).toMatchObject({ url: "/api/v1/procurement/auctions/a1", method: "PATCH", body: { act: "decide", inviteId: "A", reason: null } })
    await press("auction-choose-Beta"); expect((get("auction-ask-yes") as HTMLButtonElement).disabled).toBe(true); await type("auction-reason", "Zəmanət"); await press("auction-ask-yes")
    expect(sent.at(-1)!.body).toEqual({ act: "decide", inviteId: "B", reason: "Zəmanət" })
  })
  it("says a refusal in words and hides sums from whoever may not see them", async () => {
    answers = (_url, method) => (method === "GET" ? { data: card({ stage: "ended", endsAt: ago(1) }) } : { status: 409, code: "SUPPLIER_CLOSED" }); await show(<AuctionCardPage id="a1" />)
    await press("auction-act-decide"); await press("auction-ask-yes"); expect(get("auction-ask-problem").textContent).not.toMatch(/SUPPLIER|OTHER/); cleanup()
    answers = () => ({ data: card({ stage: "ended", endsAt: ago(1), best: null, saved: null, history: [], suppliers: card().suppliers.map((one) => ({ ...one, total: null, first: null })), mayWrite: false, sums: false } as never) }); await show(<AuctionCardPage id="a1" />)
    expect(document.body.textContent).not.toMatch(/850|900/); expect(get("auction-act-decide")).toBeNull()
  })
  it("asks for a second supplier, then sends the invitation", async () => {
    answers = (url, method) => (method === "POST" ? { data: { id: "a9", invited: 2, emailed: 2 } } : url.includes("/requests/") ? { data: { id: "r1", number: "PR-0007", title: "Ofis", items: [{ id: "i1", name: "Stul", quantity: "10", unit: "ədəd" }] } } : { data: { suppliers: ["Alfa", "Beta"].map((name) => ({ id: name, name: `${name} MMC`, email: `${name}@s.example`, phone: null })), total: 2 } })
    await show(<NewAuction />); expect((get("auction-title") as HTMLInputElement).value).toBe("Ofis")
    await press("auction-send"); expect(get("auction-problem").textContent).toBeTruthy(); expect(sent).toHaveLength(0)
    for (const name of ["Alfa", "Beta"]) { const own = [...document.querySelectorAll<HTMLElement>("button")].find((one) => one.textContent?.includes(`${name} MMC`))!; fireEvent.click(own); await settle() }
    await press("auction-when-now"); await press("auction-length-120"); await press("auction-step-5"); await press("auction-send")
    expect(sent[0].body).toMatchObject({ requestId: "r1", startAt: null, minutes: 120, stepPct: 5, suppliers: [{ supplierId: "Alfa" }, { supplierId: "Beta" }] }); expect(push).toHaveBeenCalledWith("/procurement/auctions/a9")
  })
  it("stands on the board of tenders, what waits for a person first", async () => {
    answers = (url) => (url.includes("auctions") ? { data: { auctions: [{ ...card({ id: "x1", stage: "running" }) }, { ...card({ id: "x2", stage: "ended" }) }], mayWrite: true } } : { data: { tenders: [], mayWrite: true } })
    await show(<TenderBoard />); const text = document.body.innerHTML; expect(get("auction-x2")).toBeTruthy(); expect(text.indexOf("auction-x2")).toBeLessThan(text.indexOf("auction-x1"))
  })
})

const room = (over: Partial<AuctionForSupplier> = {}): SupplierOfferView => ({
  state: "open", number: "PR-0007", buyer: { name: "«Nümunə» MMC", phone: "+994501112233", email: "buy@n.example", person: "Leyla" }, supplier: "Beta MMC", lang: "az", message: null, dueAt: ago(-12), neededBy: null, today: "2027-01-10", currency: "AZN", files: [], ownFiles: [], answer: null, declined: null, ordered: false,
  items: [{ id: "i1", name: "Stul", quantity: 10, unit: "ədəd", note: "palıd" }, { id: "i2", name: "Masa", quantity: 4, unit: null, note: null }],
  auction: { number: "AU-0001", title: "Ofis mebeli", stage: "running", startAt: ago(30), endsAt: ago(-12), now: ago(0), currency: "AZN", extendMinutes: 5, best: 850.5, next: 833.49, own: { total: 900, leads: false, bids: 2 }, result: null, ...over },
})
const TOKEN = "a".repeat(64)
describe("the supplier's side", () => {
  it("first asks for a price of every line", async () => {
    answers = () => ({ data: room({ own: null }) }); await show(<SupplierOffer token={TOKEN} initialLang={null} />)
    await type("room-price-i1", "50"); await press("room-enter"); expect(get("room-problem").textContent).toContain("Bütün mövqelərə"); expect(sent).toHaveLength(0)
    await type("room-price-i2", "100,50"); expect(get("room-total").textContent).toContain("902,00"); await press("room-enter")
    expect(sent[0].body).toMatchObject({ action: "bid", items: [{ requestItemId: "i1", unitPrice: "50" }, { requestItemId: "i2", unitPrice: "100,50" }] })
  })
  it("goes below the lowest with one press and a yes", async () => {
    answers = () => ({ data: room() }); await show(<SupplierOffer token={TOKEN} initialLang={null} />)
    expect(get("room-place").textContent).toBe("Sizdən aşağı qiymət var"); expect(get("room-step").textContent).toContain("833,49")
    await press("room-step"); expect(sent).toHaveLength(0); await press("room-yes"); expect(sent[0].body).toEqual({ action: "bid", total: 833.49 })
    await press("room-own-open"); await type("room-own-sum", "840"); await press("room-own-send"); expect(get("room-problem")).toBeTruthy(); expect(sent).toHaveLength(1)
  })
  it("tells a leader so, and everybody the result", async () => {
    answers = () => ({ data: room({ best: 800, next: 784, own: { total: 800, leads: true, bids: 3 } }) }); await show(<SupplierOffer token={TOKEN} initialLang="ru" />)
    expect(get("room-place").textContent).toBe("Вы впереди"); expect(get("room-step")).toBeNull(); cleanup()
    for (const [result, words] of [["won", "Siz seçildiniz!"], ["lost", "Başqa qiymət seçildi"]] as const) { answers = () => ({ data: room({ stage: "decided", result }) }); await show(<SupplierOffer token={TOKEN} initialLang={null} />); expect(get("room-title").textContent).toBe(words); expect(get("room-step")).toBeNull(); cleanup() }
    answers = () => ({ data: room({ stage: "before", startAt: ago(-90), best: null, next: null, own: null }) }); await show(<SupplierOffer token={TOKEN} initialLang={null} />); expect(get("room-enter")).toBeNull(); expect(get("room-clock").textContent).toMatch(/^1:(29|30):/)
  })
})
