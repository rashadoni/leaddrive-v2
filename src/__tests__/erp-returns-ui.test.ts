// @vitest-environment jsdom
/**
 * Returns and another price as their people see them (ERP card 040; the owner's pictures docs/mockups/erp-returns): which invoice, how much came back,
 * what will change, the money that has to go back, the e-qaimə and the accountant's form. The answers of the server are the real
 * store's on a made-up company. What the server keeps is proved in erp-returns-postgres.
 */
import { readFileSync } from "node:fs"
import { act, createElement, Suspense, type ComponentProps, type FunctionComponent, type ReactNode } from "react"
import { createRoot, type Root } from "react-dom/client"
import { NextIntlClientProvider } from "next-intl"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const nav = vi.hoisted(() => ({ replaced: [] as string[], pushed: [] as string[], query: "", params: {} as Record<string, string> }))
const router = vi.hoisted(() => ({ push: (href: string) => { nav.pushed.push(href) }, replace: (href: string) => { nav.replaced.push(href) }, refresh: () => {}, back: () => {} }))
const session = vi.hoisted(() => ({ user: {} as Record<string, unknown> }))
vi.mock("next/navigation", () => ({ useRouter: () => router, usePathname: () => "/warehouse/returns", useParams: () => nav.params, useSearchParams: () => new URLSearchParams(nav.query) }))
vi.mock("next/link", async () => {
  const react = await import("react")
  return { default: react.forwardRef(({ href, children, ...rest }: { href: string; children?: ReactNode }, ref) => react.createElement("a", { href, ref, ...rest }, children)) }
})
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: { user: session.user }, status: "authenticated" }) }))
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

import SCENE from "./fixtures/erp-returns.json"
import { EqaimePage } from "@/components/erp/eqaime-queue"
import { DocumentEntriesPage } from "@/components/erp/document-entries"
import { ReturnPage } from "@/components/erp/return-page"
import { ReturnsPage } from "@/components/erp/returns"
import { paymentsOf, returnsOf } from "@/lib/erp/documents"
import { confirmBy, daysLeft, divideByDebt, repricedLine, returnedLine, returnTotals, standingLine, type SourceLine } from "@/lib/erp/returns"

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
const Provider = NextIntlClientProvider as FunctionComponent<Omit<ComponentProps<typeof NextIntlClientProvider>, "children"> & { children?: ReactNode }>
const words = (locale: string) => JSON.parse(readFileSync(`messages/${locale}.json`, "utf8"))

type Call = { method: string; url: string; body: unknown }
let calls: Call[] = []
let respond: (call: Call) => { status?: number; body: unknown } | null = () => null
let container: HTMLDivElement
let root: Root
const onError = vi.fn()
const ok = (data: unknown, status = 200) => ({ status, body: { success: true, data } })
type Kind = "customer_return" | "supplier_return" | "receipt_correction"
const cardOf = (id: string) => Object.values(SCENE.cards).find((one) => one.id === id)
/** The server of the pages: the invoices, the invoice a document is made from, the documents, what they wrote. */
const books = (state: { may?: boolean; sums?: boolean; none?: boolean; answer?: (call: Call) => { status?: number; body: unknown } | null } = {}) => (call: Call) => {
  const own = state.answer?.(call)
  if (own) return own
  const url = new URL(call.url, "http://localhost"), path = url.pathname.replace("/api/v1/warehouse", "")
  const may = state.may ?? true, sums = state.sums ?? true
  if (url.pathname === "/api/v1/accounting/movements") return ok({ movements: SCENE.moves[url.searchParams.get("document") as keyof typeof SCENE.moves] })
  if (path === "/returns") return ok({ documents: state.none ? [] : SCENE.list.documents, more: false, mayWrite: { customer_return: may, supplier_return: may, receipt_correction: may } })
  const [, , kind, rest] = path.split("/")
  if (rest === "sources") return ok({ invoices: SCENE.sources[kind as Kind].filter((one) => one.counterpartyName.toLowerCase().includes((url.searchParams.get("search") ?? "").toLowerCase())) })
  if (rest === "source") return ok({ source: Object.values(SCENE.src).find((one) => one.document.id === url.searchParams.get("id")), mayWrite: may, seesSums: sums })
  if (rest) return ok({ document: { ...cardOf(rest), sums }, mayWrite: may, seesSums: sums })
  if (call.method === "POST" && kind) return ok({ document: { ...Object.values(SCENE.cards).find((one) => one.kind === kind && one.source.document.id === (call.body as { sourceId: string }).sourceId), sums } }, 201)
  return null
}
const open = (kind: Kind, source: string, locale = "ru") => { nav.params = { kind, id: "new" }; nav.query = `source=${source}`; return show(createElement(ReturnPage), locale) }
const written = (kind: Kind, id: string, locale = "ru") => { nav.params = { kind, id }; nav.query = ""; return show(createElement(ReturnPage), locale) }
/** What was sent, without the key of the press. */
const body = (method = "POST") => { const { key, ...rest } = sent(method)!.body as Record<string, unknown>; expect(String(key).length).toBeGreaterThan(7); return rest }

