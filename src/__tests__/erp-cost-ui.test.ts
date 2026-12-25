// @vitest-environment jsdom
/**
 * «Maya dəyəri»: the month the cost is kept from, what a sale earned, the price of what was found and the sums of the
 * opening stock, as a person sees them (ERP card 025), on the real components. The API is `fetch`; what the books hold
 * is proved on Postgres (erp-cost-postgres).
 */
import { readFileSync } from "node:fs"
import { act, createElement, Suspense, type ComponentProps, type FunctionComponent, type ReactNode } from "react"
import { createRoot, type Root } from "react-dom/client"
import { NextIntlClientProvider } from "next-intl"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const nav = vi.hoisted(() => ({ query: "", pushed: [] as string[] }))
const router = vi.hoisted(() => ({ push: (href: string) => { nav.pushed.push(href) }, replace: (href: string) => { nav.pushed.push(href) }, refresh: () => {}, back: () => {} }))
vi.mock("next/navigation", () => ({ useRouter: () => router, usePathname: () => "/accounting", useSearchParams: () => new URLSearchParams(nav.query) }))
vi.mock("next/link", async () => {
  const react = await import("react")
  return { default: react.forwardRef(({ href, children, ...rest }: { href: string; children?: ReactNode }, ref) => react.createElement("a", { href, ref, ...rest }, children)) }
})
const session = vi.hoisted(() => ({ user: { id: "u1", role: "admin", erpProfile: "", modules: { warehouse: true, accounting: true } } }))
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: session, status: "authenticated" }) }))
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

import { AccountingPanel } from "@/components/erp/accounting-panel"
import { CostStartPage } from "@/components/erp/cost-start"
import { StockDocumentPage } from "@/components/erp/stock-documents"
import { commandsOf } from "@/lib/erp/documents"
import { navItems } from "@/lib/nav-items"

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
const Provider = NextIntlClientProvider as FunctionComponent<Omit<ComponentProps<typeof NextIntlClientProvider>, "children"> & { children?: ReactNode }>
const words = (locale: string) => JSON.parse(readFileSync(`messages/${locale}.json`, "utf8"))

type Call = { method: string; url: string; body: Record<string, unknown> | null }
let calls: Call[] = []
let respond: (call: Call) => { status?: number; body: unknown } | null = () => null
let container: HTMLDivElement
let root: Root
const onError = vi.fn()
const BOOKS = "/api/v1/accounting"
const STOCK = "/api/v1/warehouse"
const ok = (data: unknown, status = 200) => ({ status, body: { success: true, data } })

beforeEach(() => {
  window.localStorage.clear()
  calls = []
  nav.query = ""
  nav.pushed = []
  session.user = { id: "u1", role: "admin", erpProfile: "", modules: { warehouse: true, accounting: true } }
  onError.mockReset()
  container = document.body.appendChild(document.createElement("div"))
  root = createRoot(container)
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const call = { method: init?.method ?? "GET", url, body: init?.body ? JSON.parse(String(init.body)) : null }
    calls.push(call)
    const answer = respond(call) ?? { status: 404, body: { code: "NOT_FOUND" } }
    return new Response(JSON.stringify(answer.body), { status: answer.status ?? 200 })
  }))
})
afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
  // Not one word of the screen is missing in the language it was shown in.
  expect(onError).not.toHaveBeenCalled()
})

const settle = (ms = 0) => act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)) })
async function show(element: ReactNode, locale = "az") {
  await act(async () => root.render(createElement(Provider, { locale, messages: words(locale), timeZone: "UTC", onError }, createElement(Suspense, null, element))))
  for (let turn = 0; turn < 4; turn += 1) await settle(5)
}
const find = <T extends Element = HTMLElement>(id: string) => container.querySelector<T>(`[data-testid="${id}"]`)
const at = <T extends Element = HTMLElement>(id: string): T => {
  const found = find<T>(id)
  if (!found) throw new Error(`nothing on the screen for ${id}`)
  return found
}
const text = (id: string) => at(id).textContent ?? ""
const pressOn = async (el: Element) => { await act(async () => el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }))); await settle(5); await settle(5) }
const press = (id: string) => pressOn(at(id))
async function type(id: string, value: string) {
  const el = at<HTMLInputElement>(id)
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(el, value); el.dispatchEvent(new Event("input", { bubbles: true })) })
  await settle(5)
}
const sent = () => calls.filter((one) => one.method !== "GET").at(-1)

