// @vitest-environment jsdom
/**
 * «Закрытие месяца» as its people see it (ERP card 044; the owner's pictures docs/mockups/erp-month-close): the months and what each is, one button and what goes
 * with it, a long closing that is asked for until it is done, the documents that were refused, and the form of the program with the menu of each operation. The
 * answers are the real store's on a made-up company; what the server keeps is proved in erp-month-close-postgres.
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

import SCENES from "./fixtures/erp-month-close.json"
import { MonthClosePage } from "@/components/erp/month-close"
import type { MonthAnswer } from "@/components/erp/month-close-state"
import { monthsToClose, monthStateOf, reportLists, stateOf } from "@/lib/erp/month-close"
import { monthCase } from "@/lib/erp/month-cases"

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
const refuse = (code: string, status: number, more: object = {}) => ({ status, body: { code, ...more } })
type Scene = keyof typeof SCENES
const scene = (name: Scene) => SCENES[name] as unknown as MonthAnswer

const show = async (node: ReactNode, locale = "az") => {
  await act(async () => { root.render(createElement(Provider, { locale, messages: words(locale), timeZone: "Asia/Baku", onError }, node)) })
  await settle()
}
const settle = async () => { for (let turn = 0; turn < 6; turn += 1) await act(async () => { await Promise.resolve() }) }
const at = (id: string) => container.querySelector<HTMLElement>(`[data-testid="${id}"]`)
const text = (id: string) => (at(id)?.textContent ?? "").replace(/\s+/g, " ").trim()
const press = async (id: string) => { await act(async () => { at(id)!.click() }); await settle() }
const posts = () => calls.filter((one) => one.method === "POST").map((one) => one.body)
const open = async (first: Scene, more: { locale?: string; look?: "sheet"; answer?: MonthAnswer; post?: (call: Call) => Answer | Promise<Answer> } = {}) => {
  let now = more.answer ?? scene(first)
  respond = (call) => (call.method === "POST" ? (more.post?.(call) ?? ok({ closed: [], done: 0, total: 0 })) : ok(now))
  if (more.look) window.localStorage.setItem("ld-erp-look", more.look)
  await show(createElement(MonthClosePage), more.locale)
  return { becomes: (next: Scene) => { now = scene(next) } }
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

describe("«Закрытие месяца»", () => {
  it("says what each month is and what will be closed with the open one, and closes it by one button", async () => {
    let turns = 0
    const page = await open("open", { post: () => { turns += 1; if (turns < 3) return ok({ closed: null, done: turns * 25, total: 60 }); page.becomes("done"); return ok({ closed: ["2026-09", "2026-10", "2026-11"], done: 60, total: 60 }) } })
    expect(["2026-08", "2026-09", "2026-11", "2026-12"].map((month) => text(`month-${month}`))).toEqual(["Avqustuçot olmayıb", "Sentyabraçıqdır", "Noyabraçıqdır", "Dekabrdavam edir"])
    expect([text("month-state"), text("month-together"), text("month-run")]).toEqual(["Noyabr açıqdır", "Onunla birlikdə daha 2 ay bağlanacaq: sentyabr, oktyabr.", "Noyabrı bağla"])
    expect([text("operation-repost"), text("operation-cost_adjustment")].map((one) => one.includes("gözləyir"))).toEqual([true, true])
    await press("month-run")
    // A long closing goes in parts: the page asks for the next until it is told what was closed, then reads the month again.
    expect(posts()).toEqual(Array.from({ length: 3 }, () => ({ action: "close", legalEntityId: "ld", month: "2026-11" })))
    expect([text("month-state"), text("month-now").includes("Leyla Məmmədova"), at("month-run"), text("month-2026-11")]).toEqual(["Noyabr bağlanıb", true, null, "Noyabr✓ bağlanıb"])
    expect(at("month-report")!.getAttribute("href")).toBe("/api/v1/accounting/month/report?organization=ld&month=2026-11")
  })

  it("while it goes on, says how far it has come and lets nobody press twice", async () => {
    let go: (value: Answer) => void = () => {}
    let turn = 0
    await open("open", { post: () => { turn += 1; return turn === 1 ? ok({ closed: null, done: 25, total: 60 }) : new Promise<Answer>((resolve) => { go = resolve }) } })
    await press("month-run")
    expect([text("month-now"), at("month-run"), (at("month-2026-10") as HTMLButtonElement).disabled]).toEqual(["Noyabr bağlanır60 sənəddən 25-i hesablanıb", null, true])
    await act(async () => { go(ok({ closed: ["2026-11"], done: 60, total: 60 })) })
    await settle()
    expect(at("month-run")).not.toBeNull()
  })

  it("u4-D-5.6: a month a late document changed asks to be closed again, from the day of that document", async () => {
    await open("repeat", { locale: "ru" })
    expect([text("month-2026-09"), text("month-2026-10"), text("month-2026-11")]).toEqual(["Сентябрь✓ закрыт", "Октябрьзакройте заново", "Ноябрьзакройте заново"])
    expect([text("month-state"), text("month-together"), text("month-run")]).toEqual(["Закройте ноябрь заново", "Вместе с ним закроется октябрь.", "Закрыть ноябрь заново"])
    expect(text("month-now")).toContain("Документ от 14 октября внесли, когда месяц был уже закрыт")
  })

  it("u4-D-5.2: names each document that was refused, the reason, and opens it", async () => {
    await open("failed", { locale: "ru" })
    const [first] = scene("failed").month!.operations[0].problems
    expect([text("month-state"), text("operation-repost").includes("Не провелись 2 документа")]).toEqual(["Ноябрь закрыт с ошибками", true])
    expect(at("month-problems")!.querySelectorAll("li").length).toBe(2)
    expect(text("month-problems")).toContain(`Оприходование товаров № ${first.number}, 14 ноябряВ документе не вписана цена товара`)
    expect(at("month-problems")!.querySelector("a")!.getAttribute("href")).toBe(`/warehouse/surpluses/${first.id}`)
  })

  it("where there were no books there is nothing to close; the month under way can be, and is told what for; a refusal is said", async () => {
    await open("before")
    expect([text("month-state"), at("month-run"), at("month-operations")]).toEqual(["Avqustda uçot aparılmayıb", null, null])
    await act(async () => { root.unmount() })
    root = createRoot(container)
    await open("under", { locale: "ru", post: () => refuse("MONTH_BUSY", 409, { by: "Rauf Əliyev" }) })
    expect([text("month-state"), text("month-run")]).toEqual(["Декабрь ещё идёт", "Закрыть декабрь"])
    await press("month-run")
    expect(text("month-failed")).toBe("Этот месяц сейчас закрывает другой сотрудник. Подождите пару минут.")
  })

  it("another person closing is named with how far they are; whoever may not close reads only", async () => {
    const page = await open("busy", { locale: "ru" })
    expect([text("month-now"), at("month-run")]).toEqual(["Сейчас закрывает Rauf ƏliyevПосчитано 25 из 31Посмотреть ещё раз", null])
    page.becomes("done")
    await press("month-look-again")
    expect(text("month-state")).toBe("Ноябрь закрыт")
    await act(async () => { root.unmount() })
    root = createRoot(container)
    await open("open", { locale: "ru", answer: { ...scene("open"), mayClose: false } })
    expect([at("month-run"), text("month-read-only")]).toEqual([null, "Месяц закрывает главный бухгалтер."])
  })

  it("u4-D-5.1, u4-D-5.8: the form of the program — the state, the operations in their order, the counts, and the menu of each: what is not carried out can only be carried out", async () => {
    await open("done", { look: "sheet", locale: "ru" })
    expect([text("sheet-state"), at("sheet-operations")!.querySelectorAll("li").length, text("sheet-counts")]).toEqual(["Выполнено", 2, "Выполнено: 2 Необходимо повторить: 0 Выполнено с ошибками: 0 Пропущено: 0 Не выполнено: 0"])
    expect((at("command-close") as HTMLButtonElement).disabled).toBe(true)
    const paper = scene("done").month!.operations[1].document!
    await act(async () => { at("sheet-operation-cost_adjustment")!.querySelector("button")!.click() })
    expect([at("menu-entries")!.getAttribute("href"), text("menu-run"), text("menu-cancel")]).toEqual([`/accounting/entries?document=${paper.id}`, "Выполнить операцию", "Отменить операцию"])
    await press("menu-cancel")
    expect(posts()).toEqual([{ action: "cancel", operation: "cost_adjustment", legalEntityId: "ld", month: "2026-11" }])
    // The documents posted again have nothing to cancel and no entries of their own.
    await act(async () => { at("sheet-operation-repost")!.querySelector("button")!.click() })
    expect([at("menu-entries"), at("menu-cancel"), text("menu-repost")]).toEqual([null, null, "Выполнить операцию"])
    await act(async () => { root.unmount() })
    root = createRoot(container)
    await open("open", { look: "sheet", locale: "ru" })
    await act(async () => { at("sheet-operation-cost_adjustment")!.querySelector("button")!.click() })
    expect(text("menu-cost_adjustment")).toBe("Выполнить операцию")
  })

  it("u4-D-5.6, u4-D-7.16: the form says from which month the recount is needed, and that there are no calculation sheets", async () => {
    await open("repeat", { look: "sheet", locale: "ru" })
    expect(text("sheet-recount")).toBe("Требуется пересчет начиная с периода: Октябрь 2026 г.")
    expect(at("month-calculations")).toBeNull()
    await press("command-calculations")
    expect(text("month-calculations")).toContain("Справок-расчётов у этих операций нет")
  })

  it("the rules alone: a cancelled operation waits again, the heavier state makes the month, and only what waits is closed, the earliest first", () => {
    expect([stateOf(null, false), stateOf("cancelled", true), stateOf("done", true), stateOf("failed", false)]).toEqual(["none", "none", "repeat", "failed"])
    const of = (...states: ("done" | "repeat" | "failed" | "none")[]) => monthStateOf(states.map((state) => ({ state })))
    expect([of("done", "done"), of("failed", "repeat"), of("repeat", "none"), of("done", "failed"), of()]).toEqual(["done", "repeat", "none", "failed", "done"])
    expect(monthsToClose([{ month: "2026-12", state: "none" }, { month: "2026-10", state: "done" }, { month: "2026-11", state: "repeat" }, { month: "2026-09", state: "failed" }], "2026-11")).toEqual(["2026-09", "2026-11"])
    expect(Object.values(reportLists([{ operation: "repost", state: "repeat" }])).map((list) => list.length)).toEqual([0, 0, 0, 1])
    expect(["2026-01", "2026-04", "2026-06", "2026-11"].map((month) => monthCase("az", month, "whom"))).toEqual(["yanvarı", "apreli", "iyunu", "noyabrı"])
  })
})
