// @vitest-environment jsdom
/**
 * «Başlanğıc qalıqlar» as its people see it (ERP card 042; the owner's pictures docs/mockups/erp-opening-balances): the day, the six things with what each has, the rows of
 * the debts with their VAT, what goes to the books, and the program's own assistant and forms. The answers of the server are the real store's on
 * a made-up company. What the server keeps is proved in erp-opening-balances-postgres.
 */
import { readFileSync } from "node:fs"
import { act, createElement, Suspense, type ComponentProps, type FunctionComponent, type ReactNode } from "react"
import { createRoot, type Root } from "react-dom/client"
import { NextIntlClientProvider } from "next-intl"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const nav = vi.hoisted(() => ({ replaced: [] as string[], pushed: [] as string[], query: "", params: {} as Record<string, string> }))
const router = vi.hoisted(() => ({ push: (href: string) => { nav.pushed.push(href) }, replace: (href: string) => { nav.replaced.push(href) }, refresh: () => {}, back: () => {} }))
const session = vi.hoisted(() => ({ user: {} as Record<string, unknown> }))
vi.mock("next/navigation", () => ({ useRouter: () => router, usePathname: () => "/accounting/settings/opening", useParams: () => nav.params, useSearchParams: () => new URLSearchParams(nav.query) }))
vi.mock("next/link", async () => {
  const react = await import("react")
  return { default: react.forwardRef(({ href, children, ...rest }: { href: string; children?: ReactNode }, ref) => react.createElement("a", { href, ref, ...rest }, children)) }
})
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: { user: session.user }, status: "authenticated" }) }))
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

import SCENE from "./fixtures/erp-opening-balances.json"
import { OpeningPage } from "@/components/erp/opening-home"
import { OpeningDocumentPage, OpeningSectionPage } from "@/components/erp/opening-section"
import { isOpeningSection, offeredStarts, openingProblems, NEW_LINE, vatRowsAfter, type OpeningLine, type OpeningSection } from "@/lib/erp/opening-balances"

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
const Provider = NextIntlClientProvider as FunctionComponent<Omit<ComponentProps<typeof NextIntlClientProvider>, "children"> & { children?: ReactNode }>
const words = (locale: string) => JSON.parse(readFileSync(`messages/${locale}.json`, "utf8"))

type Call = { method: string; url: string; body: unknown }
let calls: Call[] = []
let respond: (call: Call) => { status?: number; body: unknown } | null = () => null
let container: HTMLDivElement
let root: Root
const onError = vi.fn()
const API = "/api/v1/accounting"
const ok = (data: unknown, status = 200) => ({ status, body: { success: true, data } })
const refuse = (code: string, status: number, more: object = {}) => ({ status, body: { code, ...more } })

type Section = keyof typeof SCENE.sections
const HOME = SCENE.home.home
const EMPTY = { ...HOME, openingOn: null, goodsOn: null, sections: [], goods: { documents: [], items: 0, warehouses: 0, total: "0.00", posted: "0.00", uncosted: false }, table: HOME.table.map((row) => ({ ...row, debit: "0.00", credit: "0.00" })), totals: { debit: "0.00", credit: "0.00", difference: "0.00" }, paymentsWait: 0 }
const blank = (section: Section) => ({ ...SCENE.sections[section], document: { ...SCENE.sections[section].document, id: null, number: "", state: null, lines: [], total: "0.00", commands: ["write", "post"], updatedAt: "" } })
/** What the server would answer; `answer` — what a case says first. */
const books = (state: { home?: object; may?: boolean; start?: Partial<Record<Section, object>>; answer?: (call: Call) => { status?: number; body: unknown } | null } = {}) => (call: Call) => {
  const own = state.answer?.(call)
  if (own) return own
  const url = new URL(call.url, "http://localhost"), path = url.pathname
  if (path === "/api/v1/warehouse/contracts") return ok({ contracts: [] })
  if (path === "/api/v1/warehouse/counterparties") return ok({ counterparties: [{ id: "ship", name: "Bərəkət Market", voen: "" }] })
  if (path === `${API}/opening/payments`) return ok({ payments: SCENE.payments })
  if (path === `${API}/opening`) return call.method === "GET" ? ok({ ...SCENE.home, home: state.home ?? HOME, mayWrite: state.may ?? true }) : ok({ home: { ...EMPTY, openingOn: (call.body as { openingOn: string }).openingOn } })
  const section = path.replace(`${API}/opening/`, "")
  if (!isOpeningSection(section)) return null
  const start = { ...SCENE.sections[section], ...state.start?.[section], mayWrite: state.may ?? true }
  if (call.method === "GET") return ok(start)
  return ok({ document: { ...start.document, id: "new", state: (call.body as { post?: boolean }).post ? "posted" : "draft", updatedAt: "written" } })
}

