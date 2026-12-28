// @vitest-environment jsdom
/**
 * A closed month opened again as its people see it (ERP card 047; the owner's pictures docs/mockups/erp-month-close): what will have to be done anew and what can be done
 * instead, the reason, who opened months before; a document of a closed day takes the number of its e-qaimə alone. The answers are the real store's on a made-up company;
 * what the base holds is proved in erp-month-open-postgres.
 */
import { readFileSync } from "node:fs"
import { act, createElement, type ComponentProps, type FunctionComponent, type ReactNode } from "react"
import { createRoot, type Root } from "react-dom/client"
import { NextIntlClientProvider } from "next-intl"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const nav = vi.hoisted(() => ({ query: "", pushed: [] as string[] }))
const session = vi.hoisted(() => ({ user: {} as Record<string, unknown> }))
const router = vi.hoisted(() => ({ push: (href: string) => { nav.pushed.push(href) }, replace: () => {}, refresh: () => {}, back: () => {} }))
vi.mock("next/navigation", () => ({ useRouter: () => router, usePathname: () => "/accounting/month", useParams: () => ({}), useSearchParams: () => new URLSearchParams(nav.query) }))
vi.mock("next/link", async () => {
  const react = await import("react")
  return { default: react.forwardRef(({ href, children, ...rest }: { href: string; children?: ReactNode }, ref) => react.createElement("a", { href, ref, ...rest }, children)) }
})
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: { user: session.user }, status: "authenticated" }) }))
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

import MONTHS from "./fixtures/erp-change-ban.json"
import OPENING from "./fixtures/erp-month-open.json"
import { EqaimePage } from "@/components/erp/eqaime-queue"
import { MonthClosePage } from "@/components/erp/month-close"
import type { MonthAnswer } from "@/components/erp/month-close-state"
import { MonthOpenPage } from "@/components/erp/month-open"
import { StockDocumentPage } from "@/components/erp/stock-documents"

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
const month = (name: "closed" | "held") => MONTHS[name] as unknown as MonthAnswer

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
const hrefOf = (id: string) => at(id)!.getAttribute("href")
const write = async (id: string, value: string) => {
  const field = at(id) as HTMLTextAreaElement
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, value); field.dispatchEvent(new Event("input", { bubbles: true })) })
}
const sent = (method: string) => calls.filter((one) => one.method === method).map((one) => [one.url, one.body])
const refuse = (code: string, status: number, more: object = {}) => ({ status, body: { code, ...more } })
const again = async () => { await act(async () => { root.unmount() }); root = createRoot(container) }

