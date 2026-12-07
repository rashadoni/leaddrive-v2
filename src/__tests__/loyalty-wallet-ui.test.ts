// @vitest-environment jsdom

/**
 * The wallet buttons on the member's card (owner 2026-12-07, «Сразу оба»; mockup: the button by the phone): an iPhone
 * sees Apple's, an Android phone Google's, a computer both; a wallet the platform has no keys for is not offered; a
 * sample card offers none. The real card page, the server stood in at `fetch` with the card's own shape.
 */
import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { MemberCardView } from "@/components/loyalty/member-card-view"
import type { MemberCardView as CardData } from "@/lib/loyalty/member-card-types"

const CARD: CardData = {
  state: "ok", sample: false, company: "Kofe Bağı", locale: "ru",
  member: { name: "Aynur Məmmədova", number: "•••• D2XA" }, points: 170, tier: null, next: null,
  rewards: [], history: [], qr: null, notices: "none", wallets: { apple: true, google: true },
}

const UA = {
  iphone: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148",
  android: "Mozilla/5.0 (Linux; Android 14; SM-S918B) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36",
  desktop: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36",
}

describe("the wallet buttons on the member's card", () => {
  let container: HTMLDivElement
  let root: Root
  let fetchMock: ReturnType<typeof vi.fn>
  let assigned: string[]

  beforeEach(() => {
    container = document.createElement("div")
    document.body.appendChild(container)
    root = createRoot(container)
    ;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    assigned = []
  })

  afterEach(async () => {
    await act(async () => root.unmount())
    container.remove()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  const settle = () => act(async () => { for (let i = 0; i < 12; i += 1) await Promise.resolve() })
  const byTest = (id: string) => container.querySelector(`[data-testid="${id}"]`) as HTMLElement | null

  async function render(userAgent: string, card: CardData = CARD, googleAnswer: () => unknown = () => ({ ok: true, status: 200, json: async () => ({ success: true, data: { url: "https://pay.google.com/gp/v/save/eyJ.eyJ.sig" } }) })) {
    vi.spyOn(window.navigator, "userAgent", "get").mockReturnValue(userAgent)
    fetchMock = vi.fn(async (url: string) =>
      url.endsWith("/wallet/google") ? googleAnswer() : { ok: true, status: 200, json: async () => ({ success: true, data: card }) },
    )
    vi.stubGlobal("fetch", fetchMock)
    await act(async () => { root.render(createElement(MemberCardView, { token: "acc.1.mac", go: (url: string) => { assigned.push(url) } })) })
    await settle()
  }

  it("an iPhone sees only Apple's, and the button is the pass itself", async () => {
    await render(UA.iphone)
    expect(byTest("loyalty-card-wallet-apple")?.textContent).toBe("Добавить в Apple Wallet")
    expect(byTest("loyalty-card-wallet-apple")?.getAttribute("href")).toBe("/api/v1/public/loyalty-card/acc.1.mac/wallet/apple")
    expect(byTest("loyalty-card-wallet-google")).toBeNull()
    expect(byTest("loyalty-card-wallets")?.textContent).toContain("баланс обновится сам")
  })

  it("an Android phone sees only Google's, and the button goes to Google's save page", async () => {
    await render(UA.android)
    expect(byTest("loyalty-card-wallet-apple")).toBeNull()
    await act(async () => { byTest("loyalty-card-wallet-google")!.click() })
    await settle()
    expect(fetchMock.mock.calls.some(([url]) => url === "/api/v1/public/loyalty-card/acc.1.mac/wallet/google")).toBe(true)
    expect(assigned).toEqual(["https://pay.google.com/gp/v/save/eyJ.eyJ.sig"])
  })

  it("Google failed: the page says so and goes nowhere — nor anywhere but Google", async () => {
    await render(UA.android, CARD, () => ({ ok: false, status: 502, json: async () => ({ success: false, code: "FAILED" }) }))
    await act(async () => { byTest("loyalty-card-wallet-google")!.click() })
    await settle()
    expect(byTest("loyalty-card-wallet-failed")?.textContent).toBe("Не получилось. Попробуйте чуть позже.")
    expect(assigned).toEqual([])

    await act(async () => root.unmount())
    root = createRoot(container)
    await render(UA.android, CARD, () => ({ ok: true, status: 200, json: async () => ({ success: true, data: { url: "https://evil.example/save" } }) }))
    await act(async () => { byTest("loyalty-card-wallet-google")!.click() })
    await settle()
    expect(assigned).toEqual([])
  })

  it("a computer sees both; a wallet without the platform's keys and a sample card offer none", async () => {
    await render(UA.desktop)
    expect(byTest("loyalty-card-wallet-apple")).toBeTruthy()
    expect(byTest("loyalty-card-wallet-google")).toBeTruthy()

    await act(async () => root.unmount())
    root = createRoot(container)
    await render(UA.iphone, { ...CARD, wallets: { apple: false, google: true } })
    expect(byTest("loyalty-card-wallets")).toBeNull()

    await act(async () => root.unmount())
    root = createRoot(container)
    await render(UA.desktop, { ...CARD, sample: true })
    expect(byTest("loyalty-card-wallets")).toBeNull()
  })
})
