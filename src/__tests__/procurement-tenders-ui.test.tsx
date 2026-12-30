// @vitest-environment jsdom
/** Stage 4 of docs/module-plans/procurement-merge.md on the screen: the points of a tender, the five steps of a new one, its card before and after the opening, and the supplier's sealed page. The real components and words; the server is `fetch`. */
import { act } from "react"
import { NextIntlClientProvider } from "next-intl"
import { cleanup, fireEvent, render } from "./helpers/dom"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { SupplierOffer } from "@/components/procurement/supplier/supplier-offer"
import { TenderBoard } from "@/components/procurement/tender/board"
import { TenderCardPage } from "@/components/procurement/tender/card"
import { NewTender } from "@/components/procurement/tender/new-tender"
import { TenderFrom } from "@/components/procurement/tender/tender-from"
import { requestGroup, wantsTender, type RequestDetail } from "@/components/procurement/request-card/model"
import type { Offer } from "@/lib/procurement/inquiry/rules"
import { awardProblem, rankLot, tenderProblem, type TenderBid, type TenderCriterion } from "@/lib/procurement/tender/rules"
import { shelfOf } from "@/lib/procurement/tender/shelf"
import type { TenderRow } from "@/lib/procurement/tender/store"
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

const CRITERIA: TenderCriterion[] = [{ id: "price", kind: "price", name: "Qiymət", weight: 60 }, { id: "lead", kind: "lead", name: "Müddət", weight: 15 }, { id: "q", kind: "people", name: "Keyfiyyət", weight: 25 }]
const offer = (price: number, lead: number | null = 5, quantity = 10): Offer => ({ contactName: null, currency: "AZN", leadTimeDays: lead, validUntil: null, terms: null, note: null, items: [{ requestItemId: "i1", quantity, unitPrice: price, note: null }] })
const bidder = (id: string, own: Offer, more: Partial<TenderBid> = {}): TenderBid => ({ id, supplier: id, offer: own, rate: 1, out: false, ...more })
const LOT = { id: "lot-1", name: "Stullar", itemIds: ["i1"] }, NEEDED = new Map([["i1", 10]])

describe("the points of a tender", () => {
  it("compares only whole offers whose rate is known, and names why the others are not", () => {
    const rows = rankLot(LOT, NEEDED, CRITERIA.slice(0, 1).map((one) => ({ ...one, weight: 100 })), [bidder("a", offer(50)), bidder("b", offer(40), { out: true }), bidder("c", offer(10, 5, 9)), bidder("d", offer(1), { rate: null }), bidder("e", offer(100))], [])
    expect(rows.map((row) => [row.bidId, row.total, row.whyNot, row.best])).toEqual([["a", 100, null, true], ["e", 50, null, false], ["c", null, "part", false], ["b", null, "out", false], ["d", null, "rate", false]])
  })
  it("has no best while somebody is not judged, and two bests on a tie", () => {
    const two = [bidder("a", offer(50)), bidder("b", offer(50))]
    expect(rankLot(LOT, NEEDED, CRITERIA, two, [{ bidId: "a", criterionId: "q", stars: 5 }]).some((row) => row.best)).toBe(false)
    expect(rankLot(LOT, NEEDED, CRITERIA, two, [{ bidId: "a", criterionId: "q", stars: 5 }, { bidId: "b", criterionId: "q", stars: 5 }]).filter((row) => row.best)).toHaveLength(2)
  })
  it("asks for a reason where it is due", () => {
    const rows = new Map([["lot-1", rankLot(LOT, NEEDED, [{ ...CRITERIA[0], weight: 100 }], [bidder("a", offer(50)), bidder("b", offer(60))], [])]])
    const say = (bidId: string | null, reason: string | null = null) => awardProblem([LOT], rows, [{ lotId: "lot-1", bidId, reason }])?.code
    expect([say("a"), say("b"), say("b", "Zəmanət"), say(null), say(null, "Baha"), say("zzz")]).toEqual([undefined, "REASON_NEEDED", undefined, "REASON_NEEDED", undefined, "NOT_COMPARED"])
    expect(tenderProblem([LOT], CRITERIA, ["i1", "i2"])).toBe("LOT_ITEMS"); expect(tenderProblem([LOT], CRITERIA.slice(1), ["i1"])).toBe("CRITERIA"); expect(tenderProblem([LOT], CRITERIA, ["i1"])).toBeNull()
  })
  it("puts what waits for a person first", () => {
    const row = (over: Partial<TenderRow>) => shelfOf({ stage: "collecting", questions: 0, pauseUntil: null, ...over } as TenderRow, Date.parse("2027-01-10T00:00:00Z"))
    expect([row({}), row({ questions: 1 }), row({ stage: "waiting" }), row({ stage: "decided", pauseUntil: "2027-01-12T00:00:00Z" }), row({ stage: "decided", pauseUntil: "2027-01-09T00:00:00Z" }), row({ stage: "done" })]).toEqual(["runs", "me", "me", "runs", "me", "over"])
  })
  it("takes the request over while the tender stands, and is wanted from the company's sum on", () => {
    const request = { status: "in_progress", items: [], orders: [], dealChangedAt: null, tenderFrom: 1000, currency: "AZN", quotes: [{ status: "received", currency: "AZN", items: [{ quantity: "10", unitPrice: "100" }] }] } as unknown as RequestDetail
    expect(wantsTender(request)).toBe(true); expect(wantsTender({ ...request, tenderFrom: 1001 })).toBe(false)
    const under = { ...request, tender: { stage: "collecting" } as TenderRow }
    expect(requestGroup(under, "2027-01-01")).toBe("tender"); expect(wantsTender(under)).toBe(false); expect(requestGroup({ ...under, tender: { stage: "cancelled" } as TenderRow }, "2027-01-01")).not.toBe("tender")
  })
})

