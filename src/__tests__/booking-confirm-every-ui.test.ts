// @vitest-environment jsdom

/**
 * «После подтверждения» on «Встречи → WhatsApp», as an administrator uses it.
 *
 * The owner, 2026-12-13: «я не нашел где настраивать чтоб только после подтверждения можно было
 * встречу назначать». The way to it was a folded block of narrowing rules, and «every booking»
 * was not one of the answers at all. So it is the third answer of the card's one switch, and what
 * is checked is what the screen shows and what each press stores:
 *
 *   1. three answers, one of them chosen, read from what is stored;
 *   2. «После подтверждения» keeps the agent on and stores `rules.confirmEvery`, keeps every
 *      other rule as it was, and replaces the rules block with what will happen instead;
 *   3. «Записывать сразу» brings the rules back as they were left;
 *   4. «Выключено» turns the agent off without forgetting the choice;
 *   5. without a WhatsApp number neither answer that turns the agent on can be pressed;
 *   6. the queue does not call a booking the salon asked to see «outside the rules».
 *
 * Rendered through the real catalogues, so a missing key fails here.
 */
import { act, createElement, type ComponentProps } from "react"
import { createRoot, type Root } from "react-dom/client"
import { NextIntlClientProvider } from "next-intl"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { BookingWhatsAppCard } from "@/components/booking/booking-whatsapp-card"
import { BookingRequestsPanel } from "@/components/booking/booking-requests-panel"
import type { WhatsAppBookingSetting } from "@/lib/booking/whatsapp-setting"
import ru from "../../messages/ru.json"
import az from "../../messages/az.json"
import en from "../../messages/en.json"

const stored = (over: Partial<WhatsAppBookingSetting> = {}, rules: Partial<WhatsAppBookingSetting["rules"]> = {}): WhatsAppBookingSetting => ({
  mode: "book",
  channelConfigId: null,
  rules: { serviceIds: null, hostIds: null, hours: null, maxPrice: null, newClients: true, confirmEvery: false, ...rules },
  reminderTemplate: "salon_visit_reminder",
  changeTemplate: null,
  cancelTemplate: null,
  reminders: { firstHours: 24, secondHours: 2 },
  flowId: null,
  replyLimit: null,
  ...over,
})

