// @vitest-environment jsdom
/**
 * The screens of «Валюта» (ERP card 047j; the owner's drawing docs/mockups/erp-currency): our money and debts in dollars, euro and lira, a supplier paid, currency bought, a payment
 * corrected, goods taken in dollars, an account and a contract in currency. The company, its suppliers and sums are invented; the scene is what the real functions answered (how they
 * count is proved in erp-currency-postgres).
 */
import { readFileSync } from "node:fs"
import { act, createElement, type ComponentProps, type FunctionComponent, type ReactNode } from "react"
import { createRoot, type Root } from "react-dom/client"
import { NextIntlClientProvider } from "next-intl"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const nav = vi.hoisted(() => ({ query: "", pushed: [] as string[] }))
const session = vi.hoisted(() => ({ user: {} as Record<string, unknown> }))
const router = vi.hoisted(() => ({ push: (to: string) => { nav.pushed.push(to) }, replace: (to: string) => { nav.pushed.push(to) }, refresh: () => {}, back: () => {} }))
vi.mock("next/navigation", () => ({ useRouter: () => router, usePathname: () => "/accounting/currency", useParams: () => ({}), useSearchParams: () => new URLSearchParams(nav.query) }))
vi.mock("next/link", async () => {
  const react = await import("react")
  return { default: react.forwardRef(({ href, children, ...rest }: { href: string; children?: ReactNode }, ref) => react.createElement("a", { href, ref, ...rest }, children)) }
})
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: { user: session.user }, status: "authenticated" }) }))

import RAW from "./fixtures/erp-currency.json"
import { ContractForm } from "@/components/erp/contract-form"
import { CurrencyForm, dividedBy } from "@/components/erp/currency-form"
import { CurrencyPage } from "@/components/erp/currency-home"
import { CurrencyPaymentPage } from "@/components/erp/currency-payment"
import { DocumentEntriesPage } from "@/components/erp/document-entries"
import { StockDocumentPage } from "@/components/erp/stock-documents"
import { paymentsOf, returnsOf } from "@/lib/erp/documents"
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
  if (path === "/warehouse/currency-rate") return ok(SCENE[`/accounting/currency/rates?currency=${url.searchParams.get("currency")}`])
  if (path === "/warehouse/eqaime") return ok({ counts: { waiting: 0 } })
  const fits = (key: string) => { const [of, query = ""] = key.split("?"); return of === path && [...new URLSearchParams(query)].every(([name, value]) => name === "at" || name === "date" || (name === "organization" && !url.searchParams.has(name)) || url.searchParams.get(name) === value) }
  // The one that says the most of what was asked; of two alike — the company of the scene.
  const said = (key: string) => [...new URLSearchParams(key.split("?")[1])].filter(([name, value]) => url.searchParams.get(name) === value).length
  const [found] = Object.keys(SCENE).filter(fits).sort((a, b) => said(b) - said(a) || Number(b.includes("kofe")) - Number(a.includes("kofe")))
  return found ? ok(SCENE[found]) : null
}