const card = (over: object = {}) => ({
  id: "t1", inquiryId: "q1", number: "TN-0001", title: "Ofis mebeli", stage: "collecting", dueAt: new Date(Date.now() + 3 * 86_400_000).toISOString(), createdAt: "2027-01-01T08:00:00Z", createdBy: "Aynur", message: null, currency: "AZN", pauseDays: 3, pauseUntil: null, pauseOver: false, openedAt: null, openedBy: null, decidedAt: null, decidedBy: null, cancelReason: null,
  request: { id: "r1", number: "PR-0007", title: "Ofis" }, criteria: CRITERIA, lots: [{ id: "lot-1", name: "Stullar", items: [{ id: "i1", name: "Stul", quantity: 10, unit: "ədəd" }], rows: [], award: null }],
  invites: ["Alfa", "Beta"].map((name, index) => ({ id: name, supplier: { id: name, name }, state: index ? "sent" : "answered", email: "a@b.example", phone: null, link: index ? "https://x/1" : null, openedAt: null, answeredAt: index ? null : "2027-01-02T08:00:00Z", declinedAt: null, declineReason: null, contactName: null, remindedAt: null, files: [] })),
  questions: [{ id: "qq", question: "Çatdırılma daxildir?", answer: null, at: "2027-01-02T08:00:00Z" }], files: [], asked: [], bids: [], events: [{ id: "e", kind: "bid", by: null, at: "2027-01-02T08:00:00Z", data: { supplier: "Alfa", seal: "AAAA-BBBB" } }], mayWrite: true, mayJudge: true, sums: true, ...over,
})
const opened = (stars: { bidId: string; criterionId: string; stars: number }[]) => {
  const rows = rankLot(LOT, NEEDED, CRITERIA, [bidder("Alfa", offer(50)), bidder("Beta", offer(60))], stars)
  return card({ stage: "opened", openedAt: "2027-01-05T08:00:00Z", questions: [], lots: [{ id: "lot-1", name: "Stullar", items: [{ id: "i1", name: "Stul", quantity: 10, unit: "ədəd" }], rows, award: null }],
    bids: ["Alfa", "Beta"].map((name) => ({ id: name, supplier: name, seal: "AAAA", sealedAt: "2027-01-02T08:00:00Z", times: 1, currency: "AZN", leadTimeDays: 5, validUntil: null, terms: null, note: null, contactName: null, items: [], out: null, files: [], stars: [{ criterionId: "q", mine: stars.find((one) => one.bidId === name)?.stars ?? null, average: null, people: 0 }] })) })
}

