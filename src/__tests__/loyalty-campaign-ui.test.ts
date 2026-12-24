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
import type { CampaignState, StaffEntry } from "@/lib/loyalty/campaign/admin"
import { priceReport, type CampaignRival, type PriceLine } from "@/lib/loyalty/campaign/prices"
import { CampaignForm } from "@/components/loyalty/campaign/campaign-form"
import { CampaignPrices } from "@/components/loyalty/campaign/campaign-prices"
import { CampaignReceipts } from "@/components/loyalty/campaign/campaign-receipts"
import { CampaignsPage } from "@/components/loyalty/campaign/campaigns-page"
import { WinView } from "@/components/loyalty/campaign/win-view"
import { TooltipProvider } from "@/components/ui/tooltip"
import az from "../../messages/az.json"

// The page keeps its tab in the address: the stand-in follows `history.pushState`, as Next does.
vi.mock("next/navigation", async () => {
  const { useSyncExternalStore } = await import("react")
  const heard = new Set<() => void>()
  const push = window.history.pushState.bind(window.history)
  window.history.pushState = (...step) => {
    push(...step)
    heard.forEach((tell) => tell())
  }
  const search = () => window.location.search
  return {
    usePathname: () => "/loyalty/campaigns",
    useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
    useSearchParams: () => new URLSearchParams(useSyncExternalStore((tell) => { heard.add(tell); return () => heard.delete(tell) }, search, search)),
  }
})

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
    // The link opens the campaign's own page; the box waiting there is said first.
    expect(at("win-page")?.dataset.step).toBe("land")
    expect(at("win-waits")?.textContent).toContain("Qutunuz sizi gözləyir")
    await click(at("win-waits"))
    expect(at("win-entry-box")).toBeTruthy()
    await click(at("win-open"))
    await act(async () => new Promise((resolve) => setTimeout(resolve, 1_100)))
    await settle()
    expect(asked.find((row) => row.url.endsWith("/draw"))?.body).toEqual({ entryId: "e1" })
    expect(at("win-prize-code")?.textContent).toBe("A7KX-93MD")
    expect(text()).toContain("Qəbzi aldığınız mağazada.")
    expect(text()).toContain("15.03.2027")
    await click(at("win-home"))
    expect(at("win-waits")?.textContent).toContain("Hədiyyəniz: Çanta")
  })

  it("whoever comes back gets the campaign's first page, not the last answer, and goes on from it without a new code", async () => {
    await show(createElement(WinView, { token: "tok" }), () => [200, { success: true, data: { ...OFFER, me: { phone: "", usedToday: 0, entries: [entry({ state: "rejected", reason: "day_out" }), entry({ id: "e0", state: "won", prize: "Termos", code: "A7KX-93MD", handedAt: "2027-01-21T10:00:00Z" })] } } }])
    expect(at("win-page")?.dataset.step).toBe("land")
    expect(text()).toContain("3 məhsul al")
    expect(text()).not.toContain("Qəbz qəbul olunmadı")
    expect(at("win-waits"), "a prize already handed over waits for nobody").toBeNull()
    expect(text()).toContain("Qəbzlərim")
    await click(at("win-take"))
    expect(at("win-page")?.dataset.step).toBe("receipt")
    await click(at("win-home"))
    expect(at("win-page")?.dataset.step).toBe("land")
  })

  it("a refusal says why and what was counted; an ended campaign still lets a winner in", async () => {
    await show(createElement(WinView, { token: "tok" }), () => [200, { success: true, data: { ...OFFER, me: { phone: "", usedToday: 0, entries: [entry({ state: "rejected", reason: "too_few", items: [{ text: "CAY 100Q", quantity: 1, counted: true }, { text: "COREK", quantity: 1, counted: false }] })] } } }])
    await click(container.querySelector(".lw-mine button"))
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

})

