// @vitest-environment jsdom

/**
 * «Parametrlər → VoIP» as a wall of tiles (owner, 2026-12-21: «этот раздел сделай максимально дружелюбным также как
 * и параметры которые делал для route and field»). The real page through the real catalogue in three languages; only
 * the cards that load data of their own (numbers, calling hours) are left out.
 *
 *   - every value the page saves stands on exactly one tile, so each can be found and changed, and marked when changed;
 *   - a tile opens its settings under its row, one at a time; the panels stay mounted, so nothing typed is lost;
 *   - a switch on a tile changes the value, marks the tile, and «Save» sends it; «Undo» brings back what was loaded;
 *   - what is set now is said on the tile; what does not work on a provider is not offered there.
 */
import { act, createElement, type ComponentProps } from "react"
import { createRoot, type Root } from "react-dom/client"
import { NextIntlClientProvider } from "next-intl"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("next/link", () => ({ default: ({ children, href, ...rest }: { children: unknown; href: string }) => createElement("a", { href, ...rest }, children as never) }))
vi.mock("@/components/voip/voice-numbers-list", () => ({ VoiceNumbersList: () => createElement("div", { "data-testid": "numbers-card" }) }))
vi.mock("@/components/voip/voice-calling-hours", () => ({ VoiceCallingHours: () => createElement("div", { "data-testid": "hours-card" }) }))
vi.mock("@/components/help/help-button", () => ({ HelpButton: () => null }))
vi.mock("@/components/tour/tour-provider", () => ({ useAutoTour: () => undefined }))
vi.mock("@/components/tour/tour-replay-button", () => ({ TourReplayButton: () => null }))

import VoipSettingsPage from "@/app/(dashboard)/settings/voip/page"
import { VOIP_VALUE_KEYS, VOIP_WALL_TILES, foldVoipText } from "@/app/(dashboard)/settings/voip/voip-wall"
import ru from "../../messages/ru.json"
import az from "../../messages/az.json"
import en from "../../messages/en.json"

const STATION = { provider: "asterisk", ariHost: "10.0.0.5", username: "crm", password: "x", voiceAgentEnabled: true, inboundAnswerMode: "ai",
  inboundAiAfterRings: 3, voiceAgentPrompt: "Qaydalar", voiceAgentKnowledge: "", recordCalls: false, operatorCallAnalysis: false }

