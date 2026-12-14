// @vitest-environment jsdom

/**
 * «Настройки → VoIP»: where the AI's first words are changed (owner, 2026-12-14: «где менять приветствие в
 * телефонных заказах и вообще ИИ звонках… главное чтоб оно работало при каждом изменении»).
 *
 *   1. On the phone order line's channel the page showed a greeting, rules and switches its calls never
 *      read. It now shows what the line really says and leads to where that is changed.
 *   2. The first words of a call the AI places are a field, shown while such calls are on, and saved.
 *   3. Saving on the line's channel keeps the stored texts: hidden is not erased.
 *
 * The real page through the real catalogue in three languages; only the cards that load data of their own
 * are left out.
 */
import { act, createElement, type ComponentProps } from "react"
import { createRoot, type Root } from "react-dom/client"
import { NextIntlClientProvider } from "next-intl"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("next/link", () => ({ default: ({ children, href, ...rest }: { children: unknown; href: string }) => createElement("a", { href, ...rest }, children as never) }))
vi.mock("@/components/voip/voice-numbers-list", () => ({ VoiceNumbersList: () => null }))
vi.mock("@/components/voip/voice-calling-hours", () => ({ VoiceCallingHours: () => null }))
vi.mock("@/components/help/help-button", () => ({ HelpButton: () => null }))
vi.mock("@/components/tour/tour-provider", () => ({ useAutoTour: () => undefined }))
vi.mock("@/components/tour/tour-replay-button", () => ({ TourReplayButton: () => null }))

import VoipSettingsPage from "@/app/(dashboard)/settings/voip/page"
import { DEFAULT_OUTBOUND_GREETING } from "@/lib/voip/inbound-answer"
import ru from "../../messages/ru.json"
import az from "../../messages/az.json"
import en from "../../messages/en.json"

const SETTINGS = { provider: "asterisk", voiceAgentEnabled: true, inboundAnswerMode: "ai", inboundAiAfterRings: 3, manualLeadAiCallsEnabled: false,
  voiceAgentPrompt: "Qaydalar", voiceAgentKnowledge: "Biliklər", voiceAgentInboundGreeting: "Salam, köhnə mətn!", voiceAgentInboundRules: "Bir sual ver." }
const OPENING = "Avromed, satış şöbəsi, salam! Sifarişinizi qəbul etməyə hazıram. Hansı aptekdən zəng edirsiniz?"

describe("the AI's first words on the VoIP page", () => {
  let container: HTMLDivElement, root: Root
  let sent: Array<{ settings: Record<string, unknown> }>
  const text = () => container.textContent ?? ""
  const field = (id: string) => container.querySelector(`#${id}`) as HTMLTextAreaElement | null
  const settle = () => act(async () => { for (let i = 0; i < 6; i++) await Promise.resolve() })
  const mount = async (config: Record<string, unknown>, messages: Record<string, unknown> = ru, locale = "ru") => {
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.method === "PUT") {
        const body = JSON.parse(String(init.body)); sent.push(body)
        return new Response(JSON.stringify({ success: true, data: { id: "voip-1", settings: body.settings } }), { status: 200 })
      }
      return new Response(JSON.stringify({ success: true, data: { id: "voip-1", isActive: true, ...config } }), { status: 200 })
    }))
    await act(async () => {
      root.render(createElement(NextIntlClientProvider, { locale, messages, onError: (error: Error) => { throw error },
        children: createElement(VoipSettingsPage) } as ComponentProps<typeof NextIntlClientProvider>))
    })
    await settle()
  }
  const save = async () => {
    const button = [...container.querySelectorAll("button")].find((item) => item.textContent?.trim() === ru.voipSettings.save) as HTMLButtonElement
    await act(async () => { button.click() })
    await settle()
  }
  const type = (element: HTMLTextAreaElement, value: string) => act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(element, value)
    element.dispatchEvent(new Event("input", { bubbles: true }))
  })

  beforeEach(() => {
    sent = []
    container = document.createElement("div")
    document.body.appendChild(container)
    root = createRoot(container)
    ;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  })
  afterEach(() => { act(() => root.unmount()); container.remove(); vi.unstubAllGlobals() })

  it("on the order line's channel shows what the line says and where to change it, not the fields it never reads", async () => {
    await mount({ settings: SETTINGS, orderLine: { opening: OPENING } })
    const card = container.querySelector('[data-testid="voip-order-line"]') as HTMLElement
    expect(card.textContent).toContain(`«${OPENING}»`)
    expect(card.querySelector("a")?.getAttribute("href")).toBe("/orders/speech")
    expect(card.querySelector("a")?.textContent).toBe(ru.voipSettings.orderLineEdit)
    for (const id of ["inbound-greeting", "inbound-conversation-rules", "ai-call-leads", "phone-booking", "voice-agent-prompt", "voice-agent-knowledge"]) {
      expect(field(id), id).toBeNull()
    }
    expect(text()).not.toContain("köhnə mətn")
    // Who answers is still this page's setting, and saving it erases none of the stored texts.
    expect(container.querySelector("#inbound-answer-mode")).not.toBeNull()
    await save()
    expect(sent[0].settings).toMatchObject({ voiceAgentPrompt: "Qaydalar", voiceAgentKnowledge: "Biliklər",
      voiceAgentInboundGreeting: "Salam, köhnə mətn!", voiceAgentInboundRules: "Bir sual ver." })
  })

  it("on any other channel keeps the incoming greeting and offers the outgoing one while the AI makes calls", async () => {
    await mount({ settings: SETTINGS, orderLine: null })
    expect(field("inbound-greeting")?.value).toBe("Salam, köhnə mətn!")
    expect(container.querySelector('[data-testid="voip-order-line"]')).toBeNull()
    expect(field("outbound-greeting")).toBeNull()
    act(() => root.unmount()); root = createRoot(container)

    await mount({ settings: { ...SETTINGS, manualLeadAiCallsEnabled: true }, orderLine: null })
    const outgoing = field("outbound-greeting")!
    // Empty is the default phrase, and the field shows it.
    expect([outgoing.value, outgoing.placeholder]).toEqual(["", DEFAULT_OUTBOUND_GREETING])
    await type(outgoing, "Salam, Avromed-dən zəng edirəm. ")
    await save()
    expect(sent[0].settings).toMatchObject({ voiceAgentOutboundGreeting: "Salam, Avromed-dən zəng edirəm.", voiceAgentInboundGreeting: "Salam, köhnə mətn!" })
  })

  it("says it in every language", async () => {
    for (const [locale, messages] of [["az", az], ["en", en]] as const) {
      await mount({ settings: { ...SETTINGS, manualLeadAiCallsEnabled: true }, orderLine: { opening: OPENING } }, messages, locale)
      for (const key of ["orderLineTitle", "orderLineHint", "orderLineEdit", "outboundGreetingLabel", "outboundGreetingHint"] as const) {
        expect(text()).toContain(messages.voipSettings[key])
      }
      // An outgoing call of the line's channel does read the rules and the knowledge.
      expect(field("voice-agent-prompt")?.value).toBe("Qaydalar")
      act(() => root.unmount()); root = createRoot(container)
    }
  })
})