/** What a person reads on a step: its button «Davam et: …» leads on, and nothing is asked of the server on the way. */
const next = () => click(at("step-next"))
const press = async (node: HTMLElement | null, key: string) => {
  await act(async () => node!.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true })))
}
const saves = (id = "c9") => (url: string): [number, unknown] => [200, { success: true, data: url.endsWith("/action") ? {} : { id, proposed: false } }]

describe("a new campaign, step by step", () => {
  beforeEach(() => sessionStorage.clear())
  const open = (onSaved = vi.fn(), answers: (url: string) => [number, unknown] = saves()) => show(createElement(CampaignForm, { state: null, onSaved }), answers)
  async function fill() {
    await type(at("campaign-name"), "Al və Qazan")
    await type(at("campaign-starts"), "2027-01-15")
    await click(at("length-14"))
    await next()
    await type(at("product-name"), "Brend çay 100 q")
    await type(at("product-printed"), "CAY BREND 100Q; ÇAY BR. 100")
    await next()
    await type(at("prize-name"), "Çanta")
    await type(at("prize-total"), "500")
    await type(at("prize-chance"), "2,5")
    await type(at("prize-daily"), "20")
  }

  it("does not lead on past a gap, and says it at the field; nothing is asked of the server", async () => {
    await open()
    await next()
    expect(at("step-card-days")).toBeTruthy()
    expect(at("form-problem")?.textContent).toBe("Kampaniyanın adını yazın.")
    await type(at("campaign-name"), "Al və Qazan")
    expect(at("form-problem")).toBeNull()
    await next()
    await next()
    expect(at("form-problem")?.textContent).toBeTruthy()
    await type(at("product-name"), "Brend çay")
    await next()
    await type(at("prize-name"), "Çanta")
    await type(at("prize-total"), "500")
    await next()
    expect(at("step-card-prizes")).toBeTruthy()
    expect(at("form-problem")?.textContent).toContain("1-ci hədiyyənin şansını")
    expect(asked).toEqual([])
  })

  it("the three days move together, and the page says what they mean", async () => {
    await open()
    await type(at("campaign-starts"), "2027-01-15")
    await click(at("length-14"))
    expect((at("campaign-ends") as HTMLInputElement).value).toBe("2027-01-28")
    expect((at("campaign-collect") as HTMLInputElement).value).toBe("2027-02-11")
    expect(at("days-said")?.textContent).toContain("14 gün qəbz qəbul edirik")
    await type(at("campaign-starts"), "2027-02-01")
    expect((at("campaign-ends") as HTMLInputElement).value).toBe("2027-02-14")
    expect((at("campaign-collect") as HTMLInputElement).value).toBe("2027-02-28")
  })

  it("starts it from the last step: one press saves and starts, with chances in hundredths", async () => {
    const saved = vi.fn()
    await open(saved)
    await fill()
    expect(at("chance-sum")?.textContent).toContain("97,5")
    await next()
    await click(at("stores-each"))
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(at("stores-bulk"), "Nur market\n\nAraz\nNur market")
      at("stores-bulk")!.dispatchEvent(new Event("input", { bubbles: true }))
    })
    await click(at("stores-add"))
    await next()
    expect(at("step-card-go")?.textContent).toContain("15.01.2027 – 28.01.2027, 14 gün")
    expect(at("step-card-go")?.textContent).toContain("2 mağaza")
    expect(asked).toEqual([])
    await click(at("campaign-start"))
    expect(asked[0].body).toMatchObject({
      name: "Al və Qazan", startsOn: "2027-01-15", endsOn: "2027-01-28", collectUntil: "2027-02-11", stores: [{ name: "Nur market" }, { name: "Araz" }],
      prizes: [{ name: "Çanta", total: "500", chance: 250, daily: "20" }], products: [{ name: "Brend çay 100 q", printed: ["CAY BREND 100Q", "ÇAY BR. 100"] }],
    })
    expect(asked[1]).toEqual({ url: "/api/v1/loyalty-campaigns/c9/action", body: { action: "start" } })
    expect(saved).toHaveBeenCalledWith("c9", "started")
    expect(sessionStorage.getItem("ld-new-campaign")).toBeNull()
  })

  it("«Qaralama kimi saxla» only saves; a start the server refuses is passed on with its reason", async () => {
    const saved = vi.fn()
    await open(saved, (url) => (url.endsWith("/action") ? [409, { success: false, code: "OVER" }] : [200, { success: true, data: { id: "c9", proposed: false } }]))
    await fill()
    await next()
    await next()
    await click(at("campaign-save"))
    expect(asked).toHaveLength(1)
    expect(saved).toHaveBeenLastCalledWith("c9", "saved")
    await click(at("campaign-start"))
    expect(saved).toHaveBeenLastCalledWith("c9", { failed: "OVER" })
  })

  it("a gap on an earlier step brings the person back to it, not to an error at the end", async () => {
    await open()
    await click(at("step-go"))
    await click(at("campaign-start"))
    expect(at("step-card-days")).toBeTruthy()
    expect(at("form-problem")?.textContent).toBe("Kampaniyanın adını yazın.")
    expect(asked).toEqual([])
  })

  it("a half-made campaign is still there after a look at another page, and can be thrown away", async () => {
    await open()
    await type(at("campaign-name"), "Qış hədiyyələri")
    await act(async () => root.unmount())
    root = createRoot(container)
    await open()
    expect((at("campaign-name") as HTMLInputElement).value).toBe("Qış hədiyyələri")
    await click(at("campaign-restored")?.querySelector("button"))
    expect((at("campaign-name") as HTMLInputElement).value).toBe("")
    expect(sessionStorage.getItem("ld-new-campaign")).toBeNull()
  })

  it("the pictures beside the steps follow what is typed: the phone, the receipt, the boxes", async () => {
    await open()
    await type(at("campaign-name"), "Al və Qazan")
    expect(at("preview-phone")?.textContent).toContain("Al və Qazan")
    await next()
    await type(at("product-name"), "Brend çay 100 q")
    await type(at("product-printed"), "CAY BREND 100Q")
    await press(at("product-printed"), "Enter")
    expect(at("preview-receipt")?.textContent).toContain("CAY BREND 100Q")
    await type(at("try-line"), "CAY BREND 100Q x2")
    expect(at("try-known")?.textContent).toContain("Brend çay 100 q")
    await type(at("try-line"), "QARA BRD")
    expect(at("try-unknown")).toBeTruthy()
    await click(at("try-add"))
    expect(at("try-known")).toBeTruthy()
    await next()
    await type(at("prize-name"), "Çanta")
    await type(at("prize-total"), "100")
    await type(at("prize-chance"), "20")
    expect(container.querySelectorAll("[data-testid='preview-odds'] [data-win]")).toHaveLength(20)
    expect(at("prize-lasts")?.textContent).toContain("500 qəbzə çatır")
    await click(at("prize-even"))
    expect((at("prize-daily") as HTMLInputElement).value).toBe("4")
  })
})

