// @vitest-environment jsdom
/**
 * The screens of «Таможня и доставка» (ERP card 047k): what waits for its declaration, what the goods cost with everything, a declaration and a carrier's bill written, corrected and paid.
 * The company, its suppliers and sums are invented; the scene is what the real functions answered (how they count is proved in erp-landed-postgres).
 */
import { readFileSync } from "node:fs"
import { act, createElement, type ComponentProps, type FunctionComponent, type ReactNode } from "react"
import { createRoot, type Root } from "react-dom/client"
import { NextIntlClientProvider } from "next-intl"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const nav = vi.hoisted(() => ({ query: "", params: {} as Record<string, string>, pushed: [] as string[] }))
const session = vi.hoisted(() => ({ user: {} as Record<string, unknown> }))
const router = vi.hoisted(() => ({ push: (to: string) => { nav.pushed.push(to) }, replace: (to: string) => { nav.pushed.push(to) }, refresh: () => {}, back: () => {} }))
vi.mock("next/navigation", () => ({ useRouter: () => router, usePathname: () => "/accounting/landed", useParams: () => nav.params, useSearchParams: () => new URLSearchParams(nav.query) }))
vi.mock("next/link", async () => {
  const react = await import("react")
  return { default: react.forwardRef(({ href, children, ...rest }: { href: string; children?: ReactNode }, ref) => react.createElement("a", { href, ref, ...rest }, children)) }
})
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: { user: session.user }, status: "authenticated" }) }))

import RAW from "./fixtures/erp-landed.json"
import { DocumentEntriesPage } from "@/components/erp/document-entries"
import { LandedPaperPage } from "@/components/erp/landed-form"
import { LandedPage } from "@/components/erp/landed-home"
import { PaymentPage } from "@/components/erp/payment-page"
import { StockDocumentPage } from "@/components/erp/stock-documents"
import { accessibleNavItems, isMenuEntry } from "@/lib/nav-items"

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
const Provider = NextIntlClientProvider as FunctionComponent<Omit<ComponentProps<typeof NextIntlClientProvider>, "children"> & { children?: ReactNode }>
const SCENE = RAW as unknown as Record<string, Record<string, unknown>>
type Call = { method: string; url: string; body: unknown }
type Reply = { status?: number; body: unknown }
let calls: Call[] = []
let own: (call: Call) => Reply | null = () => null
let container: HTMLDivElement
let root: Root
const onError = vi.fn()
const ok = (data: unknown): Reply => ({ body: { success: true, data } })
/** The answer of the scene whose words are all in the address; a day and an organization left out are the ones of the scene. */
const books = (call: Call): Reply | null => {
  if (call.method !== "GET") return null
  const url = new URL(call.url, "http://localhost"), path = url.pathname.replace("/api/v1", "")
  if (path === "/accounting/movements") return ok(SCENE[`/accounting/movements?document=${url.searchParams.get("document")}`])
  if (path === "/warehouse/eqaime") return ok({ counts: { waiting: 0 } })
  const fits = (key: string) => { const [of, query = ""] = key.split("?"); return of === path && [...new URLSearchParams(query)].every(([name, value]) => name === "at" || name === "date" || (name === "organization" && !url.searchParams.has(name)) || url.searchParams.get(name) === value) }
  // The one that says the most of what was asked; of two alike — the company of the scene.
  const said = (key: string) => [...new URLSearchParams(key.split("?")[1])].filter(([name, value]) => url.searchParams.get(name) === value).length
  const [found] = Object.keys(SCENE).filter(fits).sort((a, b) => said(b) - said(a) || Number(b.includes("mebel")) - Number(a.includes("mebel")))
  return found ? ok(SCENE[found]) : null
}

