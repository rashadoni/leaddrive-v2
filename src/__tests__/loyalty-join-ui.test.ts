// @vitest-environment jsdom

/**
 * The company's join link as a customer uses it (owner 2026-12-06, mockup «Клиент получает карту сам» — «Давай»).
 * The real page component, the server stood in at `fetch` with the answers its routes give (those routes are proven
 * on a real Postgres in loyalty-join-postgres.test.ts).
 *
 *  1. The page names the company and the gift, in the company's language; the customer switches to Russian.
 *  2. Name and number → «get a code»; the code step names the number the code went to, a wrong code says how many
 *     tries are left, the right one opens the customer's own card.
 *  3. A number with no WhatsApp, a code asked again too soon, a closed link — said in words, not left silent.
 *  4. The builder's card: the administrator opens the link and sees its QR; a cashier sees how it is set.
 */
import { act, createElement, type ComponentProps } from "react"
import { createRoot, type Root } from "react-dom/client"
import { NextIntlClientProvider } from "next-intl"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { JoinView } from "@/components/loyalty/join-view"
import { LoyaltyJoinCard } from "@/components/loyalty/loyalty-join-card"
import ru from "../../messages/ru.json"

const OFFER = { company: "Kofe Bağı", locale: "az", welcomePoints: 50, reward: { name: "Pulsuz kofe", cost: 100 }, codeAvailable: true }
const BASE = "/api/v1/public/loyalty-join/tok"

describe("the company's join link", () => {
  let container: HTMLDivElement
  let root: Root
  let fetchMock: ReturnType<typeof vi.fn>
  let joined: Array<[string, boolean]>

  beforeEach(() => {
    container = document.createElement("div")
    document.body.appendChild(container)
    root = createRoot(container)
    joined = []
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
    await act(async () => {
      root.render(createElement(JoinView, { token: "tok", onJoined: (token: string, existing: boolean) => joined.push([token, existing]) }))
    })
    await settle()
  }
  const text = () => container.textContent ?? ""
  const byTest = (id: string) => container.querySelector(`[data-testid="${id}"]`) as HTMLElement | null
  const button = (words: string) => [...container.querySelectorAll("button")].find((node) => node.textContent?.trim() === words)
  const click = async (node: Element | undefined | null) => {
    expect(node, "the button to press").toBeTruthy()
    await act(async () => { (node as HTMLElement).click() })
    await settle()
  }
  const type = async (id: string, value: string) => {
    const input = byTest(id) as HTMLInputElement
    expect(input, `the field ${id}`).toBeTruthy()
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value)
      input.dispatchEvent(new Event("input", { bubbles: true }))
    })
    await settle()
  }
  const posted = () => fetchMock.mock.calls
    .filter(([, init]) => (init as RequestInit | undefined)?.method === "POST")
    .map(([url, init]) => [url, JSON.parse(String((init as RequestInit).body))])

  it("names the company and the gift in its language, and the customer switches to Russian", async () => {
    await render(() => answer(200, { success: true, data: OFFER }))
    expect(fetchMock.mock.calls[0][0]).toBe(BASE)
    expect(text()).toContain("Kofe Bağı")
    expect(text()).toContain("Bonus kartınızı alın")
    expect(byTest("join-gift")?.textContent).toBe("Qoşulan kimi 50 xal hədiyyə. 100 xal — Pulsuz kofe.")
    await click(button("RU"))
    expect(text()).toContain("Получите бонусную карту")
    expect(byTest("join-gift")?.textContent).toBe("50 баллов в подарок сразу. 100 баллов — Pulsuz kofe.")
  })

  it("name and number → code → the customer's own card; a wrong code says how many tries are left", async () => {
    await render((url, init) => {
      if (url === `${BASE}/code`) return answer(200, { success: true, sentTo: "+994 50 ••• •• 33", expiresInSeconds: 600, resendInSeconds: 60 })
      if (url === `${BASE}/confirm`) {
        const body = JSON.parse(String(init!.body))
        return body.code === "123456"
          ? answer(200, { success: true, token: "card-token", existing: false, welcomePoints: 50 })
          : answer(422, { success: false, code: "CODE_WRONG", attemptsLeft: 4 })
      }
      return answer(200, { success: true, data: OFFER })
    })
    await click(button("RU"))
    // Nothing goes out before a name and a whole number are there.
    await click(byTest("join-send"))
    expect(byTest("join-error")?.textContent).toBe("Напишите имя — хотя бы две буквы.")
    expect(posted()).toEqual([])

    await type("join-name", "Səbinə")
    await type("join-phone", "050 111 22 33")
    await click(byTest("join-send"))
    expect(posted()).toEqual([[`${BASE}/code`, { phone: "050 111 22 33", locale: "ru" }]])
    expect(byTest("join-code-step")).toBeTruthy()
    expect(text()).toContain("Отправили 6 цифр в WhatsApp на +994 50 ••• •• 33.")
    expect((byTest("join-resend") as HTMLButtonElement).disabled).toBe(true)

    await type("join-code", "11 11 11")
    expect((byTest("join-code") as HTMLInputElement).value).toBe("111111")
    await click(byTest("join-confirm"))
    expect(byTest("join-error")?.textContent).toBe("Код не подошёл. Осталось попыток: 4.")
    expect(joined).toEqual([])

    await type("join-code", "123456")
    await click(byTest("join-confirm"))
    expect(posted().at(-1)).toEqual([`${BASE}/confirm`, { name: "Səbinə", phone: "050 111 22 33", code: "123456", locale: "ru" }])
    expect(joined).toEqual([["card-token", false]])
  })

  it("says in words when the number has no WhatsApp, when a code was just sent, and when the link is closed", async () => {
    let codeAnswer = answer(502, { success: false, code: "CODE_NOT_SENT", noWhatsApp: true })
    await render((url) => (url === `${BASE}/code` ? codeAnswer : answer(200, { success: true, data: OFFER })))
    await click(button("RU"))
    await type("join-name", "Rauf")
    await type("join-phone", "077 333 44 55")
    await click(byTest("join-send"))
    expect(byTest("join-error")?.textContent).toBe("На этом номере нет WhatsApp. Введите другой номер или попросите карту на кассе.")
    expect(byTest("join-code-step")).toBeNull()

    // A code sent a moment ago is still good: the page goes on to it.
    codeAnswer = answer(429, { success: false, code: "CODE_TOO_SOON", retryAfterSeconds: 42, sentTo: "+994 77 ••• •• 55" })
    await click(byTest("join-send"))
    expect(byTest("join-code-step")).toBeTruthy()
    expect(text()).toContain("+994 77 ••• •• 55")

    codeAnswer = answer(404, { success: false, code: "INVALID" })
    await click(byTest("join-change"))
    await click(byTest("join-send"))
    expect(byTest("loyalty-join-gone")).toBeTruthy()
    expect(text()).toContain("Эта ссылка не работает")
  })

  it("a closed link at first opening shows it is closed; a host that cannot send codes says so before anyone types", async () => {
    await render(() => answer(404, { success: false, state: "invalid" }))
    expect(byTest("loyalty-join-gone")).toBeTruthy()

    await act(async () => root.unmount())
    root = createRoot(container)
    await render(() => answer(200, { success: true, data: { ...OFFER, codeAvailable: false } }))
    expect(byTest("join-unavailable")?.textContent).toBe("Hazırda kod göndərmək mümkün deyil. Kartı kassada istəyin.")
    expect((byTest("join-send") as HTMLButtonElement).disabled).toBe(true)
  })
})

