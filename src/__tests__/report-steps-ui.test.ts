// @vitest-environment jsdom
// The report builder by steps (owner 2026-12-25, mock-up docs/mockups/report-builder). What a choice means to the server —
// saved-reports-postgres.test.ts; the table form — reports-screens-ui.test.ts.
import { act, createElement, useSyncExternalStore } from "react"
import { createRoot, type Root } from "react-dom/client"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { REPORT_ENTITIES } from "@/lib/reports/fields"
import type { ReportSection } from "@/lib/reports/sections"
import { STEP_PLANS, definitionOfSteps, firstChoice, stepsOf } from "@/lib/reports/steps"

vi.mock("next-intl", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next-intl")>()
  const messages = (await import("../../messages/az.json")).default
  const translators = new Map<string, unknown>()
  return {
    ...actual, useLocale: () => "az",
    useTranslations: (namespace: string) => {
      if (!translators.has(namespace)) translators.set(namespace, actual.createTranslator({ locale: "az", messages: messages as never, namespace: namespace as never, onError: (error) => { throw error } }))
      return translators.get(namespace)
    },
  }
})
// The address as the App Router follows it: a plain entry of the history.
const listeners = new Set<() => void>()
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams(useSyncExternalStore((changed) => { listeners.add(changed); return () => listeners.delete(changed) }, () => window.location.search)) }))
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: { user: { id: "u", email: "Me@example.test" } } }) }))
vi.mock("@/components/help/help-button", () => ({ HelpButton: () => null }))
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const section = (entity: string, over: Partial<ReportSection> = {}): ReportSection => ({ entity, hidden: [], own: [], stages: [], ...over })
const deals = section("deals", {
  own: [{ name: "own:goods", label: "Məhsul", type: "string", values: ["CRM", "Kassa"], yesNo: false, several: true }, { name: "own:area", label: "Sahə, m²", type: "number", values: null, yesNo: false, several: false }],
  stages: [{ label: "Təklif", names: ["PROPOSAL"], won: false }, { label: "Qazanılıb", names: ["WON", "CLOSED_WON"], won: true }],
})
const sections = [deals, section("invoices"), section("calls")]
const saved = (over = {}) => ({
  id: "r1", name: "Aylıq satış", createdAt: "2027-06-01T08:00:00.000Z", scheduleFreq: "weekly", scheduleEmails: ["boss@example.test"], scheduleProblem: null, lastRunAt: null, mailing: "on",
  config: { entity: "deals", columns: ["valueAmount"], filters: [{ id: "f", field: "stageChangedAt", operator: "date_range", value: "this_month" }], groupBy: "assignedTo", sortBy: "valueAmount", sortOrder: "desc", chartType: "bar" }, ...over,
})

let root: Root, host: HTMLElement, calls: Array<{ url: string; method: string; body: Record<string, unknown> | null }>, reports: unknown[], refusal: string | null
const clean = (text: string | null | undefined) => (text ?? "").replace(/\u00a0/g, " ")
const button = (label: string) => [...document.querySelectorAll("button")].find((node) => clean(node.textContent).trim() === label)!
const sentence = () => clean(document.querySelector('[data-testid="report-sentence"]')?.textContent)
const asked = () => calls.filter((call) => call.url.includes("/preview")).at(-1)!.body!
const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 25)) })
const press = async (node: Element) => { expect(node).toBeTruthy(); await act(async () => { (node as HTMLElement).click() }); await settle() }

