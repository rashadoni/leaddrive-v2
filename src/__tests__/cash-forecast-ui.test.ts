// @vitest-environment jsdom
/**
 * «Pul proqnozu» on the real screens with the real Azerbaijani words (owner 2026-12-27, docs/mockups/owner-money — «Давай,
 * строй»): the hardest week by name, a press that changes the columns at once and writes nothing, «Nə olar, əgər…», and
 * Monday's letter. What the server counts is cash-forecast-postgres.test.ts; the rules — lib-cash-forecast.test.ts.
 */
import { act, createElement, type ComponentType } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import az from "../../messages/az.json"
import type { ForecastFacts, ForecastItem } from "@/lib/finance/forecast/weeks"

vi.mock("next-intl", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next-intl")>()
  const translators = new Map<string, unknown>()
  return { ...actual, useLocale: () => "az", useTranslations: (namespace: string) => {
    if (!translators.has(namespace)) translators.set(namespace, actual.createTranslator({ locale: "az", messages: az as never, namespace: namespace as never }))
    return translators.get(namespace)
  } }
})
const session = vi.hoisted(() => ({ value: { data: { user: { id: "u-1", organizationId: "org-1", role: "admin" } }, status: "authenticated" } }))
vi.mock("next-auth/react", () => ({ useSession: () => session.value }))
vi.mock("next/navigation", async () => {
  const { useEffect, useState } = await import("react")
  return { useRouter: () => ({}), usePathname: () => "/finance/forecast", useSearchParams: () => {
    const [query, setQuery] = useState(() => window.location.search)
    useEffect(() => { const read = () => setQuery(window.location.search); window.addEventListener("address", read); return () => window.removeEventListener("address", read) }, [])
    return new URLSearchParams(query)
  } }
})
vi.mock("@/components/help/help-button", () => ({ HelpButton: () => null }))
const said = vi.hoisted(() => [] as string[])
vi.mock("sonner", () => { const say = (text: string) => { said.push(text) }; return { toast: { error: say, success: say, info: say } } })

import { ForecastPage } from "@/components/finance/forecast/forecast-page"
import { LetterPage } from "@/components/finance/forecast/letter-page"

const item = (id: string, on: string, amount: number, over: Partial<ForecastItem> = {}): ForecastItem => ({ id, on, amount, who: `«${id}» MMC`, what: id, source: amount > 0 ? "invoice" : "bill", basis: "document", href: `/x/${id}`, ...over })
const facts = (over: Partial<ForecastFacts> = {}): ForecastFacts => ({
  today: "2026-12-28", currency: "AZN", currencies: ["AZN"], cash: 14650, on: "2026-12-26", unknown: [], reserve: 3000, late: { count: 0, amount: 0 }, undated: { count: 0, amount: 0 },
  debts: [{ id: "xezer", who: "«Xəzər Mebel» MMC", number: "INV-7", amount: 6400, days: 18, href: "/invoices/xezer" }],
  items: [
    item("Günəş", "2026-12-30", 2100), item("Plaza", "2027-01-01", -4057, { source: "monthly", basis: "repeats" }), item("salary:1", "2027-01-05", -8200, { who: null, what: null, source: "salary", basis: "expected", href: null }), item("Yelkən", "2027-01-07", 950, { habit: 8 }),
    item("Texno Anbar", "2027-01-12", -5900), item("Otel", "2027-01-13", 1360, { source: "contract", basis: "repeats" }), item("tax:1", "2027-01-20", -2480, { who: null, what: null, source: "tax", basis: "expected", href: null }), item("Qala", "2027-01-28", 7400),
    item("sales:1", "2027-02-07", 5000, { who: null, what: null, source: "sales", basis: "expected", href: null }),
  ], ...over,
})

