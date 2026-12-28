// @vitest-environment jsdom
/**
 * «Даты запрета изменения» as its people see them (ERP card 046; the owner's pictures docs/mockups/erp-month-close): the third step of a closed month with its three
 * answers, the form with every date and whoever moved it, the words of a refusal, the line over a report. The answers are the real store's on a made-up company; what
 * the base holds is proved in erp-change-ban-postgres.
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

import SCENES from "./fixtures/erp-change-ban.json"
import { ChangeBanPage, PinnedNote } from "@/components/erp/change-ban"
import { pinnedOf, type LedgerStart } from "@/components/erp/ledger-state"
import { MonthClosePage } from "@/components/erp/month-close"
import type { MonthAnswer } from "@/components/erp/month-close-state"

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
const month = (name: "closed" | "held") => SCENES[name] as unknown as MonthAnswer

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
const pick = async (id: string, value: string) => { await act(async () => { const field = at(id) as HTMLSelectElement; field.value = value; field.dispatchEvent(new Event("change", { bubbles: true })) }) }
const puts = () => calls.filter((one) => one.method === "PUT").map((one) => one.body)
const refuse = (code: string, status: number, more: object = {}) => ({ status, body: { code, ...more } })
const again = async () => { await act(async () => { root.unmount() }); root = createRoot(container) }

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

describe("the third step of closing a month", () => {
  const closing = async (answer: MonthAnswer, more: { locale?: string; look?: "sheet"; put?: (call: Call) => Answer; then?: MonthAnswer } = {}) => {
    let now = answer
    respond = (call) => { if (call.method !== "PUT") return ok(now); const said: Answer = more.put?.(call) ?? ok({ bans: [] }); if (!said.status && more.then) now = more.then; return said }
    if (more.look) window.localStorage.setItem("ld-erp-look", more.look)
    await show(createElement(MonthClosePage), more.locale)
  }

  it("u4-D-6.1: a closed month opens on it: three answers in words, one button with the day, and then who holds the month", async () => {
    await closing(month("closed"), { locale: "ru", then: month("held") })
    expect([at("step-ban")!.getAttribute("aria-current"), text("ban-step").includes("Кто сможет менять то, что до 30 ноября?"), text("ban-set")]).toEqual(["step", true, "Запретить правки до 30 ноября"])
    expect(["nobody", "chief", "books"].map((one) => [at(`ban-${one}`)!.getAttribute("aria-checked"), at(`ban-${one}`)!.querySelector("b")!.textContent])).toEqual([["true", "Никто"], ["false", "Только главный бухгалтер"], ["false", "Только бухгалтерия"]])
    await press("ban-set")
    expect(puts()).toEqual([{ legalEntityId: "ld", section: "", scope: "all", userId: "", reason: "", until: "2026-11-30" }])
    expect([text("ban-title"), at("ban-step"), text("ban-held").includes("Leyla Məmmədova"), hrefOf("ban-dates")]).toEqual(["Правки до 30 ноября запрещены", null, true, "/accounting/settings/ban?organization=ld"])
    expect(text("ban-after")).toContain("Номер e-qaimə вписать можно")
  })

  it("u4-D-6.2: each answer sets its own date: everyone but the chief, or the section of documents alone", async () => {
    for (const [answer, sent] of [["chief", { section: "", scope: "others" }], ["books", { section: "operations", scope: "all" }]] as const) {
      calls = []
      await closing(month("closed"))
      await press(`ban-${answer}`)
      await press("ban-set")
      expect(puts()).toEqual([expect.objectContaining({ ...sent, until: "2026-11-30" })])
      await again()
    }
    const held = month("held")
    await closing({ ...held, month: { ...held.month!, ban: { ...held.month!.ban!, choice: "books" } } }, { locale: "en" })
    calls = []
    await press("ban-everyone")
    expect(puts()).toEqual([expect.objectContaining({ section: "", scope: "all", until: "2026-11-30" })])
  })

  it("u4-D-6.5a: a month that is not closed is named with the reason, and nothing is set", async () => {
    await closing(month("closed"), { locale: "ru", put: () => refuse("MONTH_NOT_DONE", 409, { month: "2026-10", why: "repeat" }) })
    await press("ban-set")
    expect([text("ban-failed"), at("ban-step") !== null]).toEqual(["Октябрь нужно закрыть заново: в него внесли поздний документ.", true])
  })

  it("the steps can be gone through again: the checks, what was counted, the ban; an open month begins with the checks and does not offer the third", async () => {
    await closing(month("closed"))
    await press("step-check")
    expect([at("month-checks") !== null, at("ban-step")]).toEqual([true, null])
    await press("step-close")
    expect([at("month-checks"), at("month-operations") !== null, at("ban-step")]).toEqual([null, true, null])
    await press("step-ban")
    expect(at("ban-step")).not.toBeNull()
    await again()
    const closed = month("closed")
    await closing({ ...closed, month: { ...closed.month!, state: "none", toClose: ["2026-11"] } })
    expect([at("month-checks") !== null, (at("step-ban") as HTMLButtonElement).disabled]).toEqual([true, true])
  })

  it("whoever does not close the months is told who sets the date; the form of the program has a button to the dates", async () => {
    await closing({ ...month("closed"), mayClose: false }, { locale: "ru" })
    expect([text("ban-read-only"), at("ban-set")]).toEqual(["Дату запрета ставит главный бухгалтер.", null])
    await again()
    await closing(month("closed"), { locale: "ru", look: "sheet" })
    expect([text("command-ban"), hrefOf("command-ban")]).toEqual(["Даты запрета изменения", "/accounting/settings/ban?organization=ld"])
  })
})

describe("the form «Даты запрета изменения»", () => {
  const form = async (locale = "ru", more: object = {}, put?: (call: Call) => Answer) => { respond = (call) => (call.method === "PUT" ? (put?.(call) ?? ok({ bans: [] })) : ok({ ...SCENES.dates, ...more })); await show(createElement(ChangeBanPage), locale) }
  const value = (id: string) => (at(id) as HTMLInputElement).value

  it("u4-D-6.2: the general date, the two sections, everyone but the chief and the people, each with its own day; a person is added", async () => {
    await form()
    expect(["all", "operations", "accounting", "others", "storekeeper"].map((one) => value(`ban-until-${one}`))).toEqual(["2026-11-30", "2026-11-10", "", "", "2026-12-20"])
    expect(text("ban-row-storekeeper")).toContain("Nigar HəsənovaLeyla Məmmədova")
    await pick("ban-add", "accountant")
    await type("ban-until-accountant", "2026-12-15")
    await press("ban-save-accountant")
    expect(puts()).toEqual([{ legalEntityId: "ld", section: "", scope: "user", userId: "accountant", reason: "", until: "2026-12-15" }])
  })

  it("u4-D-6.1, u4-D-6.10: moved back, a date asks why before it is kept; whoever moved it is listed with the reason", async () => {
    await form()
    expect([text("ban-moves").includes("Оперативный учёт: 20 ноября → 10 ноября"), text("ban-moves").includes("Noyabrın qaiməsi gec gəldi")]).toEqual([true, true])
    await type("ban-until-all", "2026-10-31")
    expect([at("ban-reason-all") !== null, (at("ban-save-all") as HTMLButtonElement).disabled]).toEqual([true, true])
    await type("ban-reason-all", "Не записан приход")
    await press("ban-save-all")
    expect(puts()).toEqual([expect.objectContaining({ section: "", scope: "all", until: "2026-10-31", reason: "Не записан приход" })])
    await type("ban-until-operations", "2026-11-25")
    expect(at("ban-reason-operations")).toBeNull()
  })

  it("is only shown to whoever does not set the dates, and is drawn in every language", async () => {
    for (const locale of ["az", "en", "ru"]) { await form(locale, { mayWrite: false, moves: [], people: [] }); expect([at("ban-moves"), at("ban-add"), at("ban-until-all")!.tagName]).toEqual([null, null, "B"]); await again() }
    await form("ru", { legalEntityId: null, legalEntities: [], bans: [], moves: [], people: [] })
    expect(at("ban-no-organization")).not.toBeNull()
  })
})

describe("what the ban says elsewhere", () => {
  it("u4-D-1.6: a refused change names the day and who moves it", async () => {
    respond = (call) => (call.method === "POST" ? refuse("PERIOD_CLOSED", 409, { until: "2026-10-31", section: "operations", day: "2026-10-14" }) : ok({ ...month("closed"), month: { ...month("closed").month!, state: "none", toClose: ["2026-11"] } }))
    await show(createElement(MonthClosePage), "ru")
    await press("month-run")
    expect(text("month-failed")).toBe("Правки до 31.10.2026 запрещены. Дату запрета меняет главный бухгалтер.")
  })

  it("u4-D-7.10: a report says up to which day its figures stand; of several organizations — the day all of them are pinned to", async () => {
    const said = async (until: string | null, from: string, to: string) => { await show(createElement(PinnedNote, { until, from, to, today: "2026-12-28" }), "ru"); return text("report-pinned") }
    expect([await said("2026-11-30", "2026-11-01", "2026-11-30"), await said("2026-11-30", "2026-11-01", "2026-12-31"), await said("2026-11-30", "2026-12-01", "2026-12-31"), await said(null, "2026-12-01", "2026-12-31")]).toEqual([
      "Цифры за этот период закреплены и больше не изменятся.", "Цифры до 30 ноября закреплены, более поздние ещё могут измениться.", "Цифры после 30 ноября ещё могут измениться.", ""])
    const start = { organizations: [{ id: "a", name: "A" }, { id: "b", name: "B" }], pinned: { a: "2026-11-30", b: "2026-10-31" } } as unknown as LedgerStart
    expect([pinnedOf(start, "a"), pinnedOf(start, ""), pinnedOf({ ...start, pinned: { a: "2026-11-30", b: null } }, "")]).toEqual(["2026-11-30", "2026-10-31", null])
  })
})
