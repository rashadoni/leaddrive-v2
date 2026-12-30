// @vitest-environment jsdom
/**
 * A payment from two accounts and «Bu ƏDV-ni əvəzləşdirmirik» as their people see them (ERP card 040a; the owner's pictures docs/mockups/erp-vat-deposit):
 * which account pays what, what is short, what will change; the VAT nobody takes, where it goes, and the program's own forms. The answers
 * of the server are the real store's on a made-up company. What the server keeps is proved in erp-vat-deposit-postgres.
 */
import { readFileSync } from "node:fs"
import { act, createElement, Suspense, type ComponentProps, type FunctionComponent, type ReactNode } from "react"
import { createRoot, type Root } from "react-dom/client"
import { NextIntlClientProvider } from "next-intl"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const nav = vi.hoisted(() => ({ replaced: [] as string[], pushed: [] as string[], query: "", params: {} as Record<string, string> }))
const router = vi.hoisted(() => ({ push: (href: string) => { nav.pushed.push(href) }, replace: (href: string) => { nav.replaced.push(href) }, refresh: () => {}, back: () => {} }))
const session = vi.hoisted(() => ({ user: {} as Record<string, unknown> }))
vi.mock("next/navigation", () => ({ useRouter: () => router, usePathname: () => "/accounting/bank", useParams: () => nav.params, useSearchParams: () => new URLSearchParams(nav.query) }))
vi.mock("next/link", async () => {
  const react = await import("react")
  return { default: react.forwardRef(({ href, children, ...rest }: { href: string; children?: ReactNode }, ref) => react.createElement("a", { href, ref, ...rest }, children)) }
})
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: { user: session.user }, status: "authenticated" }) }))
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

import SCENE from "./fixtures/erp-vat-deposit.json"
import { DocumentEntriesPage } from "@/components/erp/document-entries"
import { PaymentPage } from "@/components/erp/payment-page"
import { readSum } from "@/components/erp/payment-state"
import { VatMonthPage } from "@/components/erp/vat-month"
import { VatWriteoffPage } from "@/components/erp/vat-writeoff"
import { SUPPLIED_CASH_ITEMS } from "@/lib/erp/cash-flow-items"
import { parseSupply } from "@/lib/erp/chart"
import { CHART_SUPPLY } from "@/lib/erp/chart-supply"
import type { MoneyKind } from "@/lib/erp/money-documents"
import { depositShare, partOn, throughDeposit } from "@/lib/erp/payments"
import { takesWriteoff, writeoffLines } from "@/lib/erp/vat-writeoff"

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

