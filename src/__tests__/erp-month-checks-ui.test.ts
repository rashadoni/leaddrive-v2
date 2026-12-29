// @vitest-environment jsdom
/**
 * What is looked at before a month is closed, as its people see it (ERP card 045; the owner's pictures docs/mockups/erp-month-close): the checks with their
 * numbers and one button each, bank and cash beside the statement, the books beside the entries — and the forms of the program behind «Cədvəl». The answers are the
 * real store's on a made-up company; what the server counts is proved in erp-month-checks-postgres.
 */
import { readFileSync } from "node:fs"
import { act, createElement, type ComponentProps, type FunctionComponent, type ReactNode } from "react"
import { createRoot, type Root } from "react-dom/client"
import { NextIntlClientProvider } from "next-intl"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const nav = vi.hoisted(() => ({ query: "" }))
const session = vi.hoisted(() => ({ user: {} as Record<string, unknown> }))
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {}, replace: () => {}, refresh: () => {}, back: () => {} }), usePathname: () => "/accounting/month", useParams: () => ({}), useSearchParams: () => new URLSearchParams(nav.query) }))
vi.mock("next/link", async () => {
  const react = await import("react")
  return { default: react.forwardRef(({ href, children, ...rest }: { href: string; children?: ReactNode }, ref) => react.createElement("a", { href, ref, ...rest }, children)) }
})
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: { user: session.user }, status: "authenticated" }) }))
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

import SCENES from "./fixtures/erp-month-checks.json"
import { BookCheckPage } from "@/components/erp/book-check"
import { MonthClosePage } from "@/components/erp/month-close"
import type { MonthAnswer } from "@/components/erp/month-close-state"
import { MonthMoneyPage } from "@/components/erp/month-money"
import { bookCheck, differenceOf, fineOf, hotFirst, stateWithChecks } from "@/lib/erp/month-checks"

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
const Provider = NextIntlClientProvider as FunctionComponent<Omit<ComponentProps<typeof NextIntlClientProvider>, "children"> & { children?: ReactNode }>
const words = (locale: string) => JSON.parse(readFileSync(`messages/${locale}.json`, "utf8"))

type Call = { method: string; url: string; body: Record<string, unknown> | null }
type Answer = { status?: number; body: unknown }
let calls: Call[] = []
let respond: (call: Call) => Answer | Promise<Answer>
let container: HTMLDivElement
let root: Root
const onError = vi.fn()
const ok = (data: unknown) => ({ body: { success: true, data } })
const month = (name: "warns" | "wrong" | "done" | "unsaid") => SCENES[name] as unknown as MonthAnswer

const show = async (node: ReactNode, locale = "az") => {
  await act(async () => { root.render(createElement(Provider, { locale, messages: words(locale), timeZone: "Asia/Baku", onError }, node)) })
  await settle()
}
const settle = async () => { for (let turn = 0; turn < 6; turn += 1) await act(async () => { await Promise.resolve() }) }
const at = (id: string) => container.querySelector<HTMLElement>(`[data-testid="${id}"]`)
const text = (id: string) => (at(id)?.textContent ?? "").replace(/\s+/g, " ").trim()
const press = async (id: string) => { await act(async () => { at(id)!.click() }); await settle() }
const type = async (id: string, value: string) => {
  const field = at(id) as HTMLInputElement
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, value); field.dispatchEvent(new Event("input", { bubbles: true })) })
}
const pick = async (id: string, value: string) => { await act(async () => { const field = at(id) as HTMLSelectElement; field.value = value; field.dispatchEvent(new Event("change", { bubbles: true })) }) }
const hrefOf = (id: string) => at(id)!.getAttribute("href")
const closing = async (answer: MonthAnswer, more: { locale?: string; look?: "sheet" } = {}) => {
  respond = () => ok(answer)
  if (more.look) window.localStorage.setItem("ld-erp-look", more.look)
  await show(createElement(MonthClosePage), more.locale)
}