const FIRM = { id: "nt", name: "Nümunə Ticarət MMC", bankAccount: "" }
const START = {
  from: null as string | null, offered: "2026-01-01", today: "2026-12-24", mayWrite: true,
  documents: [{ kind: "sale", count: 33 }, { kind: "receipt", count: 21 }, { kind: "opening", count: 1 }],
  unknown: { count: 0, names: [] as string[] }, unpriced: { count: 2, names: ["Bal", "Hədiyyə lenti"], documentId: "opening-1" as string | null },
}
/** The server of the screen: the month it keeps, and the documents it counts by parts. */
const counting = (more: Partial<typeof START> = {}, failed: { id: string; kind: string; number: string }[] = []) => {
  const now = { ...START, ...more }
  return (call: Call) => {
    if (!call.url.startsWith(`${BOOKS}/cost`)) return null
    if (call.method === "PUT") { now.from = String(call.body!.from); return ok(now) }
    if (call.method === "POST") {
      const after = call.body!.after as { id: string } | null
      return ok(after ? { done: 30, left: 0, next: null, failed } : { done: 25, left: 30, next: { date: "2026-01-20T10:00:00", takes: true, id: "doc-25" }, failed: [] })
    }
    const asked = new URL(call.url, "http://x").searchParams.get("from")
    return ok(asked && asked > now.offered ? { ...now, documents: [{ kind: "sale", count: 6 }], unknown: { count: 7, names: ["Bal", "Un"] }, unpriced: { count: 0, names: [], documentId: null } } : now)
  }
}

const line = (lineNo: number, itemId: string, itemName: string, unit: string, quantity: string, price: string, amount: string, vat: string, total: string, more: object = {}) => ({
  lineNo, itemId, itemName, unit, quantity, price, amount, vatRate: "18", vat, total, warehouseId: null, warehouseName: "", accounted: null, account: "", costAccount: "", costItemId: "", costItemName: "", ...more,
})
const part = (documentId: string, kind: string, date: string, counterpartyName: string, quantity: string, amount: string) => ({ documentId, kind, number: "NT00-000001", date, counterpartyName, quantity, amount })
const COFFEE = { itemId: "coffee", itemName: "Qəhvə dənəli 1 kq", unit: "ədəd", quantity: "100.000", amount: "1240.00", unknown: "0.000", parts: [part("r1", "receipt", "2026-01-05T10:00:00", "Kofe İdxal MMC", "80.000", "960.00"), part("r2", "receipt", "2026-02-10T10:00:00", "Kofe İdxal MMC", "20.000", "280.00")] }
const SUGAR = { itemId: "sugar", itemName: "Şəkər tozu", unit: "kq", quantity: "90.000", amount: "108.00", unknown: "0.000", parts: [part("o1", "opening", "2025-12-31T23:59:59", "", "90.000", "108.00")] }
const docOf = (kind: "sale" | "writeoff" | "surplus" | "opening", more: object = {}) => ({
  id: "d", kind, legalEntityId: "nt", legalEntityName: FIRM.name, number: "NT00-000014", date: "2026-12-24T11:08:00", state: "posted", priceMode: "on_top", comment: "", authorName: "Aysel",
  totals: { amount: "2100.00", vat: "378.00", total: "2478.00" }, operation: "goods", counterpartyId: "c", counterpartyName: kind === "sale" ? "Mağaza Şərq MMC" : "", contractId: null, contract: null,
  warehouseId: "m", warehouseName: "Əsas anbar", toWarehouseId: null, toWarehouseName: "", incomingNumber: "", incomingDate: null, invoiceId: null, basis: "", costAccountsInLines: false, costAccount: "", costItemId: "", costItemName: "",
  responsible: "", signed: false, originalReceived: false, lines: [line(1, "coffee", COFFEE.itemName, "ədəd", "100.000", "19.50", "1950.00", "351.0000", "2301.00"), line(2, "sugar", SUGAR.itemName, "kq", "90.000", "1.67", "150.00", "27.0000", "177.00")],
  commands: commandsOf("posted", kind), basedOn: [], invoice: null, stocktaking: null, bankAccount: "", eqaimeEntry: null, eqaime: null, cost: { total: "1348.00", goods: [COFFEE, SUGAR] } as object | null, costFrom: "2026-01-01" as string | null,
  updatedAt: "2026-12-24T07:08:00.000Z", accountsOpen: false, sums: true, ...more,
})
const paper = (one: ReturnType<typeof docOf>, goods: object = {}) => (call: Call) => {
  if (call.url === `${STOCK}/documents/${one.kind}/d` && call.method === "GET") return ok({ document: one, legalEntities: [FIRM], mayWrite: true })
  if (call.url.startsWith(`${STOCK}/documents/${one.kind}/d`)) return ok({ document: { ...one, ...(call.body?.post ? { state: "posted" } : {}) } })
  if (call.url.includes("/goods")) return ok({ items: [], total: 0, held: {}, lastPrices: {}, guarded: false, ...goods })
  if (call.url.startsWith(`${STOCK}/warehouses`)) return ok({ warehouses: [{ id: "m", name: "Əsas anbar", responsible: null }], mainId: "m", mayWrite: true })
  return null
}
const open = (kind: "sale" | "writeoff" | "surplus" | "opening", locale = "az") => show(createElement(StockDocumentPage, { kind, id: "d" }), locale)