const FIRM = { id: "firm", name: "Nümunə Ticarət MMC" }
const account = (id: string, more: object = {}) => ({ id, legalEntityId: "firm", legalEntityName: FIRM.name, kind: "settlement", bankName: "Kapital Bank", bankCode: "", swiftCode: "", accountNumber: "AZ77AIIB38060019447300934417", currency: "AZN", openedOn: null, closedOn: null, balance: "71340.50", used: true, trend: [], updatedAt: "x", ...more })
const DEPOSIT = account("dep", { kind: "vat_deposit", bankName: "Dövlət Vergi Xidməti", accountNumber: "AZ11NABZ01360700000000006600" })
const CHART = parseSupply(CHART_SUPPLY)
const START = {
  now: "2026-12-25T14:20:05", legalEntities: [FIRM], accounts: [account("kb"), DEPOSIT], costItems: [], places: { "": "1240.00", kb: "71340.50", dep: "4000.00" }, mayWrite: true, split: true, based: null,
  items: SUPPLIED_CASH_ITEMS.map(([key, name, movement]) => ({ id: `supplied:${key}`, key, name, movement, used: false, updatedAt: "x" })),
  rules: { money: { cash: "221.01", kb: "223.01", dep: "224.04.1" }, settlements: { supplier: "531.01", advanceOut: "243.01", customer: "211.01", advanceIn: "543.01" } },
  chart: CHART.filter((one) => !CHART.some((other) => other.code.startsWith(`${one.code}.`))).map(({ code, name }) => ({ code, name })),
}
const contract = { id: "c8", kind: "supplier", legalEntityId: "firm", legalEntityName: FIRM.name, counterpartyId: "kofe", counterpartyName: "", number: "8", date: null, name: "8", validTo: null, closed: false, signed: true, without: false, dueSet: false, dueDays: 0, updatedAt: "x" }
const RECEIPT = { id: "r15", kind: "receipt", number: "NT00-000015", date: "2026-12-02T10:00:00", incomingNumber: "", dueDate: "2026-12-30" }
const OPEN = { debts: [{ documentId: "r15", contractId: "c8", date: "2026-12-02T10:00:00|NT00-000015", left: "11800.00", document: RECEIPT, contractName: "8", vat: "1800.00" }], advances: [], paid: [], contracts: [contract], toTake: "5040.00" }
const PARTIES = { parties: [{ id: "kofe", name: "Kofe İdxal MMC", debt: "11800.00", due: "2026-12-30", advance: "0.00" }], total: "11800.00", owed: 1 }
const CARD = {
  id: "p1", kind: "bank_out", legalEntityId: "firm", legalEntityName: FIRM.name, number: "NT00-000031", date: "2026-12-25T14:20:05", state: "posted", operation: "supplier_payment", amount: "11800.00", counterpartyId: "kofe", counterpartyName: "Kofe İdxal MMC",
  bankAccountId: "kb", otherBankAccountId: "dep", paperNumber: "318", paperDate: "2026-12-25", purpose: "Müqavilə 8 üzrə", comment: "", cashFlowItemId: "supplied:supplier_payment", moneyAccount: null, costAccount: null, costItemId: null,
  vatDue: false, vatPayment: false, vatFromDeposit: true, bankConfirmed: false, orderWords: { person: "", basis: "", attached: "" }, authorName: "Nigar", vat: null, updatedAt: "2026-12-25T10:20:05.000Z", commands: ["write", "post", "unpost", "mark"],
  lines: [{ lineNo: 1, contractId: "c8", contractName: "8", amount: "11800.00", vatRate: "18", vatKind: "vat18", vatAmount: "1800.00", repay: "document", settlementDocumentId: "r15", settlementDocument: RECEIPT, debtAccount: null, advanceAccount: null, cashFlowItemId: null }],
  repaid: [{ contractId: "c8", documentId: "r15", debtKind: "debt", amount: "-11800.00", own: false, document: RECEIPT }],
}
/** What the server would answer to a payment. */
const money = ({ start = START, saved = null as object | null }: { start?: object; saved?: object | null } = {}) => (call: Call) => {
  const url = call.url.replace(`${API}/payments`, "")
  if (call.url.startsWith(`${API}/movements`)) return ok({ movements: SCENE.pay })
  if (url.startsWith("/new")) return ok(start)
  if (url.startsWith("/open")) return ok(OPEN)
  if (url.startsWith("/parties")) return ok(PARTIES)
  if (call.method === "GET") return saved ? ok({ payment: saved, mayWrite: true }) : null
  return ok({ payment: { ...CARD, state: (call.body as { post?: boolean }).post ? "posted" : "draft" } }, 201)
}
type Writeoff = typeof SCENE.saved
/** …and to a write-off: what the receipt makes, what was written, its entries; the month it is seen in. */
const books = (state: { may?: boolean; fresh?: object; saved?: object; answer?: (call: Call) => { status?: number; body: unknown } | null } = {}) => {
  let card = { ...SCENE.saved, ...state.saved } as Writeoff
  const of = (document: object) => ({ document, choice: SCENE.choice, toTake: "1800.00", mayWrite: state.may ?? true })
  return (call: Call) => {
    const own = state.answer?.(call)
    if (own) return own
    const url = new URL(call.url, "http://localhost"), path = url.pathname.replace(API, "")
    if (path === "/movements") return ok({ movements: SCENE.moves })
    if (path === "/vat") return ok({ now: "2026-11-27T12:00:00", legalEntities: [FIRM], mayWrite: state.may ?? true, month: SCENE.month, marked: null })
    if (path === "/vat/fill") return ok({ rows: SCENE.month.fill })
    if (path === "/vat/writeoff" && call.method === "GET") return ok(of(url.searchParams.get("source") === "none" ? SCENE.none : state.fresh ?? SCENE.fresh))
    if (path.endsWith("/state")) { const { action } = call.body as { action: string }; card = { ...card, state: { post: "posted", unpost: "draft", mark: "marked", unmark: "draft" }[action]!, updatedAt: `${action}ed` }; return ok({ document: card }) }
    if (path.startsWith("/vat/writeoff") && call.method !== "GET") { const sent = call.body as { post?: boolean; vatInCost: boolean; costAccount: string }; card = { ...card, state: sent.post || card.state === "posted" ? "posted" : "draft", vatInCost: sent.vatInCost, costAccount: sent.costAccount, updatedAt: "written" }; return ok({ document: card }, 201) }
    return path.startsWith("/vat/writeoff/") ? ok(of(card)) : null
  }
}

