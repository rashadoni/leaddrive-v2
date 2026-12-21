// @vitest-environment jsdom

/**
 * «Клиент видит баллы» as people use it (owner 2026-12-04, mockup — «Да, делай»): the switch in the loyalty builder,
 * the block on a member's page, and the member's own card behind the link. Rendered through the real catalogues (the
 * public card carries its own words), the server stood in at `fetch` with the answers its routes give.
 *
 *  1. Without a WhatsApp number the switch cannot be turned on, and the card says where to connect one.
 *  2. Off, the card says nothing goes out and shows what a member would get; turning it on sends the chosen number.
 *  3. On, Meta's status of each text in words, a text Meta put under «marketing» or refused is said so, and the test
 *     message answers in words whether it went.
 *  4. The member block: why a member is not written to, Meta's statuses with their reasons, the link never whole on
 *     screen, «Новая ссылка» says the old one is dead.
 *  5. The member's card: a dead link is said so; STOP leaves the switch unmovable and says how to undo it.
 */
import { act, createElement, type ComponentProps } from "react"
import { createRoot, type Root } from "react-dom/client"
import { NextIntlClientProvider } from "next-intl"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("next/link", async () => {
  const { createElement: h } = await import("react")
  return { default: ({ href, children, ...rest }: { href: string; children: unknown }) => h("a", { href, ...rest }, children as never) }
})

import { LoyaltyWhatsAppCard, type LoyaltyWhatsAppState } from "@/components/loyalty/loyalty-whatsapp-card"
import { MemberWhatsAppCard, maskedCardLink, messageReasonKey } from "@/components/loyalty/member-whatsapp-card"
import { MemberCardView } from "@/components/loyalty/member-card-view"
import type { MemberCardView as CardData } from "@/lib/loyalty/member-card-types"
import ru from "../../messages/ru.json"

const PREVIEWS = {
  az: { earned: "Salam! «Kofe Bağı» bonus proqramı: hesabınıza 12 xal yazıldı, balansınız 320 xaldır.", spent: "Salam! … 150 xal çıxıldı", button: "Kartımı aç", footer: "Dayandırmaq üçün STOP yazın" },
  ru: { earned: "Здравствуйте! Бонусная программа «Kofe Bağı»: начислено баллов — 12, на счёте сейчас — 320.", spent: "Здравствуйте! … списано баллов — 150", button: "Открыть карту", footer: "Чтобы отписаться, напишите STOP" },
  en: { earned: "Hello! «Kofe Bağı» rewards: 12 points added", spent: "Hello! … 150 points used", button: "Open my card", footer: "Reply STOP to unsubscribe" },
}

function settings(over: Partial<LoyaltyWhatsAppState> = {}): LoyaltyWhatsAppState {
  return {
    enabled: false,
    channelConfigId: null,
    language: "az",
    numbers: [{ id: "cc-1", name: "Kofe Bağı" }, { id: "cc-2", name: "Kofe Bağı 2" }],
    templates: [],
    stats: { sent: 0, delivered: 0, stopped: 0 },
    testPhone: "+994 50 ••• •• 47",
    previews: PREVIEWS,
    ...over,
  }
}