let host: HTMLDivElement
let root: Root
let answers: { facts: ForecastFacts | null; letter: unknown }
let asked: [string, string, unknown][]
const settle = async (ms = 0) => { await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)) }); await act(async () => {}) }
const show = async (page: ComponentType, query = "") => { window.history.replaceState(null, "", `/finance/forecast${query}`); await act(async () => { root.render(createElement(page)) }); await settle() }
const at = (id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"]`)
const press = async (id: string) => { const button = at(id); if (!button) throw new Error(`no ${id}`); await act(async () => { button.click() }); await settle() }
const words = (id: string) => at(id)?.textContent?.replace(/\u00a0/g, " ") ?? null
const type = async (id: string, value: string) => { const field = at(id) as HTMLInputElement; await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, value); field.dispatchEvent(new Event("input", { bubbles: true })) }) }

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  session.value.data.user.role = "admin"
  said.length = 0
  asked = []
  answers = { facts: facts(), letter: null }
  const push = window.history.pushState.bind(window.history)
  vi.spyOn(window.history, "pushState").mockImplementation((...args) => { push(...args); window.dispatchEvent(new Event("address")) })
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    asked.push([init?.method ?? "GET", url, init?.body ? JSON.parse(String(init.body)) : undefined])
    const data = url.includes("/letter") ? (init?.method === "POST" ? { sentTo: "kamal@example.az" } : answers.letter) : answers.facts
    return new Response(JSON.stringify(data ? { data } : { error: "x" }), { status: data ? 200 : 500 })
  }))
  host = document.body.appendChild(document.createElement("div"))
  root = createRoot(host)
})
afterEach(async () => { await act(async () => { root.unmount() }); host.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals() })

describe("«Pul proqnozu»", () => {
  it("names the hardest week, opens it, and a counted step changes the columns without asking the server", async () => {
    await show(ForecastPage)
    expect(words("forecast-headline")).toBe("1 577 ₼ çatmayacaq")
    expect(at("forecast-hero")?.dataset.state).toBe("short")
    expect([0, 1, 2, 3, 4].map((week) => at(`week-${week}`)?.dataset.state)).toEqual(["enough", "enough", "low", "short", "enough"])
    expect(at("week-3")?.getAttribute("aria-pressed")).toBe("true")
    expect(words("week-start")).toBe("Əvvəlində903 ₼")
    expect(words("week-end")).toBe("Sonunda−1 577 ₼")
    expect(words("week-card")).toContain("Vergilər")
    expect(words("week-card")).toContain("≈ −2 480 ₼")
    const collect = at("step-collect")!.querySelector("button")!
    await act(async () => { collect.click() })
    expect(words("forecast-headline")).toBe("Pul hər həftə çatır")
    expect(collect.textContent).toBe("Hesablandı")
    await act(async () => { collect.click() })
    await act(async () => { at("step-move")!.querySelector("button")!.click() })
    expect(words("forecast-headline")).not.toContain("çatmayacaq")
    expect(asked.map(([method]) => method)).toEqual(["GET"])
  })

  it("a week is pressed; a customer's habit and a contract are said in words", async () => {
    await show(ForecastPage)
    await press("week-1")
    expect(words("week-card")).toContain("adətən 8 gün gec ödəyir")
    await press("week-2")
    expect([...at("week-card")!.querySelectorAll("a")].map((link) => link.getAttribute("href"))).toEqual(["/x/Texno Anbar", "/x/Otel"])
  })

  it("expected sales are switched off", async () => {
    await show(ForecastPage)
    await press("week-5")
    expect(words("week-in")).toContain("5 000")
    await press("sales-switch")
    expect(words("week-in")).toBe("Gələcək0 ₼")
  })

  it("the reserve is changed at once and saved once the pressing stops; a reader has no buttons", async () => {
    await show(ForecastPage)
    await press("reserve-less"); await press("reserve-less")
    expect(words("reserve")).toBe("1 000 ₼")
    await settle(700)
    expect(asked.filter(([method]) => method === "PUT")).toEqual([["PUT", "/api/finance/forecast", { reserve: 1000 }]])
    session.value.data.user.role = "viewer"
    await act(async () => { root.render(createElement(ForecastPage, { key: "again" })) }); await settle()
    expect([at("reserve-less"), at("reserve-more")]).toEqual([null, null])
  })

  it("without a statement it names no sum and leads to the bank; an old one is said to be old", async () => {
    answers.facts = facts({ cash: null, on: null })
    await show(ForecastPage)
    expect(at("forecast-hero")).toBeNull()
    expect(at("forecast-no-bank")?.querySelector("a")?.getAttribute("href")).toBe("/finance/bank")
    expect(host.textContent).not.toMatch(/₼/)
    answers.facts = facts({ on: "2026-11-26" })
    await act(async () => { root.render(createElement(ForecastPage, { key: "old" })) }); await settle()
    expect(words("forecast-stale")).toContain("26 noyabr")
  })

  it("two currencies: one at a time, chosen by a press", async () => {
    answers.facts = facts({ currencies: ["AZN", "USD"] })
    await show(ForecastPage)
    answers.facts = facts({ currency: "USD", currencies: ["AZN", "USD"] })
    await press("currency-USD")
    expect([window.location.search, asked.at(-1)?.[1]]).toEqual(["?currency=USD", "/api/finance/forecast?currency=USD"])
    expect([words("forecast-cash"), at("currency-USD")?.getAttribute("aria-pressed")]).toEqual(["14 650 $", "true"])
  })

  it("«Nə olar, əgər…» answers in three scenarios once the figures are typed", async () => {
    await show(ForecastPage)
    await press("view-plan")
    expect(window.location.search).toBe("?view=plan")
    expect(words("plan-answer")).toContain("Rəqəmləri yazın")
    await type("plan-once", "12 000"); await type("plan-monthly", "4500"); await type("plan-brings", "7000,00")
    expect(words("plan-headline")).toBe("8 aya özünü ödəyir")
    expect(words("plan-risk")).toContain("Bu addımsız da 1 577 ₼ çatmır.")
    expect(words("case-good")).toContain("+26 400 ₼")
    expect(words("case-bad")).toContain("Özünü ödəmir")
    await type("plan-once", "abc")
    expect(at("field-problem")?.textContent).toBe("Məbləği rəqəmlə yazın")
    // A look at the weeks does not lose what was typed.
    await type("plan-once", "9000"); await press("view-weeks"); await press("view-plan")
    expect((at("plan-once") as HTMLInputElement).value).toBe("9000")
    await act(async () => { host.querySelector<HTMLElement>('[data-choice="loan"]')!.click() })
    await type("plan-once", "20000"); await type("plan-rate", "16"); await type("plan-months", "24"); await type("plan-brings", "1500")
    expect(words("loan-payment")).toContain("979,26 ₼")
    expect(asked).toHaveLength(1)
  })
})