describe("the screens of a tender", () => {
  it("makes a tender by five steps, asking what no price says", async () => {
    answers = (url, method) => method === "POST" ? { data: { id: "t9", invited: 2, emailed: 2 } } : url.includes("suppliers") ? { data: { suppliers: ["s1", "s2"].map((id) => ({ id, name: id, email: `${id}@x.example` })) } } : { data: { id: "r1", number: "PR-0007", title: "Ofis mebeli", status: "submitted", items: [{ id: "i1", name: "Stul", quantity: "10", unit: "ədəd" }, { id: "i2", name: "Masa", quantity: "4", unit: null }] } }
    await show(<NewTender />)
    await press("tender-split-each"); await press("tender-next")
    await press("tender-preset-good"); await press("tender-tune"); await press("tender-add-criterion"); await press("tender-next")
    expect(get("tender-problem").textContent).toContain("110%")
    await press("tender-preset-quick"); await press("tender-next")
    await press("question-ready-warranty"); await press("tender-next")
    await press("ask-supplier-s1"); await press("tender-next"); expect(get("tender-problem").textContent).toContain("iki təchizatçı")
    await press("ask-supplier-s2"); await press("tender-next")
    expect(get("tender-check").textContent).toMatch(/2 məktub.*2 hissə/)
    await press("tender-send")
    expect(sent[0].body).toMatchObject({ requestId: "r1", title: "Ofis mebeli", pauseDays: 3, lots: [{ name: "Stul", itemIds: ["i1"] }, { name: "Masa", itemIds: ["i2"] }], criteria: [{ kind: "price", weight: 70 }, { kind: "lead", weight: 30 }], suppliers: [{ supplierId: "s1", email: "s1@x.example" }, { supplierId: "s2", email: "s2@x.example" }] })
    expect(push).toHaveBeenCalledWith("/procurement/tenders/t9")
  })
  it("before the opening shows who answered and no sum, and answers a question to all", async () => {
    answers = (_url, method) => (method === "GET" ? { data: card() } : { data: {} })
    await show(<TenderCardPage id="t1" />)
    expect(get("tender-says").textContent).toContain("2 təchizatçıdan 1 cavab"); expect(get("tender-bids")).toBeNull(); expect(document.body.textContent).not.toContain("₼")
    await type("tender-reply-qq", "Bəli"); fireEvent.click(get("tender-reply-qq").closest("form")!.querySelector("button")!); await settle()
    expect(sent.at(-1)!.body).toEqual({ act: "answer", questionId: "qq", text: "Bəli" })
    await press("tender-act-extend"); expect((get("tender-ask-yes") as HTMLButtonElement).disabled).toBe(true)
    await press("tender-plus-5"); await press("tender-ask-yes"); expect(sent.at(-1)!.body).toMatchObject({ act: "extend" })
  })
  it("wants stars first, then marks the best; another winner needs a reason", async () => {
    let stars: { bidId: string; criterionId: string; stars: number }[] = []
    answers = (_url, method, body) => { if (method !== "GET") { const said = body as { act: string; bidId: string; criterionId: string; stars: number }; if (said.act === "stars") stars = [...stars, said]; return { data: {} } } return { data: opened(stars) } }
    await show(<TenderCardPage id="t1" />)
    expect(get("tender-act-decide")).toBeNull()
    await press("tender-star-Alfa-q-5"); await press("tender-star-Beta-q-4")
    expect(get("tender-row-Alfa").getAttribute("data-best")).toBe("true"); expect(get("tender-row-Alfa").getAttribute("data-chosen")).toBe("true")
    fireEvent.click(get("tender-row-Beta").querySelector("button")!); await settle(); await press("tender-act-decide")
    expect((get("tender-ask-yes") as HTMLButtonElement).disabled).toBe(true); expect(get("tender-ask").textContent).toContain("Səbəbi aşağıda")
    await type("tender-why-lot-1", "Zəmanət uzundur"); await press("tender-ask-yes")
    expect(sent.at(-1)!.body).toEqual({ act: "decide", awards: [{ lotId: "lot-1", bidId: "Beta", reason: "Zəmanət uzundur" }] })
  })
  it("tells the supplier what is sealed, takes the price and shows only the seal", async () => {
    const until = new Date(Date.now() + 3 * 86_400_000).toISOString()
    let sealed: object | null = null
    const view = () => ({ state: "open", number: "PR-0007", buyer: { name: "«Nümunə» MMC", phone: null, email: null, person: null }, supplier: "Alfa", lang: "az", message: null, dueAt: until, neededBy: null, today: new Date().toLocaleDateString("en-CA"), currency: "AZN", items: [{ id: "i1", name: "Stul", quantity: 10, unit: "ədəd", note: null }], files: [], ownFiles: [], answer: null, declined: null, ordered: false,
      tender: { number: "TN-0001", title: "Ofis mebeli", stage: "collecting", lots: [{ name: "Stullar", itemIds: ["i1"] }], criteria: CRITERIA, questions: [], asked: [], sealed, result: null, wonLots: [] } })
    answers = (_url, method, body) => { if (method === "GET") return { data: view() }; if ((body as { action: string }).action === "answer") sealed = { at: new Date().toISOString(), seal: "AB12-CD34", times: 1 }; return {} }
    await show(<SupplierOffer token={"a".repeat(64)} initialLang={null} />)
    expect(get("offer-sealed").textContent).toContain("heç kim görmür"); expect(get("offer-criteria").textContent).toMatch(/Qiymət60%/)
    await type("offer-question", "Zəmanət?"); await press("offer-question-send"); expect(sent.at(-1)!.body).toEqual({ action: "ask", text: "Zəmanət?" })
    await type("offer-price-i1", "45,5"); await press("offer-send")
    expect(sent.at(-1)!.body).toMatchObject({ action: "answer", items: [{ requestItemId: "i1", unitPrice: "45,5" }] })
    expect(get("offer-seal").textContent).toBe("AB12-CD34"); expect(get("offer-banner").textContent).toContain("möhürləndi"); expect(document.body.textContent).not.toContain("455")
  })
  it("lets an administrator say from which sum a tender is needed", async () => {
    answers = () => ({ data: {} }); const saved = vi.fn()
    await show(<TenderFrom value={null} currency="AZN" canEdit onSaved={saved} />)
    await press("tender-from-10000"); expect(sent[0]).toMatchObject({ method: "PATCH", body: { tenderFrom: 10000 } }); expect(saved).toHaveBeenCalledWith(10000)
  })
  it("explains itself while there are none", async () => {
    answers = () => ({ data: { tenders: [], auctions: [], mayWrite: true } }); await show(<TenderBoard />)
    expect(get("tenders-empty").textContent).toContain("Zərflər bağlıdır")
  })
})