describe("«клиент видит баллы» on screen", () => {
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
  async function render(child: ReturnType<typeof createElement>, routes: (url: string, init?: RequestInit) => unknown) {
    fetchMock = vi.fn(async (url: string, init?: RequestInit) => routes(url, init))
    vi.stubGlobal("fetch", fetchMock)
    await act(async () => {
      root.render(createElement(NextIntlClientProvider, { locale: "ru", messages: ru, children: child } as ComponentProps<typeof NextIntlClientProvider>))
    })
    await settle()
  }
  const text = () => container.textContent ?? ""
  const button = (words: string) => [...container.querySelectorAll("button")].find((node) => node.textContent?.trim() === words)
  const click = async (node: Element | undefined | null) => {
    expect(node, "the button to press").toBeTruthy()
    await act(async () => { (node as HTMLElement).click() })
    await settle()
  }
  const sentBodies = () => fetchMock.mock.calls
    .filter(([, init]) => init && (init as RequestInit).method && (init as RequestInit).method !== "GET")
    .map(([url, init]) => [url, JSON.parse(String((init as RequestInit).body))])

  describe("the switch in the loyalty builder", () => {
    it("cannot be turned on without a WhatsApp number, and says where to connect one", async () => {
      await render(createElement(LoyaltyWhatsAppCard), () => answer(200, { success: true, data: settings({ numbers: [] }) }))
      const toggle = container.querySelector('[role="switch"]')!
      expect(toggle.getAttribute("aria-checked")).toBe("false")
      expect(toggle.getAttribute("aria-disabled")).toBe("true")
      expect(text()).toContain("Номер WhatsApp компании не подключён")
      expect(container.querySelector('a[href="/settings/channels"]')?.textContent).toBe("Подключить номер")
      await click(toggle)
      expect(sentBodies()).toEqual([])
    })

    it("off: says nothing goes out, shows the message, and turning it on sends the first number", async () => {
      let state = settings()
      await render(createElement(LoyaltyWhatsAppCard), (_url, init) => {
        if (init?.method === "PUT") {
          state = settings({ enabled: true, channelConfigId: "cc-1", templates: [
            { kind: "earned", status: "PENDING", category: "UTILITY" },
            { kind: "spent", status: "PENDING", category: "UTILITY" },
            { kind: "card", status: "PENDING", category: "UTILITY" },
          ] })
        }
        return answer(200, { success: true, data: state })
      })
      expect(text()).toContain("Выключено: клиенты не получают сообщений о баллах")
      // What a member gets, in the organization's language first, the other on a press.
      expect(text()).toContain(PREVIEWS.az.earned)
      await click(button("RU"))
      expect(text()).toContain(PREVIEWS.ru.earned)
      expect(text()).toContain("Открыть карту")

      await click(container.querySelector('[role="switch"]'))
      expect(sentBodies()).toEqual([["/api/v1/loyalty-whatsapp", { enabled: true, channelConfigId: "cc-1" }]])
      expect(container.querySelector('[role="switch"]')!.getAttribute("aria-checked")).toBe("true")
      expect(container.querySelectorAll('[data-testid^="loyalty-template-"]')).toHaveLength(3)
      expect(text().match(/На проверке у Meta/g)).toHaveLength(3)
      expect(text()).toContain("Язык — азербайджанский")
      expect(text()).toContain("$0,0212")
    })

    it("on: a text Meta put under marketing or refused is said so; the test message answers in words", async () => {
      let testAnswer: unknown = answer(409, { success: false, code: "TEMPLATE_PENDING" })
      await render(createElement(LoyaltyWhatsAppCard), (url) => {
        if (url === "/api/v1/loyalty-whatsapp/test") return testAnswer
        return answer(200, { success: true, data: settings({
          enabled: true, channelConfigId: "cc-2",
          stats: { sent: 412, delivered: 398, stopped: 3 },
          templates: [
            { kind: "earned", status: "APPROVED", category: "MARKETING" },
            { kind: "spent", status: "REJECTED", category: null },
            { kind: "card", status: "APPROVED", category: "UTILITY" },
          ],
        }) })
      })
      expect(text()).toContain("412")
      expect(container.querySelector<HTMLSelectElement>("#loyalty-whatsapp-number")!.value).toBe("cc-2")
      expect(container.querySelector('[data-testid="loyalty-template-earned"]')!.textContent).toContain("Meta отнесла этот текст к рекламе")
      expect(container.querySelector('[data-testid="loyalty-template-spent"]')!.textContent).toContain("Отклонён Meta")
      expect(text()).toContain("Meta не приняла текст — напишите в поддержку LeadDrive.")

      await click(button("Отправить пробное себе"))
      expect(text()).toContain("Текст ещё на проверке у Meta")
      testAnswer = answer(200, { success: true, data: { phone: "+994 50 ••• •• 47" } })
      await click(button("Отправить пробное себе"))
      expect(text()).toContain("Ушло на ваш номер +994 50 ••• •• 47 — проверьте WhatsApp.")
      expect(sentBodies().at(-1)).toEqual(["/api/v1/loyalty-whatsapp/test", { channelConfigId: "cc-2" }])
    })
  })

  describe("the block on a member's page", () => {
    const LINK = "https://app.leaddrivecrm.org/k/acc-aynur.1.AbCdEfGhIjKlMnOpQrStUv"
    const view = (over: Record<string, unknown> = {}) => ({
      link: LINK, openedAt: "2026-12-02T14:09:00.000Z", enabled: true, reach: "ok", phone: "+994 55 ••• •• 47",
      messages: [
        { id: "m3", kind: "card", points: 0, balance: 170, status: "failed", reason: "meta_131026", createdAt: "2026-12-04T10:00:00.000Z" },
        { id: "m2", kind: "spent", points: 150, balance: 170, status: "read", reason: null, createdAt: "2026-12-03T10:00:00.000Z" },
        { id: "m1", kind: "earned", points: 12, balance: 320, status: "not_sent", reason: "template_pending", createdAt: "2026-12-02T10:00:00.000Z" },
      ],
      ...over,
    })

    it("shows the link never whole, each message with Meta's status and why, and a number without WhatsApp", async () => {
      await render(createElement(MemberWhatsAppCard, { accountId: "acc-aynur", locale: "ru" }), () => answer(200, { success: true, data: view() }))
      expect(container.querySelector('[data-testid="loyalty-member-link"]')!.textContent).toBe("app.leaddrivecrm.org/k/acc-aynu…")
      expect(text()).not.toContain("AbCdEfGh")
      const rows = [...container.querySelectorAll('[data-testid="loyalty-member-messages"] > div')].map((row) => row.textContent)
      expect(rows[0]).toContain("Карта клиента")
      expect(rows[0]).toContain("Не дошло · нет WhatsApp на номере")
      expect(rows[1]).toContain("Списаны баллы · −150")
      expect(rows[1]).toContain("Прочитано")
      expect(rows[2]).toContain("Не отправлено · текст на проверке у Meta")
      expect(container.querySelector('[data-testid="loyalty-member-reach"]')!.textContent).toContain("На номере клиента нет WhatsApp")
    })

    it("STOP: the card cannot be sent and the page says only the member can undo it; a new link kills the old", async () => {
      await render(createElement(MemberWhatsAppCard, { accountId: "acc-stop", locale: "ru" }), (_url, init) => {
        if (init?.method === "POST") return answer(200, { success: true, data: view({ reach: "stopped", link: `${LINK.slice(0, -22)}ZZZZZZZZZZZZZZZZZZZZZZ` }) })
        return answer(200, { success: true, data: view({ reach: "stopped", phone: null, messages: [] }) })
      })
      expect(container.querySelector('[data-testid="loyalty-member-reach"]')!.textContent).toContain("написал STOP")
      expect(button("Отправить карту в WhatsApp")!.disabled).toBe(true)
      expect(text()).toContain("Сообщений пока не было.")
      await click(button("Новая ссылка"))
      expect(sentBodies()).toEqual([["/api/v1/loyalty-accounts/acc-stop/whatsapp-card", { action: "rotate" }]])
      expect(text()).toContain("прежняя больше не открывается")
    })

    it("names every reason a message did not go", () => {
      expect(messageReasonKey("stopped")).toBe("reasonStopped")
      expect(messageReasonKey("turned_off")).toBe("reasonTurnedOff")
      expect(messageReasonKey("no_secret")).toBe("reasonNoNumber")
      expect(messageReasonKey("meta_131047")).toBe("reasonMeta")
      expect(messageReasonKey(null)).toBeNull()
      expect(maskedCardLink("http://localhost:3000/k/abcdefghijklmnop")).toBe("localhost:3000/k/abcdefgh…")
    })
  })

  describe("the member's own card", () => {
    const CARD: CardData = {
      state: "ok", sample: false, company: "Kofe Bağı", locale: "ru",
      member: { name: "Aynur Məmmədova", number: "•••• D2XA" }, points: 170, tier: "Серебро",
      next: { name: "Золото", pointsToGo: 360, progressPct: 64 }, rewards: [{ name: "Бесплатный кофе", cost: 150 }],
      history: [{ kind: "redeem", delta: -150, at: "2026-12-04T10:00:00.000Z", reward: "Бесплатный кофе" }],
      qr: null, notices: "stopped", wallets: { apple: false, google: false },
    }

    it("a dead link says so", async () => {
      await render(createElement(MemberCardView, { token: "dead" }), () => answer(404, { success: false, state: "invalid" }))
      expect(container.querySelector('[data-testid="loyalty-card-gone"]')).toBeTruthy()
    })

    it("after STOP the switch does not move, and the card says how to get messages again", async () => {
      await render(createElement(MemberCardView, { token: "live" }), () => answer(200, { success: true, data: CARD }))
      expect(container.querySelector('[data-testid="loyalty-card-points"]')!.textContent).toBe("170")
      expect(container.querySelector('[data-testid="loyalty-card-notices-text"]')!.textContent).toContain("START")
      const toggle = container.querySelector<HTMLButtonElement>('[role="switch"]')!
      expect(toggle.disabled).toBe(true)
      expect(text()).toContain("Бесплатный кофе")
    })
  })
})
