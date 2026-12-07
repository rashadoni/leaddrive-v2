// @vitest-environment jsdom

/**
 * «Выдать награду» at the till as a cashier uses it (owner 2026-12-06, mockup «Касса» and «Защита карты» — «Давай»).
 * The real component in the real catalogue, the server stood in at `fetch` with the answers its routes give
 * (those routes are proven on a real Postgres in loyalty-till-postgres.test.ts).
 *
 *  1. The list: what the customer can be handed, how many points are missing, what waits from the portal.
 *  2. «Выдать» sends the code to the customer and asks the cashier for it; the right code hands the reward over,
 *     and the page is told the new balance. A wrong code says how many tries are left.
 *  3. No code can reach the customer: the cashier is told to call an administrator and has no button to press;
 *     an administrator has «Выдать без кода» and is told it will be seen.
 *  4. The company turned the code off: one plain question, no code.
 *  5. A waiting claim: an administrator can cancel it and the points go back; a cashier has no such button.
 */
import { act, createElement, type ComponentProps } from "react"
import { createRoot, type Root } from "react-dom/client"
import { NextIntlClientProvider } from "next-intl"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { TillRewards, type TillGuard } from "@/components/loyalty/till-rewards"
import ru from "../../messages/ru.json"

const guard = (over: Partial<TillGuard> = {}): TillGuard => ({
  rewardCode: true,
  phone: "+994 50 ••• •• 67",
  codeAvailable: true,
  admin: false,
  awardsToday: 0,
  awardLimit: 5,
  awardAllowed: true,
  ...over,
})
const KOFE = { id: "rw-kofe", name: "Бесплатный кофе", description: null, pointsCost: 100, affordable: true, missing: 0, soldOut: false }
const DESERT = { id: "rw-desert", name: "Десерт", description: null, pointsCost: 250, affordable: false, missing: 10, soldOut: false }
const CUP = { id: "rw-cup", name: "Кружка", description: null, pointsCost: 50, affordable: true, missing: 0, soldOut: true }
const view = (over: Record<string, unknown> = {}) => ({ success: true, points: 240, rewards: [KOFE, DESERT, CUP], waiting: [], guard: guard(), ...over })