beforeEach(() => {
  window.localStorage.clear()
  window.localStorage.setItem("ld-erp-look", "simple")
  calls = []; own = () => null; nav.query = ""; nav.params = {}; nav.pushed = []; onError.mockReset()
  window.history.replaceState(null, "", "/accounting/landed")
  session.user = { id: "u1", role: "superadmin", organizationId: "org", modules: { accounting: true, warehouse: true } }
  container = document.body.appendChild(document.createElement("div"))
  root = createRoot(container)
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const call = { method: init?.method ?? "GET", url, body: init?.body ? JSON.parse(String(init.body)) : null }
    calls.push(call)
    const answer = own(call) ?? books(call) ?? { status: 404, body: { code: "NOT_FOUND" } }
    return new Response(JSON.stringify(answer.body), { status: answer.status ?? 200 })
  }))
})
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.unstubAllGlobals(); expect(onError).not.toHaveBeenCalled() })

const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 10)) })
const open = async (page: ReactNode, locale = "az") => {
  await act(async () => root.render(createElement(Provider, { locale, timeZone: "Asia/Baku", messages: JSON.parse(readFileSync(`messages/${locale}.json`, "utf8")), onError }, page)))
  await settle()
  await settle()
}
const one = (id: string) => container.querySelector<HTMLElement>(`[data-testid="${id}"]`)
const text = (id: string) => (one(id)?.textContent ?? "").replace(/\s+/g, " ").trim()
const press = async (id: string) => { expect(one(id), id).not.toBeNull(); await act(async () => one(id)!.click()); await settle(); await settle() }
const write = async (id: string, value: string) => {
  const field = one(id) as HTMLInputElement
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, value); field.dispatchEvent(new Event("input", { bubbles: true })) })
  await settle()
}
const again = async () => { await act(async () => root.unmount()); root = createRoot(container) }
const sent = () => calls.filter((call) => call.method !== "GET").map((call) => [call.method, new URL(call.url, "http://localhost").pathname.replace("/api/v1", ""), call.body])
const LANDED = "/accounting/landed"
const paper = (id: string) => SCENE[`${LANDED}/${id}`]
const wrote = () => { own = (call) => (call.method === "GET" ? null : { status: 201, body: ok({ paper: paper("paper-customs").paper }).body }) }
const customs = (source = "receipt-ankara") => { nav.query = `way=customs&source=${source}`; return open(createElement(LandedPaperPage, { id: null })) }