beforeEach(() => {
  window.localStorage.clear()
  calls = []
  nav.replaced = []
  nav.pushed = []
  nav.query = "organization=firm"
  nav.params = {}
  session.user = { id: "u1", role: "superadmin", organizationId: "org", modules: { accounting: true, warehouse: true } }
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
  expect(onError).not.toHaveBeenCalled()
})

const settle = (ms = 0) => act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)) })
async function show(element: ReactNode, locale = "az") {
  await act(async () => root.render(createElement(Provider, { locale, messages: words(locale), timeZone: "UTC", onError }, createElement(Suspense, null, element))))
  for (let turn = 0; turn < 4; turn += 1) await settle(5)
}
const again = async () => { await act(async () => root.unmount()); root = createRoot(container) }
const find = <T extends Element = HTMLElement>(id: string) => container.querySelector<T>(`[data-testid="${id}"]`)
const at = <T extends Element = HTMLElement>(id: string): T => {
  const found = find<T>(id)
  if (!found) throw new Error(`nothing on the screen for ${id}`)
  return found
}
const plain = (id: string) => at(id).textContent!.replace(/\s+/g, " ").trim()
const press = async (id: string) => { await act(async () => at(id).dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }))); await settle(5); await settle(5) }
async function type(id: string, value: string) {
  const el = at<HTMLInputElement>(id)
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(el, value); el.dispatchEvent(new Event("input", { bubbles: true })) })
  await act(async () => { el.dispatchEvent(new FocusEvent("focusout", { bubbles: true })) })
  await settle(5)
}
const choose = async (id: string, value: string) => { const el = at<HTMLSelectElement>(id); await act(async () => { el.value = value; el.dispatchEvent(new Event("change", { bubbles: true })) }); await settle(5) }
const sent = (method = "POST") => calls.filter((one) => one.method === method).at(-1)
const sheet = () => window.localStorage.setItem("ld-erp-look", "sheet")
const all = (id: string) => [...container.querySelectorAll<HTMLElement>(`[data-testid="${id}"]`)]
const nth = async (id: string, index: number, value: string) => {
  const el = all(id)[index] as HTMLInputElement
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(el, value); el.dispatchEvent(new Event("input", { bubbles: true })) })
  await settle(5)
}
const href = (id: string) => at(id).getAttribute("href")
const section = async (name: OpeningSection, locale = "az", more = "") => { nav.params = { section: name }; nav.query = `organization=firm${more}`; await show(createElement(OpeningSectionPage), locale) }
/** The counterparty of the row that is open. */
const pickParty = async (name: string) => {
  const input = at<HTMLInputElement>("document-counterparty")
  await act(async () => { input.focus(); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, name); input.dispatchEvent(new Event("input", { bubbles: true })) })
  await settle(400)
  const option = at("counterparty-results").querySelector("button")!
  await act(async () => { option.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true })) })
  await settle(5)
}

describe("the rules the screen and the server share", () => {
  it("offers the start of the nearer year and the months about today", () => {
    expect(offeredStarts("2026-12-28")).toEqual(["2026-12-01", "2027-01-01", "2027-02-01"])
    expect(offeredStarts("2026-03-10")).toEqual(["2026-01-01", "2026-03-01", "2026-04-01"])
  })
  it("names the row and the field that keep a section from being posted", () => {
    const row = (more: Partial<OpeningLine>): OpeningLine => ({ ...NEW_LINE, ...more })
    expect(openingProblems("suppliers", [row({ counterpartyId: "a", contractId: "c", vatKind: "vat18", amount: "1.00" }), row({ amount: "5.00" })], "2026-12-31")).toEqual([{ line: 2, field: "counterpartyId", problem: "required" }, { line: 2, field: "vatKind", problem: "required" }])
    expect(openingProblems("money", [row({ place: "cash", amount: "1.00" }), row({ place: "cash", amount: "2.00" })], "2026-12-31")).toEqual([{ line: 2, field: "place", problem: "twice" }])
  })
  it("keeps the VAT the accountant wrote for an invoice whose debt did not change", () => {
    const debt = { ...NEW_LINE, settlementDocumentId: "s", debtKind: "debt" as const, counterpartyId: "a", contractId: "c", includesVat: true, amount: "118.00", vatWaits: true }
    const own = { ...NEW_LINE, settlementDocumentId: "s", counterpartyId: "a", contractId: "c", itemKind: "services" as const, vatAccount: "241.04", vatRate: "18", amount: "60.00", vat: "10.80" }
    expect(vatRowsAfter("suppliers", [own], [debt], [debt], () => "241.03")).toMatchObject([{ vatAccount: "241.04", vat: "10.80" }])
    expect(vatRowsAfter("suppliers", [own], [{ ...debt, amount: "236.00" }], [debt], () => "241.03")).toMatchObject([{ vatAccount: "241.04", amount: "200.00", vat: "36.00" }])
    expect(vatRowsAfter("suppliers", [own], [{ ...debt, vatWaits: false }], [debt], () => "241.03")).toEqual([])
  })
})

