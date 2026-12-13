// @vitest-environment jsdom

/**
 * The loyalty builder as the owner met it on 2026-12-14: an Azerbaijani screen, a ladder stored in Russian, and a
 * launch list that still said «Edilməlidir» after a reward was added on the next tab. The real page in the real
 * catalogue; the server stands at `fetch`.
 */
import { act, createElement, StrictMode, type ComponentProps } from "react"
import { createRoot, type Root } from "react-dom/client"
import { NextIntlClientProvider } from "next-intl"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/loyalty/builder",
  useSearchParams: () => new URLSearchParams(),
}))
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: null, status: "authenticated" }) }))
vi.mock("@/components/info-hint", () => ({ InfoHint: () => null }))
vi.mock("@/components/help/help-button", () => ({ HelpButton: () => null }))
vi.mock("@/components/tour/tour-replay-button", () => ({ TourReplayButton: () => null }))
vi.mock("@/components/tour/tour-provider", () => ({ useAutoTour: () => {}, useTour: () => ({}) }))

import LoyaltyBuilderPage from "@/app/(dashboard)/loyalty/builder/page"
import az from "../../messages/az.json"
import { seedTierTexts } from "@/lib/loyalty/seed-texts"

const LADDER = [["bronze", 0, 1], ["silver", 1000, 1.1], ["gold", 10000, 1.25]] as const
const TIERS = LADDER.map(([code, minLifetimePoints, multiplier]) => ({
  id: `t-${code}`, code, minLifetimePoints, multiplier, isActive: true, benefits: {},
  ...seedTierTexts({ code, name: code, minLifetimePoints }, "ru"),
}))

describe("the loyalty builder, in Azerbaijani", () => {
  let container: HTMLDivElement
  let root: Root
  let rewards: unknown[]
  let patched: Array<{ url: string; body: Record<string, unknown> }>

  beforeEach(async () => {
    rewards = []
    patched = []
    container = document.createElement("div")
    document.body.appendChild(container)
    root = createRoot(container)
    ;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    vi.stubGlobal("fetch", vi.fn(async (input: string, init?: RequestInit) => {
      const url = String(input)
      if (init?.method === "PATCH") {
        patched.push({ url, body: JSON.parse(String(init.body)) })
        return Response.json({ tier: TIERS[0] })
      }
      if (url.startsWith("/api/v1/loyalty-tiers")) return Response.json({ tiers: TIERS, total: TIERS.length })
      if (url.startsWith("/api/v1/loyalty-earn-rules")) {
        return Response.json({ rules: [{ id: "r1", name: "Баллы за каждую покупку", trigger: "purchase", pointsRate: 1, pointsFlat: null, minOrderAmount: null, productCategory: null, priority: 0, applyTierMultiplier: true, isActive: true, validFrom: null, validUntil: null, metadata: {} }], total: 1 })
      }
      if (url.startsWith("/api/v1/promo-codes")) return Response.json({ codes: [], total: 0 })
      if (url.startsWith("/api/v1/loyalty-rewards")) return Response.json({ rewards, total: rewards.length })
      if (url.startsWith("/api/v1/loyalty-settings")) return Response.json({ memberPortalEnabled: false, autoEarnEnabled: false })
      return Response.json({ error: "not in this test" }, { status: 404 })
    }))
    const props = { locale: "az", messages: az, timeZone: "Asia/Baku", onError: () => {}, children: createElement(LoyaltyBuilderPage) }
    await act(async () => root.render(createElement(NextIntlClientProvider, props as unknown as ComponentProps<typeof NextIntlClientProvider>)))
    await settle()
  })
  afterEach(async () => {
    await act(async () => root.unmount())
    container.remove()
    vi.unstubAllGlobals()
  })

  const settle = () => act(async () => { for (let i = 0; i < 5; i++) await new Promise((done) => setTimeout(done, 0)) })
  const open = async (label: string) => {
    const tab = [...container.querySelectorAll<HTMLButtonElement>("button[data-crm-tab]")].find((button) => button.textContent === label)
    expect(tab, label).toBeTruthy()
    await act(async () => tab!.click())
    await settle()
  }
  const t = az.slice2.loyaltyBuilder as unknown as Record<string, string>
  const readiness = () => Number(/(\d+)%/.exec(container.textContent ?? "")?.[1])

  it("a reward added on its tab is counted on the way back to the overview", async () => {
    const before = readiness()
    expect(before).toBeGreaterThan(0)
    await open(t.tabRewards)
    rewards = [{ id: "w1", name: "Pulsuz çatdırılma", description: null, pointsCost: 150, isActive: true, stockLimit: null }]
    await open(t.tabOverview)
    expect(readiness()).toBeGreaterThan(before)
  })

  it("a page that asked twice waits for the newer answer instead of drawing nothing", async () => {
    await act(async () => root.unmount())
    root = createRoot(container)
    // The second read's tiers stay on the road while the first read is already answered.
    const answer = vi.mocked(fetch).getMockImplementation()!
    let reads = 0
    let release = () => {}
    const held = new Promise<void>((done) => { release = done })
    vi.mocked(fetch).mockImplementation(async (input, init) => {
      if (String(input) === "/api/v1/loyalty-tiers" && ++reads === 2) await held
      return answer(input, init)
    })
    const props = { locale: "az", messages: az, timeZone: "Asia/Baku", onError: () => {}, children: createElement(LoyaltyBuilderPage) }
    const page = createElement(NextIntlClientProvider, props as unknown as ComponentProps<typeof NextIntlClientProvider>)
    await act(async () => root.render(createElement(StrictMode, null, page)))
    await settle()
    expect(reads).toBe(2)
    expect(container.textContent).not.toContain("Bürünc")
    release()
    await settle()
    expect(container.textContent).toContain("Bürünc")
  })

  it("no Russian word is left on the overview, the tiers or the rules", async () => {
    expect(container.textContent).toContain("Bürünc")
    expect(container.textContent).not.toMatch(/[А-Яа-я]/)
    await open(t.manageTiers)
    expect(container.textContent).toContain("Gümüş")
    expect(container.textContent).not.toMatch(/[А-Яа-я]|silver|bronze/)
    await open(t.manageEarning)
    expect(container.textContent).toContain("Hər alışa görə xal")
    expect(container.textContent).not.toMatch(/[А-Яа-я]/)
  })

  it("saving a default tier without touching its words does not store this screen's language", async () => {
    await open(t.manageTiers)
    await act(async () => container.querySelector<HTMLButtonElement>(`button[aria-label="${az.slice2.common.edit}"]`)!.click())
    const submit = [...container.querySelectorAll<HTMLButtonElement>("button")].find((button) => /saxla/i.test(button.textContent ?? ""))
    await act(async () => submit!.click())
    await settle()
    expect(patched).toHaveLength(1)
    expect(patched[0].body).not.toHaveProperty("name")
    expect(patched[0].body).not.toHaveProperty("description")
    expect(patched[0].body).toMatchObject({ minLifetimePoints: 0, multiplier: 1 })
  })
})