describe("Monday's letter", () => {
  const people = [{ id: "u-1", name: "Kamal", email: "kamal@example.az", role: "admin" }, { id: "u-2", name: "Aynur", email: "aynur@example.az", role: "manager" }]
  const page = (over: Record<string, unknown> = {}) => ({ settings: { enabled: false, enabledAt: null, people: ["u-1"] }, people, recipients: ["u-1"], nextDay: "2027-01-04", preview: "<p>Məktub</p>", ...over })

  it("is off until switched on, goes to whoever is ticked, and never to nobody", async () => {
    answers.letter = page()
    await show(LetterPage)
    expect(words("letter-state")).toBe("Hazırda heç kimə getmir")
    expect(at("letter-preview")?.getAttribute("srcdoc")).toBe("<p>Məktub</p>")
    await press("letter-switch")
    const [first, second] = [...host.querySelectorAll<HTMLInputElement>('[data-testid="letter-person"]')]
    await act(async () => { second.click() }); await settle()
    await act(async () => { first.click() }); await settle()
    expect(asked.filter(([method]) => method === "PUT").map(([, , body]) => body)).toEqual([{ enabled: true }, { people: ["u-1", "u-2"] }])
    expect(said.at(-1)).toContain("Ən azı bir nəfər")
    await press("letter-send")
    expect(said.at(-1)).toBe("Göndərildi: kamal@example.az")
  })

  it("without a statement there is no letter to show or to send", async () => {
    answers.letter = page({ preview: null })
    await show(LetterPage)
    expect([at("letter-preview"), at("letter-send")]).toEqual([null, null])
    expect(at("letter-no-bank")).not.toBeNull()
  })
})