describe("«После подтверждения» on the WhatsApp booking card", () => {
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

  const ok = (body: unknown) => ({ ok: true, status: 200, json: async () => body })
  const settle = () => act(async () => { for (let i = 0; i < 12; i += 1) await Promise.resolve() })

  async function render(setting: WhatsAppBookingSetting, options: { locale?: "ru" | "az" | "en"; channels?: { id: string; name: string }[] } = {}) {
    const locale = options.locale ?? "ru"
    const channels = options.channels ?? [{ id: "c1", name: "+994 10 531 30 65" }]
    fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      if (!init || init.method !== "PUT") return ok({ success: true, data: { setting, channels } })
      return ok({ success: true, data: { setting: JSON.parse(String(init.body)) } })
    })
    vi.stubGlobal("fetch", fetchMock)
    await act(async () => {
      root.render(createElement(NextIntlClientProvider, {
        locale, messages: { ru, az, en }[locale],
        children: createElement(BookingWhatsAppCard, { services: [{ id: "s1", title: "Manikür" }], hosts: [{ id: "h1", name: "Usta" }] }),
      } as ComponentProps<typeof NextIntlClientProvider>))
    })
    await settle()
  }

  const radios = () => [...container.querySelectorAll<HTMLButtonElement>('[role="radio"]')]
  const radio = (label: string) => radios().find((button) => button.textContent === label)!
  const chosen = () => radios().filter((button) => button.getAttribute("aria-checked") === "true").map((button) => button.textContent)
  const puts = () => fetchMock.mock.calls.filter(([, init]) => (init as RequestInit | undefined)?.method === "PUT")
  const saved = () => JSON.parse(String((puts().at(-1)![1] as RequestInit).body)) as WhatsAppBookingSetting
  const confirmNotice = () => container.querySelector('[data-testid="booking-confirm-every"]')
  const rulesBlock = () => [...container.querySelectorAll("button")].find((button) => button.textContent?.includes("Что ИИ записывает сам"))
  async function press(button: HTMLButtonElement) {
    await act(async () => { button.click() })
    await settle()
  }

  it("offers three answers and shows the stored one as chosen", async () => {
    await render(stored())
    expect(radios().map((button) => button.textContent)).toEqual(["Выключено", "Записывать сразу", "После подтверждения"])
    expect(chosen()).toEqual(["Записывать сразу"])
    expect(rulesBlock(), "the rules of an agent that books by itself").toBeTruthy()
    expect(confirmNotice()).toBeNull()
  })

  it("«После подтверждения» keeps the agent on, keeps the other rules, and says what happens instead of them", async () => {
    await render(stored({}, { serviceIds: ["s1"], maxPrice: 50 }))
    await press(radio("После подтверждения"))

    expect(puts()).toHaveLength(1)
    expect(saved()).toMatchObject({ mode: "book", rules: { confirmEvery: true, serviceIds: ["s1"], maxPrice: 50, newClients: true } })
    expect(chosen()).toEqual(["После подтверждения"])
    expect(confirmNotice()?.textContent).toContain("Каждую запись подтверждаете вы")
    expect(confirmNotice()?.textContent).toContain("«Ждут подтверждения»")
    // Nothing for the narrowing rules to decide; the reminders and the reply limit still apply.
    expect(rulesBlock()).toBeUndefined()
    expect(container.querySelector('[data-testid="booking-reply-limit"]')).toBeTruthy()
  })

  it("«Записывать сразу» brings the rules back as they were left", async () => {
    await render(stored({}, { confirmEvery: true, hostIds: ["h1"] }))
    expect(chosen()).toEqual(["После подтверждения"])
    expect(rulesBlock()).toBeUndefined()

    await press(radio("Записывать сразу"))
    expect(saved()).toMatchObject({ mode: "book", rules: { confirmEvery: false, hostIds: ["h1"] } })
    expect(rulesBlock()).toBeTruthy()
    expect(confirmNotice()).toBeNull()
  })

  it("«Выключено» turns the agent off and nothing else", async () => {
    await render(stored({}, { confirmEvery: true }))
    await press(radio("Выключено"))
    expect(saved()).toMatchObject({ mode: "off", rules: { confirmEvery: true } })
    expect(chosen()).toEqual(["Выключено"])
    expect(confirmNotice()).toBeNull()
    expect(rulesBlock()).toBeUndefined()
  })

  it("without a WhatsApp number neither answer that turns the agent on can be pressed", async () => {
    await render(stored({ mode: "off" }), { channels: [] })
    expect(radio("Записывать сразу").disabled).toBe(true)
    expect(radio("После подтверждения").disabled).toBe(true)
    await press(radio("После подтверждения"))
    expect(puts()).toHaveLength(0)
  })

  it("names the three answers in every language, never a key", async () => {
    for (const [locale, labels] of [
      ["az", ["Söndürülüb", "Dərhal yaz", "Təsdiqdən sonra"]],
      ["en", ["Off", "Book right away", "After I confirm"]],
    ] as const) {
      await render(stored({}, { confirmEvery: true }), { locale })
      expect(radios().map((button) => button.textContent)).toEqual(labels)
      expect(confirmNotice()?.textContent).not.toContain("waConfirmEvery")
      await act(async () => root.unmount())
      root = createRoot(container)
    }
  })
})

describe("the queue «Ждут подтверждения»", () => {
  let container: HTMLDivElement
  let root: Root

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
  })

  const request = (id: string, reason: string, client: string) => ({
    id, reason, startsAt: "2026-12-19T11:00:00.000Z", endsAt: "2026-12-19T11:45:00.000Z", createdAt: "2026-12-13T10:00:00.000Z",
    service: { title: "Saç kəsimi", durationMinutes: 45, price: "25", priceCurrency: "AZN" }, hostName: "Leyla",
    client: { name: client, phone: "+994501234567" }, asked: "",
  })

  it("does not call a booking the salon asked to see «outside the rules», and still names a rule that stopped one", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, status: 200, json: async () => ({
      success: true, data: { requests: [request("r1", "confirm_every", "Anar"), request("r2", "new_client", "Aysel")] },
    }) })))
    await act(async () => {
      root.render(createElement(NextIntlClientProvider, {
        locale: "ru", messages: ru, timeZone: "Asia/Baku",
        children: createElement(BookingRequestsPanel, { timezone: "Asia/Baku" }),
      } as ComponentProps<typeof NextIntlClientProvider>))
    })
    await act(async () => { for (let i = 0; i < 12; i += 1) await Promise.resolve() })

    const rows = [...container.querySelectorAll("li")]
    expect(rows).toHaveLength(2)
    expect(rows[0].textContent).toContain("Anar")
    expect(rows[0].textContent).not.toContain("Вне правил")
    expect(rows[1].textContent).toContain("Вне правил: новый клиент")
    // Both are decided the same way.
    for (const row of rows) expect(row.textContent).toContain("Подтвердить запись")
  })
})