beforeEach(() => {
  window.localStorage.clear()
  window.localStorage.setItem("ld-erp-look", "simple")
  calls = []; own = () => null; nav.query = ""; nav.pushed = []; onError.mockReset()
  window.history.replaceState(null, "", "/accounting/currency")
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
const LIRA = "/accounting/currency/payments/pay-try"
const pay = () => { nav.query = "operation=supplier_payment&invoice=receipt-wrap"; return open(createElement(CurrencyForm)) }

describe("«Valyuta»", () => {
  it("u4-D-13.9: says what we have and what we owe in each currency, what it is in manats today, and which invoice is late", async () => {
    await open(createElement(CurrencyPage))
    expect(text("currency-title")).toBe("Valyutada 12 400 $, 1 850 €, 60 000 ₺ pulumuz, 48 000 ₺, 10 000 $ borcumuz var")
    expect([text("money-bank-usd"), text("money-bank-try")]).toEqual(["$Nümunə Bank AZ··7712ABŞ dolları12 400,00 $21 080,00 ₼", "₺Nümunə Bank AZ··7760Türk lirəsi60 000,00 ₺2 448,00 ₼"])
    expect(text("debt-receipt-wrap")).toMatch(/^₺Marmara AmbalajQaimə 1, 2 dekabr · \d+ gün gecikir48 000,00 ₺1 958,40 ₼Ödə$/)
    expect(one("pay-receipt-wrap")!.getAttribute("href")).toBe("/accounting/currency/new?operation=supplier_payment&invoice=receipt-wrap")
    expect([one("currency-buy"), one("currency-sell")].map((link) => link!.getAttribute("href"))).toEqual(["/accounting/currency/new?operation=currency_buy", "/accounting/currency/new?operation=currency_sell"])
    // One account in each currency: nothing to move between.
    expect(one("currency-transfer")).toBeNull()
    expect(one("move-buy-usd")!.getAttribute("href")).toBe("/accounting/currency/buy-usd")
    const entries = (modules: Record<string, boolean>) => accessibleNavItems({ role: "admin", modules, plan: "enterprise", addons: [], hiddenModules: [] } as unknown as Parameters<typeof accessibleNavItems>[0]).filter(isMenuEntry).map((item) => item.href)
    expect(entries({ accounting: true })).toContain("/accounting/currency"); expect(entries({ accounting: false, warehouse: true })).not.toContain("/accounting/currency")
  })
  it("u4-D-13.1 u4-D-13.2: the rates are of the Central Bank; one written by hand goes with its day, and the bank's comes back by a press", async () => {
    await open(createElement(CurrencyPage), "ru")
    expect([text("rate-USD"), text("rate-TRY")]).toEqual(["$Доллар США1,7000 ₼", "₺Турецкая лира0,0408 ₼дешевле на 0,0012"]); expect(text("currency-rates")).toContain("Центральный банк, 28 декабря")
    await press("rate-hand"); await press("rate-of-EUR"); await press("rate-save")
    expect(text("problem-rate")).toBe("Впишите курс, например 1,7000"); expect(sent()).toEqual([])
    await write("rate-value", "1,99"); own = (call) => (call.method === "PUT" ? ok({ rate: null }) : null); await press("rate-save")
    expect(sent()).toEqual([["PUT", "/accounting/currency/rates", { currency: "EUR", day: expect.stringMatching(/^2026-12-\d\d$/), rate: "1.990000" }]]); expect(one("rate-form")).toBeNull()
    const board = SCENE["/accounting/currency?organization=kofe"] as { rates: { currency: string; source: string }[] }
    await again(); own = (call) => (call.method === "PUT" ? ok({ rate: null }) : call.url.includes("/currency") ? ok({ ...board, rates: board.rates.map((rate) => ({ ...rate, source: rate.currency === "EUR" ? "hand" : "bank" })) }) : null); await open(createElement(CurrencyPage), "ru")
    expect(text("rate-EUR")).toContain("вручную"); await press("rate-back-EUR")
    expect(sent().at(-1)).toEqual(["PUT", "/accounting/currency/rates", { currency: "EUR", day: "2026-12-28", rate: null }])
  })
  it("a company without currency is shown the two things to begin from; who only looks has nothing to press", async () => {
    own = (call) => (call.url.includes("/accounting/currency") ? ok(SCENE["/accounting/currency?organization=empty-firm"]) : null); await open(createElement(CurrencyPage), "ru")
    expect(text("currency-title")).toBe("Валюта"); expect(text("currency-example")).toContain("17 000,00 ₼Курс выроскурс 1,710017 100,00 ₼"); expect([one("first-account"), one("first-contract")].map((link) => link!.getAttribute("href"))).toEqual(["/accounting/settings/money", "/accounting/contracts"]); expect(one("currency-buy")).toBeNull()
    await again(); own = (call) => (call.url.includes("/accounting/currency") ? ok({ ...SCENE["/accounting/currency?organization=kofe"], mayWrite: false }) : null); await open(createElement(CurrencyPage), "en")
    expect([one("currency-buy"), one("currency-pay"), one("currency-sell"), one("pay-receipt-wrap"), one("rate-hand")]).toEqual([null, null, null, null, null]); expect(text("currency-title")).toBe("We have 12 400 $, 1 850 €, 60 000 ₺ and owe 48 000 ₺, 10 000 $")
  })
})

describe("a supplier paid in currency", () => {
  it("u4-D-13.4 u4-D-13.5: the invoice is pressed, what the rate did is said before the press, and the payment names the invoice", async () => {
    await pay()
    expect((one("currency-amount") as HTMLInputElement).value).toBe("48 000,00")
    expect([text("effect-debt"), text("effect-account")]).toEqual(["₺Marmara Ambalaj: borcumuztam bağlanır0,00 ₺", "₺Nümunə Bank AZ··7760qalacaq12 000,00 ₺"])
    expect(text("effect-say")).toBe("₺ ucuzlaşıbBorcumuz manatla 57,60 ₼ azalıb: bu, gəlirdir.Hesabdakı pul manatla 72,00 ₼ azalıb: bu, xərcdir.")
    own = (call) => (call.method === "POST" ? { status: 201, body: ok(SCENE[LIRA]).body } : null); await press("currency-save")
    expect(sent()).toEqual([["POST", "/accounting/currency/payments", {
      operation: "supplier_payment", legalEntityId: "kofe", bankAccountId: "bank-try", otherBankAccountId: null, counterpartyId: "marmara", amount: "48000.00", manats: null, rate: null,
      lines: [{ contractId: "contract-try", amount: "48000.00", repay: "document", settlementDocumentId: "receipt-wrap" }], post: true, key: expect.any(String),
    }]])
    expect(nav.pushed).toEqual(["/accounting/currency/pay-try?done=1"])
  })
  it("u4-D-13.5: what is over the invoice is an advance; with nothing pressed the oldest debt goes first; a sum is asked for", async () => {
    await pay()
    await write("currency-amount", "50000")
    expect(text("pays-ahead")).toBe("2 000,00 ₺ qaimələrdən artıqdır, avans olacaq."); expect(text("effect-ahead")).toContain("2 000,00 ₺")
    own = (call) => (call.method === "POST" ? { status: 201, body: ok(SCENE[LIRA]).body } : null); await press("currency-keep")
    expect((sent()[0][2] as { lines: unknown; post: boolean })).toMatchObject({ post: false, lines: [{ amount: "48000.00", repay: "document" }, { contractId: "contract-try", amount: "2000.00", repay: "none" }] })
    calls = []; await press("invoice-receipt-wrap"); expect((one("currency-amount") as HTMLInputElement).value).toBe(""); await press("currency-save")
    expect(text("problem-amount")).not.toBe(""); expect(sent()).toEqual([])
    await write("currency-amount", "1000"); expect(text("pays-auto")).toBe("Əvvəl ən köhnə borc bağlanacaq, artığı avans olacaq."); expect(text("effect-debt")).toContain("47 000,00 ₺")
    // Another supplier is owed in dollars: his contract, his invoice and the account in dollars.
    await press("supplier-santos"); expect(text("invoice-receipt-coffee")).toContain("10 000,00 $"); expect(one("account-bank-usd")!.getAttribute("aria-pressed")).toBe("true"); expect(one("account-bank-try")).toBeNull()
    expect(dividedBy("150.00", [{ documentId: "a", currencyAmount: "100.00" }, { documentId: "b", currencyAmount: "80.00" }])).toEqual({ parts: [{ documentId: "a", amount: "100.00" }, { documentId: "b", amount: "50.00" }], ahead: "0.00" })
  })
  it("a rate of one's own goes with the payment, and an old day asks the rate of that day", async () => {
    await pay()
    expect(text("currency-rate")).toContain("1 ₺ = 0,0408 ₼"); await press("rate-own"); await write("rate-own-value", "0,041"); await press("day-other"); await write("currency-day", "2026-12-20")
    expect(calls.some((call) => call.url.includes("/currency/rates?currency=TRY&day=2026-12-20"))).toBe(true)
    own = (call) => (call.method === "POST" ? { status: 409, body: { code: "PERIOD_CLOSED", until: "2026-12-20" } } : null); await press("currency-save")
    expect(sent()[0][2]).toMatchObject({ rate: "0.041000", date: "2026-12-20T12:00:00" }); expect(text("currency-save-failed")).toContain("20.12.2026"); expect(nav.pushed).toEqual([])
  })
})

describe("currency bought", () => {
  it("u4-D-13.6: the two sums make the bank's own rate, and what it takes above the Central Bank is said as an expense", async () => {
    nav.query = "operation=currency_buy"; await open(createElement(CurrencyForm), "ru")
    await press("currency-save"); expect([text("problem-manats"), text("problem-amount"), text("problem-bankAccountId")]).toEqual(["Впишите сумму в манатах", "Впишите сумму, например 1000,50", "Выберите счёт"]); expect(sent()).toEqual([])
    await press("account-bank-usd"); await write("currency-manats", "17050"); await write("currency-amount", "10000")
    expect(text("bank-rate")).toBe("Курс банка: 1 $ = 1,7050 ₼"); expect(text("effect-say")).toBe("Банк продаёт валюту на 50,00 ₼ дороже Центробанка. Эта разница уйдёт в расход.")
    expect([text("effect-account"), text("effect-other")]).toEqual(["$Nümunə Bank AZ··7712станет22 400,00 $", "₼Nümunə Bank AZ··1234останется1 628,00 ₼"])
    own = (call) => (call.method === "POST" ? { status: 201, body: ok(SCENE["/accounting/currency/payments/buy-usd"]).body } : null); await press("currency-save")
    expect(sent()[0][2]).toMatchObject({ operation: "currency_buy", bankAccountId: "bank-azn", otherBankAccountId: "bank-usd", amount: "10000.00", manats: "17050.00", counterpartyId: null, lines: [] })
  })
  it("u4-D-13.7: currency sold leaves its account and the manats come; the bank that gives less than the Central Bank costs money", async () => {
    nav.query = "operation=currency_sell&account=bank-usd"; await open(createElement(CurrencyForm), "ru")
    await write("currency-amount", "1000"); await write("currency-manats", "1690")
    expect(text("effect-say")).toBe("Банк даёт на 10,00 ₼ меньше Центробанка. Эта разница уйдёт в расход."); expect(text("effect-account")).toContain("11 400,00 $")
    own = (call) => (call.method === "POST" ? { status: 201, body: ok(SCENE["/accounting/currency/payments/buy-usd"]).body } : null); await press("currency-save")
    expect(sent()[0][2]).toMatchObject({ operation: "currency_sell", bankAccountId: "bank-usd", otherBankAccountId: "bank-azn", amount: "1000.00", manats: "1690.00" })
  })
})

describe("a payment that is written", () => {
  it("u4-D-13.9: says what it paid and what the rate did, is corrected in place and is taken out of the books by a press", async () => {
    await open(createElement(CurrencyPaymentPage, { id: "pay-try" }), "ru")
    expect(text("currency-payment-title")).toBe("Оплата поставщику: Marmara Ambalaj"); expect([text("currency-sum"), text("currency-manats"), text("about-rate")]).toEqual(["−48 000,00 ₺", "в манатах 1 958,40 ₼", "1 ₺ = 0,0408 ₼"])
    expect(text("currency-repaid")).toContain("Накладная 1, 2 декабря48 000,00 ₺1 958,40 ₼"); expect(text("currency-difference")).toBe("Что сделал курс?Принёс57,60 ₼Забрал72,00 ₼")
    own = (call) => (call.method === "POST" || call.method === "PATCH" ? ok(SCENE[LIRA]) : null)
    await press("currency-more"); await press("currency-unpost"); expect(sent()).toEqual([["POST", "/accounting/payments/bank_out/pay-try/state", { action: "unpost", key: expect.any(String) }]])
    calls = []; await press("currency-edit"); expect((one("currency-amount") as HTMLInputElement).value).toBe("48 000,00"); expect(calls.some((call) => call.url.includes("document=pay-try"))).toBe(true)
    await write("currency-amount", "40000"); await press("currency-save")
    expect(sent()[0].slice(0, 2)).toEqual(["PATCH", "/accounting/currency/payments/pay-try"]); expect(sent()[0][2]).toMatchObject({ amount: "40000.00", updatedAt: (SCENE[LIRA].payment as { updatedAt: string }).updatedAt, date: "2026-12-28T12:00:00" })
    expect(one("currency-payment-page")).not.toBeNull()
  })
  it("what it wrote is said in manats with the currency beside: the debt, and the difference of the rate by itself", async () => {
    nav.query = "document=pay-try"; await open(createElement(DocumentEntriesPage))
    expect(text("entry-payment.supplier-1")).toContain("1 958,40 ₼48 000,00 ₺"); expect(text("group-rate.debtDown")).toContain("Borcumuz ucuzlaşdı"); expect(text("group-rate.moneyDown")).toContain("72,00")
  })
})

describe("goods bought in currency", () => {
  it("u4-D-13.3: the prices are typed in dollars, there is no VAT to choose, and the rate of the day makes the manats", async () => {
    await open(createElement(StockDocumentPage, { kind: "receipt", id: "new" }), "ru")
    await press("party-santos"); await press("step-next"); await press("goods-brazil"); await write("line-quantity-1", "20"); await write("line-price-1", "176,5")
    expect(text("line-total-1")).toBe("3 530,00 $"); await press("step-next")
    expect(text("fact-rate")).toContain("1 $ = 1,7000 ₼"); expect(one("price-mode-on_top")).toBeNull(); expect(text("receipt-in-manats")).toBe("Наш долг поставщику3 530,00 $Стоимость товара в манатах6 001,00 ₼"); expect(text("step-post")).toBe("Провести · 3 530,00 $")
    own = (call) => (call.method === "POST" ? { status: 201, body: ok(SCENE["/warehouse/documents/receipt/receipt-coffee"]).body } : null); await press("document-rate-own"); await write("document-rate-value", "1,71"); await press("step-post")
    expect(sent()[0][1]).toBe("/warehouse/documents/receipt"); expect(sent()[0][2]).toMatchObject({ contractId: "contract-usd", rate: "1.710000", lines: [{ itemId: "brazil", quantity: "20", price: "176,5", vatRate: "none" }], post: true })
  })
  it("u4-D-13.3: a written one says both sums, asks for no e-qaimə, is paid on the page of currency and has no return", async () => {
    await open(createElement(StockDocumentPage, { kind: "receipt", id: "receipt-coffee" }))
    expect(text("document-in-manats")).toBe("Təchizatçıya borcumuz10 000,00 $Malın manatla dəyəri17 000,00 ₼"); expect(text("document-at-rate")).toBe("Məzənnə: 1 $ = 1,7000 ₼"); expect(one("needs-eqaime")).toBeNull()
    expect(one("based-on-bank_out")!.getAttribute("href")).toBe("/accounting/currency/new?operation=supplier_payment&invoice=receipt-coffee")
    expect([paymentsOf("receipt", "r1", "AZN")[0].href, returnsOf("receipt", "r1", "USD"), returnsOf("receipt", "r1").length]).toEqual(["/accounting/bank/out/new?operation=supplier_payment&invoice=r1", [], 2])
    await again(); window.localStorage.setItem("ld-erp-look", "sheet"); await open(createElement(StockDocumentPage, { kind: "receipt", id: "receipt-coffee" }), "en")
    expect(text("sheet-currency")).toContain("USD"); expect(text("total-total")).toBe("10 000,00 $"); expect((one("line-rate-1") as HTMLSelectElement).disabled).toBe(true); expect(text("document-settlement")).toContain("531.21")
  })
  it("a contract with a supplier is written in the currency one settles in; a customer's has no such question", async () => {
    const form = (kind: "supplier" | "customer") => createElement(ContractForm, { contract: null, start: { kind, party: { id: "santos", name: "Santos Coffee Ltd" } }, legalEntities: [{ id: "kofe", name: "Nümunə Kofe" }], organization: "kofe", onSaved: () => {}, onClose: () => {} })
    await open(form("supplier"), "ru"); await write("contract-number", "8"); await press("contract-currency-more"); await press("contract-currency-CNY")
    own = (call) => (call.method === "POST" ? { status: 201, body: ok({ contract: {} }).body } : null); await press("contract-save")
    expect(sent()[0][2]).toMatchObject({ kind: "supplier", number: "8", currency: "CNY" })
    await again(); await open(form("customer"), "ru"); expect(one("contract-in-currency")).toBeNull()
  })
})