describe("«Выдать награду» at the till", () => {
  let container: HTMLDivElement
  let root: Root
  let fetchMock: ReturnType<typeof vi.fn>
  let points: number[]
  let guards: TillGuard[]

  beforeEach(() => {
    container = document.createElement("div")
    document.body.appendChild(container)
    root = createRoot(container)
    points = []
    guards = []
    ;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  })

  afterEach(async () => {
    await act(async () => root.unmount())
    container.remove()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  const answer = (status: number, body: unknown) => ({ ok: status < 400, status, json: async () => body })
  const settle = () => act(async () => { for (let i = 0; i < 12; i += 1) await Promise.resolve() })
  async function render(routes: (url: string, init?: RequestInit) => unknown) {
    fetchMock = vi.fn(async (url: string, init?: RequestInit) => routes(url, init))
    vi.stubGlobal("fetch", fetchMock)
    const child = createElement(TillRewards, {
      contactId: "ct-1",
      refreshKey: 0,
      onPoints: (next: number) => points.push(next),
      onGuard: (next: TillGuard) => guards.push(next),
    })
    await act(async () => {
      root.render(createElement(NextIntlClientProvider, { locale: "ru", messages: ru, children: child } as ComponentProps<typeof NextIntlClientProvider>))
    })
    await settle()
  }
  const text = () => container.textContent ?? ""
  const buttons = (words: string) => [...container.querySelectorAll("button")].filter((node) => node.textContent?.trim() === words)
  const button = (words: string) => buttons(words)[0]
  const click = async (node: Element | undefined | null) => {
    expect(node, "the button to press").toBeTruthy()
    await act(async () => { (node as HTMLElement).click() })
    await settle()
  }
  const type = async (value: string) => {
    const input = container.querySelector('[data-testid="till-code-step"] input') as HTMLInputElement
    expect(input, "the code field").toBeTruthy()
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value)
      input.dispatchEvent(new Event("input", { bubbles: true }))
    })
    await settle()
  }
  const posted = () => fetchMock.mock.calls
    .filter(([, init]) => (init as RequestInit | undefined)?.method === "POST")
    .map(([url, init]) => [url, JSON.parse(String((init as RequestInit).body))])

  it("lists what the customer can be handed, and says why not", async () => {
    await render(() => answer(200, view()))
    expect(fetchMock.mock.calls[0][0]).toBe("/api/v1/loyalty-accounts/till?contactId=ct-1")
    expect(text()).toContain("Выдать награду")
    expect(text()).toContain("По коду клиента")
    expect(text()).toContain("Бесплатный кофе")
    expect(text()).toContain("100 балл.")
    expect(text()).toContain("не хватает 10 балл.")
    expect(text()).toContain("закончилась")
    const give = buttons("Выдать")
    expect(give.map((node) => (node as HTMLButtonElement).disabled)).toEqual([false, true, true])
    // The page is told what the protection says, for its own «начислить» form.
    expect(guards.at(-1)).toMatchObject({ admin: false, awardAllowed: true })
  })

  it("«Выдать» sends the code to the customer; a wrong code says how many tries are left, the right one hands over", async () => {
    let tries = 0
    await render((url, init) => {
      if (url === "/api/v1/loyalty-accounts/till/code") return answer(200, { success: true, sentTo: "+994 50 ••• •• 67", expiresInSeconds: 300, resendInSeconds: 60 })
      if (url === "/api/v1/loyalty-accounts/till/issue") {
        tries += 1
        const body = JSON.parse(String(init!.body))
        return body.code === "123456"
          ? answer(200, { success: true, reward: { name: "Бесплатный кофе", pointsSpent: 100 }, points: 140, confirmation: "code" })
          : answer(422, { code: "CODE_WRONG", attemptsLeft: 4 })
      }
      return answer(200, view(tries > 1 ? { points: 140 } : {}))
    })
    await click(button("Выдать"))
    expect(posted()).toEqual([["/api/v1/loyalty-accounts/till/code", { contactId: "ct-1", rewardId: "rw-kofe" }]])
    expect(text()).toContain("Код отправлен клиенту в WhatsApp: +994 50 ••• •• 67")
    expect(text()).toContain("код действует 5 минут")
    // Nothing to confirm with until six digits are typed; no second message inside the minute.
    const confirm = button("Подтвердить и выдать · 100 балл.") as HTMLButtonElement
    expect(confirm.disabled).toBe(true)
    expect((button("Ещё раз через 60 с") as HTMLButtonElement).disabled).toBe(true)
    // A cashier has no way round the code.
    expect(button("Клиент не может получить код")).toBeUndefined()
    expect(button("Выдать без кода")).toBeUndefined()

    await type("11 11 11")
    await click(button("Подтвердить и выдать · 100 балл."))
    expect(posted().at(-1)).toEqual(["/api/v1/loyalty-accounts/till/issue", { contactId: "ct-1", rewardId: "rw-kofe", code: "111111" }])
    expect(text()).toContain("Код неверный. Осталось попыток: 4.")
    expect(points).toEqual([])

    await type("123456")
    await click(button("Подтвердить и выдать · 100 балл."))
    expect(text()).toContain("Выдано: «Бесплатный кофе». Списано 100 балл., остаток 140 балл.")
    expect(points).toEqual([140])
    expect(container.querySelector('[data-testid="till-code-step"]')).toBeNull()
  })

  it("a spent code sends the cashier back to ask for a new one", async () => {
    await render((url) => {
      if (url === "/api/v1/loyalty-accounts/till/code") return answer(200, { success: true, sentTo: "+994 50 ••• •• 67", resendInSeconds: 60 })
      if (url === "/api/v1/loyalty-accounts/till/issue") return answer(422, { code: "CODE_LOCKED" })
      return answer(200, view())
    })
    await click(button("Выдать"))
    await type("123456")
    await click(button("Подтвердить и выдать · 100 балл."))
    expect(text()).toContain("Пять неверных попыток. Отправьте новый код.")
    expect(container.querySelector('[data-testid="till-code-step"]')).toBeNull()
    expect((button("Выдать") as HTMLButtonElement).disabled).toBe(false)
  })

  it("no code can reach the customer: the cashier calls an administrator, the administrator hands over and is told it is seen", async () => {
    await render(() => answer(200, view({ guard: guard({ phone: null }) })))
    await click(button("Выдать"))
    expect(text()).toContain("В карточке клиента нет номера WhatsApp — код отправить некуда.")
    expect(text()).toContain("Без кода награду выдаёт только администратор. Позовите администратора.")
    expect(button("Выдать без кода")).toBeUndefined()
    expect(posted()).toEqual([]) // nothing was asked of the server

    await act(async () => root.unmount())
    root = createRoot(container)
    await render((url) => {
      if (url === "/api/v1/loyalty-accounts/till/code") return answer(502, { code: "CODE_NOT_SENT", noWhatsApp: true })
      if (url === "/api/v1/loyalty-accounts/till/issue") return answer(200, { success: true, reward: { name: "Бесплатный кофе", pointsSpent: 100 }, points: 140, confirmation: "admin" })
      return answer(200, view({ guard: guard({ admin: true }) }))
    })
    await click(button("Выдать"))
    expect(text()).toContain("На этом номере нет WhatsApp — код не дошёл.")
    expect(text()).toContain("Как администратор вы можете выдать «Бесплатный кофе» без кода. Это запишется с вашим именем и будет видно на панели.")
    await click(button("Выдать без кода"))
    expect(posted().at(-1)).toEqual(["/api/v1/loyalty-accounts/till/issue", { contactId: "ct-1", rewardId: "rw-kofe", withoutCode: true }])
    expect(text()).toContain("Выдано: «Бесплатный кофе».")
    expect(points).toEqual([140])
  })

  it("the company turned the code off: one plain question, no code", async () => {
    await render((url) => {
      if (url === "/api/v1/loyalty-accounts/till/issue") return answer(200, { success: true, reward: { name: "Бесплатный кофе", pointsSpent: 100 }, points: 140, confirmation: "off" })
      return answer(200, view({ guard: guard({ rewardCode: false }) }))
    })
    expect(text()).not.toContain("По коду клиента")
    await click(button("Выдать"))
    expect(text()).toContain("Выдать «Бесплатный кофе»? Будет списано 100 балл.")
    expect(posted()).toEqual([])
    await click(container.querySelector('[data-testid="till-confirm"] button'))
    expect(posted()).toEqual([["/api/v1/loyalty-accounts/till/issue", { contactId: "ct-1", rewardId: "rw-kofe" }]])
    expect(points).toEqual([140])
  })

  it("a claim from the portal waits here; only an administrator can cancel it and return the points", async () => {
    const waiting = [{ id: "red-1", rewardName: "Бесплатный кофе", pointsSpent: 100 }]
    await render(() => answer(200, view({ rewards: [], waiting })))
    expect(text()).toContain("Клиент заказал в личном кабинете — осталось выдать")
    expect(text()).toContain("100 балл. уже списано")
    expect(button("Отменить и вернуть баллы")).toBeUndefined()

    await act(async () => root.unmount())
    root = createRoot(container)
    let cancelled = false
    await render((url) => {
      if (url === "/api/v1/loyalty-accounts/till/cancel") {
        cancelled = true
        return answer(200, { success: true, points: 340, returned: 100 })
      }
      if (url === "/api/v1/loyalty-accounts/till/code") return answer(200, { success: true, sentTo: "+994 50 ••• •• 67", resendInSeconds: 60 })
      return answer(200, view({ rewards: [], waiting: cancelled ? [] : waiting, guard: guard({ admin: true }) }))
    })
    // Handing a waiting claim over names the claim, not the reward.
    await click(button("Выдать"))
    expect(posted()).toEqual([["/api/v1/loyalty-accounts/till/code", { contactId: "ct-1", redemptionId: "red-1" }]])
    await click(button("Назад"))

    await click(button("Отменить и вернуть баллы"))
    expect(text()).toContain("Отменить заказ «Бесплатный кофе»? Клиенту вернётся 100 балл.")
    await click(container.querySelector('[data-testid="till-cancel"] button'))
    expect(posted().at(-1)).toEqual(["/api/v1/loyalty-accounts/till/cancel", { redemptionId: "red-1" }])
    expect(text()).toContain("«Бесплатный кофе» отменена. Возвращено 100 балл., остаток 340 балл.")
    expect(points).toEqual([340])
    expect(container.querySelector('[data-testid="till-waiting"]')).toBeNull()
  })
})