describe("«Başlanğıc qalıqlar»", () => {
  it("asks for the day first: the evening the balances are of, the morning the work begins, and what to have ready", async () => {
    respond = books({ home: EMPTY })
    await show(createElement(OpeningPage))
    expect(plain("opening-title")).toBe("Uçota hansı gündən başlayırıq?")
    expect(["start-2026-12-01", "start-2027-01-01", "start-2027-02-01"].map((id) => at(id).getAttribute("aria-pressed"))).toEqual(["false", "true", "false"])
    expect([plain("plate-balances"), plain("plate-work"), plain("opening-set-day")]).toEqual(["Qalıqları bu günə yazırıq31 dekabr 2026, günün sonu", "İşə buradan başlayırıq1 yanvar 2027, səhər", "1 yanvardan başla"])
    expect(["prepare-goods", "prepare-debts", "prepare-money", "prepare-vat"].every((id) => find(id))).toBe(true)
    await press("start-2026-12-01")
    expect(plain("plate-balances")).toContain("30 noyabr 2026")
    await press("opening-set-day")
    expect(sent("PUT")).toEqual({ method: "PUT", url: `${API}/opening`, body: { legalEntityId: "firm", openingOn: "2026-11-30" } })
    expect(plain("opening-day")).toBe("30 noyabr 2026")
  })

  it("shows the six things with their sums, what we have and what we owe, and says that the difference stops nothing", async () => {
    respond = books()
    await show(createElement(OpeningPage))
    expect(["goods", "money", "customers", "suppliers", "vat", "budget"].map((id) => [plain(`sum-${id}`), plain(`state-${id}`)])).toEqual([
      ["48 200,00 ₼", "yazılıb"], ["66 650,00 ₼", "yazılıb"], ["41 300,00 ₼", "yazılıb"], ["17 700,00 ₼", "yazılıb"], ["3 600,00 ₼", "yazılıb"], ["1 340,50 ₼", "yazılıb"],
    ])
    expect(plain("thing-customers")).toContain("2 qaimə, 1 avans almışıq")
    expect(plain("payments-wait")).toBe("Bu günə qədər CRM-də 1 ödəniş qəbul edilib və hələ yazılmayıb.")
    expect([plain("balance-has"), plain("balance-owes"), plain("balance-difference")]).toEqual(["Var159 750,00 ₼", "Borcumuz24 940,50 ₼", "134 809,50 ₼"])
    expect(plain("opening-balance")).toContain("Fərq işə mane olmur.")
    expect([href("open-suppliers"), href("open-goods"), href("excel-customers")]).toEqual(["/accounting/settings/opening/suppliers?organization=firm", "/warehouse/opening-stock/d7", "/accounting/settings/opening/customers?organization=firm&file=1"])
  })

  it("leads to the first thing that is not entered; the VAT, which is entered with the debts, is never it", async () => {
    const without = (ids: string[]) => ({ ...HOME, sections: HOME.sections.filter((one) => !ids.includes(one.section)) })
    respond = books({ home: without(["vat", "advances_vat", "budget"]) })
    await show(createElement(OpeningPage))
    expect([plain("state-budget"), plain("open-budget"), plain("open-vat"), at("open-budget").className.includes("bg-primary") || at("thing-budget").className.includes("border-primary")]).toEqual(["yazılmayıb", "Yaz", "Aç", true])
    expect(at("thing-vat").className).not.toContain("border-primary")
    // Whoever has only the books is not led to the warehouse.
    await again()
    session.user = { ...session.user, role: "admin", modules: { accounting: true, warehouse: false } }
    respond = books({ home: { ...without(["money"]), goods: EMPTY.goods } })
    await show(createElement(OpeningPage))
    expect([find("open-goods"), find("excel-goods"), at("thing-money").className.includes("border-primary")]).toEqual([null, null, true])
  })

  it("«Günü dəyiş»: another month moves everything, the same day has nothing to press", async () => {
    respond = books()
    await show(createElement(OpeningPage))
    await press("opening-change-day")
    expect([at<HTMLButtonElement>("opening-set-day").disabled, find("opening-prepare")]).toEqual([true, null])
    await press("start-other")
    expect(find("start-month")).toBeTruthy()
    await press("start-2027-02-01")
    expect(plain("opening-set-day")).toBe("1 fevraldan başlamağa keçir")
    await press("opening-set-day")
    expect(sent("PUT")!.body).toEqual({ legalEntityId: "firm", openingOn: "2027-01-31" })
  })

  it("«Cədvəl» is the program's assistant: the chart with both sides, the groups in bold, and the document of the chosen account", async () => {
    sheet()
    respond = books()
    await show(createElement(OpeningPage))
    expect(plain("opening-title")).toBe("Qalıqların daxil edilməsi köməkçisi")
    expect([plain("assistant-day"), plain("assistant-debit"), plain("assistant-credit")]).toEqual(["31.12.2026", "159 750,00", "24 940,50"])
    expect(plain("account-531.01")).toMatch(/^531\.01.*17 700,00$/)
    expect(at("account-53").className).toContain("font-bold")
    expect(find("account-111")).toBeNull()
    await press("account-531.01")
    await press("assistant-enter")
    expect(nav.pushed).toEqual(["/accounting/settings/opening/suppliers?organization=firm"])
    // An account the first version has no form for is entered by hand, and that is said.
    await press("assistant-whole")
    await press("account-111")
    expect([plain("assistant-no-section"), at<HTMLButtonElement>("assistant-enter").disabled]).toEqual([expect.stringContaining("Əl ilə yaz"), true])
    await press("assistant-tab-sales")
    expect(href("assistant-enter-sales")).toBe("/accounting/settings/opening/sales_vat?organization=firm")
  })
})