beforeEach(() => {
  window.localStorage.clear()
  calls = []
  nav.replaced = []
  nav.pushed = []
  nav.query = ""
  nav.params = {}
  window.history.replaceState(null, "", "/warehouse/returns")
  onError.mockReset()
  session.user = { id: "u1", role: "superadmin", organizationId: "org", modules: { accounting: true, warehouse: true, finance: true } }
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
const find = <T extends Element = HTMLElement>(id: string) => container.querySelector<T>(`[data-testid="${id}"]`)
const at = <T extends Element = HTMLElement>(id: string): T => {
  const found = find<T>(id)
  if (!found) throw new Error(`nothing on the screen for ${id}`)
  return found
}
const text = (id: string) => at(id).textContent
const press = async (id: string) => { await act(async () => at(id).dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }))); await settle(5); await settle(5) }
async function type(id: string, value: string) {
  const el = at<HTMLInputElement>(id)
  await act(async () => { Object.getOwnPropertyDescriptor(el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype, "value")!.set!.call(el, value); el.dispatchEvent(new Event("input", { bubbles: true })) })
  await act(async () => { el.dispatchEvent(new FocusEvent("focusout", { bubbles: true })) })
  await settle(5)
}
const sent = (method = "POST") => calls.filter((one) => one.method === method).at(-1)
const plain = (id: string) => text(id)!.replace(/\s+/g, " ").trim()

