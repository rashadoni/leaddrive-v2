// @vitest-environment jsdom
/** Da Vinci's window: in the centre when it is opened, at the side when a record is opened out of an answer. */
import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const push = vi.hoisted(() => vi.fn())
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }))
vi.mock("next-intl", () => ({ useTranslations: () => (key: string) => key }))
vi.mock("@/components/help/help-button", () => ({ HelpButton: () => null }))

import { AiAssistantPanel } from "@/components/ai-assistant-panel"

let root: Root
let host: HTMLDivElement
const asked: Array<Record<string, unknown>> = []
const place = () => host.querySelector('[data-testid="ai-assistant-frame"]')?.getAttribute("data-place")
const flush = async () => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise((done) => setTimeout(done, 20)) }) }

beforeEach(async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  document.cookie = "NEXT_LOCALE=en"
  window.matchMedia = ((query: string) => ({ matches: query.includes("min-width") })) as never
  Element.prototype.scrollIntoView = () => {}
  asked.length = 0
  push.mockClear()
  vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => {
    asked.push(JSON.parse(String(init.body)))
    return Response.json({ data: {
      reply: "Üç açıq sövdələşmə var.\n\n---\n\n**Nə edilib**",
      queryResult: { entityType: "deals", columns: [{ key: "name", label: "Ad", labelKey: "name", type: "text" }], rows: [{ id: "d1", href: "/deals/d1", cells: { name: "Nur Klinikası" } }], total: 1, returned: 1, truncated: false },
    } })
  }))
  host = document.body.appendChild(document.createElement("div"))
  root = createRoot(host)
  await act(async () => root.render(createElement(AiAssistantPanel, { showFloatingLauncher: false })))
})
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals() })

describe("Da Vinci's window", () => {
  it("opens in the centre with the question of the home page, and moves aside for a record", async () => {
    await act(async () => { window.dispatchEvent(new CustomEvent("davinci:open", { detail: { query: "Satışlarda vəziyyət necədi" } })) })
    expect(place()).toBe("centre")
    expect(host.querySelector('[role="dialog"]')?.getAttribute("aria-modal")).toBe("true")
    await flush()
    expect(asked.map((body) => body.message)).toEqual(["Satışlarda vəziyyət necədi"])
    const answer = host.querySelector('[data-testid="ai-answer"]')!
    expect(answer.textContent).toContain("Üç açıq sövdələşmə var.")
    expect(answer.textContent).not.toContain("---")

    await act(async () => { answer.querySelector<HTMLElement>('tr[role="link"]')!.click() })
    expect(push).toHaveBeenCalledWith("/deals/d1")
    expect(place()).toBe("side")
    expect(host.querySelector('[data-testid="ai-answer"]')?.textContent).toContain("Üç açıq sövdələşmə var.")

    // Asked again from the home page: the centre, with the conversation kept.
    await act(async () => { window.dispatchEvent(new CustomEvent("davinci:open")) })
    expect(place()).toBe("centre")
    expect(host.querySelectorAll('[data-testid="ai-question"]')).toHaveLength(1)
  })

  it("asks a ready question on one press, and closes by a click beside the window", async () => {
    await act(async () => { window.dispatchEvent(new CustomEvent("davinci:open")) })
    const ready = [...host.querySelectorAll("button")].find((button) => button.textContent === "Which deals are at risk?")!
    await act(async () => { ready.click() })
    await flush()
    expect(asked.map((body) => body.message)).toEqual(["Which deals are at risk?"])
    await act(async () => { host.querySelector('[data-testid="ai-assistant-frame"]')!.dispatchEvent(new MouseEvent("mousedown", { bubbles: true })) })
    expect(host.querySelector('[role="dialog"]')).toBeNull()
  })
})
