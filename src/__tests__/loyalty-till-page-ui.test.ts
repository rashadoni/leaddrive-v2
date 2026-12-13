// @vitest-environment jsdom

/**
 * The loyalty till as a cashier uses it (owner 2026-12-07, mockup «Касса делает всё» — «Давай»). The real page in
 * the real catalogue, the server stood in at `fetch` with the answers its routes give (the routes themselves are
 * proven on a real Postgres in loyalty-till-purchase-postgres.test.ts).
 *
 *  1. Before a customer: «Сегодня на кассе». The customer is found; the card says balance, its money, tier.
 *  2. The cashier types the bill only; the summary is the server's quote — promo code, points, «К оплате», «Начислим».
 *  3. Paying with points asks for the customer's code first; the code goes with the purchase.
 *  4. A lost answer: «Провести» again sends the same purchase key — the server answers the same purchase.
 *  5. «Отменить покупку» within 30 minutes; the balance comes back.
 *  6. Phones hidden: the search by number says to use the card. Not the till's staff: no «Провести».
 */
import { act, createElement, type ComponentProps } from "react"
import { createRoot, type Root } from "react-dom/client"
import { NextIntlClientProvider } from "next-intl"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import ru from "../../messages/ru.json"

vi.mock("next-auth/react", () => ({ useSession: () => ({ data: { user: { id: "user-aynur", name: "Aynur" } }, status: "authenticated" }) }))
// The page header's help button needs the app's tooltip provider; it is not what these cases are about.
vi.mock("@/components/help/help-button", () => ({ HelpButton: () => null }))
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: unknown }) => createElement("a", { href, ...rest }, children as never),
}))

import LoyaltyTillPage from "@/app/(dashboard)/loyalty/pos/page"

const MEMBER = {
  accountId: "acc-a",
  contactId: "ct-a7Q4KD2XA",
  name: "Aynur Məmmədova",
  email: null,
  points: 300,
  lifetimePoints: 1250,
  tier: "gold",
  cardTail: "D2XA",
  phone: "+994 50 ••• •• 67",
  tierName: "Gold",
  tierMultiplier: 1.5,
  nextTier: { name: "Platinum", pointsToGo: 750 },
  lastVisitAt: new Date(Date.now() - 3 * 86_400_000).toISOString(),
  pointValue: "0.01",
  currency: "AZN",
}
const GUARD = { rewardCode: true, phone: "+994 50 ••• •• 67", codeAvailable: true, admin: false, awardsToday: 0, awardLimit: 5, awardAllowed: true }

/** What `…/till/quote` answers, by the same rules the server uses (lib-loyalty-till-purchase.test.ts). */
function quoteFor(body: { amount: number; promoCode: string | null; pointsToSpend: number }) {
  const promo = body.promoCode === "KOFE10" ? { status: "ok", code: "KOFE10", discount: Math.round(body.amount * 10) / 100, discountType: "percentage", discountValue: 10, validUntil: null } : null
  const refused = body.promoCode && body.promoCode !== "KOFE10" ? { status: "refused", code: body.promoCode, reason: "not_found", minOrderAmount: null } : null
  const promoDiscount = promo ? promo.discount : 0
  const after = Math.round((body.amount - promoDiscount) * 100)
  const pointsMax = Math.min(MEMBER.points, after)
  const pointsSpent = body.pointsToSpend > 0 && body.pointsToSpend <= pointsMax ? body.pointsToSpend : 0
  const pay = (after - pointsSpent) / 100
  return {
    success: true, currency: "AZN", pointValue: "0.01", balance: MEMBER.points, amount: body.amount,
    promo: promo ?? refused, promoDiscount, pointsMax, pointsSpent, pointsValue: pointsSpent / 100,
    pointsProblem: body.pointsToSpend > pointsMax ? "too_many" : null, pay,
    earn: { points: Math.floor(pay * 1.5), ruleName: "1 балл за 1 ₼", base: Math.floor(pay), multiplier: 1.5, source: "rule" },
    pointsNeedCode: pointsSpent > 0,
  }
}