describe("«Gömrük və daşınma»", () => {
  it("u4-D-14.8: says which goods wait for the customs, what the others came to, and how much is owed at the border", async () => {
    await open(createElement(LandedPage))
    expect(text("landed-title")).toBe("1 qaimə gömrüyü gözləyir")
    expect(text("waits-receipt-ankara")).toBe("AMAnadolu Mobilya22 dekabr gəlib · Qonaq divanı və daha 1 mal4 080,00 $6 936,00 ₼DaşınmaGömrük")
    expect([one("customs-receipt-ankara"), one("carriage-receipt-ankara")].map((link) => link!.getAttribute("href"))).toEqual([`${LANDED}/new?way=customs&source=receipt-ankara`, `${LANDED}/new?way=carriage&source=receipt-ankara`])
    expect(text("cost-chair")).toBe("Ofis kreslosu «Roma»118,80 ₼151,50 ₼28 % bahadır · 40 ədəd gəlib")
    expect([text("border-sum"), one("border-pay")!.getAttribute("href")]).toEqual(["594,45 ₼", "/accounting/bank/out/new?operation=other_settlement&counterparty=customs&name=D%C3%B6vl%C9%99t+G%C3%B6mr%C3%BCk+Komit%C9%99si&sum=594.45&organization=mebel"])
    expect(text("paper-paper-draft")).toBe("Nümunə Karqo MMC qaralama28 dekabr · Bakı Taxta MMC malı96,00 ₼")
    const entries = (modules: Record<string, boolean>) => accessibleNavItems({ role: "admin", modules, plan: "enterprise", addons: [], hiddenModules: [] } as unknown as Parameters<typeof accessibleNavItems>[0]).filter(isMenuEntry).map((item) => item.href)
    expect(entries({ accounting: true })).toContain(LANDED); expect(entries({ accounting: false, warehouse: true })).not.toContain(LANDED)
  })
  it("a company that has paid for no road is shown what it is for, on a hundred chairs; who only looks has nothing to press", async () => {
    own = (call) => (call.url.includes(LANDED) ? ok(SCENE[`${LANDED}?organization=empty-firm`]) : null); await open(createElement(LandedPage), "ru")
    expect([text("landed-title"), one("landed-waiting"), one("landed-carriage")]).toEqual(["Таможня и доставка", null, null]); expect(text("landed-example")).toContain("Один стул стоит 120,00 ₼, а не 100,00 ₼")
    expect(one("first-carriage")!.getAttribute("href")).toBe(`${LANDED}/new?way=carriage`)
    await again(); own = (call) => (call.url.includes(LANDED) ? ok({ ...SCENE[`${LANDED}?organization=mebel`], mayWrite: false }) : null); await open(createElement(LandedPage), "en")
    expect(text("landed-title")).toBe("1 invoice waits for customs"); expect([one("landed-customs"), one("customs-receipt-ankara"), one("border-pay")]).toEqual([null, null, null])
  })
  it("the customs paid ahead are said as money that lies there", async () => {
    const home = SCENE[`${LANDED}?organization=mebel`] as { customs: object[] }
    own = (call) => (call.url.includes(LANDED) ? ok({ ...home, customs: [{ ...home.customs[0], owed: "-200.00" }, { ...home.customs[0], contractId: "second", legalEntityId: "ev", legalEntityName: "Nümunə Ev MMC", owed: "80.00" }] }) : null); await open(createElement(LandedPage), "ru")
    expect([text("border-mebel"), text("border-ev")]).toEqual(["Лежит на таможне вперёдNümunə Mebel MMC200,00 ₼Следующая декларация возьмёт отсюда.", "Должны таможнеNümunə Ev MMC80,00 ₼По проведённым декларациям, за вычетом того, что уже заплатили.Заплатить таможне"])
    expect(one("border-pay")!.getAttribute("href")).toContain("organization=ev")
  })
})