describe("«Kimə borcumuz var?»", () => {
  it("each invoice with its number, what is left, its VAT; what comes after and what goes to the books", async () => {
    respond = books()
    await section("suppliers")
    expect([plain("opening-title"), plain("opening-state"), plain("total-debts")]).toEqual(["Kimə borcumuz var?", "Keçirilib", "17 700,00 ₼"])
    expect([all("debt-party").map((one) => one.textContent), all("debt-paper").map((one) => one.textContent)]).toEqual([["Kofe İdxal MMC", "Qablaşdırma Servis MMC"], ["qaimə № 214, 12 noyabr", "qaimə № 87, 3 dekabr"]])
    expect(all("debt-vat").map((one) => (one as HTMLSelectElement).selectedOptions[0].text)).toEqual(["1 800,00", "900,00"])
    expect([plain("writes-debts"), plain("writes-vat")]).toEqual(["Təchizatçılara borc17 700,00000←531.01", "Əvəzləşməmiş ƏDV2 700,00241.03←000"])
    expect(plain("opening-next")).toContain("Borc məhz № 214 üzrə bağlanacaq.")
    // Nothing changed — nothing to save.
    expect(at<HTMLButtonElement>("opening-post").disabled).toBe(true)
    await choose("debt-vat", "none")
    expect([plain("writes-vat"), at<HTMLButtonElement>("opening-post").disabled, plain("opening-post")]).toEqual(["Əvəzləşməmiş ƏDV900,00241.03←000", false, "Dəyişiklikləri yadda saxla"])
    await press("opening-post")
    const body = sent("PUT")!.body as { post: boolean; updatedAt: string; lines: OpeningLine[] }
    expect([body.post, body.updatedAt, body.lines.map((one) => [one.settlementDocumentId, one.amount, one.includesVat, one.vatKind, one.vatWaits])]).toEqual([
      true, SCENE.sections.suppliers.document.updatedAt, [["d8", "11800.00", false, "exempt", false], ["d10", "5900.00", true, "vat18", true]],
    ])
    // What the screen alone knows is not sent.
    expect(Object.keys(body.lines[0])).not.toContain("counterpartyName")
  })

  it("an empty section is not entered; a new row says what it lacks, in its place, and is written with its VAT", async () => {
    respond = books({ start: { suppliers: blank("suppliers") } })
    await section("suppliers")
    await press("opening-post")
    expect([plain("opening-failed"), sent("PUT")]).toEqual(["Hələ boşdur. Ən azı bir sətir əlavə edin.", undefined])
    await press("add-debt")
    await press("opening-post")
    expect([plain("problem-counterpartyId"), plain("problem-amount"), plain("opening-wrong"), sent("PUT")]).toEqual(["Təchizatçını seçin", "Məbləği yazın", "2 yer doldurulmayıb, işarələnib.", undefined])
    await pickParty("bərə")
    expect([plain("debt-party"), find("problem-counterpartyId")]).toEqual(["Bərəkət Market", null])
    await nth("debt-amount", 0, "abc")
    await press("opening-post")
    expect(plain("problem-amount")).toBe("Rəqəm yazın, məsələn 1 200,50")
    await nth("debt-amount", 0, "1 180,00")
    await type("debt-number", "35")
    expect([plain("debt-paper"), plain("opening-post")]).toEqual(["qaimə № 35", "Qalıqları yaz: 1 180,00 ₼"])
    await press("opening-post")
    expect((sent("PUT")!.body as { lines: OpeningLine[] }).lines).toMatchObject([{ counterpartyId: "ship", debtKind: "debt", paperNumber: "35", amount: "1180.00", includesVat: true, vatKind: "vat18", vatWaits: true }])
  })

  it("of several contracts the server asks which, and the row shows them; an invoice that is being paid stays", async () => {
    const lines = SCENE.sections.suppliers.document.lines.map((one, index) => ({ ...one, used: index === 0 }))
    respond = books({
      start: { suppliers: { ...SCENE.sections.suppliers, document: { ...SCENE.sections.suppliers.document, lines } } },
      answer: (call) => call.method === "PUT" ? refuse("OPENING_ROW", 400, { line: 2, field: "contractId", problem: "required", section: "suppliers" }) : call.url.startsWith("/api/v1/warehouse/contracts") ? ok({ contracts: [{ id: "k5", name: "5", closed: false }, { id: "k8", name: "8", closed: false }] }) : null,
    })
    await section("suppliers", "ru")
    expect([all("debt-used").map((one) => one.textContent), all("debt-remove").length]).toEqual([["уже оплачивается: убрать нельзя"], 1])
    await nth("debt-amount", 1, "6000")
    await press("opening-post")
    expect([plain("problem-contractId"), [...at<HTMLSelectElement>("debt-contract").options].map((one) => one.text)]).toEqual(["Договоров несколько: выберите, по какому", ["Выберите договор", "5", "8"]])
    // A refusal of another kind is said over the button.
    respond = books({ answer: (call) => (call.method === "PUT" ? refuse("OPENING_ROW_USED", 409, { number: "NT00-000001" }) : null) })
    await nth("debt-amount", 1, "6100")
    await press("opening-post")
    expect(plain("opening-failed")).toContain("уже оплачивают")
  })

  it("the table: the program's columns and accounts; it says nothing of the VAT, which has a table of its own", async () => {
    sheet()
    respond = books()
    await section("suppliers", "ru")
    const head = [...at("opening-lines").querySelectorAll("th")].map((one) => one.textContent).filter(Boolean)
    expect(head).toEqual(["N", "Счёт", "Контрагент", "Договор", "Документ расчётов", "Номер", "Дата", "Вид списания оплаты", "Валюта", "Сумма (валюта)", "Курс", "Сальдо Дт", "Сальдо Кт", "Сумма включает НДС (18 %)", "Это полная оплата НДС"])
    expect([plain("sheet-account-1"), at<HTMLInputElement>("sheet-credit-1").value, find("sheet-debit-1"), plain("total-credit"), plain("total-debit")]).toEqual(["531.01", "11 800,00", null, "17 700,00", "0,00"])
    await press("sheet-add-advance")
    expect([plain("sheet-account-3"), find("sheet-credit-3"), Boolean(find("sheet-debit-3"))]).toEqual(["243.01", null, true])
    await press("sheet-remove-3")
    // One tick puts the other out.
    await press("sheet-wholeVat-1")
    expect([at<HTMLInputElement>("sheet-includesVat-1").checked, at<HTMLInputElement>("sheet-wholeVat-1").checked]).toEqual([false, true])
    await press("command-post")
    const { lines } = sent("PUT")!.body as { lines: OpeningLine[] }
    expect([lines[0].wholeVat, "vatWaits" in lines[0]]).toEqual([true, false])
  })
})

