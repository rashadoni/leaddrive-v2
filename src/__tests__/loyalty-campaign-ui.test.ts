// @vitest-environment jsdom

/**
 * Receipt campaigns on the screen: the shopper's page and the staff's queue, the real components with the server
 * stood in at `fetch` (the routes themselves are proven in loyalty-campaign-postgres.test.ts).
 */
import { act, createElement, type ReactNode } from "react"
import { createRoot, type Root } from "react-dom/client"
import { NextIntlClientProvider } from "next-intl"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { ShopperEntry, ShopperOffer } from "@/lib/loyalty/campaign/store"
import type { StaffEntry } from "@/lib/loyalty/campaign/admin"
import { CampaignForm } from "@/components/loyalty/campaign/campaign-form"
import { CampaignReceipts } from "@/components/loyalty/campaign/campaign-receipts"
import { WinView } from "@/components/loyalty/campaign/win-view"
import az from "../../messages/az.json"

const OFFER: ShopperOffer = {
  company: "Nümunə Brend", campaign: "Al və Qazan", locale: "az", phase: "open", startsOn: "2027-01-15", endsOn: "2027-02-28", collectUntil: "2027-03-15",
  collectNote: "Qəbzi aldığınız mağazada.", minItems: 3, dailyReceipts: 3, products: ["Brend çay"], prizes: ["Çanta", "Termos"], store: null, channel: "whatsapp", me: null,
}
const entry = (over: Partial<ShopperEntry>): ShopperEntry => ({ id: "e1", at: "2027-01-20T10:00:00Z", state: "box", reason: null, found: 3, items: [], prize: null, code: null, handedAt: null, ...over })

let container: HTMLDivElement
let root: Root
let asked: Array<{ url: string; body: unknown }>
beforeEach(() => {
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
  asked = []
  ;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  Element.prototype.scrollIntoView = vi.fn()
})
afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})
const settle = () => act(async () => { for (let i = 0; i < 20; i += 1) await Promise.resolve() })
async function show(node: ReactNode, answers: (url: string) => [number, unknown]) {
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    asked.push({ url, body: typeof init?.body === "string" ? JSON.parse(init.body) : init?.body })
    const [status, body] = answers(url)
    return { ok: status < 400, status, json: async () => body }
  }))
  await act(async () => root.render(createElement(NextIntlClientProvider, { locale: "az", messages: az as never, timeZone: "Asia/Baku", children: node })))
  await settle()
}
const text = () => container.textContent ?? ""
const at = (id: string) => container.querySelector(`[data-testid="${id}"]`) as HTMLElement | null
const click = async (node: Element | null | undefined) => {
  expect(node, "the button to press").toBeTruthy()
  await act(async () => (node as HTMLElement).click())
  await settle()
}
const type = async (node: HTMLElement | null, value: string) => {
  expect(node, "the field").toBeTruthy()
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(node, value)
    node!.dispatchEvent(new Event("input", { bubbles: true }))
  })
}