describe("the VoIP settings as a wall of tiles", () => {
  let container: HTMLDivElement, root: Root
  let sent: Array<{ isActive: boolean; settings: Record<string, unknown> }>
  const settle = () => act(async () => { for (let i = 0; i < 6; i++) await Promise.resolve() })
  const mount = async (config: Record<string, unknown>, messages: Record<string, unknown> = az, locale = "az") => {
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.method === "PUT") {
        const body = JSON.parse(String(init.body)); sent.push(body)
        return new Response(JSON.stringify({ success: true, data: { id: "voip-1", settings: body.settings } }), { status: 200 })
      }
      return new Response(JSON.stringify({ success: true, data: { id: "voip-1", isActive: true, orderLine: null, ...config } }), { status: 200 })
    }))
    await act(async () => {
      root.render(createElement(NextIntlClientProvider, { locale, messages, onError: (error: Error) => { throw error },
        children: createElement(VoipSettingsPage) } as ComponentProps<typeof NextIntlClientProvider>))
    })
    await settle()
  }
  const tile = (id: string) => container.querySelector(`[data-wall-tile="${id}"]`) as HTMLElement | null
  const panel = (id: string) => container.querySelector(`[data-wall-panel="${id}"]`) as HTMLElement
  const press = (element: Element) => act(async () => { (element as HTMLElement).click() })
  const open = (id: string) => press(tile(id)!.querySelector("button[aria-expanded]")!)
  const state = (id: string) => container.querySelector(`[data-testid="voip-tile-state-${id}"]`)?.textContent
  const mark = (id: string) => container.querySelector(`[data-testid="voip-tile-mark-${id}"]`)?.getAttribute("data-mark") ?? null
  const button = (text: string) => [...container.querySelectorAll("button")].find((item) => item.textContent?.trim() === text) as HTMLButtonElement | undefined

  beforeEach(() => {
    sent = []
    container = document.createElement("div")
    document.body.appendChild(container)
    root = createRoot(container)
    ;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  })
  afterEach(() => { act(() => root.unmount()); container.remove(); vi.unstubAllGlobals(); window.history.replaceState(null, "", "/") })

  it("puts every value the page saves on exactly one tile", () => {
    const onTiles = VOIP_WALL_TILES.flatMap((entry) => entry.keys)
    expect([...onTiles].sort()).toEqual([...VOIP_VALUE_KEYS].sort())
    expect(new Set(onTiles).size).toBe(onTiles.length)
    // A tile's own switch is one of its values.
    for (const entry of VOIP_WALL_TILES) if (entry.switchKey) expect(entry.keys).toContain(entry.switchKey)
  })

  it("shows the blocks and their tiles with what is set now, and opens one tile's settings at a time", async () => {
    await mount({ settings: STATION })
    expect([...container.querySelectorAll("[data-wall-category]")].map((block) => block.getAttribute("data-wall-category"))).toEqual(["line", "ai", "after", "recording"])
    expect(container.querySelectorAll("[data-wall-tile]")).toHaveLength(VOIP_WALL_TILES.length)
    expect(state("provider")).toBe(az.voipSettings.asterisk)
    expect(state("connection")).toBe(az.voipSettings.wall.s.connectionFilled)
    expect(state("whoAnswers")).toBe(az.voipSettings.wall.s.answersAi)
    expect(state("knowledge")).toBe(az.voipSettings.wall.s.knowledgeEmpty)
    expect(state("operatorAnalysis")).toBe(az.voipSettings.wall.s.off)

    // Nothing is open at first; every panel is there, hidden.
    expect([...container.querySelectorAll("[data-wall-panel]")].every((section) => (section as HTMLElement).hidden)).toBe(true)
    await open("operatorAnalysis")
    expect(panel("operatorAnalysis").hidden).toBe(false)
    expect(panel("operatorAnalysis").textContent).toContain(az.voipSettings.operatorCallAnalysisNotice)
    await open("greeting")
    expect(panel("operatorAnalysis").hidden).toBe(true)
    expect(panel("greeting").hidden).toBe(false)
    expect(tile("greeting")!.getAttribute("data-open")).toBe("true")
    await press(container.querySelector('[data-testid="voip-panel-close-greeting"]')!)
    expect(panel("greeting").hidden).toBe(true)
  })

  it("turns a setting on from its tile, marks the tile until it is saved, and «Undo» brings back what was loaded", async () => {
    await mount({ settings: STATION })
    expect(container.querySelector('[data-testid="voip-settings-save-bar"]')!.textContent).toContain(az.voipSettings.wall.allSaved)
    const quick = tile("operatorAnalysis")!.querySelector('[data-tile-switch="operatorCallAnalysis"]') as HTMLElement
    await press(quick)
    expect(quick.getAttribute("aria-checked")).toBe("true")
    expect(state("operatorAnalysis")).toBe(az.voipSettings.wall.s.on)
    expect(mark("operatorAnalysis")).toBe("unsaved")
    // The same value in the panel, and what follows from it in a sentence.
    expect(container.querySelector("#operator-call-analysis")!.getAttribute("aria-checked")).toBe("true")
    expect(container.querySelector('[data-testid="voip-tile-now-operatorAnalysis"]')!.textContent).toContain(az.voipSettings.wall.n.operatorAnalysis.on)
    expect(container.querySelector('[data-testid="voip-tile-now-whoAnswers"]')!.textContent).toContain(az.voipSettings.wall.n.whoAnswers.ai)
    expect(container.querySelector('[data-testid="voip-settings-save-bar"]')!.textContent).toContain(az.voipSettings.wall.dirty)

    await press(button(az.voipSettings.wall.cancel)!)
    expect(quick.getAttribute("aria-checked")).toBe("false")
    expect(mark("operatorAnalysis")).toBeNull()

    await press(quick)
    await press(button(az.voipSettings.save)!)
    await settle()
    expect(sent[0].settings).toMatchObject({ provider: "asterisk", operatorCallAnalysis: true, voiceAgentPrompt: "Qaydalar" })
    expect(mark("operatorAnalysis")).toBeNull()
    expect(button(az.voipSettings.wall.cancel)).toBeUndefined()
  })

  it("marks a value that cannot be saved on its tile, and does not save it", async () => {
    await mount({ settings: STATION })
    await open("knowledge")
    const rules = container.querySelector("#voice-agent-prompt") as HTMLTextAreaElement
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(rules, "  ")
      rules.dispatchEvent(new Event("input", { bubbles: true }))
    })
    expect(mark("knowledge")).toBe("mistake")
    expect(button(az.voipSettings.save)!.disabled).toBe(true)
    expect(container.querySelector('[data-testid="voip-settings-save-bar"]')!.textContent).toContain(az.voipSettings.voiceAgentRulesRequired)
  })

  it("says why a setting does not work yet, instead of a switch that does nothing", async () => {
    await mount({ settings: { ...STATION, inboundAnswerMode: "human" } })
    expect(state("aiLeads")).toBe(az.voipSettings.wall.s.needsAi)
    expect(tile("aiLeads")!.querySelector("[data-tile-switch]")).toBeNull()
    await open("aiLeads")
    expect(panel("aiLeads").textContent).toContain(az.voipSettings.wall.needsAiNote)
    await press(button(az.voipSettings.wall.goWhoAnswers)!)
    expect(panel("whoAnswers").hidden).toBe(false)
  })

  it("says incoming calls work when only the station's address for calling out is missing", async () => {
    // Zeytun, 2026-12-21: the order line answers calls, and the tile said only «Doldurulmayıb».
    const noAri = { ...STATION, ariHost: "", username: "", password: "" }
    await mount({ settings: noAri, orderLine: { opening: "Salam, Zeytun." } })
    expect(state("connection")).toBe(az.voipSettings.wall.s.connectionIncomingOnly)
    await open("connection")
    expect(panel("connection").textContent).toContain(az.voipSettings.wall.n.connection.incomingOnly)
    act(() => root.unmount()); root = createRoot(container)

    // The AI answering incoming calls is incoming at work too.
    await mount({ settings: noAri })
    expect(state("connection")).toBe(az.voipSettings.wall.s.connectionIncomingOnly)
    act(() => root.unmount()); root = createRoot(container)

    // Nothing takes incoming calls, or telephony is off: then it is simply not filled in.
    await mount({ settings: { ...noAri, voiceAgentEnabled: false } })
    expect(state("connection")).toBe(az.voipSettings.wall.s.connectionEmpty)
    act(() => root.unmount()); root = createRoot(container)
    await mount({ settings: noAri, isActive: false, orderLine: { opening: "Salam, Zeytun." } })
    expect(state("connection")).toBe(az.voipSettings.wall.s.connectionEmpty)
  })

  it("does not offer on another provider what only the station line does", async () => {
    await mount({ settings: { provider: "twilio", accountSid: "AC1", authToken: "t", voiceAgentEnabled: false } })
    for (const id of ["whoAnswers", "greeting", "aiCalls", "aiLeads", "phoneBooking", "operatorAnalysis"]) expect(tile(id), id).toBeNull()
    for (const id of ["provider", "connection", "numbers", "hours", "active", "whatsapp", "aiOperator", "knowledge", "recordCalls"]) expect(tile(id), id).not.toBeNull()
    expect(container.querySelector('[data-testid="voip-station-only"]')!.textContent).toBe(az.voipSettings.wall.stationOnly)
    expect(state("provider")).toBe(az.voipSettings.twilio)
  })

  it("finds a tile by its words, whatever letters were typed", async () => {
    await mount({ settings: STATION })
    expect(foldVoipText("Zəng saatları")).toBe("zeng saatlari")
    const search = container.querySelector('[data-testid="voip-settings-search"]') as HTMLInputElement
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(search, "zeng saat")
      search.dispatchEvent(new Event("input", { bubbles: true }))
    })
    expect(tile("hours")!.className).not.toContain("opacity-35")
    expect(tile("provider")!.className).toContain("opacity-35")
  })

  it("opens the tile a link names", async () => {
    window.history.replaceState(null, "", "/settings/voip?open=operatorAnalysis")
    await mount({ settings: STATION })
    expect(panel("operatorAnalysis").hidden).toBe(false)
  })

  it("says it in every language", async () => {
    for (const [locale, messages] of [["ru", ru], ["en", en], ["az", az]] as const) {
      await mount({ settings: STATION }, messages, locale)
      for (const entry of VOIP_WALL_TILES) {
        expect(container.textContent).toContain(messages.voipSettings.wall.t[entry.id as keyof typeof messages.voipSettings.wall.t])
        expect(container.textContent).toContain(messages.voipSettings.wall.w[entry.id as keyof typeof messages.voipSettings.wall.w])
      }
      act(() => root.unmount()); root = createRoot(container)
    }
  })
})