describe("the other sections", () => {
  it("«Kim bizə borcludur?»: those who will pay and those who paid ahead; a payment of the CRM becomes an advance in one press", async () => {
    respond = books()
    await section("customers")
    expect([plain("total-debts"), plain("writes-debts"), plain("writes-advances"), plain("writes-vat")]).toEqual(["41 300,00 ₼", "Alıcıların borcu41 300,00211.01←000", "Alınmış avans5 900,00000←543.01", "Avansın ƏDV-si900,00217.АВ←000"])
    expect(plain("crm-payment")).toContain("INV-2026-0042 hesabı üzrə, 20 dekabr")
    await press("crm-take")
    expect([find("opening-crm"), all("debt-row").length, (all("debt-amount")[3] as HTMLInputElement).disabled]).toEqual([null, 4, true])
    await press("opening-post")
    expect((sent("PUT")!.body as { lines: OpeningLine[] }).lines[3]).toMatchObject({ takesPaymentId: SCENE.payments[0].id, debtKind: "advance", amount: "1180.00", vatWaits: true, paperNumber: "INV-2026-0042" })
  })

  it("«Nə qədər pul var idi?»: every account of ours is there; an empty one is not written", async () => {
    respond = books({ start: { money: blank("money") } })
    await section("money")
    expect([...at("opening-money").querySelectorAll("li b")].map((one) => one.textContent)).toEqual(["Kapital Bank", "ABB", "Dövlət Xəzinədarlığı", "Kassa"])
    await type("bank-kb-firm-sum", "62 400")
    await type("cash-sum", "1850,5")
    expect([plain("total-sum"), plain("writes-bank"), plain("writes-cash")]).toEqual(["64 250,50 ₼", "Bankdakı pul62 400,00223.01←000", "Kassadakı pul1 850,50221.01←000"])
    await type("cash-sum", "")
    await press("opening-post")
    expect((sent("PUT")!.body as { lines: OpeningLine[] }).lines.map((one) => [one.place, one.bankAccountId, one.amount])).toEqual([["bank", "kb-firm", "62400.00"]])
  })

  it("«Büdcəyə nə qədər borcumuz var?»: owed or overpaid is one press, and the accounts change sides", async () => {
    respond = books({ start: { budget: blank("budget") } })
    await section("budget")
    await type("budget-sum", "340")
    expect(plain("writes-budget")).toBe("Biz borcluyuq340,00000←521.02")
    await press("budget-way-overpaid")
    expect([plain("writes-budget"), plain("opening-post")]).toEqual(["Artıq ödəmişik340,00521.02←000", "Qalığı yaz: 340,00 ₼"])
    await press("opening-draft")
    expect(sent("PUT")!.body).toMatchObject({ lines: [{ place: "overpaid", budgetKind: "tax", amount: "340.00" }] })
    expect(sent("PUT")!.body).not.toHaveProperty("post")
  })

  it("«Hansı ƏDV hələ əvəzləşməyib?» only tells and leads to the debts; in the table a sum without VAT brings its VAT", async () => {
    respond = books()
    await section("vat")
    expect([all("vat-row").length, plain("vat-input"), href("vat-open-suppliers"), href("vat-open-customers")]).toEqual([3, expect.stringContaining("2 700,00 ₼"), "/accounting/settings/opening/suppliers?organization=firm", "/accounting/settings/opening/customers?organization=firm"])
    expect(find("opening-post")).toBeNull()
    await again()
    sheet()
    await section("vat")
    await type("sheet-net-1", "5000")
    expect([at<HTMLInputElement>("sheet-vat-1").value, plain("total-sum")]).toEqual(["900,00", "1 800,00"])
    await choose("sheet-vatRate-1", "none")
    expect(at<HTMLInputElement>("sheet-vat-1").value).toBe("")
  })

  it("a row of the VAT stands on the document of its debt: the one named brings whose it is, its paper and the VAT inside", async () => {
    sheet()
    respond = books({ start: { vat: blank("vat") } })
    await section("vat", "ru")
    await press("sheet-add")
    expect([...at<HTMLSelectElement>("sheet-settlement-1").options].map((one) => one.text)).toEqual(["создаст программа", "№ 214 · Kofe İdxal MMC · 11 800,00", "№ 87 · Qablaşdırma Servis MMC · 5 900,00"])
    await choose("sheet-settlement-1", "d8")
    expect([at<HTMLInputElement>("sheet-net-1").value, at<HTMLInputElement>("sheet-vat-1").value, at<HTMLInputElement>("sheet-paperNumber-1").value]).toEqual(["10 000,00", "1 800,00", "214"])
    await press("command-post")
    expect((sent("PUT")!.body as { lines: OpeningLine[] }).lines).toMatchObject([{ settlementDocumentId: "d8", counterpartyId: "supplier", itemKind: "goods", vatRate: "18", amount: "10000.00", vat: "1800.00" }])
  })

  it("the other look keeps what is typed, and the answer about the VAT goes with it", async () => {
    respond = books()
    await section("suppliers")
    await nth("debt-amount", 1, "7080")
    await press("debt-waits")
    await press("look-sheet")
    expect(at<HTMLInputElement>("sheet-credit-2").value).toBe("7080")
    await press("command-post")
    expect((sent("PUT")!.body as { lines: OpeningLine[] }).lines.map((one) => [one.amount, one.vatWaits])).toEqual([["11800.00", false], ["7080.00", undefined]])
  })

  it("the VAT of sales is the accountant's form in both looks", async () => {
    respond = books()
    await section("sales_vat", "ru")
    expect([plain("sheet-note"), find("look-simple"), find("sheet-no-lines")]).toEqual([expect.stringContaining("Проводок строка не даёт"), null, expect.anything()])
  })

  it("without the day a section sends to choose it; a document's address opens its section, on its row", async () => {
    respond = books({ answer: (call) => (call.url.includes("/opening/suppliers") ? refuse("OPENING_DAY_REQUIRED", 409) : call.url.includes("/opening/place") ? ok({ place: { legalEntityId: "firm", section: "customers", card: "s7" } }) : null) })
    await section("suppliers")
    expect(plain("opening-no-day")).toBe("Əvvəlcə uçota hansı gündən başladığınızı seçin. Günü seç")
    await again()
    nav.params = { id: "s7" }
    await show(createElement(OpeningDocumentPage))
    expect(nav.replaced).toEqual(["/accounting/settings/opening/customers?organization=firm&card=s7"])
  })

  it("a reader sees everything and changes nothing", async () => {
    respond = books({ may: false })
    await section("suppliers")
    expect([find("opening-post"), find("add-debt"), find("debt-remove"), at<HTMLInputElement>("debt-amount").disabled]).toEqual([null, null, null, true])
    await again()
    await show(createElement(OpeningPage))
    expect([find("opening-change-day"), plain("open-money")]).toEqual([null, "Aç"])
  })

  it("speaks three languages: every section opens without a missing word", async () => {
    for (const locale of ["az", "ru", "en"]) for (const name of ["suppliers", "customers", "vat", "advances_vat", "sales_vat", "money", "budget"] as const) for (const look of ["simple", "sheet"]) {
      window.localStorage.setItem("ld-erp-look", look)
      respond = books()
      await section(name, locale)
      expect(plain("opening-title").length, `${locale} ${name} ${look}`).toBeGreaterThan(5)
      await again()
    }
  }, 60_000)
})