beforeEach(() => {
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
  calls = []
  nav.query = ""
  window.localStorage.clear()
  session.user = { id: "u", role: "admin", modules: { accounting: true, warehouse: true } }
  onError.mockReset()
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const call = { method: init?.method ?? "GET", url: String(url), body: init?.body ? JSON.parse(String(init.body)) : null }
    calls.push(call)
    const { status = 200, body } = await respond(call)
    return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })
  }))
})
afterEach(async () => {
  await act(async () => { root.unmount() })
  container.remove()
  vi.unstubAllGlobals()
  expect(onError.mock.calls.map(([error]) => String(error))).toEqual([])
})

describe("the checks before a month is closed", () => {
  it("u4-D-5.10: what asks to be looked at stands first with its number and one button to where it is put right; what is fine stands under it", async () => {
    await closing(month("warns"), { locale: "ru" })
    const rows = [...at("month-checks")!.querySelectorAll<HTMLElement>("li[data-state]")].map((one) => [one.dataset.testid, one.dataset.state])
    expect(rows).toEqual([["check-drafts", "look"], ["check-eqaime", "look"], ["check-money", "look"], ["check-vat", "look"], ["check-negative", "fine"], ["check-accounts", "fine"], ["check-books", "fine"]])
    expect(["drafts", "eqaime", "money", "vat"].map((one) => text(`check-number-${one}`))).toEqual(["4", "2", "− 120,00", "540,00"])
    expect(text("check-money")).toContain("Банк не сходится с выпискойЗдесь на 120,00 ₼ меньше")
    expect(text("check-drafts")).toContain("В расчёт ноября они не вошли")
    expect([hrefOf("check-go-eqaime"), hrefOf("check-go-money"), hrefOf("check-go-vat")]).toEqual(["/accounting/eqaime?organization=ld", "/accounting/month/money?organization=ld&month=2026-11", "/accounting/vat?organization=ld&month=2026-11"])
    // They only warn: the month is closed as it is.
    expect([text("checks-bar"), text("month-run"), text("month-now").includes("закрыть месяц можно и так")]).toEqual(["В порядке 3 из 7", "Закрыть ноябрь", true])
  })

  it("u4-D-5.10.1: the documents not posted are opened under their line, each by itself", async () => {
    await closing(month("warns"))
    expect([text("check-go-drafts"), at("check-documents")]).toEqual(["Aç", null])
    await press("check-go-drafts")
    const [first] = month("warns").month!.checks!.find((one) => one.key === "drafts")!.documents
    expect(at("check-documents")!.querySelectorAll("li").length).toBe(4)
    expect([at("check-documents")!.querySelector("a")!.getAttribute("href"), text("check-documents").includes(`№ ${first.number}`), text("check-go-drafts")]).toEqual([`/warehouse/surpluses/${first.id}`, true, "Gizlət"])
    await press("check-go-drafts")
    expect(at("check-documents")).toBeNull()
  })

  it("u4-D-5.10.6: a document without an account comes before all, in red, and leads to where the account is set; closed with it, the month says there is nothing to close again", async () => {
    await closing(month("wrong"), { locale: "ru" })
    expect([at("check-accounts")!.dataset.state, text("check-number-accounts"), hrefOf("check-go-accounts"), hrefOf("check-go-books")]).toEqual(["stops", "1", "/accounting/not-reflected", "/accounting/reports/books?from=2026-11-01&to=2026-11-30&organization=ld"])
    expect([text("check-books").includes("Не сходятся 2 строки"), text("month-now").includes("Сначала исправьте красную строку")]).toEqual([true, true])
    await act(async () => { root.unmount() })
    root = createRoot(container)
    const counted = month("wrong"), done = month("done")
    await closing({ ...counted, month: { ...counted.month!, state: "failed", toClose: [], operations: done.month!.operations } }, { locale: "ru" })
    expect([text("month-state"), at("month-run"), text("month-now").includes("закрывать заново не нужно"), at("month-report") !== null]).toEqual(["Ноябрь закрыт с ошибками", null, true, true])
  })

  it("u4-D-5.14, u4-D-5.15: the order of the work is told by the guide, and what the previous program still does stands under the list", async () => {
    await closing(month("done"), { locale: "ru" })
    await press("step-check")
    expect([text("month-state"), text("checks-bar"), text("month-elsewhere")]).toEqual(["Ноябрь закрыт", "В порядке 3 из 7", "Налог на прибыль пока считает прежняя программа."])
    await press("guide-open")
    const told = container.textContent!
    const places = ["Сначала закройте прошлые дни тем, кто месяц не закрывает", "пройдите оранжевые строки", "Нажмите «Закрыть»", "Оборотно-сальдовая ведомость, анализ субконто, НДС за месяц", "запретите правки, это последний шаг"].map((one) => told.indexOf(one))
    expect([places.every((one) => one > 0), [...places].sort((a, b) => a - b)]).toEqual([true, places])
  })

  it("u4-D-15.2: where the profit is counted here, it is one of the operations of the month, and no other program is spoken of", async () => {
    const done = month("done")
    await closing(done, { locale: "ru" })
    await press("step-check")
    expect(hrefOf("month-count-profit")).toBe(`/accounting/profit?month=2026-11&organization=${done.month!.legalEntityId}`)
    await act(async () => { root.unmount() })
    root = createRoot(container)
    const counted: MonthAnswer = { ...done, month: { ...done.month!, countsProfit: true, operations: [...done.month!.operations, { ...done.month!.operations[0], operation: "profit", document: { id: "closing", number: "NT00-000009" } }] } }
    await closing(counted, { locale: "ru" })
    await press("step-check")
    expect([at("month-elsewhere"), hrefOf("operation-see-profit")]).toEqual([null, `/accounting/profit?month=2026-11&organization=${done.month!.legalEntityId}`])
    expect(at("operation-profit")!.textContent).toContain("Прибыль и налог записаны в учёт")
    await act(async () => { root.unmount() })
    root = createRoot(container)
    await closing(counted, { locale: "ru", look: "sheet" })
    expect([at("sheet-elsewhere"), text("sheet-operations").includes("Расчет налога на прибыль")]).toEqual([null, true])
  })

  it("u3-E-09#045: returns nobody confirmed say till what day they have to be, and one of them is opened at once", async () => {
    const warned = month("warns"), one = { id: "back", kind: "customer_return" as const, number: "NT00-000002", date: "2026-11-26T12:00:00", counterpartyName: "Otel Mərmər MMC" }
    const having = (...documents: (typeof one)[]): MonthAnswer => ({ ...warned, month: { ...warned.month!, checks: [...warned.month!.checks!, { key: "returns", state: documents.length ? "look" : "fine", count: documents.length, sum: null, day: documents.length ? "2026-11-30" : null, documents, names: [] }] } })
    await closing(having(one), { locale: "ru" })
    expect([text("check-returns").includes("Возвраты без подтвержденияИх нужно подтвердить на портале до 30 ноября, иначе они аннулируются"), text("check-number-returns"), hrefOf("check-go-returns")]).toEqual([true, "1", "/warehouse/returns/customer_return/back"])
    await act(async () => { root.unmount() })
    root = createRoot(container)
    await closing(having(), { locale: "ru" })
    expect([at("check-returns")!.dataset.state, text("check-returns").includes("Все подтверждены на портале")]).toEqual(["fine", true])
  })

  it("the form of the program has them in the order of the rule, with its own words, and the full line of what is not done here", async () => {
    await closing(month("wrong"), { locale: "ru", look: "sheet" })
    const rows = [...at("sheet-checks")!.querySelectorAll<HTMLElement>("li[data-state]")].map((one) => one.dataset.testid!.replace("sheet-check-", ""))
    expect(rows).toEqual(["drafts", "negative", "eqaime", "money", "accounts", "books", "vat"])
    expect(text("sheet-checks")).toContain("Данные операции требуется выполнить вручную")
    expect([text("sheet-check-eqaime").startsWith("E-qaimə к оформлению (2 шт.) · до 12 ноября"), text("sheet-go-eqaime"), text("sheet-check-accounts").startsWith("Не настроены счета учета (1)"), text("sheet-go-accounts")]).toEqual([true, "Оформить", true, "Указать незаполненные счета"])
    expect(text("sheet-elsewhere")).toContain("Закрытие счетов 711, 712, 721, счетов 6 и 7 группы и расчет налога на прибыль выполняет прежняя программа")
    await press("sheet-more-accounts")
    expect(at("check-documents")!.querySelectorAll("li").length).toBe(1)
  })

  it("says so where bank and cash are not compared yet, and draws in every language", async () => {
    for (const [locale, name] of [["az", "Bank və kassa tutuşdurulmayıb"], ["ru", "Банк и касса не сверены"], ["en", "Bank and cash are not compared"]]) {
      await closing(month("unsaid"), { locale })
      expect([text("check-money").includes(name), text("check-number-money")]).toEqual([true, "4"])
    }
  })
})

