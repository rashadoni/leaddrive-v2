// @vitest-environment jsdom
import { readFileSync } from "node:fs"
import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { NextIntlClientProvider } from "next-intl"
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { AiSpendView } from "@/components/settings/ai-spend-view"
import { TooltipProvider } from "@/components/ui/tooltip"

/**
 * «Настройки → ИИ и расходы», the monthly limit card. Owner, 2026-11-11: «зачем
 * ты ставишь лимит? лимит в балансе сколько загрузил… если клиент захочет, то
 * пусть ставит лимит». No limit unless the organization's admin sets one, here.
 * A sum for the month since 2026-12-01 («там нужно не дневной а ежемесячный»).
 */
;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
const ru = JSON.parse(readFileSync("messages/ru.json", "utf8"))
const s = ru.aiSpend as Record<string, string>

/**
 * The month turns over at UTC midnight on the 1st: 04:00 on the viewer's clock in Baku.
 * The card formats it on the browser's own clock, so the test names the clock itself
 * instead of reading the machine's (the dev box is on CET, CI on UTC).
 */
const RESETS_AT = "2027-01-01T00:00:00.000Z"
const MACHINE_TZ = process.env.TZ
process.env.TZ = "Asia/Baku"
let budget: { spent: number; limit: number | null; remaining: number | null; resetsAt: string }
const patches: unknown[] = []
const bodies: Record<string, unknown>[] = []
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })
const fetchMock = vi.fn<typeof fetch>(async (input, init) => {
  const url = new URL(String(input), "https://crm.test")
  if (url.pathname === "/api/v1/admin/tenants/client-1/ai-spend" && init?.method !== "PATCH") {
    return json({ data: { granularity: "week", range: "90d", timeZone: "Asia/Baku", start: "2026-08-13T00:00:00.000Z",
      firstDay: "2026-08-13", lastDay: "2026-11-11", periods: [], rows: [], totals: { calls: 0, costUsd: 0 },
      firstCallAt: null, budget } })
  }
  if (url.pathname === "/api/v1/settings/ai-keys") return json({ data: { platformAllowed: true, keys: [], providers: [] } })
  if (url.pathname === "/api/v1/admin/tenants/client-1/ai-spend" && init?.method === "PATCH") {
    const body = JSON.parse(String(init.body)) as Record<string, unknown>
    bodies.push(body)
    const limit = body.monthlyLimit as number | null
    patches.push(limit)
    budget = { spent: budget.spent, limit, remaining: limit === null ? null : Math.max(0, limit - budget.spent), resetsAt: RESETS_AT }
    return json({ data: { allowed: true, ...budget } })
  }
  return json({ error: "unexpected" }, 404)
})

let container: HTMLDivElement
let root: Root
async function render() {
  // The dashboard layout mounts the one TooltipProvider; the page's help button needs it.
  const intl = { locale: "ru", timeZone: "Asia/Baku", messages: ru } as Parameters<typeof NextIntlClientProvider>[0]
  await act(async () => root.render(createElement(NextIntlClientProvider, intl,
    createElement(TooltipProvider, null, createElement(AiSpendView, { api: "/api/v1/admin/tenants/client-1/ai-spend" })))))
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
}
const card = () => [...container.querySelectorAll("section")].find((section) => section.textContent?.includes(s.limitTitle))!
const button = (label: string) => [...card().querySelectorAll("button")].find((b) => b.textContent === label)
async function type(value: string) {
  const input = card().querySelector("input")!
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!
  await act(async () => { setter.call(input, value); input.dispatchEvent(new Event("input", { bubbles: true })) })
}
async function click(label: string) {
  await act(async () => { button(label)!.click(); await new Promise((resolve) => setTimeout(resolve, 0)) })
}

beforeEach(() => {
  vi.stubGlobal("fetch", fetchMock)
  vi.stubGlobal("ResizeObserver", undefined)
  patches.length = 0
  bodies.length = 0
  budget = { spent: 3.4, limit: null, remaining: null, resetsAt: RESETS_AT }
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
})
afterEach(() => {
  act(() => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
})
afterAll(() => {
  if (MACHINE_TZ === undefined) delete process.env.TZ
  else process.env.TZ = MACHINE_TZ
})

describe("the monthly AI limit card", () => {
  it("says there is no limit, and lets the admin set one and take it away", async () => {
    await render()
    expect(card().textContent).toContain(s.limitNoneTitle)
    expect(card().textContent).toContain(s.limitNone)
    expect(card().textContent).not.toContain(s.limitWhenTitle)
    expect(button(s.limitClear)).toBeUndefined()
    // The «этот месяц» tile says it too, instead of «из $300,00».
    expect(container.textContent).toContain(s.kpiMonth)
    expect(container.textContent).toContain(s.kpiMonthNoLimit)
    // The card speaks of the month, never of the day.
    expect(card().textContent).toContain(s.limitPerMonth)
    expect(card().textContent).toContain("Лимит в месяц, $")
    expect(card().textContent).not.toMatch(/в день|за сутки|[Дд]невн/)

    // Nothing to save until a sum is typed; a sum outside the range is not sent.
    expect(button(s.limitSave)!.disabled).toBe(true)
    await type("0,5")
    expect(button(s.limitSave)!.disabled).toBe(true)
    await type("300001")
    expect(button(s.limitSave)!.disabled).toBe(true)
    await type("312,5")
    await click(s.limitSave)
    expect(patches).toEqual([312.5])
    // The number is sent as a monthly one — never in the field a per-day screen used to send.
    expect(bodies[0]).toEqual({ monthlyLimit: 312.5 })
    expect(card().textContent).toContain(s.limitWhenTitle)
    expect(card().textContent).not.toContain(s.limitNoneTitle)
    expect(card().textContent).toContain("312,50")
    // When the month turns over, on the viewer's own calendar and clock.
    expect(card().textContent).toContain("1 января")
    expect(card().textContent).toContain("04:00")

    await click(s.limitClear)
    expect(patches).toEqual([312.5, null])
    expect(card().textContent).toContain(s.limitNoneTitle)
    expect(button(s.limitClear)).toBeUndefined()
  })

  it("shows a limit the organization set, and says when it is used up", async () => {
    budget = { spent: 120, limit: 120, remaining: 0, resetsAt: RESETS_AT }
    await render()
    expect(card().textContent).toContain(s.limitOverTitle)
    expect(card().textContent).toContain("Лимит на этот месяц исчерпан")
    expect((card().querySelector("input") as HTMLInputElement).value).toBe("120")
  })
})
