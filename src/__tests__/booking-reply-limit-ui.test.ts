// @vitest-environment jsdom

/**
 * The booking agent's reply limit on «Встречи → WhatsApp», as an administrator uses it.
 *
 * Owner, 2026-12-01. The limit that used to stop this agent lived on another page, under a name
 * that never mentioned bookings, and counted for ever — so the question the card has to answer
 * by itself is «is there a limit on this module, and what happens at it». Checked here is what
 * the screen shows and what it sends:
 *
 *   1. no limit is shown as no limit, in words, with an empty box;
 *   2. a typed number is saved by the «Сохранить» button, by Enter, or when the box is left —
 *      once, never on a keystroke — and the card says «Сохранено» beside the box;
 *   3. a refusal is said beside the box too, and the typed number stays to be tried again;
 *   4. emptying the box removes the limit — it is an answer, not a mistake;
 *   5. nonsense changes nothing.
 *
 * The button and the word came the same day: the owner set a limit for a trial, reported it
 * done, and nothing had reached the server — the box saved only when clicked away from, and
 * said nothing when it had.
 *
 * Rendered through the real catalogue, so a missing key fails here.
 */
import { act, createElement, type ComponentProps } from "react"
import { createRoot, type Root } from "react-dom/client"
import { NextIntlClientProvider } from "next-intl"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { BookingWhatsAppCard } from "@/components/booking/booking-whatsapp-card"
import { REPLY_LIMIT_DAYS, type WhatsAppBookingSetting } from "@/lib/booking/whatsapp-setting"
import ru from "../../messages/ru.json"
import az from "../../messages/az.json"
import en from "../../messages/en.json"

const stored = (replyLimit: number | null, mode: WhatsAppBookingSetting["mode"] = "book"): WhatsAppBookingSetting => ({
  mode,
  channelConfigId: null,
  rules: { serviceIds: null, hostIds: null, hours: null, maxPrice: null, newClients: true, confirmEvery: false },
  reminderTemplate: "salon_visit_reminder",
  changeTemplate: null,
  cancelTemplate: null,
  reminders: { firstHours: 24, secondHours: 2 },
  flowId: "flow-1",
  replyLimit,
})