describe("«Банк и касса» of a month", () => {
  const money = async (name: "money" | "offered", locale = "az", more: object = {}) => {
    respond = (call) => (call.method === "PUT" ? ok({}) : ok({ ...SCENES[name], ...more }))
    nav.query = "organization=ld&month=2026-11"
    await show(createElement(MonthMoneyPage), locale)
  }
  const puts = () => calls.filter((one) => one.method === "PUT").map((one) => one.body)

  it("u4-D-5.10.4: each account and the cash desk with what it began with, what came, what went and what is left", async () => {
    await money("money", "ru")
    expect(["opening", "came", "went", "here"].map((one) => text(`${one}-kb-ld`))).toEqual(["62 400,00", "+ 48 250,00", "− 3 540,00", "107 110,00"])
    expect(["opening", "came", "went", "here"].map((one) => text(`${one}-cash`))).toEqual(["0,00", "+ 684,40", "0,00", "684,40"])
    expect(calls[0].url).toBe("/api/v1/accounting/month/money?month=2026-11&organization=ld")
  })

  it("u4-D-5.10.5: the difference is seen while it is typed and is said where it comes from; only what was changed is kept, and an empty field takes it back", async () => {
    await money("money", "ru")
    expect([text("off-kb-ld"), text("agrees-cash"), text("why-kb-ld"), (at("money-save") as HTMLButtonElement).disabled]).toEqual(["меньше на 120,00", "сошлось", "1 строка ждёт: + 120,00 ₼В выписке есть, в учёт не записано.Записать в учёт", true])
    await type("said-kb-ld", "107 000,5")
    expect(text("off-kb-ld")).toBe("больше на 109,50")
    await type("said-kb-ld", "107110")
    expect([at("off-kb-ld"), text("agrees-kb-ld")]).toEqual([null, "сошлось"])
    await type("said-cash", "")
    await press("money-save")
    expect(puts()).toEqual([{ legalEntityId: "ld", month: "2026-11", bankAccountId: "kb-ld", amount: "107110.00" }, { legalEntityId: "ld", month: "2026-11", bankAccountId: "", amount: null }])
    expect(at("money-saved")).not.toBeNull()
  })

  it("offers the balance of the loaded statement, does not keep what is not a sum, and only shows it to whoever may not write", async () => {
    await money("offered")
    await press("take-kb-ld")
    expect((at("said-kb-ld") as HTMLInputElement).value).toBe("107 230,00")
    await type("said-abb-ld", "min")
    expect([(at("money-save") as HTMLButtonElement).disabled, text("place-abb-ld").includes("Bu məbləğ deyil")]).toEqual([true, true])
    await act(async () => { root.unmount() })
    root = createRoot(container)
    await money("money", "en", { mayWrite: false })
    expect([at("money-save"), at("said-kb-ld")!.tagName, text("said-kb-ld")]).toEqual([null, "SPAN", "107 230,00"])
  })
})

