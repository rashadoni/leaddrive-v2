// @vitest-environment jsdom

import { act, createElement, type ComponentProps } from "react"
import { createRoot, type Root } from "react-dom/client"
import { NextIntlClientProvider } from "next-intl"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }))
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: null, status: "unauthenticated" }) }))

import { LeadScoreTool } from "@/components/leads/lead-ai-tools"
import az from "../../messages/az.json"

/**
 * «Da Vinci ilə yenidən hesabla» on a lead's card. On production (2026-12-24) Da Vinci's answer was not read, the rules
 * counted the score, and the card passed it for his. It says whose score it is.
 */
let container: HTMLDivElement
let root: Root
let answer: { status: number; body: unknown }
const scored = vi.fn()

const press = async () => {
  await act(async () => { Array.from(document.querySelectorAll("button")).find((b) => b.textContent === az.leads.modalRecalculate)!.click() })
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
}
const alert = () => document.querySelector('[role="alert"]')?.textContent ?? null

beforeEach(async () => {
  ;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  scored.mockClear()
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(answer.body), { status: answer.status, headers: { "content-type": "application/json" } })))
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
  const lead = { id: "lead-1", score: 55, scoreDetails: null, lastScoredAt: "2026-12-24T10:00:00Z" } as unknown as ComponentProps<typeof LeadScoreTool>["lead"]
  await act(async () => {
    root.render(createElement(
      NextIntlClientProvider,
      { locale: "az", messages: az as never, timeZone: "Asia/Baku" } as ComponentProps<typeof NextIntlClientProvider>,
      createElement(LeadScoreTool, { lead, onScored: scored }),
    ))
  })
})

afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
})

describe("recalculating a lead's score", () => {
  it("says nothing more when Da Vinci scored it", async () => {
    answer = { status: 200, body: { success: true, data: { scored: 1, aiPowered: true } } }
    await press()
    expect(scored).toHaveBeenCalledTimes(1)
    expect(alert()).toBeNull()
  })

  it("says the rules counted it when Da Vinci did not answer, and forgets that once he does", async () => {
    answer = { status: 200, body: { success: true, data: { scored: 1, aiPowered: false } } }
    await press()
    expect(alert()).toBe(az.leads.modalRecalculateSilent)
    answer = { status: 200, body: { success: true, data: { scored: 1, aiPowered: true } } }
    await press()
    expect(alert()).toBeNull()
  })

  it("does not stay silent when the request itself is refused", async () => {
    answer = { status: 500, body: { error: "x" } }
    await press()
    expect(alert()).toBe(az.leads.modalRecalculateSilent)
  })
})