describe("returns and another price, as their people see them", () => {
  it("u3-V-01: what happened is chosen first, then the invoice; the last of them stand below with what they wait for", async () => {
    respond = books()
    await show(createElement(ReturnsPage), "ru")
    expect(["customer_return", "supplier_return", "receipt_correction"].map((kind) => plain(`job-${kind}`))).toEqual(["Покупатель вернул товарТовар вернётся на склад, долг уменьшится", "Возвращаем поставщикуТовар уйдёт со склада, наш долг уменьшится", "Поставщик изменил ценуТовар остаётся, меняется только сумма"])
    expect([plain("invoice-sale-nar"), plain("invoice-sale-otel"), plain("invoice-sale-evi")]).toEqual([
      "KNKafe Nar MMCпродажа № 4 · 12 ноября · 2 товаране оплачена23 600,00 ₼Выбрать",
      "OMOtel Mərmər MMCпродажа № 3 · 9 ноября · 2 товараоплачена23 600,00 ₼Выбрать",
      "BKBakı Kofe Evi MMCпродажа № 2 · 5 ноября · 2 товаране оплачено 2 360,004 720,00 ₼Выбрать",
    ])
    expect(at("choose-sale-nar").getAttribute("href")).toBe("/warehouse/returns/customer_return/new?source=sale-nar")
    expect(["back-seker", "back-otel", "id-21"].map((id) => plain(`return-${id}`))).toEqual(["Şəkər Dünyası MMCпоставщик изменил цену · 26 ноябряe-qaimə не подтверждена−118,00 ₼", "Otel Mərmər MMCвернул покупатель · 26 ноябрянужно вернуть деньги11 800,00 ₼", "Kofe İdxal MMCвернули поставщику · 28 октябрязакончен1 180,00 ₼"])
    // Another thing happened: other invoices, found by a name.
    await press("job-supplier_return")
    expect([find("invoice-sale-nar"), at("choose-receipt-kofe").getAttribute("href")]).toEqual([null, "/warehouse/returns/supplier_return/new?source=receipt-kofe"])
    await type("invoice-search", "şəkər")
    await settle(300)
    expect([find("invoice-receipt-kofe"), find("invoice-receipt-seker") !== null, new URL(calls.at(-1)!.url, "http://x").searchParams.get("search")]).toEqual([null, true, "şəkər"])
  })

  it("u3-V-01: the accountant's list has the three documents by the program's names; who only reads is offered no job", async () => {
    window.localStorage.setItem("ld-erp-look", "sheet")
    respond = books()
    await show(createElement(ReturnsPage), "ru")
    expect(["sheet-customer_return", "sheet-supplier_return", "sheet-receipt_correction"].map(plain)).toEqual(["Возврат товаров от покупателя", "Возврат товаров поставщику", "Корректировка поступления"])
    expect([...at("sheet-row-back-kofe").querySelectorAll("td")].map((one) => one.textContent)).toEqual(["26.11.2026 12:20:00", "NT00-000002", "Возврат товаров поставщику", "Kofe İdxal MMC", "NT00-000003", "5 900,00", "", "", "Nümunə Ticarət MMC"])
    await press("sheet-receipt_correction")
    expect([find("sheet-row-back-kofe"), at("sheet-create").getAttribute("href")]).toEqual([null, "/warehouse/returns/receipt_correction/new"])
    window.localStorage.setItem("ld-erp-look", "simple")
    await act(async () => root.unmount())
    root = createRoot(container)
    respond = books({ may: false, none: true })
    await show(createElement(ReturnsPage), "az")
    expect([find("return-jobs"), find("return-invoices"), text("returns-empty")]).toEqual([null, null, "Hələ heç nə qaytarılmayıb."])
  })

  it("u3-V-01a: a buyer brings a part back: the page says what will change, and one press posts it", async () => {
    respond = books()
    await open("customer_return", "sale-nar")
    expect([text("return-title"), at("return-back").getAttribute("href"), plain("return-when"), find("return-effects"), plain("return-post")]).toEqual(["Покупатель вернул товар", "/warehouse/sales/sale-nar", "Сегодня, 12:00 · Əsas anbarИзменить", null, "Провести возврат"])
    // Nothing is chosen: it is said, and nothing is sent.
    await press("return-post")
    expect([text("problem-lines"), sent()]).toEqual(["Укажите количество хотя бы одного товара", undefined])
    await type("return-quantity-1", "40")
    await type("return-quantity-2", "200")
    expect([plain("return-total"), plain("effect-stock"), plain("effect-debt"), plain("effect-vat")]).toEqual(["11 800,00 ₼", "Склад+40ədəd · Qəhvə dənəsi, 1 kq+200ədəd · Kağız stəkanТовар вернётся на «Əsas anbar» по той же стоимости, по какой ушёл.", "Долг Kafe Nar MMC23 600,00→11 800,00 ₼Денег ещё не было, возвращать нечего.", "НДС1 800,00 ₼Запишется на счёт 241.03. Долг бюджету не изменится, в месячный зачёт не попадёт."])
    await press("return-post")
    expect(body()).toEqual({ sourceId: "sale-nar", date: SCENE.src.cust.now, comment: "", warehouseId: SCENE.src.cust.warehouseId, vatAccount: "241.03", incomingNumber: "", incomingDate: null, confirmedOn: null, lines: [{ lineNo: 1, quantity: "40.000" }, { lineNo: 2, quantity: "200.000" }], post: true })
    expect(nav.replaced).toEqual(["/warehouse/returns/customer_return/back-nar?posted=1"])
  })

  it("u3-V-01a: more than was sold is said at the line; «Вернули всё» takes every line whole; a draft leads to the list", async () => {
    respond = books()
    await open("customer_return", "sale-evi")
    await type("return-quantity-1", "16")
    expect(plain("problem-line-1")).toBe("Не больше 15 ədəd")
    await press("return-everything")
    expect([find("problem-line-1"), at<HTMLInputElement>("return-quantity-1").value, plain("effect-debt")]).toEqual([null, "15", "Долг Bakı Kofe Evi MMC2 360,00→0,00 ₼Уже заплаченные 2 360,00 ₼ нужно вернуть покупателю."])
    respond = books({ answer: (call) => (call.method === "POST" ? { status: 409, body: { code: "RETURN_TOO_MUCH", line: 1, left: "5.000" } } : null) })
    await press("return-post")
    // Somebody returned a part of it meanwhile.
    expect(plain("problem-line-1")).toBe("Не больше 5 ədəd")
    respond = books({ answer: (call) => (call.method === "POST" ? ok({ document: { ...SCENE.cards.cust, state: "draft", sums: true } }, 201) : null) })
    await press("return-draft")
    expect([body().post, nav.pushed]).toEqual([undefined, ["/warehouse/returns"]])
  })

  it("u3-D-19#040: a return of a paid sale says how much the buyer is owed and leads to the payment", async () => {
    respond = books()
    await written("customer_return", "back-otel")
    expect(plain("money-back")).toBe("Вы должны вернуть покупателю 11 800,00 ₼Эта накладная была оплачена. В день, когда вернёте деньги, долг бюджету тоже уменьшится: на 1 800,00 ₼.Вернуть деньги: 11 800,00 ₼Наличными")
    expect([at("money-bank_out").getAttribute("href"), at("money-cash_out").getAttribute("href")]).toEqual(paymentsOf("customer_return", "back-otel").map((one) => one.href))
    expect(["return.owed", "sale.cost", "sale.revenue", "return.vat"].map((kind) => plain(`written-${kind}`))).toEqual([
      "Деньги покупателя у наснаш долг, пока не вернём543.01211.01−11 800,00 ₼", "Товар вернулся на складпо той стоимости, по какой ушёл701.01205.01−5 000,00 ₼",
      "Продажи стали меньшедолг покупателя и наш доход уменьшились211.01601.01.1−10 000,00 ₼", "НДС возвратадолг бюджету не меняется211.01241.03−1 800,00 ₼",
    ])
    // Given back in part, the button asks for the rest alone; given back whole, there is none.
    respond = books({ answer: (call) => (call.url.endsWith("/back-otel") ? ok({ document: { ...SCENE.cards.paid, left: "1800.00", sums: true }, mayWrite: true, seesSums: true }) : null) })
    await act(async () => root.unmount())
    root = createRoot(container)
    await written("customer_return", "back-otel")
    expect([plain("money-bank_out"), at("money-bank_out").getAttribute("href")!.endsWith("&rest=1800.00")]).toEqual(["Вернуть деньги: 1 800,00 ₼", true])
    // Who keeps no money reads it and is offered no payment.
    await act(async () => root.unmount())
    root = createRoot(container)
    session.user = { ...session.user, role: "sales", erpProfile: "seller" }
    respond = books()
    await written("customer_return", "back-otel")
    expect([find("money-back") !== null, find("money-bank_out")]).toEqual([true, null])
  })

  it("u3-V-04a: of a return to a supplier the VAT account is asked in orange, and without it nothing is posted", async () => {
    respond = books()
    await open("supplier_return", "receipt-kofe")
    await type("return-quantity-1", "100")
    expect(plain("return-vat-account")).toBe("С какого счёта снять НДС возврата?1 800,00 ₼. Без ответа документ не проведётся.241.03, как в накладнойДругой счёт")
    await press("return-post")
    expect([text("problem-vatAccount"), sent()]).toEqual(["Выберите счёт НДС", undefined])
    // Another account is one of those the VAT of purchases stands on.
    await press("vat-account-other")
    expect([...at<HTMLSelectElement>("vat-account-list").options].map((one) => one.value)).toEqual(["", "241.04"])
    await press("vat-account-own")
    expect([plain("return-vat-account").includes("Снимется со счёта 241.03."), find("vat-account-list")]).toEqual([true, null])
    await press("return-post")
    expect(body()).toMatchObject({ sourceId: "receipt-kofe", vatAccount: "241.03", lines: [{ lineNo: 1, quantity: "100.000" }], post: true })
  })

  it("u2-B-474: the batches that will leave are named, the earliest first, and no more goes back than the warehouse holds", async () => {
    respond = books()
    await open("supplier_return", "receipt-kofe")
    expect(plain("return-line-1").startsWith("QDQəhvə dənəsi, 1 kqпришло 100 ədəd по 100,00 · на складе")).toBe(true)
    await press("return-all-1")
    const [first, second] = SCENE.src.supp.lines[0].batches
    expect([first.quantity, second.quantity]).toEqual(["65.000", "100.000"])
    expect(plain("effect-stock")).toBe("Склад−100ədəd · Qəhvə dənəsi, 1 kqПервым уходит самый старый товар: 65 ədəd из прихода 4 апреля, 35 ədəd из прихода 4 ноября.")
    expect([plain("effect-debt"), plain("effect-vat")]).toEqual(["Наш долг Kofe İdxal MMC14 160,00→2 360,00 ₼Накладная не оплачена, долг уменьшится сам.", "НДС к зачёту2 160,00→360,00 ₼Из этой накладной зачтётся меньше НДС."])
    // Who sees no sums returns the goods all the same.
    await act(async () => root.unmount())
    root = createRoot(container)
    respond = books({ sums: false })
    await open("supplier_return", "receipt-kofe")
    await press("return-all-1")
    expect([find("return-total"), find("effect-debt"), find("effect-vat"), container.textContent!.includes("₼"), plain("return-post")]).toEqual([null, null, null, false, "Провести возврат"])
  })

  it("u2-B-475: the price as it was and as it is; the advance, the cost and the budget, and the tick that keeps the budget as it stands", async () => {
    respond = books()
    await open("receipt_correction", "receipt-seker")
    expect([find("return-effects"), at<HTMLInputElement>("return-price-1").value, find("return-vat-account")]).toEqual([null, "100,00", null])
    await type("return-price-1", "80")
    expect([plain("return-total"), plain("effect-debt"), plain("effect-cost"), plain("effect-vat")]).toEqual(["−118,00 ₼", "Şəkər Dünyası MMC118,00 ₼ авансНакладная оплачена целиком, лишнее станет авансом. Следующая накладная возьмёт его сама.", "Стоимость товара−100,00 ₼Товар на складе подешевеет. Уже проданный не пересчитывается.", "Долг бюджету+18,00 ₼Этот НДС уже зачли, он вернётся в долг.Вернуть НДС в долг"])
    await press("restore-vat")
    expect(plain("effect-vat")).toBe("НДС к зачёту−18,00 ₼Из этой накладной зачтётся меньше НДС.Вернуть НДС в долг")
    await press("restore-vat")
    await press("return-post")
    expect(body()).toEqual({ sourceId: "receipt-seker", date: SCENE.src.price.now, comment: "", restoreVat: true, incomingNumber: "", incomingDate: null, confirmedOn: null, lines: [{ lineNo: 1, price: "80" }, { lineNo: 2, price: "6,00" }], post: true })
    // Dearer, the supplier is owed more.
    await type("return-price-1", "130")
    expect([plain("effect-debt"), plain("effect-vat")]).toEqual(["Наш долг Şəkər Dünyası MMC0,00→177,00 ₼Товар стал дороже, поставщику нужно доплатить 177,00 ₼.", "НДС к зачёту+27,00 ₼Зачтём, когда заплатим."])
    await type("return-price-1", "ucuz")
    expect(plain("problem-line-1")).toBe("Напишите цену числом")
  })

  it("u3-E-09#040: the number and the day it was confirmed are written on a posted return, with the days that are left", async () => {
    const saved = { incomingNumber: "MT261112345678", incomingDate: "2026-11-27", confirmedOn: "2026-11-28", updatedAt: "2026-11-28T09:00:00.000Z" }
    respond = books({ answer: (call) => (call.method === "PATCH" ? ok({ eqaime: { id: "back-otel", kind: "customer_return", ...saved } }) : null) })
    await written("customer_return", "back-otel")
    expect([plain("eqaime-left"), find("return-eqaime-save")]).toEqual(["осталось 4 дня", null])
    await type("return-eqaime", "MT12")
    await press("return-eqaime-save")
    expect([text("problem-incomingNumber"), sent("PATCH")]).toEqual(["«MT» и двенадцать цифр, или оставьте пустым", undefined])
    await type("return-eqaime", "MT261112345678")
    await type("return-eqaime-date", "2026-11-27")
    await type("return-confirmed", "2026-11-28")
    await press("return-eqaime-save")
    expect([sent("PATCH")!.url, sent("PATCH")!.body]).toEqual(["/api/v1/warehouse/eqaime/numbers/back-otel", { incomingNumber: "MT261112345678", incomingDate: "2026-11-27", confirmedOn: "2026-11-28", updatedAt: SCENE.cards.paid.updatedAt }])
    expect([text("eqaime-confirmed"), find("eqaime-left"), find("return-eqaime-save")]).toEqual(["подтверждена", null, null])
    // The last day is the end of the month the invoice was issued in.
    expect([confirmBy({ incomingDate: null, date: "2026-02-10T10:00:00" }), confirmBy({ incomingDate: "2026-12-31", date: "2027-01-02T10:00:00" }), daysLeft("2026-11-30", "2026-12-02")]).toEqual(["2026-02-28", "2026-12-31", -2])
  })

  it("u3-E-04#040: returns, corrections and invoices of advances take their numbers in the same queue", async () => {
    const late = { legalEntityName: "Nümunə Ticarət MMC", counterpartyName: "Otel Mərmər MMC", total: "11800.00", date: "2026-11-26T12:00:00", due: "2026-11-29", late: true }
    respond = (call) => (call.method === "PATCH" ? ok({ eqaime: {} }) : ok({ list: { documents: [{ id: "back-otel", kind: "customer_return", number: "NT00-000002", ...late }, { id: "adv", kind: "advance_invoice", number: "NT00-000001", ...late, counterpartyName: "Kafe Nar MMC", total: "1180.00" }], count: 2, late: 2, more: false } }))
    await show(createElement(EqaimePage), "ru")
    expect([plain("eqaime-after"), plain("turn-adv")]).toEqual(["Возвраты и авансы · 2", "Kafe Nar MMCСчёт-фактура на аванс, 26 ноября, 12:001 180,00 ₼опаздывает"])
    expect(plain("eqaime-one").includes("Otel Mərmər MMCВозврат от покупателя, 26 ноября, 12:00")).toBe(true)
    await type("eqaime-digits", "261112345678")
    await press("eqaime-write")
    expect([sent("PATCH")!.url, sent("PATCH")!.body, plain("eqaime-written").includes("MT261112345678")]).toEqual(["/api/v1/warehouse/eqaime/numbers/back-otel", { incomingNumber: "MT261112345678", incomingDate: null }, true])
  })

  it("u3-V-04: the accountant's form: the invoice, the claims account, the lines by «Заполнить по поступлению»", async () => {
    window.localStorage.setItem("ld-erp-look", "sheet")
    respond = books()
    await open("supplier_return", "receipt-kofe")
    expect([text("return-title"), plain("sheet-source"), at<HTMLInputElement>("sheet-vat-account").value, find("sheet-no-lines") !== null]).toEqual(["Возврат товаров поставщику (создание)", "NT00-000003, 04.11.2026", "", true])
    expect(container.querySelector<HTMLInputElement>("#sheet-claim")!.value).toBe("177.02.1")
    await press("sheet-fill")
    expect([...at("return-lines").querySelectorAll("th")].map((one) => one.textContent).slice(0, 8)).toEqual(["N", "Номенклатура", "Количество", "Цена", "Сумма", "% НДС", "НДС", "Всего"])
    expect([plain("sheet-total"), find("sheet-line-2") !== null]).toEqual(["14 160,00", true])
    // A line taken out stands among the ones «Добавить» offers.
    await press("sheet-remove-2")
    expect([find("sheet-line-2"), [...at<HTMLSelectElement>("sheet-add").options].map((one) => one.textContent)]).toEqual([null, ["Добавить", "Kağız stəkan"]])
    await press("command-post")
    expect([text("problem-vatAccount"), sent()]).toEqual(["Поле «Счёт НДС» не заполнено", undefined])
  })

  it("u3-V-01b: «Движения документа» of a return has «НДС предъявленный» with the buyer in the column of the supplier", async () => {
    window.localStorage.setItem("ld-erp-look", "sheet")
    nav.query = "document=back-otel"
    respond = books()
    await show(createElement(DocumentEntriesPage), "ru")
    expect(text("tab-vatPresented")).toBe("НДС предъявленный (1)")
    await press("tab-vatPresented")
    expect([...at("movements-vatPresented").querySelectorAll("td")].map((one) => one.textContent)).toEqual(["1", "Otel Mərmər MMC", "Реализация (акт, накладная) NT00-000003 от 09.11.2026 10:00:00", "Возврат", "18%", "241.03", "Предъявлен НДС поставщиком", "26.11.2026 12:00:00", expect.any(String), "10 000,00", "1 800,00"])
  })

  it("a posted one is changed, printed and taken back from «Ещё»; the way back asks before a loss", async () => {
    respond = books()
    await written("supplier_return", "back-kofe")
    expect([text("return-title"), find("money-back"), find("command-print") !== null]).toEqual(["Возврат № 2 проведён", null, true])
    await press("return-more")
    expect([at("return-source").getAttribute("href"), at("return-entries").getAttribute("href"), find("command-mark") !== null]).toEqual(["/warehouse/receipts/receipt-kofe", "/accounting/entries?document=back-kofe", true])
    await press("command-unpost")
    expect([sent()!.url, (sent()!.body as { action: string }).action]).toEqual(["/api/v1/warehouse/returns/supplier_return/back-kofe/state", "unpost"])
    await press("return-edit")
    expect([at<HTMLInputElement>("return-quantity-1").value, find("return-draft"), text("return-stop")]).toEqual(["50", null, "Не менять"])
    await type("return-quantity-1", "20")
    await press("return-post")
    expect(sent("PATCH")!.body).toMatchObject({ updatedAt: SCENE.cards.supp.updatedAt, lines: [{ lineNo: 1, quantity: "20.000" }], post: true })
  })

  it("opens in the three languages without a missing word", async () => {
    respond = books()
    for (const locale of ["az", "ru", "en"]) {
      for (const look of ["simple", "sheet"]) {
        window.localStorage.setItem("ld-erp-look", look)
        for (const id of ["back-otel", "back-kofe", "back-seker"]) {
          await act(async () => root.unmount())
          root = createRoot(container)
          await written(cardOf(id)!.kind as Kind, id, locale)
          expect(find("return-title")!.textContent!.length).toBeGreaterThan(5)
        }
      }
    }
  })
})