beforeEach(() => {
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
  calls = []
  nav.query = ""
  nav.pushed = []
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

describe("«Открыть месяц?»", () => {
  const opening = async (more: { locale?: string; opening?: object; mayOpen?: boolean; post?: Answer } = {}) => {
    nav.query = "organization=ld&month=2026-11"
    respond = (call) => (call.method === "POST" ? more.post ?? ok({ closed: [] }) : ok({ ...OPENING, mayOpen: more.mayOpen ?? true, opening: { ...OPENING.opening, ...more.opening } }))
    await show(createElement(MonthOpenPage), more.locale)
  }
  const list = (id: string) => [...at(id)!.querySelectorAll("li")].map((one) => one.textContent)

  it("u4-D-6.8: says what is closed anew and what stays, and opens the month with the reason; without one it asks for it", async () => {
    await opening({ locale: "ru", opening: { filing: null } })
    expect([calls[0].url, text("open-title")]).toEqual(["/api/v1/accounting/month/opening?organization=ld&month=2026-11", "Открыть ноябрь?"])
    expect(list("open-again")).toEqual(["закрыть ноябрь", "закрыть декабрь", "запретить правки до 30 ноября", "подать уточнённую декларацию, если она уже сдана и НДС за ноябрь изменится"])
    expect(list("open-stays")).toEqual(["номера и даты документов", "октябрь и месяцы до него"])
    await press("open-run")
    expect([text("open-failed"), sent("POST")]).toEqual(["Сначала напишите причину.", []])
    await write("open-reason", "Не записан приход от 14 ноября")
    await press("open-run")
    expect(sent("POST")).toEqual([["/api/v1/accounting/month", { action: "open", legalEntityId: "ld", month: "2026-11", reason: "Не записан приход от 14 ноября" }]])
    expect(nav.pushed).toEqual(["/accounting/month?month=2026-11&organization=ld"])
  })

  it("u4-D-6.12: a return marked as sent is named with its day and its sum over everything else", async () => {
    await opening({ locale: "ru" })
    expect([text("open-filing"), list("open-again").at(-1)]).toEqual(["Декларация за ноябрь сдана 18 декабря: НДС 540,10 ₼. Если НДС изменится, понадобится уточнённая.", "подать уточнённую декларацию, если НДС за ноябрь изменится"])
  })

  it("u4-D-6.11: beside it stand the ways without opening, each to its own page; the correction of a sale, which the first version has not, is not named", async () => {
    await opening({ locale: "ru" })
    expect(["price", "whole", "debt"].map((one) => hrefOf(`instead-${one}`))).toEqual(["/warehouse/returns", "/accounting/operations/reversal", "/accounting/adjustments"])
    expect(text("open-instead")).not.toContain("реализации")
  })

  it("u4-D-6.10: who opened months before is listed with the reason; a refusal stays on the page", async () => {
    await opening({ locale: "ru", post: refuse("MONTH_BUSY", 409, { by: "Rauf Əliyev", month: "2026-11" }) })
    expect(text("open-moves")).toContain("Noyabrın qaiməsi gec gəldi")
    await write("open-reason", "Səhv")
    await press("open-run")
    expect([text("open-failed").length > 0, nav.pushed]).toEqual([true, []])
  })

  it("is only read by whoever does not close the months, and is drawn in every language", async () => {
    for (const [locale, title] of [["az", "Noyabrı açaq?"], ["ru", "Открыть ноябрь?"], ["en", "Open November again?"]]) {
      await opening({ locale, mayOpen: false, opening: { opened: [] } })
      expect([text("open-title"), at("open-run"), at("open-read-only") !== null]).toEqual([title, null, true])
      await again()
    }
  })
})

describe("the closing", () => {
  const closing = async (answer: MonthAnswer, look?: "sheet") => { if (look) window.localStorage.setItem("ld-erp-look", look); respond = (call) => (call.method === "POST" ? ok({ closed: [] }) : ok(answer)); await show(createElement(MonthClosePage), "ru") }

  it("u4-D-6.8: a banned month has the way to open it; one closed to everyone but the chief does not need it", async () => {
    await closing(month("held"))
    expect([text("ban-open"), hrefOf("ban-open")]).toEqual(["Открыть ноябрь заново", "/accounting/month/open?month=2026-11&organization=ld"])
    await again()
    const held = month("held")
    await closing({ ...held, month: { ...held.month!, ban: { ...held.month!.ban!, choice: "chief" } } })
    expect(at("ban-open")).toBeNull()
    await again()
    await closing({ ...held, mayClose: false })
    expect(at("ban-open")).toBeNull()
  })

  it("u4-D-5.9a: «Отменить закрытие месяца» of the form goes at once, without a question; with nothing carried out it waits", async () => {
    await closing(month("closed"), "sheet")
    await press("command-cancel")
    expect(sent("POST")).toEqual([["/api/v1/accounting/month", { action: "cancel_month", legalEntityId: "ld", month: "2026-11" }]])
    await again()
    const closed = month("closed")
    await closing({ ...closed, month: { ...closed.month!, state: "none", operations: closed.month!.operations.map((one) => (one.operation === "repost" ? one : { ...one, state: "none" as const })) } }, "sheet")
    expect((at("command-cancel") as HTMLButtonElement).disabled).toBe(true)
  })
})

describe("a document of a closed day", () => {
  const LINE = { lineNo: 1, itemId: "bean", itemName: "Qəhvə dənəli 1 kq", unit: "ədəd", quantity: "20.000", price: "14.20", amount: "284.00", vatRate: "18", vat: "51.1200", total: "335.12" }
  const card = (more: object = {}) => ({
    id: "d1", kind: "sale", legalEntityId: "ld", legalEntityName: "LD TEST MMC", number: "LD00-000037", date: "2026-11-20T11:08:00", state: "posted", priceMode: "on_top", comment: "", authorName: "admin", totals: { amount: "284.00", vat: "51.12", total: "335.12" },
    operation: "goods", counterpartyId: "m", counterpartyName: "Mağaza Şərq MMC", warehouseId: "main", warehouseName: "Əsas anbar", toWarehouseId: null, toWarehouseName: "", incomingNumber: "", incomingDate: null, lines: [LINE], commands: [], basedOn: [], updatedAt: "2026-11-20T07:08:00.000Z", ...more,
  })
  const STOCK = "/api/v1/warehouse"
  const answers = (state: { card: object; mayOpen: boolean; patch?: Answer }) => (call: Call): Answer => {
    if (call.method === "PATCH") return state.patch ?? ok({ eqaime: {} })
    if (call.url === `${STOCK}/documents/sale/d1`) return ok({ document: state.card, legalEntities: [{ id: "ld", name: "LD TEST MMC" }], mayWrite: true, closed: { until: "2026-11-30", mayOpen: state.mayOpen } })
    if (call.url === `${STOCK}/warehouses`) return ok({ warehouses: [{ id: "main", name: "Əsas anbar", responsible: null }], mainId: "main", mayWrite: true })
    if (call.url.startsWith(`${STOCK}/contracts?`)) return ok({ contracts: [], mayWrite: true })
    return { status: 404, body: { code: "NOT_FOUND" } }
  }

  it("u3-E-07: takes the number of its e-qaimə and nothing else, in both looks; the chief has the way to open the month", async () => {
    for (const look of ["simple", "sheet"]) {
      calls = []
      window.localStorage.setItem("ld-erp-look", look)
      const state = { card: card(), mayOpen: true }
      respond = answers(state)
      await show(createElement(StockDocumentPage, { kind: "sale", id: "d1" }), "ru")
      expect([text("document-closed").includes("Правки до 30 ноября запрещены"), text("document-open-month"), hrefOf("document-open-month")]).toEqual([true, "Открыть ноябрь", "/accounting/month/open?month=2026-11&organization=ld"])
      expect([(at("closed-save") as HTMLButtonElement).disabled, at("needs-eqaime")]).toEqual([true, null])
      await type("closed-number", "MT261120000001")
      await type("closed-from", "2026-11-22")
      state.card = card({ incomingNumber: "MT261120000001", incomingDate: "2026-11-22" })
      await press("closed-save")
      expect(sent("PATCH")).toEqual([[`${STOCK}/eqaime/numbers/d1`, { incomingNumber: "MT261120000001", incomingDate: "2026-11-22" }]])
      expect((at("closed-number") as HTMLInputElement).value).toBe("MT261120000001")
      await again()
    }
  })

  it("others are told who opens the month; a refused number is said beside it; a document that was not posted has nothing to write", async () => {
    window.localStorage.setItem("ld-erp-look", "simple")
    respond = answers({ card: card(), mayOpen: false, patch: refuse("INCOMING_NUMBER", 400, { field: "incomingNumber" }) })
    await show(createElement(StockDocumentPage, { kind: "sale", id: "d1" }), "ru")
    expect([at("document-open-month"), text("document-closed").includes("Месяц открывает главный бухгалтер.")]).toEqual([null, true])
    await type("closed-number", "MT1")
    await press("closed-save")
    expect(text("closed-failed").length > 0).toBe(true)
    await again()
    respond = answers({ card: card({ state: "draft" }), mayOpen: false })
    await show(createElement(StockDocumentPage, { kind: "sale", id: "d1" }), "az")
    expect([at("closed-number"), text("document-closed").includes("dəyişmək olmaz")]).toEqual([null, true])
  })

  it("u3-E-07: in the queue of numbers a sale of a closed month takes its number by the same way", async () => {
    const one = { id: "d1", kind: "sale", number: "LD00-000037", date: "2026-11-20T11:08:00", legalEntityName: "LD TEST MMC", counterpartyName: "Mağaza Şərq MMC", total: "335.12", due: "2026-11-25", late: true }
    respond = (call) => (call.url.startsWith("/api/v1/accounting/eqaime") ? ok({ list: { documents: [one], count: 1, late: 1, more: false } }) : answers({ card: card(), mayOpen: true })(call))
    await show(createElement(EqaimePage), "ru")
    await type("eqaime-digits", "261120000001")
    await press("eqaime-write")
    expect(sent("PATCH")).toEqual([[`${STOCK}/eqaime/numbers/d1`, { incomingNumber: "MT261120000001", incomingDate: null }]])
  })
})