describe("the loyalty till", () => {
  let container: HTMLDivElement
  let root: Root
  let calls: Array<{ url: string; body: Record<string, unknown> | null }>

  beforeEach(() => {
    container = document.createElement("div")
    document.body.appendChild(container)
    root = createRoot(container)
    calls = []
    ;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  })

  afterEach(async () => {
    await act(async () => root.unmount())
    container.remove()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  const answer = (status: number, body: unknown) => ({ ok: status < 400, status, json: async () => body })
  const wait = (ms: number) => act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)) })
  type Routes = Partial<Record<string, (body: Record<string, unknown> | null, url: string) => unknown>>
  async function render(routes: Routes = {}) {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
        const url = String(input)
        const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null
        calls.push({ url, body })
        const path = url.split("?")[0]
        const custom = routes[path] ?? Object.entries(routes).find(([prefix]) => prefix.endsWith("*") && path.startsWith(prefix.slice(0, -1)))?.[1]
        if (custom) return custom(body, url)
        if (path === "/api/v1/loyalty-earn-rules") return answer(200, { rules: [{ isActive: true }] })
        if (path === "/api/v1/loyalty-accounts/till/operations") {
          return answer(200, {
            me: "user-aynur", admin: false, mayOperate: true,
            operations: [{ kind: "purchase", id: "p-old", at: new Date().toISOString(), contactId: "ct-b", customer: "Leyla Həsənova", cashier: "Aynur", cashierId: "user-aynur", amount: 12.4, paidAmount: 12.4, currency: "AZN", pointsSpent: 0, pointsEarned: 18, cancelledAt: null, cancelUntil: new Date(Date.now() + 600_000).toISOString() }],
          })
        }
        if (path === "/api/v1/loyalty-accounts/resolve") return answer(200, { success: true, member: MEMBER, mayOperate: true })
        if (path === "/api/v1/loyalty-accounts/till") return answer(200, { success: true, points: MEMBER.points, rewards: [], waiting: [], guard: GUARD })
        if (path === "/api/v1/loyalty-accounts/till/quote") return answer(200, quoteFor(body as never))
        throw new Error(`unexpected fetch ${url}`)
      }),
    )
    const child = createElement(LoyaltyTillPage)
    await act(async () => {
      root.render(createElement(NextIntlClientProvider, { locale: "ru", messages: ru, children: child } as ComponentProps<typeof NextIntlClientProvider>))
    })
    await wait(0)
  }
  const text = () => (container.textContent ?? "").replace(/[  ]/g, " ")
  const byId = (id: string) => container.querySelector(`[data-testid="${id}"]`) as HTMLElement | null
  const button = (words: string) => [...container.querySelectorAll("button")].find((node) => node.textContent?.trim() === words) as HTMLButtonElement | undefined
  async function type(selector: string, value: string) {
    const input = container.querySelector(selector) as HTMLInputElement
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!
    await act(async () => {
      setter.call(input, value)
      input.dispatchEvent(new Event("input", { bubbles: true }))
    })
  }
  async function click(node: Element | null | undefined) {
    if (!node) throw new Error("nothing to click")
    await act(async () => (node as HTMLElement).click())
    await wait(0)
  }
  async function findCustomer(query = "050 123 45 67") {
    await type("#till-find", query)
    await act(async () => (container.querySelector('[data-testid="till-find"] form') as HTMLFormElement).requestSubmit())
    await wait(0)
  }
  /** The quote is asked 250 ms after the last keystroke. */
  const quoted = () => wait(320)
  const lastCall = (path: string) => calls.filter((call) => call.url.split("?")[0] === path).at(-1)

  it("shows today's till, finds the customer and draws their card", async () => {
    await render()
    expect(text()).toContain("Сегодня на кассе")
    expect(text()).toContain("Leyla Həsənova")
    expect(text()).toContain("Кассир: Aynur")

    await findCustomer()
    expect(lastCall("/api/v1/loyalty-accounts/resolve")!.body).toEqual({ code: "050 123 45 67" })
    const card = byId("till-member")!.textContent!.replace(/[  ]/g, " ")
    expect(card).toContain("Aynur Məmmədova")
    expect(card).toContain("+994 50 ••• •• 67 · карта •••• D2XA")
    expect(byId("till-balance")!.textContent).toBe("300")
    expect(card).toContain("= 3,00 ₼ при оплате баллами")
    expect(card).toContain("Gold")
    expect(card).toContain("баллы ×1,5")
    expect(card).toContain("До Platinum — 750 балл.")
    // The list of today is the till's front page only.
    expect(text()).not.toContain("Сегодня на кассе")
  })

  // Owner 2026-12-13: «там сканер будет QR». It types like a US keyboard, wherever the focus is, then presses Enter.
  async function scan(code: string, target: Element = document.body) {
    await act(async () => {
      for (const character of code) {
        const physical = /[a-z]/i.test(character) ? `Key${character.toUpperCase()}` : /\d/.test(character) ? `Digit${character}` : character === "." ? "Period" : "Minus"
        // The computer is set to Russian: the letters that arrive are not the card's.
        target.dispatchEvent(new KeyboardEvent("keydown", { key: "ы", code: physical, shiftKey: /[A-Z_]/.test(character), bubbles: true, cancelable: true }))
      }
    })
    let pageGotEnter = true
    await act(async () => {
      pageGotEnter = target.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", code: "Enter", bubbles: true, cancelable: true }))
    })
    await wait(0)
    return pageGotEnter
  }

  it("a QR scanner opens the customer without a click, and the next card opens the next customer", async () => {
    const first = "acc-a00001.1.Ab-dEfGhIjKl_nOpQrStUw"
    const second = "acc-b00002.3.Zb-dEfGhIjKl_nOpQrStUw"
    await render({
      "/api/v1/loyalty-accounts/resolve": (body) =>
        answer(200, { success: true, mayOperate: true, member: body?.code === second ? { ...MEMBER, contactId: "ct-b", name: "Leyla Həsənova" } : MEMBER }),
    })
    // Nothing is focused: the cashier has only picked the scanner up.
    expect(await scan(first)).toBe(false)
    expect(lastCall("/api/v1/loyalty-accounts/resolve")!.body).toEqual({ code: first })
    expect(byId("till-member")!.textContent).toContain("Aynur Məmmədova")

    // The next card is read while the cursor stands in the amount: the bill of the previous customer does not stay.
    await type("#till-amount", "48,50")
    await quoted()
    expect(await scan(second, container.querySelector("#till-amount")!)).toBe(false)
    expect(byId("till-member")!.textContent).toContain("Leyla Həsənova")
    expect((container.querySelector("#till-amount") as HTMLInputElement).value).toBe("")
    expect(calls.filter((call) => call.url === "/api/v1/loyalty-accounts/resolve")).toHaveLength(2)
    expect(calls.some((call) => call.url === "/api/v1/loyalty-accounts/till/purchase")).toBe(false)
  })

  it("says why the camera did not open", async () => {
    vi.stubGlobal("BarcodeDetector", class { detect = async () => [] })
    const refuse = vi.fn(async () => { throw Object.assign(new Error("denied"), { name: "NotAllowedError" }) })
    Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getUserMedia: refuse } })
    try {
      await render()
      await click(button("Сканировать QR"))
      expect(byId("till-find-error")!.textContent).toContain("Браузер не разрешает камеру")
      Object.defineProperty(document, "permissionsPolicy", { configurable: true, value: { allowsFeature: () => false } })
      await click(button("Сканировать QR"))
      expect(byId("till-find-error")!.textContent).toContain("Обновите страницу")
    } finally {
      Reflect.deleteProperty(navigator, "mediaDevices")
      Reflect.deleteProperty(document, "permissionsPolicy")
    }
  })

  it("the cashier types the bill; the summary is the server's: promo code, points with the customer's code, then done", async () => {
    let purchases = 0
    // The card is read again after the purchase and after the cancel: it says what the server holds now.
    let balance = 300
    await render({
      "/api/v1/loyalty-accounts/resolve": () => answer(200, { success: true, member: { ...MEMBER, points: balance }, mayOperate: true }),
      "/api/v1/loyalty-accounts/till/code": () => answer(200, { success: true, sentTo: "+994 50 ••• •• 67", expiresInSeconds: 300, resendInSeconds: 60 }),
      "/api/v1/loyalty-accounts/till/purchase": (body) => {
        purchases += 1
        balance = 141
        return answer(200, {
          success: true, repeated: false, balance: 141, tier: "gold", tierChanged: false,
          purchase: { id: "p-new", contactId: MEMBER.contactId, amount: 48.5, currency: "AZN", promoCode: "KOFE10", promoDiscount: 4.85, pointsSpent: 200, pointsValue: 2, paidAmount: 41.65, pointsEarned: 62, confirmation: (body as { code?: string }).code ? "code" : null, cancelUntil: new Date(Date.now() + 30 * 60_000).toISOString(), cancelledAt: null },
        })
      },
      "/api/v1/loyalty-accounts/till/purchase/*": () => {
        balance = 300
        return answer(200, { success: true, balance: 300, purchase: {} })
      },
    })
    await findCustomer()

    await type("#till-amount", "48,50")
    await quoted()
    expect(lastCall("/api/v1/loyalty-accounts/till/quote")!.body).toEqual({ contactId: MEMBER.contactId, amount: 48.5, promoCode: null, pointsToSpend: 0 })
    expect(byId("till-pay")!.textContent!.replace(/[  ]/g, " ")).toBe("48,50 ₼")

    await type("#till-promo", "kofe10")
    await click(button("Применить"))
    await quoted()
    expect(lastCall("/api/v1/loyalty-accounts/till/quote")!.body).toMatchObject({ promoCode: "KOFE10" })
    expect(byId("till-promo-ok")!.textContent!.replace(/[  ]/g, " ")).toContain("KOFE10 подходит: скидка 10 % — −4,85 ₼.")

    // «Оплатить частью баллов»: the most the customer can pay with is offered, the cashier writes 200.
    await click(byId("till-points")!.querySelector('input[type="checkbox"]'))
    await quoted()
    expect((container.querySelector("#till-points") as HTMLInputElement).value).toBe("300")
    await type("#till-points", "200")
    await quoted()
    const summary = byId("till-summary")!.textContent!.replace(/[  ]/g, " ")
    expect(summary).toContain("Промокод KOFE10−4,85 ₼")
    expect(summary).toContain("Баллами (200)−2,00 ₼")
    expect(byId("till-pay")!.textContent!.replace(/[  ]/g, " ")).toBe("41,65 ₼")
    expect(byId("till-earn")!.textContent).toBe("+62 балл.")

    // «Провести» first sends the customer the code for exactly these 200 points.
    await click(byId("till-commit"))
    expect(lastCall("/api/v1/loyalty-accounts/till/code")!.body).toEqual({ contactId: MEMBER.contactId, pointsPayment: 200 })
    expect(purchases).toBe(0)
    expect(byId("till-points-code")!.textContent).toContain("Списать 200 балл. — код клиента")
    await type('[data-testid="till-points-code"] input', "123456")
    await act(async () => (byId("till-points-code") as HTMLFormElement).requestSubmit())
    await wait(0)
    expect(purchases).toBe(1)
    const sent = lastCall("/api/v1/loyalty-accounts/till/purchase")!.body!
    expect(sent).toMatchObject({ contactId: MEMBER.contactId, amount: 48.5, promoCode: "KOFE10", pointsToSpend: 200, code: "123456" })
    expect(String(sent.requestKey)).toMatch(/^[A-Za-z0-9-]{8,80}$/)

    const done = byId("till-done")!.textContent!.replace(/[  ]/g, " ")
    expect(done).toContain("Покупка проведена")
    expect(done).toContain("Оплачено 41,65 ₼. Списано 200 балл., начислено 62. Баланс — 141.")
    expect(byId("till-balance")!.textContent).toBe("141")
    expect(byId("till-undo")!.textContent).toBe("Отменить покупку · ещё 30 мин")

    // Cancelled: the balance comes back, the form is open again.
    await click(byId("till-undo"))
    expect(calls.some((call) => call.url === "/api/v1/loyalty-accounts/till/purchase/p-new/cancel")).toBe(true)
    expect(text()).toContain("Покупка отменена. Баланс — 300.")
    expect(byId("till-balance")!.textContent).toBe("300")
    expect(byId("till-done")).toBeNull()
  })

  it("a lost answer: «Провести» again sends the same purchase key", async () => {
    let attempt = 0
    await render({
      "/api/v1/loyalty-accounts/till/purchase": () => {
        attempt += 1
        if (attempt === 1) throw new TypeError("Failed to fetch")
        return answer(200, {
          success: true, repeated: true, balance: 318, tier: "gold", tierChanged: false,
          purchase: { id: "p-1", contactId: MEMBER.contactId, amount: 12, currency: "AZN", promoCode: null, promoDiscount: 0, pointsSpent: 0, pointsValue: 0, paidAmount: 12, pointsEarned: 18, confirmation: null, cancelUntil: new Date(Date.now() + 30 * 60_000).toISOString(), cancelledAt: null },
        })
      },
    })
    await findCustomer()
    await type("#till-amount", "12")
    await quoted()
    await click(byId("till-commit"))
    expect(byId("till-error")!.textContent).toBeTruthy()
    await click(byId("till-commit"))
    const keys = calls.filter((call) => call.url === "/api/v1/loyalty-accounts/till/purchase").map((call) => call.body!.requestKey)
    expect(keys).toHaveLength(2)
    expect(keys[0]).toBe(keys[1])
    expect(byId("till-done")!.textContent!.replace(/[  ]/g, " ")).toContain("Начислено 18 балл. Баланс — 318.")

    // The next customer is a new purchase with a new key.
    await click(byId("till-next"))
    expect(byId("till-find")).not.toBeNull()
  })

  it("phones hidden from this person: the search by number says to use the card", async () => {
    await render({ "/api/v1/loyalty-accounts/resolve": () => answer(422, { error: "phone_search_off" }) })
    await findCustomer()
    expect(byId("till-find-error")!.textContent).toContain("найдите клиента по номеру карты или QR")
    expect(byId("till-member")).toBeNull()
  })

  it("someone who only reads loyalty sees the customer but cannot record a purchase", async () => {
    await render({ "/api/v1/loyalty-accounts/resolve": () => answer(200, { success: true, member: MEMBER, mayOperate: false }) })
    await findCustomer("7Q4K D2XA")
    expect(byId("till-member")).not.toBeNull()
    expect(byId("till-read-only")!.textContent).toContain("Проводить покупки на кассе может кассир")
    expect(byId("till-commit")).toBeNull()
    expect(calls.some((call) => call.url.includes("/till/quote"))).toBe(false)
  })
})