describe("the shopper's page", () => {
  it("campaign → number → code → camera, and a wrong code is said in words", async () => {
    let signedIn = false
    let right = false
    await show(createElement(WinView, { token: "tok" }), (url) => {
      if (url.endsWith("/code")) return [200, { success: true, sentTo: "+994 50 ••• 22 33", resendInSeconds: 60 }]
      if (url.endsWith("/confirm")) {
        if (!right) return [400, { success: false, code: "CODE_WRONG", attemptsLeft: 4 }]
        signedIn = true
        return [200, { success: true }]
      }
      return [200, { success: true, data: { ...OFFER, me: signedIn ? { phone: "+994 50 ••• 22 33", usedToday: 0, entries: [] } : null } }]
    })
    expect(text()).toContain("3 məhsul al")
    expect(text()).toContain("Termos")
    await click(at("win-take"))
    await click(at("win-send"))
    expect(text()).toContain("Nömrəni yoxlayın")
    await type(at("win-phone"), "0501112233")
    await click(at("win-send"))
    expect(text()).toContain("+994 50 ••• 22 33")
    await type(at("win-code"), "123456")
    await click(at("win-confirm"))
    expect(container.querySelector("[role=alert]")?.textContent).toContain("Kod düzgün deyil")
    right = true
    await click(at("win-confirm"))
    expect(at("win-page")?.dataset.step).toBe("receipt")
    expect(text()).toContain("Bu gün: 0 / 3 qəbz")
  })

  it("opens the box once the server has drawn, and shows the code and where to collect", async () => {
    let drawn = false
    await show(createElement(WinView, { token: "tok" }), (url) => {
      if (url.endsWith("/draw")) {
        drawn = true
        return [200, { success: true, entry: entry({ state: "won" }) }]
      }
      return [200, { success: true, data: { ...OFFER, me: { phone: "", usedToday: 1, entries: [drawn ? entry({ state: "won", prize: "Çanta", code: "A7KX-93MD" }) : entry({})] } } }]
    })
    expect(at("win-entry-box")).toBeTruthy()
    await click(at("win-open"))
    await act(async () => new Promise((resolve) => setTimeout(resolve, 1_100)))
    await settle()
    expect(asked.find((row) => row.url.endsWith("/draw"))?.body).toEqual({ entryId: "e1" })
    expect(at("win-prize-code")?.textContent).toBe("A7KX-93MD")
    expect(text()).toContain("Qəbzi aldığınız mağazada.")
    expect(text()).toContain("15.03.2027")
  })

  it("a refusal says why and what was counted; an ended campaign still lets a winner in", async () => {
    await show(createElement(WinView, { token: "tok" }), () => [200, { success: true, data: { ...OFFER, me: { phone: "", usedToday: 0, entries: [entry({ state: "rejected", reason: "too_few", items: [{ text: "CAY 100Q", quantity: 1, counted: true }, { text: "COREK", quantity: 1, counted: false }] })] } } }])
    expect(text()).toContain("Qəbzdə kampaniya məhsulu çatmır.")
    expect(text()).toMatch(/CAY 100Q × 1sayılır.*COREK × 1sayılmır/)
    await act(async () => root.unmount())
    root = createRoot(container)
    await show(createElement(WinView, { token: "old" }), () => [200, { success: true, data: { ...OFFER, phase: "over", channel: null } }])
    expect(at("win-take")).toBeNull()
    expect(text()).toContain("Nömrəmlə daxil ol")
  })

  it("a link of no campaign says so", async () => {
    await show(createElement(WinView, { token: "bad" }), () => [404, { success: false, code: "GONE" }])
    expect(text()).toContain("Bu link işləmir")
  })
})

const RECEIPT: StaffEntry = {
  id: "e1", at: "2027-01-20T10:00:00Z", phone: "+994 50 ••• 22 33", store: "Nur market", status: "review", reason: "product_unsure", hasPhoto: true,
  read: { day: "2027-01-19", time: "18:42", number: "1184", fiscalId: "4xWnBxTrMQ8f", total: "14.85", store: "NUR MARKET", items: [{ text: "QARA CAY BRD", quantity: 3, product: null, doubtful: true }] },
  checks: { readable: "ok", day: "ok", items: "unsure", unused: "ok", found: 0, doubtful: 3 }, reviewedBy: null, reviewedAt: null, result: null, prize: null, code: null, handedAt: null, handedBy: null,
}