beforeEach(() => {
  window.localStorage.clear()
  calls = []
  nav.replaced = []
  nav.pushed = []
  nav.query = ""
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
/** An account of the open list. */
const pick = async (code: string) => { await act(async () => container.querySelector(`[data-option="${code}"]`)!.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }))); await settle(5) }
const pressed = (id: string) => at(id).getAttribute("aria-pressed")
const sheet = () => window.localStorage.setItem("ld-erp-look", "sheet")

const openPayment = (query: string, locale = "az", id = "new", kind: MoneyKind = "bank_out") => { nav.params = { way: kind.endsWith("_in") ? "in" : "out", id }; nav.query = query; return show(createElement(PaymentPage, { journal: kind.startsWith("bank") ? "bank" : "cash" }), locale) }
const KOFE = "operation=supplier_payment&counterparty=kofe&name=Kofe"
const openWriteoff = (source: string | null, locale = "ru", id = "new") => { nav.params = { id }; nav.query = source ? `source=${source}` : ""; return show(createElement(VatWriteoffPage), locale) }

describe("a payment from two accounts", () => {
  it("u3-D-31v: the program divides 11 800,00 by itself — 10 000,00 from the bank account, 1 800,00 from the deposit one — and says what changes", async () => {
    respond = money()
    await openPayment(KOFE, "ru")
    // One account stands by itself, as in the program: the tick is a person's.
    expect([pressed("way-one"), pressed("way-two"), find("way-places")]).toEqual(["true", "false", null])
    await press("invoice-r15")
    await press("way-two")
    expect([plain("from-account"), plain("from-deposit")]).toEqual([expect.stringMatching(/Стоимость товара.*Kapital Bank.*71 340,50 → 61 340,50 ₼.*10 000,00 ₼/), expect.stringMatching(/НДС, 18 %.*4 000,00 → 2 200,00 ₼.*1 800,00 ₼/)])
    expect([plain("deposit-hint"), plain("paper-deposit"), find("deposit-short")]).toEqual([expect.stringContaining("18/118"), expect.stringContaining("Депозитный счёт НДС"), null])
    await press("vat-vat18")
    await press("payment-next")
    await press("payment-post")
    expect(sent()!.body).toMatchObject({ post: true, operation: "supplier_payment", bankAccountId: "kb", otherBankAccountId: "dep", vatFromDeposit: true, lines: [{ repay: "document", settlementDocumentId: "r15", vatRate: "18", vatKind: "vat18" }] })
    // Back to one account: the deposit one leaves the payment.
    await again()
    await openPayment(KOFE, "ru")
    await press("invoice-r15")
    await press("way-two")
    await press("way-one")
    await press("vat-vat18")
    await press("payment-next")
    await press("payment-post")
    expect(sent()!.body).toMatchObject({ otherBankAccountId: null, vatFromDeposit: false })
  })

  it("u3-D-31b: another sum is divided anew by the same 18/118, whatever is said of its VAT", async () => {
    respond = money()
    await openPayment(KOFE, "ru")
    await press("way-two")
    await type("payment-amount", "1800")
    for (const kind of ["vat-vat18", "vat-exempt"]) {
      await press(kind)
      expect([plain("from-account"), plain("from-deposit")]).toEqual([expect.stringContaining("1 525,42 ₼"), expect.stringContaining("274,58 ₼")])
    }
    expect([["11800"], ["1800"], ["100"], ["118", "100"], ["0.03"]].map((sums) => depositShare("supplier_payment", sums.map((amount) => ({ amount }))))).toEqual(["1800.00", "274.58", "15.25", "33.25", "0.00"])
    const one = { kind: "bank_out" as const, operation: "supplier_payment", vatFromDeposit: true, otherBankAccountId: "dep", amount: "11800.00" }
    expect([partOn("kb", one, [{ amount: "11800" }]), partOn("dep", one, [{ amount: "11800" }]), partOn("kb", { ...one, vatFromDeposit: false }, [{ amount: "11800" }])]).toEqual(["10000.00", "1800.00", "11800.00"])
  })

  it("u3-D-31: short of money on the deposit account, the payment waits as a draft while it is filled, and may be posted as it is", async () => {
    respond = money({ start: { ...START, places: { ...START.places, dep: "1200.00" } } })
    await openPayment(KOFE, "ru")
    await press("invoice-r15")
    await press("way-two")
    expect(plain("deposit-short")).toContain("На депозитном не хватает 600,00 ₼")
    await press("deposit-fill")
    expect([sent()!.body, nav.pushed.at(-1)]).toEqual([expect.objectContaining({ vatFromDeposit: true, otherBankAccountId: "dep" }), expect.stringMatching(/^\/accounting\/bank\/out\/new\?operation=own_transfer&organization=firm&to=dep&sum=600\.00&then=p1$/)])
    expect((sent()!.body as { post?: boolean }).post).toBeFalsy()
    // The transfer opens with the account and the sum, and leads back to the payment that waits.
    await again()
    await openPayment(nav.pushed.at(-1)!.split("?")[1], "ru")
    expect(readSum(at<HTMLInputElement>("payment-amount").value)).toBe("600.00")
    await press("payment-next")
    await press("payment-post")
    expect([sent()!.body, nav.pushed.at(-1)]).toEqual([expect.objectContaining({ operation: "own_transfer", otherBankAccountId: "dep", post: true }), "/accounting/bank/out/p1"])
  })

  it("u3-D-30: nobody without a deposit account is asked, nor is a payment that is not a supplier's; the program's form keeps the tick and says how much leaves 224.04.1", async () => {
    respond = money({ start: { ...START, accounts: [account("kb")] } })
    await openPayment(KOFE)
    expect(find("payment-ways")).toBeNull()
    expect([["bank_out", "supplier_payment", true], ["bank_out", "supplier_payment", false], ["bank_out", "tax", true], ["cash_out", "supplier_payment", true], ["bank_in", "customer_payment", true]].map(([kind, operation, vatFromDeposit]) => throughDeposit({ kind, operation, vatFromDeposit } as Parameters<typeof throughDeposit>[0]))).toEqual([true, false, false, false, true])
    await again()
    sheet()
    respond = money()
    await openPayment(KOFE, "ru")
    await type("sheet-amount", "11800")
    expect(find("sheet-deposit")).toBeNull()
    await press("sheet-vatFromDeposit")
    expect([at<HTMLSelectElement>("sheet-depositAccount").value, plain("sheet-deposit-share")]).toEqual(["dep", "со счёта 224.04.1 уйдёт 1 800,00 ₼"])
    await press("sheet-vatPayment")
    await choose("line-vatKind-1", "vat18")
    await press("command-post")
    expect(sent()!.body).toMatchObject({ vatFromDeposit: true, vatPayment: true, vatDue: false, otherBankAccountId: "dep" })
  })

  it("u3-D-31a: of a buyer's money the same is asked the other way round — its VAT comes to the deposit account, as much as the payment names", async () => {
    const OF = { ...contract, kind: "customer" }, SALE = { ...RECEIPT, kind: "sale" }
    const incoming = money()
    respond = (call) => (call.url.includes("/payments/open") ? ok({ ...OPEN, debts: [{ ...OPEN.debts[0], document: SALE }], contracts: [OF], toTake: null }) : incoming(call))
    await openPayment("operation=customer_payment&counterparty=kofe&name=Kofe", "ru", "new", "bank_in")
    await type("payment-amount", "11800")
    expect([plain("payment-ways").startsWith("Куда пришли деньги?"), pressed("way-one"), find("way-places")]).toEqual([true, "true", null])
    // Without a rate there is no VAT to come: the page asks for it, and divides as soon as it is chosen.
    await press("way-two")
    expect([plain("way-no-vat").startsWith("Ответьте выше"), find("way-places")]).toEqual([true, null])
    await press("vat-exempt")
    expect([plain("way-no-vat").startsWith("В этой сумме НДС нет"), find("way-places")]).toEqual([true, null])
    await press("vat-vat18")
    expect([find("way-no-vat"), plain("from-account"), plain("from-deposit"), find("deposit-short")]).toEqual([null, expect.stringMatching(/71 340,50 → 81 340,50 ₼.*10 000,00 ₼/), expect.stringMatching(/4 000,00 → 5 800,00 ₼.*1 800,00 ₼/), null])
    expect([plain("deposit-hint").startsWith("На депозитный приходит НДС этого платежа"), plain("paper-deposit")]).toEqual([true, "НДС на этот счёт: Депозитный счёт НДС"])
    await press("payment-next")
    expect(plain("fact-place")).toMatch(/Куда пришли деньги\?.*10 000,00 ₼.*1 800,00 ₼/)
    await press("payment-post")
    expect(sent()!.body).toMatchObject({ post: true, operation: "customer_payment", bankAccountId: "kb", otherBankAccountId: "dep", vatFromDeposit: true })
    // The program's form: its own tick, and «Сумма НДС» written by hand is what comes.
    await again()
    sheet()
    await openPayment("operation=customer_payment&counterparty=kofe&name=Kofe", "ru", "new", "bank_in")
    await type("sheet-amount", "1180")
    await choose("line-vatKind-1", "vat18")
    await press("sheet-vatFromDeposit")
    await type("line-vatAmount-1", "150")
    expect([at("sheet-vatFromDeposit").parentElement!.textContent, plain("sheet-deposit-share")]).toEqual(["Поступление НДС на депозитный счёт", "на счёт 224.04.1 придёт 150,00 ₼"])
  })

  it("u3-D-31v: a posted payment shows both accounts and its two entries in words", async () => {
    respond = money({ saved: CARD })
    await openPayment("", "ru", "p1")
    expect([plain("payment-sum"), plain("paid-from")]).toEqual(["−11 800,00 ₼", expect.stringMatching(/Стоимость товара.*Kapital Bank.*10 000,00 ₼.*НДС, 18 %.*Депозитный счёт НДС.*1 800,00 ₼/)])
    await again()
    nav.params = {}
    nav.query = "document=pay1"
    await show(createElement(DocumentEntriesPage), "ru")
    expect([plain("group-payment.supplier-goods"), plain("group-payment.supplier-vat")]).toEqual([expect.stringMatching(/Заплатили за товар.*10 000,00 ₼/), expect.stringMatching(/Заплатили НДС.*1 800,00 ₼/)])
    expect(["goods", "vat"].map((part) => ["dt", "ct"].map((side) => plain(`entry-payment.supplier-${part}-1-${side}`)))).toEqual([[expect.stringContaining("531.01"), expect.stringContaining("223.01")], [expect.stringContaining("531.01"), expect.stringContaining("224.04.1")]])
  })
})