beforeEach(async () => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  calls = []; reports = [saved()]; refusal = null
  window.history.replaceState(null, "", "/reports/builder")
  const push = History.prototype.pushState
  vi.spyOn(window.history, "pushState").mockImplementation(function (this: History, ...args) { push.apply(window.history, args); for (const changed of listeners) changed() })
  vi.stubGlobal("scrollTo", () => {})
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const body = init?.body ? JSON.parse(String(init.body)) : null
    calls.push({ url, method: init?.method ?? "GET", body })
    if (url.includes("/sections")) return Response.json({ sections })
    if (url.includes("/preview")) {
      if (refusal) return Response.json({ code: refusal, field: "own:goods" }, { status: 400 })
      const measure = body.columns[0] === body.groupBy ? [] : [{ key: body.columns[0], type: "number" }]
      return Response.json({ columns: [{ key: body.groupBy, type: "string" }, { key: "currency", type: "string" }, { key: "_count", type: "number" }, ...measure], total: 5, grouped: true, truncated: false,
        rows: [["Aysel", "AZN", 3, 24600], ["Orxan", "AZN", 1, 400], ["Aysel", "USD", 1, 90]].map(([name, currency, count, sum]) => ({ [body.groupBy]: name, currency, _count: count, ...(measure.length ? { [body.columns[0]]: sum } : {}) })) })
    }
    if (init?.method === "POST") return Response.json({ data: { ...saved(), id: body.id ?? "new", name: body.name, config: body.config, scheduleFreq: body.scheduleFreq ?? null, scheduleEmails: body.scheduleEmails ?? [], mailing: body.scheduleFreq ? "on" : "off" } }, { status: 201 })
    return Response.json({ data: reports })
  }))
  host = document.createElement("div"); document.body.append(host); root = createRoot(host)
})
afterEach(async () => { await act(async () => { root.unmount() }); host.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals() })
async function open() {
  const { default: Page } = await import("@/app/(dashboard)/reports/builder/page")
  await act(async () => { root.render(createElement(QueryClientProvider, { client: new QueryClient() }, createElement(Page))) })
  await settle()
}

describe("what the steps can say", () => {
  it("has a plan for every section of the builder, of fields that exist", () => {
    expect(Object.keys(STEP_PLANS).sort()).toEqual(Object.keys(REPORT_ENTITIES).sort())
    for (const [entity, plan] of Object.entries(STEP_PLANS)) {
      const known = REPORT_ENTITIES[entity].fields
      for (const name of [...plan.by, ...plan.days, ...plan.conditions]) expect(known.some((field) => field.name === name), `${entity} ${name}`).toBe(true)
      for (const day of plan.days) expect(known.find((field) => field.name === day)?.type).toBe("date")
    }
  })
  it("leaves to the table what it has no place for", () => {
    const plain = definitionOfSteps(firstChoice(deals), deals)
    expect(stepsOf(plain, deals)).toEqual(firstChoice(deals))
    expect(stepsOf({ ...plain, columns: ["valueAmount", "own:area"] }, deals)).toBeNull()
    expect(stepsOf({ ...plain, groupBy: "" }, deals)).toBeNull()
    expect(stepsOf({ ...plain, sortOrder: "asc" }, deals)).toBeNull()
    expect(stepsOf({ ...plain, filters: [{ field: "valueAmount", op: "gt", value: "1000" }] }, deals)).toBeNull()
    expect(stepsOf({ ...plain, filters: [{ field: "stage", op: "eq", value: "Danışıqlar" }] }, deals)).toBeNull()
    expect(stepsOf(plain, undefined)).toBeNull()
    // Saved while «won» had one spelling: it is still the won stage.
    expect(stepsOf({ ...plain, filters: [...plain.filters, { field: "stage", op: "eq", value: "WON" }] }, deals)?.conditions).toEqual({ stage: "WON, CLOSED_WON" })
  })
  it("offers no sums to a role the currency is hidden from", () => {
    expect(firstChoice({ ...deals, hidden: ["currency"] }).measure).toBe("_count")
  })
})