describe("the staff", () => {
  it("sees the photo beside what was read, and rejects with a reason the shopper will see", async () => {
    const changed = vi.fn()
    await show(createElement(CampaignReceipts, { id: "c1", mayManage: true, waiting: 1, onChanged: changed }), (url) =>
      url.endsWith("/entries/e1") ? [200, { success: true, data: { entry: { ...RECEIPT, status: "rejected", reason: "fake", reviewedBy: "Aysel" }, told: false } }] : [200, { success: true, data: { entries: [RECEIPT], more: false } }])
    await click(at("receipt-row"))
    expect(container.querySelector("img")?.getAttribute("src")).toBe("/api/v1/loyalty-campaigns/c1/entries/e1/photo")
    expect(text()).toContain("QARA CAY BRD × 3dəqiq deyil")
    await click(at("receipt-reject"))
    await click(at("reject-fake"))
    expect(asked.at(-1)?.body).toEqual({ approve: false, reason: "fake" })
    expect(at("receipt-note")?.textContent).toContain("Qəbz rədd edildi.")
    expect(changed).toHaveBeenCalled()
  })

  it("a receipt just decided stays with its answer when the queue is asked for again", async () => {
    let queue = [RECEIPT, { ...RECEIPT, id: "e2", phone: "+994 55 ••• 44 55" }]
    const screen = (waiting: number) => createElement(CampaignReceipts, { id: "c1", mayManage: true, waiting, onChanged: vi.fn() })
    const answers = (url: string): [number, unknown] => {
      if (!url.endsWith("/entries/e1")) return [200, { success: true, data: { entries: queue, more: false } }]
      queue = queue.slice(1)
      return [200, { success: true, data: { entry: { ...RECEIPT, status: "approved", reason: null, reviewedBy: "Aysel" }, told: false } }]
    }
    await show(screen(2), answers)
    await click(at("receipt-row"))
    await click(at("receipt-approve"))
    await show(screen(1), answers)
    expect(container.querySelectorAll("[data-testid='receipt-row']")).toHaveLength(2)
    expect(at("receipt-note")?.textContent).toContain("Qəbz təsdiqləndi")
    await click(at("receipts-review"))
    expect(container.querySelectorAll("[data-testid='receipt-row']")).toHaveLength(1)
  })

  it("a late answer of the list left behind does not land under the new filter", async () => {
    await show(createElement(CampaignReceipts, { id: "c1", mayManage: true, waiting: 1, onChanged: vi.fn() }), () => [200, { success: true, data: { entries: [], more: false } }])
    const answer = (entries: unknown[]) => ({ ok: true, status: 200, json: async () => ({ success: true, data: { entries, more: false } }) }) as unknown as Response
    let late: (value: Response) => void = () => {}
    vi.stubGlobal("fetch", vi.fn((url: string) => (String(url).includes("filter=review") ? new Promise<Response>((resolve) => { late = resolve }) : Promise.resolve(answer([{ ...RECEIPT, id: "no", status: "rejected", reason: "day_out" }])))))
    await click(at("receipts-review"))
    await click(at("receipts-rejected"))
    expect(at("receipt-row")?.textContent).toContain("Rədd edilib")
    await act(async () => { late(answer([RECEIPT])) })
    expect(container.querySelectorAll("[data-testid='receipt-row']")).toHaveLength(1)
    expect(at("receipt-row")?.textContent).toContain("Rədd edilib")
  })

  it("who only reads the module is offered no decision", async () => {
    await show(createElement(CampaignReceipts, { id: "c1", mayManage: false, waiting: 1, onChanged: vi.fn() }), () => [200, { success: true, data: { entries: [RECEIPT], more: false } }])
    await click(at("receipt-row"))
    expect(at("receipt-approve")).toBeNull()
  })

  it("the form names what is missing before it asks the server, and sends a chance in hundredths", async () => {
    const saved = vi.fn()
    await show(createElement(CampaignForm, { state: null, onSaved: saved }), () => [200, { success: true, data: { id: "c9", proposed: false } }])
    await click(at("campaign-save"))
    expect(at("form-problem")?.textContent).toBe("Kampaniyanın adını yazın.")
    await type(at("campaign-name"), "Al və Qazan")
    await type(at("campaign-starts"), "2027-01-15")
    await type(at("campaign-ends"), "2027-02-28")
    await type(at("campaign-collect"), "2027-03-15")
    await type(at("product-name"), "Brend çay 100 q")
    await type(at("product-printed"), "CAY BREND 100Q; ÇAY BR. 100")
    await type(at("prize-name"), "Çanta")
    await type(at("prize-total"), "500")
    await click(at("campaign-save"))
    expect(at("form-problem")?.textContent).toContain("1-ci hədiyyənin şansını")
    expect(asked).toEqual([])
    await type(at("prize-chance"), "2,5")
    await type(at("prize-daily"), "20")
    expect(at("chance-sum")?.textContent).toContain("Hər 1000 qəbzə orta hesabla 25 hədiyyə")
    await click(at("campaign-save"))
    expect(asked[0].body).toMatchObject({ prizes: [{ name: "Çanta", total: "500", chance: 250, daily: "20" }], products: [{ name: "Brend çay 100 q", printed: ["CAY BREND 100Q", " ÇAY BR. 100"] }] })
    expect(saved).toHaveBeenCalledWith("c9")
  })
})