describe("a running campaign is changed from its title", () => {
  const RUNNING: CampaignState = {
    id: "c1", name: "Al və Qazan", status: "active", phase: "open", today: "2027-01-20",
    rules: {
      startsOn: "2027-01-15", endsOn: "2027-02-28", collectUntil: "2027-03-15", minItems: 2, dailyReceipts: 3,
      products: [{ id: "t1", name: "Brend çay", printed: ["CAY BREND"] }],
      prizes: [{ id: "p1", name: "Termos", total: 10, chance: 2_000, daily: 2 }],
    },
    ended: null, stores: [], url: null, qr: null, collectNote: "", pending: null, log: [], mayManage: true, mayHand: true,
    figures: { scans: 0, players: 0, senders: 0, accepted: 0, winners: 0, receipts: { all: 0, approved: 0, rejected: 0, review: 0 }, reasons: [], won: 0, handed: 0, days: [], prizes: [] },
  }
  const openPage = async (over: Partial<CampaignState> = {}) => {
    window.history.replaceState(null, "", "/loyalty/campaigns?id=c1")
    await show(createElement(CampaignsPage), (url) => (url.endsWith("/api/v1/loyalty-campaigns/c1") ? [200, { success: true, data: { ...RUNNING, ...over } }] : [404, {}]))
    // The page asks for the campaign on its own timer.
    await vi.waitFor(async () => {
      await settle()
      expect(text()).toContain("Al və Qazan")
    })
  }

  it("«Redaktə et» opens the steps and brings them to the eye; a product is added there and sent", async () => {
    await openPage()
    expect(at("campaign-form"), "the overview comes first").toBeNull()
    await click(at("campaign-edit"))
    expect(window.location.search).toBe("?id=c1&tab=setup")
    const form = at("campaign-form")
    expect(form?.closest("[hidden]")).toBeNull()
    expect((Element.prototype.scrollIntoView as ReturnType<typeof vi.fn>).mock.contexts.some((node) => (node as Element).contains(form))).toBe(true)

    await click(at("step-products"))
    await click(at("product-add"))
    const names = container.querySelectorAll<HTMLElement>('[data-testid="product-name"]')
    expect(names).toHaveLength(2)
    await type(names[1], "Brend qəhvə")
    await click(at("campaign-save"))
    const sent = asked.filter((call) => call.body).at(-1)?.body as { products: Array<{ id?: string; name: string }> }
    expect(sent.products.map((row) => row.name)).toEqual(["Brend çay", "Brend qəhvə"])
    expect(sent.products[0].id).toBe("t1")
  })

  it("who only reads the module, and a finished campaign, are offered no change", async () => {
    await openPage({ mayManage: false })
    expect(at("campaign-edit")).toBeNull()
    await act(async () => root.unmount())
    root = createRoot(container)
    await openPage({ status: "finished", phase: "over" })
    expect(at("campaign-edit")).toBeNull()
  })

  it("a finished campaign first says the day it stopped, not its planned dates, and offers no QR to print", async () => {
    const url = "https://crm.example/k/win/abc"
    await openPage({ url, qr: "data:image/png;base64,AA" })
    expect(at("campaign-qr")).not.toBeNull()
    expect(at("campaign-ended")).toBeNull()
    await act(async () => root.unmount())
    root = createRoot(container)

    const FINISHED: Partial<CampaignState> = { status: "finished", phase: "over", ended: { on: "2027-01-20", early: true, by: "Leyla" }, url, stores: [{ id: "s1", name: "Bravo", url: null }] }
    await openPage(FINISHED)
    const banner = at("campaign-ended")!
    expect(banner.querySelector("h2")?.textContent).toBe("Kampaniya 20.01.2027 tarixində başa çatıb")
    expect(at("campaign-ended-early")?.textContent).toBe("Leyla vaxtından əvvəl bitirib: planda son gün 28.02.2027 idi.")
    expect(text().split("28.02.2027"), "the planned day stands once, called planned").toHaveLength(2)
    expect(at("campaign-qr")).toBeNull()
    expect(at("campaign-quiet"), "«the campaign is running, hang the QR» is not said").toBeNull()
    expect(at("campaign-ended-prizes")).toBeNull()
    await click(at("campaign-tab-setup"))
    await click(at("step-stores"))
    expect(at("stores-list")?.textContent).toBeDefined()
    expect(container.querySelector('a[href*="/qr"]'), "nor a store's own QR").toBeNull()
    await act(async () => root.unmount())
    root = createRoot(container)

    // Prizes nobody has collected yet: the page's link stays, for the winner to find the code.
    await openPage({ ...FINISHED, figures: { ...RUNNING.figures, won: 3, handed: 1 } })
    expect(at("campaign-ended-prizes")?.textContent).toContain("2 hədiyyə hələ təhvil verilməyib")
    expect(at("campaign-ended-prizes")?.querySelector("a")?.getAttribute("href")).toBe(url)
  })

  it("the list says when a campaign ended in place of its dates", async () => {
    window.history.replaceState(null, "", "/loyalty/campaigns")
    const row = { startsOn: "2026-12-23", endsOn: "2027-01-21", receipts: 3, review: 0, won: 0 }
    await show(createElement(TooltipProvider, null, createElement(CampaignsPage)), () => [200, { success: true, data: { mayManage: true, campaigns: [
      { ...row, id: "c1", name: "Al və Qazan", status: "finished", phase: "over", ended: { on: "2026-12-23", early: true, by: null } },
      { ...row, id: "c2", name: "Yeni il", status: "active", phase: "open", ended: null },
    ] } }])
    await settle()
    const [finished, running] = [...container.querySelectorAll('[data-testid="campaign-row"]')]
    expect(finished.querySelector('[data-testid="campaign-row-ended"]')?.textContent).toBe("23.12.2026 tarixində başa çatıb")
    expect(finished.textContent).not.toContain("2027")
    expect(running.textContent).toContain("23.12.2026 – 21.01.2027")
    expect(running.querySelector('[data-testid="campaign-row-ended"]')).toBeNull()
  })

  const LATER = { ...RUNNING.rules, startsOn: "2027-01-01", products: [...RUNNING.rules.products, { id: "t2", name: "Brend qəhvə", printed: [] }] }
  const WAITING: NonNullable<CampaignState["pending"]> = {
    byName: "Rauf", mine: true, at: "2027-01-20T09:00:00Z", rules: LATER,
    changes: [{ what: "startsOn", from: "2027-01-15", to: "2027-01-01" }, { what: "product_added", name: "Brend qəhvə" }],
  }
  const rows = () => [...container.querySelectorAll('[data-testid="pending-row"]')].map((row) => [...row.children].map((cell) => cell.lastChild?.textContent ?? cell.textContent))

  it("a change just saved is said not to work yet, at the top of every tab, beside the rules in effect", async () => {
    let sent = false
    window.history.replaceState(null, "", "/loyalty/campaigns?id=c1&tab=setup")
    await show(createElement(CampaignsPage), (url) => {
      if (!url.endsWith("/c1")) return [404, {}]
      if (asked.some((call) => call.body)) sent = true
      return [200, { success: true, data: asked.at(-1)?.body ? { id: "c1", proposed: true } : { ...RUNNING, pending: sent ? WAITING : null } }]
    })
    await vi.waitFor(async () => { await settle(); expect(at("step-products")).toBeTruthy() })
    expect(at("campaign-pending")).toBeNull()
    await click(at("step-products"))
    await click(at("product-add"))
    await type(container.querySelectorAll<HTMLElement>('[data-testid="product-name"]')[1], "Brend qəhvə")
    await click(at("campaign-save"))

    const banner = at("campaign-pending")
    expect(banner?.textContent).toContain("Yeni qaydalar hələ işləmir")
    expect(banner?.textContent).toContain("özünüz təsdiqləyə bilməzsiniz")
    expect(rows()).toEqual([["Başlama tarixi", "15.01.2027", "01.01.2027"], ["Məhsul", "—", "Brend qəhvə"]])
    expect((Element.prototype.scrollIntoView as ReturnType<typeof vi.fn>).mock.contexts.some((node) => (node as Element).contains(banner))).toBe(true)
    expect(at("campaign-approve-change"), "nobody approves their own change").toBeNull()
    // The form goes on from what was sent: the product is still there, and so is the new day when the next change is saved.
    expect(container.querySelectorAll('[data-testid="product-name"]')).toHaveLength(2)
    await click(at("product-add"))
    await type(container.querySelectorAll<HTMLElement>('[data-testid="product-name"]')[2], "Brend kakao")
    await click(at("campaign-save"))
    const next = asked.filter((call) => call.body).at(-1)?.body as { startsOn: string; products: Array<{ name: string }> }
    expect(next.startsOn).toBe("2027-01-01")
    expect(next.products.map((row) => row.name)).toEqual(["Brend çay", "Brend qəhvə", "Brend kakao"])
    for (const tab of ["overview", "receipts", "prizes"]) {
      await click(at(`campaign-tab-${tab}`))
      expect(at("campaign-pending"), tab).toBeTruthy()
    }
  })

  it("the second person approves it there; a reader and a finished campaign are offered nothing", async () => {
    await openPage({ pending: { ...WAITING, mine: false } })
    expect(at("campaign-quiet"), "«nothing to do» is not said under a waiting change").toBeNull()
    await click(at("campaign-approve-change"))
    expect(asked.filter((call) => call.body).at(-1)).toMatchObject({ url: "/api/v1/loyalty-campaigns/c1/action", body: { action: "approve_change" } })
    await act(async () => root.unmount())
    root = createRoot(container)
    await openPage({ pending: { ...WAITING, mine: false }, mayManage: false })
    expect(at("campaign-pending")).toBeTruthy()
    expect(at("campaign-approve-change")).toBeNull()
    expect(at("campaign-withdraw-change")).toBeNull()
    await act(async () => root.unmount())
    root = createRoot(container)
    await openPage({ pending: WAITING, status: "finished", phase: "over" })
    expect(at("campaign-pending")).toBeNull()
  })
})