describe("«Bu ƏDV-ni əvəzləşdirmirik»", () => {
  it("u3-P-14a: the row stands by itself and the VAT goes into what was bought; one button writes the VAT off, and the page says what changes", async () => {
    respond = books()
    await openWriteoff("r17")
    expect([plain("writeoff-title"), plain("writeoff-row-1"), pressed("writeoff-in-cost"), find("writeoff-other-fields")]).toEqual(["Этот НДС не зачитываем", expect.stringMatching(/Товары.*с суммы 2 000,00 ₼, 18 %.*ещё не оплачен.*360,00 ₼/), "true", null])
    expect([plain("effect-vat"), plain("effect-cost"), plain("effect-debt")]).toEqual([expect.stringMatching(/360,00.*0,00 ₼.*больше не возьмёт/), expect.stringMatching(/Стоимость купленного.*\+360,00 ₼.*станет дороже/), expect.stringMatching(/2 360,00 ₼.*не меняется/)])
    expect(plain("writeoff-post")).toBe("Списать НДС: 360,00 ₼")
    await press("writeoff-post")
    const { key, ...body } = sent()!.body as Record<string, unknown>
    expect([sent()!.url, body, String(key).length > 7]).toEqual([`${API}/vat/writeoff`, { sourceId: "r17", date: SCENE.fresh.date, vatInCost: true, costAccount: null, articleId: null, comment: "", post: true, lines: [{ itemKind: "goods", vatAccount: "241.03", vatRate: "18", paidOn: "", amount: "2000.00", vat: "360.00" }] }, true])
    expect(nav.replaced.at(-1)).toBe("/accounting/vat/writeoff/off1")
    // As the program before writes it: to the other expenses, with their article.
    await again()
    await openWriteoff("r17")
    await press("writeoff-usual")
    expect(plain("effect-cost")).toContain("прибыль станет меньше")
    await press("writeoff-post")
    expect(sent()!.body).toMatchObject({ vatInCost: false, costAccount: "731.10", articleId: "supplied:vat-to-other-expenses" })
    // Another account: its own articles, and what it means.
    await again()
    await openWriteoff("r17")
    await press("writeoff-other")
    await press("writeoff-account")
    await pick("202.01")
    expect(plain("effect-cost")).toContain("запишется на счёт 202.01")
    await choose("writeoff-article", SCENE.choice.articles.costItems[0].id)
    await press("writeoff-post")
    expect(sent()!.body).toMatchObject({ vatInCost: false, costAccount: "202.01", articleId: SCENE.choice.articles.costItems[0].id })
    const chart = new Map(CHART.map((one) => [one.code, one])), groups = new Set(CHART.map((one) => one.parentCode).filter((one): one is string => Boolean(one)))
    expect(["721.05", "205.01", "111.01", "531.01", "601.01.1", "241.03", "721"].map((code) => takesWriteoff(chart.get(code)!, groups))).toEqual([true, true, true, false, false, false, false])
  })

  it("u3-P-14: a written document reads as text with its entries; it is taken back and marked under «Ещё», and «Изменить» opens it", async () => {
    respond = books()
    await openWriteoff(null, "ru", "off1")
    expect([plain("writeoff-title"), plain("writeoff-state"), plain("writeoff-went"), plain("writeoff-total"), plain("written-vat.writeoff")]).toEqual(["НДС списан", "Проведён", "731.10 · Digər əməliyyat xərcləri", "360,00 ₼", expect.stringMatching(/Списанный НДС.*731\.10.*241\.03.*360,00/)])
    expect(at("writeoff-entries").getAttribute("href")).toBe("/accounting/entries?document=off1")
    await press("writeoff-more")
    await press("command-unpost")
    expect(sent()).toMatchObject({ url: `${API}/vat/writeoff/off1/state`, body: { action: "unpost" } })
    // A draft opens as the form again, and says its number.
    expect([plain("writeoff-draft-tag"), plain("writeoff-post")]).toEqual(["черновик № NT00-000001", "Списать НДС: 360,00 ₼"])
    // Refused by the server, the reason is said and nothing is lost.
    respond = books({ saved: { state: "draft" }, answer: (call) => (call.method === "PATCH" ? { status: 409, body: { code: "DOCUMENT_STALE" } } : null) })
    await press("writeoff-post")
    expect([find("writeoff-failed") !== null, plain("writeoff-row-1")]).toEqual([true, expect.stringContaining("360,00 ₼")])
  })

  it("u3-P-14: «Таблица» — the program's own form: the supplier, the receipt, the kind of value, the account, the sum, the rate, the VAT, the day; the total and the tab of the account", async () => {
    sheet()
    respond = books()
    await openWriteoff("r17")
    expect(plain("writeoff-title")).toBe("Списание НДС (создание)")
    expect([...at("writeoff-lines").querySelectorAll("th")].map((one) => one.textContent).filter(Boolean)).toEqual(["N", "Поставщик", "Документ-основание", "Вид ценности", "Счет учета НДС", "Сумма", "% НДС", "НДС", "Дата оплаты"])
    expect([plain("sheet-source-1"), at("sheet-source-1").getAttribute("href"), at<HTMLSelectElement>("sheet-vatAccount-1").value, at<HTMLInputElement>("sheet-amount-1").value, at<HTMLInputElement>("sheet-vat-1").value, plain("sheet-total")]).toEqual([expect.stringContaining("NT00-000017"), "/warehouse/receipts/r17", "241.03", "2 000,00", "360,00", "360,00"])
    // More than is left is said and does not stop; a sum that is no number does.
    await type("sheet-vat-1", "400")
    expect([plain("sheet-total"), plain("writeoff-over")]).toEqual(["400,00", expect.stringContaining("360,00")])
    await type("sheet-vat-1", "abc")
    await press("command-post")
    expect(sent()).toBeUndefined()
    await type("sheet-vat-1", "100")
    await press("command-postAndClose")
    expect([sent()!.body, nav.pushed.at(-1)]).toEqual([expect.objectContaining({ post: true, lines: [expect.objectContaining({ vat: "100.00" })] }), "/warehouse/receipts/r17"])
  })

  it("u3-P-13: it is made from a receipt alone; nothing left — nothing to write off; the month names what was written off and leads there", async () => {
    respond = books()
    await openWriteoff(null)
    expect([plain("writeoff-failed"), calls.length]).toEqual([expect.stringContaining("создают из прихода"), 0])
    await again()
    await openWriteoff("none", "az")
    expect([plain("writeoff-nothing"), find("writeoff-post")]).toEqual([expect.stringContaining("silməyə bir şey qalmayıb"), null])
    await again()
    nav.params = {}
    nav.query = "month=2026-11"
    await show(createElement(VatMonthPage), "ru")
    expect([plain("vat-off-total"), at("vat-off-off1").getAttribute("href"), plain("vat-off-off1")]).toEqual(["360,00 ₼", "/accounting/vat/writeoff/off1", expect.stringMatching(/Qablaşdırma Servis MMC.*приход № 17/)])
    await press("vat-show-waits")
    expect(at("vat-write-off-r18").getAttribute("href")).toBe("/accounting/vat/writeoff/new?source=r18")
    // Who only looks is offered no decision.
    await again()
    session.user = { ...session.user, role: "sales", erpProfile: "viewer" }
    respond = books({ may: false })
    await show(createElement(VatMonthPage), "ru")
    await press("vat-show-waits")
    expect(find("vat-write-off-r18")).toBeNull()
  })

  it("u3-P-14a: of an invoice part of whose VAT is taken the rows are what is left, by the same shares to the kopeck", () => {
    const rows = [{ itemKind: "goods" as const, vatAccount: "241.03", vatRate: "18", amount: "1000.00", vat: "180.00" }, { itemKind: "services" as const, vatAccount: "241.04", vatRate: "18", amount: "500.00", vat: "90.00" }, { itemKind: "goods" as const, vatAccount: "241.03", vatRate: "0", amount: "200.00", vat: "0.00" }]
    expect([writeoffLines(rows, "270.00", "").map((one) => one.vat), writeoffLines(rows, "100.00", "2026-11-27").map((one) => [one.vat, one.paidOn]), writeoffLines(rows, "0.00", ""), writeoffLines(rows, "-5.00", "")]).toEqual([["180.00", "90.00"], [["66.67", "2026-11-27"], ["33.33", "2026-11-27"]], [], []])
  })
})