describe("«Сверка данных оперативного и бухгалтерского учета»", () => {
  const books = async (name: "apart" | "agree", more: { locale?: string; look?: "sheet" } = {}) => {
    respond = () => ok(SCENES[name])
    nav.query = "from=2026-11-01&to=2026-11-30&organization=ld"
    if (more.look) window.localStorage.setItem("ld-erp-look", more.look)
    await show(createElement(BookCheckPage), more.locale ?? "ru")
  }

  it("u4-D-5.10.7: names what does not agree, by how much and what it may be from; where everything agrees says so", async () => {
    await books("apart")
    expect(["money", "goods", "suppliers", "customers"].map((one) => text(`books-${one}`))).toEqual(["Деньги сходится", "Товарырасходится на 350,00 ₼", "Поставщикирасходится на 350,00 ₼", "Покупатели сходится"])
    expect([at("books-wrong")!.querySelectorAll("li").length, text("books-wrong").includes("В разделе413,00На счетах63,00Разница350,00"), text("books-waiting").startsWith("У 1 документа нет счёта")]).toEqual([2, true, true])
    await act(async () => { root.unmount() })
    root = createRoot(container)
    await books("agree", { locale: "az" })
    expect([text("books-agree"), at("books-waiting")]).toEqual(["Hamısı düz gəlir", null])
  })

  it("u4-D-5.10.8: three lines for each account and object with the four figures, the sections, the two flags and the red line over them", async () => {
    await books("apart", { look: "sheet" })
    const cells = (key: string) => [...container.querySelectorAll(`[data-row="${key}"] td`)].map((one) => one.textContent)
    const supplier = SCENES.apart.rows.find((one) => one.section === "suppliers")!
    const of = `supplier|${supplier.objectId}`
    expect(cells(`${of}|book`)).toEqual(["531.01", "Kofe İdxal MMC", "ОУ", "0,00", "3 953,00", "3 540,00", "413,00"])
    expect(cells(`${of}|entries`).slice(2)).toEqual(["БУ", "0,00", "3 603,00", "3 540,00", "63,00"])
    expect(cells(`${of}|difference`).slice(2)).toEqual(["ОУ-БУ", "0,00", "350,00", "0,00", "350,00"])
    expect(text("books-not-reflected")).toContain("Не все документы отражены в бухгалтерском учете")
    expect([...at("books-section")!.querySelectorAll("option")].map((one) => one.textContent)).toEqual(["все", "Денежные средства", "Себестоимость товаров", "Расчеты с поставщиками", "Расчеты с клиентами"])
    await pick("books-section", "suppliers")
    expect(at("report-stale")).not.toBeNull()
    expect(hrefOf("report-file")).toBe("/api/v1/accounting/reports/books/export?from=2026-11-01&to=2026-11-30&organization=ld")
  })
})

