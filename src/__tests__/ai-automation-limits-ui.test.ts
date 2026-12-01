// @vitest-environment jsdom
import { readFileSync } from "node:fs"
import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { NextIntlClientProvider } from "next-intl"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

/**
 * «Настройки → AI Автоматизация», the budget card. Owner, 2026-12-01, looking at this
 * card: «там нужно не дневной а ежемесячный» — and to «какой из двух», «оба». The card
 * shows this month against the monthly limit, and the cap on replies to one customer
 * is a number for thirty days, sent as one: a number sent in the old per-day field is
 * ignored by the server, and this screen used to say nothing either way.
 */
vi.mock("next-auth/react", () => ({
  useSession: () => ({ data: { user: { id: "u1", organizationId: "org1", role: "admin" } }, status: "authenticated", update: vi.fn() }),
}))
vi.mock("@/components/tour/tour-provider", () => ({ useAutoTour: () => {} }))
vi.mock("@/components/tour/tour-replay-button", () => ({ TourReplayButton: () => null }))
vi.mock("@/components/help/help-button", () => ({ HelpButton: () => null }))
vi.mock("@/components/digest-subscriptions-panel", () => ({ DigestSubscriptionsPanel: () => null }))
vi.mock("next/link", () => ({ default: ({ href, children }: { href: string; children: unknown }) => createElement("a", { href }, children as never) }))

import AiAutomationPage from "@/app/(dashboard)/settings/ai-automation/page"

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
const ru = JSON.parse(readFileSync("messages/ru.json", "utf8"))
const s = ru.aiSettings as Record<string, string>

let budget: { spent: number; limit: number | null; remaining: number | null; resetsAt: string }
let saveStatus = 200
const patches: Record<string, unknown>[] = []
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })
const fetchMock = vi.fn<typeof fetch>(async (input, init) => {
  const url = new URL(String(input), "https://crm.test")
  if (url.pathname === "/api/v1/settings/ai-budget") {
    if (init?.method === "PATCH") {
      patches.push(JSON.parse(String(init.body)))
      return json(saveStatus === 200 ? { data: {} } : { error: "Invalid aiLimits" }, saveStatus)
    }
    return json({ data: { allowed: true, ...budget, limits: { maxRepliesPerContactPerMonth: 900, maxOutputTokens: 1024 } } })
  }
  if (url.pathname === "/api/v1/settings/ai-features") return json({ data: { features: [] } })
  if (url.pathname === "/api/v1/settings/ai-delivery") return json({ data: {} })
  if (url.pathname === "/api/v1/settings/ai-stats") return json({ data: { approvedThisMonth: 0, rejectedThisMonth: 0, pending: 0, minutesSaved: 0, byFeature: {} } })
  return json({ message: "not for this test" }, 403)
})

let container: HTMLDivElement
let root: Root
async function render() {
  const intl = { locale: "ru", timeZone: "Asia/Baku", messages: ru } as Parameters<typeof NextIntlClientProvider>[0]
  await act(async () => root.render(createElement(NextIntlClientProvider, intl, createElement(AiAutomationPage))))
  for (let i = 0; i < 4; i++) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
}
const card = () => container.querySelector('[data-tour-id="ai-budget"]') as HTMLElement
const field = (label: string) => [...card().querySelectorAll("label")].find((l) => l.textContent?.includes(label))!.querySelector("input") as HTMLInputElement
async function type(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!
  await act(async () => { setter.call(input, value); input.dispatchEvent(new Event("input", { bubbles: true })) })
}
async function save() {
  const button = [...card().querySelectorAll("button")].find((b) => b.textContent === s.save)!
  await act(async () => { button.click(); await new Promise((resolve) => setTimeout(resolve, 0)) })
}

beforeEach(() => {
  vi.stubGlobal("fetch", fetchMock)
  patches.length = 0
  saveStatus = 200
  budget = { spent: 41.2, limit: 300, remaining: 258.8, resetsAt: "2027-01-01T00:00:00.000Z" }
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
})
afterEach(() => {
  act(() => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
})

describe("the AI budget card of «AI Автоматизация»", () => {
  it("shows this month against the monthly limit, and the customer cap for thirty days", async () => {
    await render()
    const text = card().textContent!
    expect(text).toContain("AI Бюджет (этот месяц)")
    expect(text).toContain("Месячный лимит: $300.00")
    expect(text).toContain("$41.200 / $300.00")
    expect(text).toContain("Макс. AI-ответов клиенту за 30 дней")
    expect(field(s.limitPerContactMonth).value).toBe("900")
    // Nothing on the card speaks of a day any more.
    expect(text).not.toMatch(/сегодня|[Дд]невн|за сутки|24 часа/)
    // No key printed in place of its text.
    expect(text).not.toMatch(/aiSettings\.|monthlyLimit|limitPerContactMonth/)
  })

  it("says «без лимита» for an organization that set none", async () => {
    budget = { spent: 3, limit: null, remaining: null, resetsAt: "2027-01-01T00:00:00.000Z" }
    await render()
    expect(card().textContent).toContain(`${s.monthlyLimit}: ${s.noMonthlyLimit}`)
  })

  it("saves the customer cap as a number for the month, and says it is saved", async () => {
    await render()
    await type(field(s.limitPerContactMonth), "120")
    await save()
    expect(patches).toEqual([{ aiLimits: { maxRepliesPerContactPerMonth: 120, maxOutputTokens: 1024 } }])
    expect(card().querySelector('[role="status"]')?.textContent).toBe(s.saved)
    expect(card().querySelector('[role="alert"]')).toBeNull()
    // The word goes away as soon as the number is changed again.
    await type(field(s.limitPerContactMonth), "121")
    expect(card().querySelector('[role="status"]')).toBeNull()
  })

  it("says so when the server refuses the number, instead of looking saved", async () => {
    saveStatus = 400
    await render()
    await type(field(s.limitPerContactMonth), "50000")
    await save()
    expect(patches).toHaveLength(1)
    expect(card().querySelector('[role="alert"]')?.textContent).toBe(s.limitsSaveFailed)
    expect(card().querySelector('[role="status"]')).toBeNull()
  })

  it("does not send a field that is not a number at all", async () => {
    await render()
    await type(field(s.limitPerContactMonth), "")
    await save()
    expect(patches).toEqual([])
    expect(card().querySelector('[role="alert"]')?.textContent).toBe(s.limitsSaveFailed)
  })
})