describe("the month the cost is kept from", () => {
  it.each(["az", "ru", "en"])("u2-B-112: the month of the first documents is offered; what will be counted and what has no sum is said before a press, in %s", async (locale) => {
    respond = counting()
    await show(createElement(CostStartPage), locale)
    expect(at("cost-month-2026-01-01").getAttribute("aria-pressed")).toBe("true")
    expect(["2026-12-01", "2027-01-01"].map((month) => at(`cost-month-${month}`).getAttribute("aria-pressed"))).toEqual(["false", "false"])
    expect(text("cost-documents")).toContain("55")
    expect(text("cost-unpriced")).toContain("Bal, Hədiyyə lenti.")
    expect(at("cost-write-sums").getAttribute("href")).toBe("/warehouse/opening-stock/opening-1")
    expect(calls.map((one) => one.method)).toEqual(["GET"])
  })

  it("a later month says whose cost will not be known, and from which month everything is", async () => {
    respond = counting()
    await show(createElement(CostStartPage), "ru")
    await press("cost-month-2026-12-01")
    expect(calls.at(-1)!.url).toBe(`${BOOKS}/cost?from=2026-12-01`)
    expect(text("cost-unknown-goods")).toBe("У 7 товаров стоимость будет неизвестнаBal, Un… Они лежали на складе до этого месяца. Начните с января 2026, и посчитается всё.")
    expect(text("cost-begin")).toContain("Считать с декабря 2026")
  })

  it("one press keeps the month and counts the documents to the last part; then the screen says it is counted, and since when", async () => {
    respond = counting()
    await show(createElement(CostStartPage))
    await press("cost-begin")
    for (let turn = 0; turn < 4; turn += 1) await settle(5)
    expect(calls.filter((one) => one.method !== "GET").map((one) => [one.method, one.body])).toEqual([
      ["PUT", { from: "2026-01-01" }], ["POST", { after: null }], ["POST", { after: { date: "2026-01-20T10:00:00", takes: true, id: "doc-25" } }],
    ])
    expect(text("cost-progress")).toContain("55 / 55 sənəd")
    expect(text("cost-start")).toContain("Maya dəyəri yanvar 2026 ayından hesablanır")
    expect([find("cost-begin"), find("cost-refused")]).toEqual([null, null])
    // Counted again without a new month: a document was entered with an earlier day.
    calls = []
    await press("cost-recount")
    for (let turn = 0; turn < 4; turn += 1) await settle(5)
    expect(calls.filter((one) => one.method !== "GET").map((one) => one.method)).toEqual(["POST", "POST"])
  })

  it("the document the books refuse is named and leads to itself", async () => {
    respond = counting({ from: "2026-01-01" }, [{ id: "bad", kind: "surplus", number: "NT00-000003" }])
    await show(createElement(CostStartPage))
    await press("cost-recount")
    for (let turn = 0; turn < 4; turn += 1) await settle(5)
    expect(text("cost-refused")).toContain("1 sənəd hesablanmadı")
    expect(at("cost-refused").querySelector("a")!.getAttribute("href")).toMatch(/\/bad$/)
  })

  it("who may not choose the month sees it and has no button", async () => {
    respond = counting({ mayWrite: false })
    await show(createElement(CostStartPage))
    expect([find("cost-begin"), find("cost-other")]).toEqual([null, null])
    expect(text("cost-read-only")).toBe(words("az").erpWork.costStart.readOnly)
  })

  it("the panel's rule leads here until the month is set, and says the month after", async () => {
    const rules = { organization: { count: 1, name: FIRM.name, ready: true }, valuation: "fifo", vatPayer: true, accounts: 78, opening: true }
    const said = (costFrom: string | null) => ({ summary: { today: "2026-12-24", eqaime: { missing: 0, late: 0, withNumber: 3 }, money: { bank: "0.00", cash: "0.00" }, month: { bought: "0.00", sold: "0.00", vat: "0.00", documents: 0 }, debt: { total: "0.00", invoices: 0 }, waiting: 0, cancelled: { count: 0, first: [] }, rules: { ...rules, costFrom } } })
    respond = (call) => (call.url.startsWith(`${BOOKS}/summary`) ? ok(said("2026-02-01")) : null)
    await show(createElement(AccountingPanel))
    expect(text("rules-ready")).toBe("5 qaydadan 5 hazırdır")
    expect(text("rule-cost")).toContain("Hesablanır: fevral 2026 ayından")
    expect(navItems.find((one) => one.href === "/accounting/cost")).toMatchObject({ module: "accounting", tKey: "accountingCost", partOf: "/accounting" })
  })
})

