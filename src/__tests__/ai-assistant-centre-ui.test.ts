// @vitest-environment jsdom
/** Da Vinci's window: in the centre when it is opened, at the side when a record is opened out of an answer; the past
 *  conversations on its left, and an answer that lands in its own conversation whichever one is open. */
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
const OLD = "33333333-3333-4333-8333-333333333333"
/** The server's side of the list. */
let past: Array<{ id: string; title: string; lastAt: string }> = []
let turns: Record<string, unknown[]> = {}
const deleted: string[] = []
let hold: Promise<void> | null = null
const shown = () => host.querySelector('[data-testid="ai-conversations"]')
const press = async (label: string, within: ParentNode = host) => {
  const button = [...within.querySelectorAll("button")].find((one) => one.textContent === label || one.getAttribute("aria-label") === label)
  if (!button) throw new Error(`no button «${label}» in: ${host.textContent}`)
  await act(async () => { button.click() })
  await flush()
}
const place = () => host.querySelector('[data-testid="ai-assistant-frame"]')?.getAttribute("data-place")
const flush = async () => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise((done) => setTimeout(done, 20)) }) }

beforeEach(async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  document.cookie = "NEXT_LOCALE=en"
  window.matchMedia = ((query: string) => ({ matches: query.includes("min-width") })) as never
  Element.prototype.scrollIntoView = () => {}
  asked.length = 0
  push.mockClear()
  past = [{ id: OLD, title: "Gəlirə görə ən yaxşı müştərilər", lastAt: new Date().toISOString() }]
  turns = { [OLD]: [{ id: "t1", question: "Gəlirə görə ən yaxşı müştərilər", reply: "Birinci — Nur Klinikası.", askedAt: "2026-12-10T08:00:00Z", answeredAt: "2026-12-10T08:00:09Z" }] }
  deleted.length = 0
  hold = null
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const id = url.startsWith("/api/v1/ai/conversations/") ? url.split("/").at(-1)! : null
    if (id && init?.method === "DELETE") { deleted.push(id); return Response.json({ success: true }) }
    if (id) return turns[id] ? Response.json({ data: { id, turns: turns[id] } }) : Response.json({ error: "Conversation not found" }, { status: 404 })
    if (url.startsWith("/api/v1/ai/conversations")) return Response.json({ data: { conversations: past, more: false } })
    const body = JSON.parse(String(init!.body))
    asked.push(body)
    await hold
    return Response.json({ data: {
      conversation: { id: body.conversationId, title: body.message, lastAt: new Date().toISOString() },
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
    // The text of an answer is a file of its own, fetched when the window opens.
    await act(async () => { await vi.waitFor(() => expect(answer.textContent).toContain("Üç açıq sövdələşmə var.")) })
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

  it("opens a record named in the answer, and the section the answer came from, with the conversation kept aside", async () => {
    turns = { [OLD]: [{ id: "t1", question: "Satışlar", reply: "Ən böyüyü [Nur Klinikası](/deals/d7), [sayt](https://evil.test).", links: [{ href: "/deals", label: "Bütün sövdələşmələr" }], askedAt: "2026-12-10T08:00:00Z", answeredAt: "2026-12-10T08:00:09Z" }] }
    await act(async () => { window.dispatchEvent(new CustomEvent("davinci:open")) })
    await flush()
    await press("Gəlirə görə ən yaxşı müştərilər", shown()!)
    const answer = host.querySelector('[data-testid="ai-answer"]')!
    expect([...answer.querySelectorAll("a")].map((link) => link.getAttribute("href"))).toEqual(["/deals/d7"])
    await act(async () => { answer.querySelector("a")!.click() })
    expect(push).toHaveBeenLastCalledWith("/deals/d7")
    expect(place()).toBe("side")
    await press("Bütün sövdələşmələr", host.querySelector('[data-testid="ai-sections"]')!)
    expect(push).toHaveBeenLastCalledWith("/deals")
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

  it("stands the past conversations on the left; one of them opens as it was and goes on", async () => {
    await act(async () => { window.dispatchEvent(new CustomEvent("davinci:open")) })
    await flush()
    expect(shown()!.textContent).toContain("Today")
    await press("Gəlirə görə ən yaxşı müştərilər", shown()!)
    expect(host.querySelector('[data-testid="ai-answer"]')!.textContent).toContain("Birinci — Nur Klinikası.")
    expect(host.querySelector('[aria-current="true"]')!.textContent).toBe("Gəlirə görə ən yaxşı müştərilər")
    // Asked another day: the day is named, not only the hour.
    expect(host.querySelector("time")!.textContent).toMatch(/10/)

    await act(async () => { window.dispatchEvent(new CustomEvent("davinci:open", { detail: { query: "Yeni sual" } })) })
    await flush()
    // The home page opens its own conversation: nothing of the old one goes with the question.
    expect(asked.at(-1)).toMatchObject({ message: "Yeni sual", history: [] })
    expect(asked.at(-1)!.conversationId).not.toBe(OLD)
    expect([...shown()!.querySelectorAll("li")].map((row) => row.textContent)).toEqual(["Yeni sual", "Gəlirə görə ən yaxşı müştərilər"])
  })

  it("puts an answer into the conversation it was asked in, whichever is open when it comes", async () => {
    let come = () => {}
    hold = new Promise((done) => { come = () => done() })
    await act(async () => { window.dispatchEvent(new CustomEvent("davinci:open", { detail: { query: "Uzun sual" } })) })
    await flush()
    const asking = String(asked[0].conversationId)
    await press("Gəlirə görə ən yaxşı müştərilər", shown()!)
    come()
    await flush()
    expect(host.querySelectorAll('[data-testid="ai-answer"]')).toHaveLength(1)
    expect(host.querySelector('[data-testid="ai-answer"]')!.textContent).toContain("Birinci — Nur Klinikası.")
    turns[asking] = [{ id: "t2", question: "Uzun sual", reply: "Üç açıq sövdələşmə var.", askedAt: new Date().toISOString(), answeredAt: new Date().toISOString() }]
    await press("Uzun sual", shown()!)
    expect(host.querySelector('[data-testid="ai-answer"]')!.textContent).toContain("Üç açıq sövdələşmə var.")
  })

  it("deletes a conversation only after it was asked again, and says when one did not open", async () => {
    past.push({ id: "gone", title: "Köhnə", lastAt: "2026-11-01T08:00:00Z" })
    await act(async () => { window.dispatchEvent(new CustomEvent("davinci:open")) })
    await flush()
    await press("Köhnə", shown()!)
    expect(host.textContent).toContain("This conversation did not open.")
    await press("Delete conversation: Köhnə", shown()!)
    expect(deleted).toEqual([])
    await press("Delete", shown()!)
    expect(deleted).toEqual(["gone"])
    expect(shown()!.textContent).not.toContain("Köhnə")
    expect(host.textContent).toContain("What would you like to know about your CRM?")
  })

  it("on a phone shows the list in the conversation's place, and the conversation again after a choice", async () => {
    window.matchMedia = (() => ({ matches: false })) as never
    await act(async () => root.render(createElement("div")))
    await act(async () => root.render(createElement(AiAssistantPanel, { showFloatingLauncher: false })))
    await act(async () => { window.dispatchEvent(new CustomEvent("davinci:open")) })
    await flush()
    expect(shown()).toBeNull()
    await press("Conversations")
    await press("Gəlirə görə ən yaxşı müştərilər", shown()!)
    expect(shown()).toBeNull()
    expect(host.querySelector('[data-testid="ai-answer"]')!.textContent).toContain("Nur Klinikası")
  })
})