describe("a declaration", () => {
  it("u4-D-14.1 u4-D-14.5: the sums are copied from the paper, the program says what the percent comes to, and each of the goods shows its new price", async () => {
    await customs()
    expect(text("paper-title")).toBe("Gömrük: Anadolu Mobilya malı"); expect(text("paper-about")).toBe("Qaimə № 2, 22 dekabr · 4 080,00 $ = 6 936,00 ₼")
    await write("duty-percent", "15"); expect(text("hint-duty")).toBe("Bu faizlə 1 040,40 ₼ çıxır.Yaz")
    await press("take-duty"); await write("sum-of-fee", "120"); expect(text("hint-vat")).toBe("Rüsum və yığımlarla birlikdə malın 18 %-i — 1 457,35 ₼.Yaz"); await press("take-vat")
    expect([text("good-sofa"), text("good-shelf")]).toEqual(["Qonaq divanı 6 ədəd816,00 ₼952,52 ₼", "Kitab rəfi, 5 mərtəbə 20 ədəd102,00 ₼119,06 ₼"])
    // The VAT of the border puts nothing on the goods.
    expect([text("sum-cost"), text("sum-vat"), text("sum-total")]).toEqual(["1 160,40 ₼", "1 457,35 ₼", "2 617,75 ₼"])
    await write("paper-number", "26-10100-005501"); wrote(); await press("paper-post")
    expect(sent()).toEqual([["POST", LANDED, {
      way: "customs", sourceId: "receipt-ankara", counterpartyId: null, paperNumber: "26-10100-005501", comment: "", key: expect.any(String), post: true,
      lines: [{ part: "duty", name: "", percent: "15", amount: "1040.40", vatRate: "none", spread: "sum" }, { part: "fee", name: "", percent: null, amount: "120.00", vatRate: "none", spread: "sum" }, { part: "vat", name: "", percent: null, amount: "1457.35", vatRate: "none", spread: "sum" }],
    }]])
    expect(nav.pushed).toEqual([`${LANDED}/paper-customs`])
  })
  it("u4-D-14.4: divided by quantity every piece takes the same; a rare payment is added by a press and put away again", async () => {
    await customs(); await press("add-other"); await write("sum-of-other", "260"); await press("spread-quantity")
    expect([text("good-sofa"), text("good-shelf")]).toEqual(["Qonaq divanı 6 ədəd816,00 ₼826,00 ₼", "Kitab rəfi, 5 mərtəbə 20 ədəd102,00 ₼112,00 ₼"])
    expect(one("add-other")).toBeNull(); await press("pays-remove"); expect([one("pays-other"), text("sum-cost")]).toEqual([null, "0,00 ₼"])
  })
  it("nothing is sent without a sum, a word instead of a number is marked at its own field; kept for later, it is a draft", async () => {
    await customs(); await press("paper-post"); expect(text("problem-lines")).toBe("Heç olmasa bir məbləğ yazın")
    await write("sum-of-duty", "çox"); await press("paper-keep"); expect(one("pays-duty")!.querySelector('[data-testid="problem-amount"]')?.textContent).toBe("Məbləği rəqəmlə yazın, məsələn 540,00"); expect(sent()).toEqual([])
    await write("sum-of-duty", "1 040,40"); wrote(); await press("paper-keep")
    expect(sent().map(([method, , body]) => [method, (body as { post: boolean }).post, (body as { lines: { amount: string }[] }).lines.map((line) => line.amount)])).toEqual([["POST", false, ["1040.40"]]])
  })
  it("u4-D-14.2 u4-D-14.6: a posted one says what was paid, what is left to pay and what was sold before it came; it is corrected in place", async () => {
    await open(createElement(LandedPaperPage, { id: "paper-customs" }), "ru")
    expect([text("line-duty"), text("line-vat")]).toEqual(["Пошлина 15 %1 447,88 ₼", "НДС на границев цену не входит: его вычтут из НДС этого же месяца1 998,07 ₼"])
    expect([text("paper-state"), text("paper-open"), text("paper-gone")]).toEqual(["в цене товара", "594,45 ₼", "Уже ушло со склада: Ofis kreslosu «Roma» — 8 ədəd. Их доля встанет в расход при закрытии месяца."])
    expect(one("paper-pay")!.getAttribute("href")).toContain("operation=other_settlement&counterparty=customs"); expect(one("paper-entries")!.getAttribute("href")).toBe("/accounting/entries?document=paper-customs")
    await press("paper-correct"); await write("sum-of-fee", "160"); wrote(); await press("paper-post")
    expect(sent().map(([method, url, body]) => [method, url, (body as { updatedAt: string }).updatedAt, (body as { lines: object[] }).lines.length])).toEqual([["PATCH", `${LANDED}/paper-customs`, (paper("paper-customs").paper as { updatedAt: string }).updatedAt, 3]])
    await again(); calls = []; own = (call) => (call.method === "GET" && call.url.endsWith("/paper-customs") ? ok({ ...paper("paper-customs"), closed: "2026-12-31" }) : null); await open(createElement(LandedPaperPage, { id: "paper-customs" }), "ru")
    expect(text("paper-closed")).toContain("31 декабря"); expect([one("paper-correct"), one("paper-undo")]).toEqual([null, null])
  })
  it("a refusal of the books is said in words", async () => {
    await customs(); await write("sum-of-fee", "10"); own = (call) => (call.method === "GET" ? null : { status: 409, body: { code: "LANDED_WORKING", field: "sourceId", name: "Qonaq divanı" } }); await press("paper-post")
    expect(text("paper-failed")).toBe("Bu qaimədəki «Qonaq divanı» artıq avadanlıq kimi uçota alınıb: onun qiymətinə burada əlavə etmək olmaz.")
  })
})