describe("what a document's goods cost", () => {
  it("u2-B-508: a sale says what it was sold for, what the goods cost and what was earned, and which purchase each came from", async () => {
    respond = paper(docOf("sale"))
    await open("sale", "ru")
    expect(["cost-sold", "cost-cost", "cost-earned"].map(text)).toEqual(["Продали (без НДС)2 100,00 ₼", "Себестоимость1 348,00 ₼", "Заработали752,00 ₼"])
    const parts = [...container.querySelectorAll('[data-testid="cost-part"]')]
    expect(parts.map((one) => one.querySelector("a")!.textContent)).toEqual(["80 ədəd из прихода 5 января", "20 ədəd из прихода 10 февраля", "90 kq из начальных остатков, 31 декабря 2025"])
    expect(parts.map((one) => one.querySelector("a")!.getAttribute("href"))).toEqual(["/warehouse/receipts/r1", "/warehouse/receipts/r2", "/warehouse/opening-stock/o1"])
    expect(parts[0].textContent).toContain("Kofe İdxal MMC · 1 ədəd: 12,00\u00a0₼")
    // The goods that earned the most stand first.
    expect([...at("cost-best").querySelectorAll("li")].map((one) => one.textContent)).toEqual([expect.stringContaining("+710,00"), expect.stringContaining("+42,00")])
  })

  it("a sale below its cost says «İtirdik», and one whose goods have no known cost does not promise a profit", async () => {
    respond = paper(docOf("sale", { cost: { total: "2300.00", goods: [{ ...COFFEE, amount: "2300.00" }] } }))
    await open("sale")
    expect(text("cost-earned")).toBe("İtirdik200,00 ₼")
    respond = paper(docOf("sale", { cost: { total: "960.00", goods: [{ ...COFFEE, amount: "960.00", unknown: "20.000", parts: [COFFEE.parts[0]] }, SUGAR] } }))
    await act(async () => root.render(null))
    await open("sale")
    expect(text("cost-earned")).toBe("Qazandıqhələ bilinmir")
    expect(text("cost-unknown")).toContain("Qəhvə dənəli 1 kq, 20 ədəd")
  })

  it("a write-off says what the goods cost; who sees no sums sees none of it", async () => {
    respond = paper(docOf("writeoff"))
    await open("writeoff")
    expect([text("cost-total"), find("cost-figures"), find("cost-best")]).toEqual(["1 348,00 ₼", null, null])
    respond = paper(docOf("sale", { sums: false, cost: null }))
    await act(async () => root.render(null))
    await open("sale")
    expect([find("document-cost"), find("cost-who")]).toEqual([null, null])
  })
})