describe("the rules themselves", () => {
  const figures = (opening: string, came: string, went: string, closing: string) => ({ opening, came, went, closing })
  it("u4-D-5.10.7: a warning leaves the month «Выполнено»; a missing account and a difference do not; what is not carried out weighs more", () => {
    const done = [{ state: "done" as const }, { state: "done" as const }]
    expect([stateWithChecks(done, [{ state: "look" }]), stateWithChecks(done, [{ state: "stops" }]), stateWithChecks(done, [{ state: "error" }]), stateWithChecks([{ state: "repeat" }], [{ state: "error" }])]).toEqual(["done", "failed", "failed", "repeat"])
    const all = month("wrong").month!.checks!
    expect([fineOf(all), hotFirst(all).map((one) => one.key).slice(0, 3)]).toEqual([1, ["accounts", "books", "drafts"]])
    expect([differenceOf({ said: "100.00", closing: "120.50" }), differenceOf({ said: null, closing: "1.00" })]).toEqual(["-20.50", null])
  })

  it("u4-D-5.10.8: an entry by hand stands on a line of its own and is no difference; what the book has over the entries stands on the side it went to", () => {
    const side = (role: "supplier" | "manual", way: "debit" | "credit", amount: string, before = false) => ({ role, account: "531.01", objectId: "a", before, side: way, amount })
    const [row] = bookCheck([{ role: "supplier", objectId: "a", opening: "100.00", closing: "80.00" }], [side("supplier", "credit", "100.00", true), side("supplier", "credit", "30.00"), side("supplier", "debit", "70.00"), side("manual", "debit", "5.00")])
    expect([row.book, row.entries, row.difference, row.manual]).toEqual([figures("100.00", "50.00", "70.00", "80.00"), figures("100.00", "30.00", "70.00", "60.00"), figures("0.00", "20.00", "0.00", "20.00"), figures("0.00", "0.00", "5.00", "-5.00")])
    expect([row.differsAtEnd, row.differsInPeriod]).toEqual([true, true])
  })
})