describe("the sums of a return", () => {
  const line: SourceLine = { lineNo: 1, itemId: "a", quantity: "3.000", price: "33.330000", vatRate: "18", amount: "99.99", vat: "17.9982", total: "117.99", sold: "3.000" }
  const three = (typed: string, of = line) => { const made = returnedLine(of, typed, "on_top"); if ("problem" in made) throw new Error(made.problem); return made }

  it("u3-V-01a: a part takes its part of the line, what is left takes what is left of the sums, and nothing more comes back", () => {
    const first = three("1"), rest = standingLine(line, [{ lineNo: 1, quantity: "1.000", price: line.price, after: first, before: null }])
    const second = three("1", rest), last = standingLine(rest, [{ lineNo: 1, quantity: "1.000", price: line.price, after: second, before: null }]), third = three("1", { ...last, sold: "3.000" })
    expect([first.amount, second.amount, third.amount]).toEqual(["33.33", "33.33", "33.33"])
    expect(returnTotals([first, second, third].map((after) => ({ after, before: null })))).toMatchObject({ total: "117.99" })
    expect([returnedLine(line, "4", "on_top"), returnedLine(line, "-1", "on_top"), returnedLine(line, "bir", "on_top")]).toEqual([{ problem: "tooMuch" }, { problem: "quantity" }, { problem: "quantity" }])
  })

  it("u2-B-475: a price left as it was keeps the sums to the last sign", () => {
    expect(repricedLine(line, "33,33", "on_top")).toMatchObject({ amount: "99.99", vat: "17.9982", total: "117.99" })
    expect(repricedLine(line, "30", "on_top")).toMatchObject({ amount: "90.00", total: "106.20" })
  })

  it("u3-V-04: what of a return was still to be paid, and what was paid with its VAT", () => {
    expect([divideByDebt({ vat: "900.00", total: "5900.00" }, "9440.00"), divideByDebt({ vat: "900.00", total: "5900.00" }, "0.00"), divideByDebt({ vat: "1800.00", total: "11800.00" }, "8600.00")]).toEqual([{ open: "5900.00", paid: "0.00", paidVat: "0.00" }, { open: "0.00", paid: "5900.00", paidVat: "900.00" }, { open: "8600.00", paid: "3200.00", paidVat: "488.14" }])
  })

  it("u2-B-405#040: a receipt leads to its return and its correction, a sale to the return of the buyer", () => {
    expect([returnsOf("receipt", "r1"), returnsOf("sale", "s1"), returnsOf("transfer", "t1")]).toEqual([
      [{ kind: "supplier_return", href: "/warehouse/returns/supplier_return/new?source=r1" }, { kind: "receipt_correction", href: "/warehouse/returns/receipt_correction/new?source=r1" }], [{ kind: "customer_return", href: "/warehouse/returns/customer_return/new?source=s1" }], [],
    ])
  })
})