describe("the reply limit on the WhatsApp booking card", () => {
  let container: HTMLDivElement
  let root: Root
  let fetchMock: ReturnType<typeof vi.fn>
  /** The server refuses the next saves. */
  let refuse = false

  beforeEach(() => {
    refuse = false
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

  async function render(setting: WhatsAppBookingSetting, locale: "ru" | "az" | "en" = "ru") {
    fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      if (!init || init.method !== "PUT") return ok({ success: true, data: { setting, channels: [{ id: "c1", name: "+994 10 531 30 65" }] } })
      if (refuse) return { ok: false, status: 500, json: async () => ({ code: "FAILED" }) }
      return ok({ success: true, data: { setting: JSON.parse(String(init.body)) } })
    })
    vi.stubGlobal("fetch", fetchMock)
    await act(async () => {
      root.render(createElement(NextIntlClientProvider, {
        locale, messages: { ru, az, en }[locale],
        children: createElement(BookingWhatsAppCard, { services: [{ id: "s1", title: "Manikür" }], hosts: [{ id: "h1", name: "Usta" }] }),
      } as ComponentProps<typeof NextIntlClientProvider>))
    })
    await act(async () => { for (let i = 0; i < 12; i += 1) await Promise.resolve() })
  }

  const block = () => container.querySelector<HTMLElement>('[data-testid="booking-reply-limit"]')
  const box = () => block()!.querySelector<HTMLInputElement>('input[type="number"]')!
  const puts = () => fetchMock.mock.calls.filter(([, init]) => (init as RequestInit | undefined)?.method === "PUT")
  const saved = () => JSON.parse(String((puts().at(-1)![1] as RequestInit).body)) as WhatsAppBookingSetting

  async function typeInto(input: HTMLInputElement, value: string) {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!
    await act(async () => {
      setter.call(input, value)
      input.dispatchEvent(new Event("input", { bubbles: true }))
    })
  }
  const settle = () => act(async () => { for (let i = 0; i < 8; i += 1) await Promise.resolve() })
  async function leave(input: HTMLInputElement) {
    await act(async () => { input.dispatchEvent(new FocusEvent("focusout", { bubbles: true })) })
    await settle()
  }
  async function pressEnter(input: HTMLInputElement) {
    await act(async () => { input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })) })
    await settle()
  }
  const saveButton = () => [...block()!.querySelectorAll("button")].find((button) => button.textContent === "Сохранить")!
  const savedWord = () => block()!.querySelector('[role="status"]')?.textContent ?? null
  const refusal = () => block()!.querySelector('[role="alert"]')?.textContent ?? null

  it("says in words that there is no limit, and what the limit is a limit of", async () => {
    await render(stored(null))

    expect(block(), "the limit block").toBeTruthy()
    expect(box().value).toBe("")
    // Named as the booking bot's own limit, per client, over the window it is counted in.
    expect(block()!.textContent).toContain(`Лимит ответов бота одному клиенту за ${REPLY_LIMIT_DAYS} дней`)
    expect(block()!.textContent).toContain("Лимита нет: бот отвечает всегда.")
    // And what happens at it: people are told, by e-mail too.
    expect(block()!.textContent).toMatch(/письмо и уведомление/)
  })

  it("shows the limit the salon is on", async () => {
    await render(stored(40))

    expect(box().value).toBe("40")
    expect(block()!.textContent).toContain("Не больше 40 ответов одному клиенту.")
    expect(block()!.textContent).not.toContain("Лимита нет")
  })

  // After «не больше» Russian takes the genitive: «одного ответа», «двух ответов», «двадцати одного ответа».
  it("says the limit in words that agree with the number", async () => {
    await render(stored(1))
    expect(block()!.textContent).toContain("Не больше 1 ответа одному клиенту.")
    await act(async () => root.unmount())
    root = createRoot(container)
    await render(stored(21))
    expect(block()!.textContent).toContain("Не больше 21 ответа одному клиенту.")
    await act(async () => root.unmount())
    root = createRoot(container)
    await render(stored(2))
    expect(block()!.textContent).toContain("Не больше 2 ответов одному клиенту.")
    await act(async () => root.unmount())
    root = createRoot(container)
    await render(stored(1), "en")
    expect(block()!.textContent).toContain("No more than 1 reply to one client.")
  })

  it("saves a typed limit when the box is left — and carries the rest of the setting with it", async () => {
    await render(stored(null))

    await typeInto(box(), "25")
    expect(puts(), "a number half typed is not a decision").toHaveLength(0)
    await leave(box())

    expect(puts()).toHaveLength(1)
    expect(saved()).toEqual({ ...stored(null), replyLimit: 25 })
    expect(block()!.textContent).toContain("Не больше 25 ответов одному клиенту.")
  })

  it("has a button with a word on it: nothing to save until the number changes, then one press saves and says so", async () => {
    await render(stored(null))

    expect(saveButton(), "the button is on the card before anything is typed").toBeTruthy()
    expect(saveButton().disabled).toBe(true)
    expect(savedWord()).toBeNull()

    await typeInto(box(), "2")
    expect(saveButton().disabled).toBe(false)
    expect(puts()).toHaveLength(0)

    await act(async () => { saveButton().click() })
    await settle()
    expect(puts()).toHaveLength(1)
    expect(saved().replyLimit).toBe(2)
    expect(savedWord()).toBe("Сохранено")
    expect(block()!.textContent).toContain("Не больше 2 ответов одному клиенту.")
    // Stored: there is nothing left for the button to do.
    expect(saveButton().disabled).toBe(true)

    // The word is about that save: it goes as soon as the number is touched again.
    await typeInto(box(), "3")
    expect(savedWord()).toBeNull()
  })

  it("Enter saves, like the button", async () => {
    await render(stored(null))

    await typeInto(box(), "2")
    await pressEnter(box())

    expect(puts()).toHaveLength(1)
    expect(saved().replyLimit).toBe(2)
    expect(savedWord()).toBe("Сохранено")
  })

  // A click on the button reaches it after the box has already been left.
  it("leaving the box and then pressing the button is one save, not two", async () => {
    await render(stored(null))

    await typeInto(box(), "2")
    await act(async () => {
      box().dispatchEvent(new FocusEvent("focusout", { bubbles: true }))
      saveButton().click()
    })
    await settle()

    expect(puts()).toHaveLength(1)
    expect(savedWord()).toBe("Сохранено")
  })

  it("says beside the box that the server refused, and keeps the number to try again", async () => {
    await render(stored(null))
    refuse = true

    await typeInto(box(), "2")
    await pressEnter(box())

    expect(puts()).toHaveLength(1)
    expect(savedWord(), "a refused save must not read as saved").toBeNull()
    expect(refusal()).toBe("Не удалось сохранить. Попробуйте ещё раз.")
    expect(block()!.textContent).toContain("Лимита нет: бот отвечает всегда.")
    // The number is still in the box and the button still offers it.
    expect(box().value).toBe("2")
    expect(saveButton().disabled).toBe(false)

    refuse = false
    await act(async () => { saveButton().click() })
    await settle()
    expect(puts()).toHaveLength(2)
    expect(savedWord()).toBe("Сохранено")
    expect(refusal()).toBeNull()
  })

  it("an emptied box removes the limit", async () => {
    await render(stored(40))

    await typeInto(box(), "")
    await leave(box())

    expect(saved().replyLimit).toBeNull()
    expect(block()!.textContent).toContain("Лимита нет: бот отвечает всегда.")
  })

  it("nonsense and an unchanged number save nothing", async () => {
    await render(stored(40))

    await typeInto(box(), "0")
    await leave(box())
    expect(puts()).toHaveLength(0)
    expect(box().value).toBe("40")

    await typeInto(box(), "40")
    await leave(box())
    expect(puts()).toHaveLength(0)
  })

  it("is not offered while the agent is switched off", async () => {
    await render(stored(40, "off"))
    expect(block()).toBeNull()
  })

  it("reads in Azerbaijani and English too", async () => {
    await render(stored(null), "az")
    expect(block()!.textContent).toContain(`Bir müştəriyə ${REPLY_LIMIT_DAYS} gündə bot cavablarının limiti`)
    expect([...block()!.querySelectorAll("button")].map((button) => button.textContent)).toEqual(["Saxla"])
    await act(async () => root.unmount())
    root = createRoot(container)
    await render(stored(7), "en")
    expect(block()!.textContent).toContain("No more than 7 replies to one client.")
  })
})