describe("the prices the cost needs", () => {
  const FOUND = [line(1, "ground", "Qəhvə üyüdülmüş", "ədəd", "6.000", "4.20", "25.20", "0.0000", "25.20"), line(2, "honey", "Bal", "kq", "2.000", "0.00", "0.00", "0.0000", "0.00")]
  const draft = (more: object = {}) => docOf("surplus", { state: "draft", commands: commandsOf("draft", "surplus"), lines: FOUND, totals: { amount: "25.20", vat: "0.00", total: "25.20" }, cost: null, ...more })

  it("u2-B-112: what was found is asked for its price before it is posted; the last purchase is one press away", async () => {
    respond = paper(draft(), { lastPrices: { ground: "4.20", honey: "11.50" }, held: { ground: "160.000", honey: "38.000" } })
    await open("surplus")
    await press("step-next")
    expect(find("why-price")).toBeTruthy()
    await press("step-next")
    expect(text("line-last-price-2")).toContain(words("az").erpDocuments.problems.priceNeeded)
    expect(find("line-take-last-1")).toBeNull()
    expect(text("line-take-last-2")).toBe("11,50 ₼ götür")
    await press("line-take-last-2")
    expect(at<HTMLInputElement>("line-price-2").value).toBe("11,50")
    expect(text("line-last-price-2")).not.toContain(words("az").erpDocuments.problems.priceNeeded)
    await press("step-next")
    expect(find("step-post")).toBeTruthy()
  })

  it("before the month the cost is kept from, a price is not asked", async () => {
    respond = paper(draft({ costFrom: null }))
    await open("surplus")
    // Nothing is missing: the draft opens on its last step.
    expect([Boolean(find("step-post")), find("step-next")]).toEqual([true, null])
  })

  it("u1-A-81#025: the opening stock says how many goods have no sum and marks them", async () => {
    const own = { warehouseId: "m", warehouseName: "Əsas anbar", vatRate: "none" }
    respond = paper(docOf("opening", { warehouseId: null, warehouseName: "", cost: null, totals: { amount: "960.00", vat: "0.00", total: "960.00" }, lines: [line(1, "coffee", COFFEE.itemName, "ədəd", "80.000", "0.00", "960.00", "0.0000", "960.00", own), line(2, "honey", "Bal", "kq", "38.000", "0.00", "0.00", "0.0000", "0.00", own)] }))
    await open("opening")
    expect(["opening-goods", "opening-sum", "opening-without"].map(text)).toEqual(["Mal2", "Ümumi məbləğ960,00 ₼", "Məbləği yoxdur1"])
    expect(text("document-lines")).toContain("1 ədəd: 12,00 ₼")
    expect(text("document-lines")).toContain(words("az").erpWork.openingSums.lastPrice)
  })
})