describe("the balances in foreign currency (card 047q)", () => {
  const USD = { id: "usd-firm", name: "Dollar hesabı", number: "AZ77AIIB38060019447300939902", kind: "settlement", currency: "USD" }
  const RATES: Record<string, string | null> = { USD: "1.700000", CNY: "0.240000", EUR: "1.990000", GBP: null }
  const rated = (more: Parameters<typeof books>[0] = {}) => books({ ...more, answer: (call) => {
    const own = more?.answer?.(call)
    if (own) return own
    const url = new URL(call.url, "http://localhost")
    if (url.pathname !== `${API}/currency/rates`) return null
    const rate = RATES[url.searchParams.get("currency")!]
    return ok({ rate: rate && { rate, day: "2026-12-31", source: url.searchParams.get("currency") === "CNY" ? "hand" : "bank" } })
  } })
  const money = () => { const start = blank("money"); return { ...start, choice: { ...start.choice, bankAccounts: [...start.choice.bankAccounts, USD], bankAccountCodes: { ...start.choice.bankAccountCodes, [USD.id]: "223.21" } } } }
  const inside = (id: string, field: string) => at(id).querySelector<HTMLInputElement>(`[data-testid="${field}"]`)!
  const typeIn = async (id: string, field: string, value: string) => { const el = inside(id, field); await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(el, value); el.dispatchEvent(new Event("input", { bubbles: true })) }); await settle(5) }
  const lines = () => (sent("PUT")!.body as { lines: OpeningLine[] }).lines

  it("u4-D-13.10: an account in dollars asks for the dollars; the manats stand by the rate until a person writes his own", async () => {
    respond = rated({ start: { money: money() } })
    await section("money")
    expect(calls.filter((one) => one.url.includes("/currency/rates")).map((one) => one.url)).toEqual([`${API}/currency/rates?currency=USD&day=2026-12-31`])
    await typeIn("bank-usd-firm", "currency-amount", "5000")
    expect([inside("bank-usd-firm", "manats-amount").value, plain("rate-note"), plain("total-sum"), plain("currency-totals")]).toEqual(["8 500,00", "1 $ = 1,7000 ₼, Mərkəzi Bank", "8 500,00 ₼", "onlardan 5 000,00 $"])
    expect(plain("writes-currency")).toBe("Bankdakı valyuta8 500,00223.21←000")
    // What the previous program had: named, not evened.
    await typeIn("bank-usd-firm", "manats-amount", "8 450")
    expect(plain("rate-difference")).toBe("Günün məzənnəsi ilə 8 500,00 ₼ olardı. 50,00 ₼ fərq ay bağlananda «Məzənnə fərqi»nə düşəcək. Məzənnə ilə yaz")
    await typeIn("bank-usd-firm", "currency-amount", "5100")
    expect(inside("bank-usd-firm", "manats-amount").value).toBe("8 450")
    await press("rate-apply")
    expect(inside("bank-usd-firm", "manats-amount").value).toBe("8 670,00")
    await press("opening-post")
    expect(lines()).toMatchObject([{ place: "bank", bankAccountId: "usd-firm", currency: "USD", currencyAmount: "5100.00", amount: "8670.00" }])
    // Emptied, the account has no row.
    await typeIn("bank-usd-firm", "currency-amount", "")
    expect([plain("total-sum"), find("rate-change")]).toEqual(["0,00 ₼", null])
  })

  it("u4-D-13.11: one press puts a debt in dollars: no VAT is asked, the manats follow, the accounts are those of currency", async () => {
    respond = rated({ start: { suppliers: blank("suppliers") } })
    await section("suppliers")
    await press("add-debt")
    await pickParty("bərə")
    await nth("debt-amount", 0, "9500")
    await press("debt-currency-USD")
    expect([inside("debt-row", "currency-amount").value, inside("debt-row", "manats-amount").value, find("debt-vat"), find("debt-waits")]).toEqual(["9500", "16 150,00", null, null])
    expect([plain("writes-debts-currency"), find("writes-debts"), find("writes-vat")]).toEqual(["Valyutada borc16 150,00000←531.21", null, null])
    expect(plain("opening-next")).toContain("ƏDV soruşulmur")
    await press("opening-post")
    expect(lines()).toMatchObject([{ currency: "USD", currencyAmount: "9500.00", amount: "16150.00", vatKind: "exempt", includesVat: false, vatWaits: false, contractId: null }])
    // Back in manats, the number stays and the VAT is inside again.
    await press("debt-currency-AZN")
    expect([at<HTMLInputElement>("debt-amount").value, at<HTMLSelectElement>("debt-vat").value]).toEqual(["9500", "inside"])
    // A currency the bank says nothing of: the manats are asked for.
    await press("debt-currency-more")
    await press("debt-currency-GBP")
    await press("opening-post")
    expect([plain("rate-note"), plain("problem-manats")]).toEqual(["Bu günün məzənnəsi tapılmadı: manatla məbləği özünüz yazın.", "Manatla məbləği yazın"])
    // A rate a person wrote is not called the bank's.
    await press("debt-currency-CNY")
    expect(plain("rate-note")).toBe("1 ¥ = 0,2400 ₼, əl ilə yazılıb")
  })

  it("u4-D-13.12: what a new rate would do is pulled by hand: a dearer dollar makes the debt dearer, and nothing is written", async () => {
    const one = { ...SCENE.sections.suppliers.document.lines[0], currency: "USD", currencyAmount: "9500.00", amount: "16235.00", vatKind: "exempt", includesVat: false, vatWaits: false }
    respond = rated({ start: { suppliers: { ...SCENE.sections.suppliers, document: { ...SCENE.sections.suppliers.document, lines: [one] } } } })
    await section("suppliers", "ru")
    expect(plain("rate-difference")).toBe("По курсу дня было бы 16 150,00 ₼. Разница 85,00 ₼ уйдёт в «Курсовую разницу» при закрытии месяца. Записать по курсу")
    // The manats written fall to the rate: that much is gained even if the rate stands.
    expect(plain("change-total")).toBe("Доход от курса85,00 ₼")
    await type("change-range", "10")
    expect([plain("change-rate"), plain("change-total")]).toEqual(["1 $ = 1,8700 ₼", "Потеря на курсе1 530,00 ₼"])
    expect([at<HTMLButtonElement>("opening-post").disabled, sent("PUT")]).toEqual([true, undefined])
  })

  it("the table has the currency, how much of it and the rate it stands at; the sums are the same", async () => {
    sheet()
    const contracts = [{ id: "k1", name: "1", closed: false, currency: "AZN" }, { id: "k2", name: "2", closed: false, currency: "USD" }]
    respond = rated({ answer: (call) => (call.url.startsWith("/api/v1/warehouse/contracts") ? ok({ contracts }) : null) })
    await section("suppliers", "ru")
    await choose("sheet-currency-1", "USD")
    expect([plain("sheet-account-1"), at<HTMLInputElement>("sheet-currencyAmount-1").value, at<HTMLInputElement>("sheet-credit-1").value, plain("sheet-rate-1"), plain("sheet-rate-2")]).toEqual(["531.21", "11 800,00", "20 060,00", "1,7000", "—"])
    expect([[...at<HTMLSelectElement>("sheet-contract-1").options].map((one) => one.text), [...at<HTMLSelectElement>("sheet-contract-2").options].map((one) => one.text)]).toEqual([["", "2"], ["", "1"]])
    expect([at<HTMLSelectElement>("sheet-vatKind-1").disabled, at<HTMLSelectElement>("sheet-vatKind-1").value, at<HTMLInputElement>("sheet-includesVat-1").checked]).toEqual([true, "exempt", false])
  })
})