describe("a carrier's bill", () => {
  it("u1-A-13: of a company that pays no VAT the VAT of the border goes into the price like the rest", async () => {
    const place = SCENE[`${LANDED}/place?source=receipt-ankara`] as { source: object }
    own = (call) => (call.url.includes(`${LANDED}/place`) ? ok({ ...place, source: { ...place.source, vat: [{ validFrom: "2020-01", exempt: true }] } }) : null)
    await customs()
    await write("sum-of-duty", "1040,40"); await write("sum-of-vat", "1400")
    expect([text("sum-cost"), one("sum-vat"), text("pays-vat").includes("malın qiymətinə daxil olur: şirkətiniz ƏDV ödəmir")]).toEqual(["2 440,40 ₼", null, true])
  })
  it("u4-D-14.5: the carrier is chosen, the VAT inside the sum stays out of the price, and the bill is paid as a supplier's", async () => {
    nav.query = "way=carriage&source=receipt-ankara"; await open(createElement(LandedPaperPage, { id: null }))
    await write("sum-of-service", "1180"); await press("paper-post"); expect(text("problem-counterpartyId")).toBe("Kimin daşıdığını seçin")
    await press("carrier-yol"); await press("service-vat"); expect([text("sum-cost"), text("sum-vat")]).toEqual(["1 000,00 ₼", "180,00 ₼"])
    wrote(); await press("paper-post"); expect(sent().map(([, , body]) => body)).toEqual([expect.objectContaining({ way: "carriage", counterpartyId: "yol", lines: [{ part: "service", name: "", percent: null, amount: "1180.00", vatRate: "18", spread: "sum" }] })])
    await again(); await open(createElement(LandedPaperPage, { id: "paper-carriage" })); expect(one("paper-pay")!.getAttribute("href")).toBe("/accounting/bank/out/new?operation=supplier_payment&invoice=paper-carriage"); expect(text("carrier")).toBe("NKKim daşıyıbNümunə Karqo MMC")
  })
  it("without an invoice in the address it asks which goods, those from abroad first; a receipt offers both papers", async () => {
    nav.query = "way=carriage"; await open(createElement(LandedPaperPage, { id: null }))
    expect([...container.querySelectorAll('[data-testid^="source-"]')].map((link) => link.getAttribute("href"))).toEqual(["receipt-ankara", "receipt-milano", "receipt-local"].map((id) => `${LANDED}/new?way=carriage&source=${id}`))
    await again(); nav.query = ""; await open(createElement(StockDocumentPage, { kind: "receipt", id: "receipt-ankara" }))
    expect([one("based-on-landed-customs"), one("based-on-landed-carriage")].map((link) => link!.getAttribute("href"))).toEqual(["customs", "carriage"].map((way) => `${LANDED}/new?way=${way}&source=receipt-ankara&organization=mebel`))
  })
})

describe("what follows it", () => {
  it("u4-D-14.2: the customs are paid by a payment that opens with the sum that is owed", async () => {
    nav.query = "operation=other_settlement&counterparty=customs&name=D%C3%B6vl%C9%99t+G%C3%B6mr%C3%BCk+Komit%C9%99si&sum=594.45&organization=mebel"; nav.params = { way: "out", id: "new" }
    await open(createElement(PaymentPage, { journal: "bank" }))
    expect(container.textContent).toContain("Dövlət Gömrük Komitəsi"); expect([...container.querySelectorAll("input")].map((field) => field.value)).toContain("594,45")
  })
  it("u4-D-14.1 u4-D-14.3: the entries are said in words — the goods dearer, the VAT of the border taken off", async () => {
    nav.query = "document=paper-customs"; await open(createElement(DocumentEntriesPage), "ru")
    expect([text("group-customs.cost"), text("group-customs.vat"), text("group-customs.vatTaken")].map((said) => said.replace(/\d.*$/, ""))).toEqual(["Таможня в цене товара", "НДС на границе", "НДС границы зачтён"])
    await again(); nav.query = "document=paper-carriage"; await open(createElement(DocumentEntriesPage), "ru"); expect(text("group-purchase.goods")).toContain("Доставка в цене товара")
  })
})