describe("«Клиент получает карту сам» in the builder", () => {
  let container: HTMLDivElement
  let root: Root
  let fetchMock: ReturnType<typeof vi.fn>

  beforeEach(() => {
    container = document.createElement("div")
    document.body.appendChild(container)
    root = createRoot(container)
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
  const byTest = (id: string) => container.querySelector(`[data-testid="${id}"]`) as HTMLElement | null
  const STATE = { enabled: false, url: "https://app.test/k/join/tok", qr: "data:image/png;base64,AAAA", codeAvailable: true, welcomePoints: 0, joined: 0, mayChange: true }

  async function render(routes: (url: string, init?: RequestInit) => unknown) {
    fetchMock = vi.fn(async (url: string, init?: RequestInit) => routes(url, init))
    vi.stubGlobal("fetch", fetchMock)
    await act(async () => {
      root.render(createElement(NextIntlClientProvider, { locale: "ru", messages: ru, children: createElement(LoyaltyJoinCard) } as ComponentProps<typeof NextIntlClientProvider>))
    })
    await settle()
  }

  it("the administrator opens the link and gets its QR; no gift is said plainly", async () => {
    let state = STATE
    await render((_url, init) => {
      if (init?.method === "PUT") state = { ...state, enabled: JSON.parse(String(init.body)).enabled, joined: 2 }
      return answer(200, { success: true, data: state })
    })
    expect(byTest("loyalty-join-link")).toBeNull()
    expect(container.textContent).toContain("Ссылка закрыта.")
    expect(byTest("loyalty-join-welcome")?.textContent).toContain("Подарка за вступление нет.")

    await act(async () => { byTest("loyalty-join-switch")!.click() })
    await settle()
    expect(fetchMock.mock.calls.at(-1)).toEqual(["/api/v1/loyalty-accounts/join/settings", expect.objectContaining({ method: "PUT", body: JSON.stringify({ enabled: true }) })])
    expect(byTest("loyalty-join-url")?.textContent).toBe("https://app.test/k/join/tok")
    expect(container.querySelector("img")?.getAttribute("src")).toBe("data:image/png;base64,AAAA")
    expect(container.textContent).toContain("Сохранено: ссылка работает.")
    expect(container.textContent).toContain("Получили карту сами: 2")
  })

  it("a cashier sees how it is set and cannot change it", async () => {
    await render(() => answer(200, { success: true, data: { ...STATE, enabled: true, welcomePoints: 50, mayChange: false } }))
    expect(container.textContent).toContain("Эту настройку меняет только администратор.")
    expect(byTest("loyalty-join-welcome")?.textContent).toBe("Каждому, кто вступил, — 50 баллов в подарок (правило «Бонус за регистрацию»).")
    await act(async () => { byTest("loyalty-join-switch")!.click() })
    await settle()
    expect(fetchMock.mock.calls.filter(([, init]) => (init as RequestInit | undefined)?.method === "PUT")).toEqual([])
  })
})