describe("the builder by steps", () => {
  it("answers a ready question at once, and each word of the sentence leads to its step", async () => {
    await open()
    expect([...document.querySelectorAll("section h2")].map((node) => node.textContent)).toEqual(["Hazır suallar", "Nədən hesabat quraq?", "Saxlanmış hesabatlar"])
    await press([...document.querySelectorAll("button")].find((node) => node.textContent?.includes("Bu ay kim daha çox satıb?"))!)
    expect(asked()).toMatchObject({ entity: "deals", columns: ["valueAmount"], groupBy: "assignedTo", sortBy: "valueAmount", filters: [{ field: "stageChangedAt", op: "date_range", value: "this_month" }, { field: "stage", op: "in", value: "WON, CLOSED_WON" }] })
    expect(sentence()).toBe("Sövdələşmələr: Məbləğ, bölgü: Məsul şəxs, bu ay, Mərhələ: Qazanılıb")
    expect(clean(document.querySelector('[data-testid="report-total"]')!.textContent)).toBe("25 000 ₼cəmi")
    // The comma is held by its word: outside the button it could begin a line.
    expect([...document.querySelectorAll('[data-testid="report-sentence"] button')].map((node) => node.textContent)).toEqual(["Sövdələşmələr:", "Məbləğ,", "Məsul şəxs,", "bu ay,", "Mərhələ: Qazanılıb"])
    await press(button("USD"))
    expect(clean(document.querySelector('[data-testid="report-total"]')!.textContent)).toBe("90 $cəmi")
    await press(button("Məbləğ,"))
    expect(document.querySelector('[aria-current="step"]')!.textContent).toContain("Nəyi sayaq")
  })

  it("builds one by pressing, with the company's own fields and their conditions", async () => {
    await open()
    await press(document.querySelector('[data-tile="deals"][data-tile]:not([aria-pressed="true"])')!)
    await press(button("Bütün hesabatlar"))
    await press([...document.querySelectorAll('[data-tile="deals"]')].at(-1)!)
    await press(button("Məhsulöz sahəniz"))
    expect(asked()).toMatchObject({ groupBy: "own:goods" })
    // A deal of two goods is in both groups: their sum is not the total.
    expect(document.querySelector('[data-testid="report-total"]')).toBeNull()
    await press(button("Davam et"))
    await press(button("bu il"))
    await press([...document.querySelectorAll('[data-condition="own:goods"] button')].find((node) => node.textContent === "Kassa")!)
    expect(asked().filters).toEqual([{ field: "stageChangedAt", op: "date_range", value: "this_year" }, { field: "own:goods", op: "eq", value: "Kassa" }])
    await press([...document.querySelectorAll('[data-condition="own:goods"] button')][0])
    await press(button("bütün dövr"))
    expect(asked().filters).toEqual([])
    refusal = "TOO_MANY"
    await press(button("bu rüb"))
    expect(clean(document.querySelector('[role="alert"]')!.textContent)).toContain("«Məhsul» öz sahənizdir")
  })

  it("opens a saved report in the steps, mails it to me beside its other reader, and returns", async () => {
    await open()
    expect(clean(document.querySelector('[data-testid="saved-reports"]')!.textContent)).toContain("Hər həftə. E-poçtla göndərilir")
    await press(button("Aç"))
    expect(document.querySelector("h1")!.textContent).toBe("Aylıq satış")
    await press(button("E-poçtuma göndər"))
    await press(button("Hər ay"))
    expect(calls.find((call) => call.method === "POST" && call.url.endsWith("/builder"))!.body).toMatchObject({ id: "r1", name: "Aylıq satış", scheduleFreq: "monthly", scheduleEmails: ["boss@example.test", "me@example.test"] })
    // A new name alone leaves the mailing as it is.
    await press(button("Hesabatı saxla")); await press(button("Saxla"))
    expect(calls.filter((call) => call.method === "POST" && call.url.endsWith("/builder")).at(-1)!.body).not.toHaveProperty("scheduleFreq")
    await press(button("Bütün hesabatlar"))
    expect(window.location.search).toBe("")
    expect(document.querySelector('[data-testid="saved-reports"]')).toBeTruthy()
  })

  it("opens in the table form what the steps cannot say, and a step report with its choices", async () => {
    reports = [saved({ config: { ...saved().config, groupBy: "", columns: ["name", "stage"], sortBy: "" } })]
    await open()
    await press(button("Aç"))
    expect(document.querySelector("select")).toBeTruthy()
    expect(document.querySelector('[data-testid="report-sentence"]')).toBeNull()
    await press(button("Bütün hesabatlar"))
    await press([...document.querySelectorAll('[data-tile="invoices"]')].at(-1)!)
    await press(button("Cədvəl kimi aç"))
    expect(document.querySelector("select")!.value).toBe("invoices")
    await press(button("Bütün hesabatlar"))
    await press(button("Cədvəl qur"))
    expect(document.querySelector("select")!.value).toBe("deals")
  })
})