describe("who sells at what price", () => {
  const BRAND = { id: "t1", name: "Brend C vitamini", printed: ["BREND C VIT 1000"] }
  const SECOND = { id: "t2", name: "Brend D3", printed: ["BREND D3"] }
  const RIVAL: CampaignRival = { id: "r1", name: "VITA C 1000MG", printed: ["VITA C 1000MG"], against: "t1" }
  const shelf = (entry: string, store: string, items: Array<[string, string | null]>): PriceLine[] => items.map(([text, price]) => ({ entry, store, address: null, day: "2027-01-20", text, quantity: 1, price }))
  const LINES = [
    ...shelf("e1", "Zəfəran Aptek", [["BREND C VIT 1000", "12.40"], ["VITA C 1000MG", "9.90"]]),
    ...shelf("e2", "Aptek 24", [["BREND C VIT 1000", "11.20"], ["VITA C 1000MG", "11.90"], ["TERMOMETR", "6.00"]]),
  ]
  const answer = (rivals: CampaignRival[], over: Record<string, unknown> = {}, products = [BRAND], lines = LINES) => ({ success: true, data: { ...priceReport(lines, products, rivals, new Set(lines.map((line) => line.entry)).size), cut: false, mayManage: true, ...over } })

  it("says at once where the competitor is cheaper and by how much, store by store", async () => {
    await show(createElement(CampaignPrices, { id: "c1", receipts: 2 }), () => [200, answer([RIVAL])])
    expect(at("prices-shelf")?.querySelector("h2")?.textContent).toBe("«Zəfəran Aptek»: rəqib sizdən 2.50 ₼ ucuzdur")
    expect(text()).toContain("Sizin məhsul 11.20–12.40 ₼ satılır. 2 satış yerindən 1-də rəqib ucuzdur.")
    expect([...container.querySelectorAll('[data-testid="price-gap"]')].map((node) => node.textContent)).toEqual(["rəqib −2.50 ₼", "rəqib +0.70 ₼"])
    // The mark says its figure without colour: the price is written, the product is in the words beside it.
    const marks = [...container.querySelectorAll('[data-testid="price-store"] [role="img"]')].map((node) => node.getAttribute("aria-label"))
    expect(marks).toContain("Brend C vitamini — 12.40 ₼ · 1 qəbz · 20.01.2027")
    expect(marks).toContain("VITA C 1000MG — 9.90 ₼ · 1 qəbz · 20.01.2027")
  })

  it("one press on a line of the basket makes it the competitor, and another takes it off", async () => {
    let rivals: CampaignRival[] = []
    await show(createElement(CampaignPrices, { id: "c1", receipts: 2 }), () => {
      const body = asked.at(-1)?.body as { text?: string; remove?: string } | undefined
      if (body?.text) rivals = [RIVAL]
      if (body?.remove) rivals = []
      return [200, answer(rivals)]
    })
    expect(text()).toContain("Müqayisə üçün aşağıdakı siyahıda rəqibi göstərin.")
    const row = [...container.querySelectorAll('[data-testid="other-row"]')].find((node) => node.textContent?.includes("VITA C 1000MG"))
    await click(row?.querySelector('[data-testid="rival-mark"]'))
    expect(asked.at(-1)).toMatchObject({ url: "/api/v1/loyalty-campaigns/c1/prices", body: { text: "VITA C 1000MG", against: "t1" } })
    expect(at("prices-note")?.textContent).toContain("rəqib kimi qeyd edildi")
    expect(at("prices-shelf")?.textContent).toContain("rəqib −2.50 ₼")
    expect([...container.querySelectorAll('[data-testid="other-row"]')].map((node) => node.textContent).join()).not.toContain("VITA C")
    await click(at("rival-remove"))
    expect(asked.at(-1)?.body).toEqual({ remove: "r1" })
    expect(at("prices-shelf")?.textContent).not.toContain("rəqib −")
  })

  it("with several products it asks which one the competitor is against, or whose other spelling it is", async () => {
    await show(createElement(CampaignPrices, { id: "c1", receipts: 2 }), () => [200, answer([RIVAL], {}, [BRAND, SECOND])])
    await click(at("rival-mark"))
    expect([...container.querySelectorAll('[data-testid="rival-against"]')].map((node) => node.textContent)).toEqual(["Brend C vitamini", "Brend D3"])
    await click(at("rival-same"))
    expect(asked.at(-1)?.body).toEqual({ text: "TERMOMETR", same: "r1" })
    await click(container.querySelectorAll('[data-testid="prices-product"]')[1])
    expect(at("prices-shelf")?.textContent).toContain("Brend D3 üçün hələ qiymət yoxdur")
  })

  it("a reader is offered no mark; receipts of before the prices say why there are none; a campaign without receipts says what will be here", async () => {
    await show(createElement(CampaignPrices, { id: "c1", receipts: 2 }), () => [200, answer([RIVAL], { mayManage: false })])
    expect([at("rival-mark"), at("rival-remove")]).toEqual([null, null])
    await act(async () => root.unmount())
    root = createRoot(container)
    await show(createElement(CampaignPrices, { id: "c1", receipts: 1 }), () => [200, answer([], {}, [BRAND], shelf("e1", "Aptek 24", [["BREND C VIT 1000", null], ["TERMOMETR", null]]))])
    expect(at("prices-none")).not.toBeNull()
    expect(at("prices-shelf")).toBeNull()
    expect(at("prices-others")?.textContent).toContain("TERMOMETR")
    await act(async () => root.unmount())
    root = createRoot(container)
    await show(createElement(CampaignPrices, { id: "c1", receipts: 0 }), () => [200, answer([], {}, [BRAND], [])])
    expect(at("prices-empty")).not.toBeNull()
  })

  it("a refusal is said in words, and nothing on the screen changes", async () => {
    await show(createElement(CampaignPrices, { id: "c1", receipts: 2 }), () => (asked.at(-1)?.body ? [400, { success: false, code: "RIVAL", problem: "ours" }] : [200, answer([])]))
    await click(at("rival-mark"))
    expect(at("prices-note")?.textContent).toBe("Bu sizin öz məhsulunuzdur.")
  })
})
