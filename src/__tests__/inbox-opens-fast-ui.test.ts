// @vitest-environment jsdom
/**
 * The inbox opens without waiting for what nobody sees yet (2027-01-01; on the released build the list was asked for
 * 2.8 s after the navigation and then drawn whole in one piece of 1.3 s).
 *
 *  - a tab loaded on /inbox asks for the list while the page is still loading, and the page does not ask twice;
 *  - a message that came between that early answer and the stream's first look is not lost;
 *  - a long list draws its first rows and adds the rest as the reader comes near the end.
 */
import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const stable = vi.hoisted(() => ({
  session: { data: { user: { id: "u-me", role: "admin", organizationId: "org-1" } }, status: "authenticated" },
  router: { push: () => {}, replace: () => {}, refresh: () => {}, prefetch: () => {} },
  params: new URLSearchParams(),
  early: null as unknown,
}))
vi.mock("next-auth/react", () => ({ useSession: () => stable.session }))
vi.mock("next/navigation", () => ({ useRouter: () => stable.router, usePathname: () => "/inbox", useSearchParams: () => stable.params }))
vi.mock("next-intl", () => {
  const t = Object.assign((key: string) => key, { rich: (key: string) => key, raw: (key: string) => key, has: () => true })
  return { useTranslations: () => t, useLocale: () => "az" }
})
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() } }))
vi.mock("@/components/help/help-button", () => ({ HelpButton: () => null }))
vi.mock("@/lib/inbox/early-list", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  takeEarlyInboxList: async () => { const taken = stable.early; stable.early = null; return taken },
}))

import InboxPage from "@/app/(dashboard)/inbox/page"

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const AT = Date.parse("2027-01-01T08:00:00.000Z")
const conversation = (n: number) => ({
  socialConversationId: `sc-${n}`, contactId: null, contactName: `Müştəri ${n}`, channels: ["whatsapp"], lastChannel: "whatsapp",
  lastMessage: `mesaj ${n}`, lastMessageAt: new Date(AT - n * 60_000).toISOString(), messageCount: 1, unreadCount: 0, status: "open", participants: [],
  messages: [{ id: `m-${n}`, direction: "inbound", channelType: "whatsapp", from: "x", to: "y", body: "b", status: "read", createdAt: new Date(AT - n * 60_000).toISOString() }],
})
const answer = (count: number) => ({ success: true, data: { conversations: Array.from({ length: count }, (_, n) => conversation(n)), channels: [], stats: { totalMessages: count, inbound: count, outbound: 0, conversations: count } } })

let container: HTMLDivElement
let root: Root
let asked: number
let served: number
let streams: Array<Record<string, (event: { data: string }) => void>>
let nearEnd: Array<(entries: Array<{ isIntersecting: boolean }>) => void>

const settle = async () => { for (let i = 0; i < 8; i += 1) await act(async () => { await Promise.resolve() }) }
const rows = () => container.querySelectorAll('[data-testid="inbox-conversation-preview"]').length
const open = async () => { await act(async () => { root.render(createElement(InboxPage)) }); await settle() }
const connected = async (latestMs: number | null) => {
  await act(async () => { streams.at(-1)!.connected({ data: JSON.stringify({ type: "connected", latestMs }) }) })
  await settle()
}

beforeEach(() => {
  asked = 0; served = 3; streams = []; nearEnd = []; stable.early = null
  Element.prototype.scrollIntoView = () => {}
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} })
  vi.stubGlobal("IntersectionObserver", class {
    constructor(private readonly told: (entries: Array<{ isIntersecting: boolean }>) => void) {}
    observe() { nearEnd.push(this.told) }
    unobserve() {}
    disconnect() { nearEnd = nearEnd.filter((told) => told !== this.told) }
  })
  vi.stubGlobal("EventSource", class {
    heard: Record<string, (event: { data: string }) => void> = {}
    constructor(url: string) { if (url === "/api/v1/inbox/stream") streams.push(this.heard) }
    addEventListener(kind: string, told: (event: { data: string }) => void) { this.heard[kind] = told }
    close() {}
  })
  vi.stubGlobal("fetch", vi.fn(async (input: string) => {
    const url = String(input)
    const body = url === "/api/v1/inbox" ? (asked += 1, answer(served)) : { success: true, data: [] }
    return new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } })
  }))
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
})
afterEach(async () => {
  await act(async () => { root.unmount() })
  container.remove()
  vi.unstubAllGlobals()
})

describe("opening the inbox", () => {
  it("shows the list asked for while the page was loading, without asking again", async () => {
    stable.early = answer(2)
    await open()
    expect(rows()).toBe(2)
    expect(asked).toBe(0)
    await connected(AT)
    expect(asked).toBe(0)
  })

  it("re-reads once when a message came after the early answer", async () => {
    stable.early = answer(2)
    await open()
    await connected(AT + 1000)
    expect(asked).toBe(1)
    expect(rows()).toBe(3)
    await connected(AT + 2000)
    expect(asked).toBe(1)
  })

  it("asks itself when there is no early answer, or it was refused", async () => {
    await open()
    expect([asked, rows()]).toEqual([1, 3])
  })

  it("draws the first rows of a long list and the rest on the way to its end", async () => {
    served = 130
    await open()
    expect(rows()).toBe(30)
    const reach = async () => { await act(async () => { nearEnd.at(-1)!([{ isIntersecting: true }]) }) }
    await reach()
    expect(rows()).toBe(90)
    await reach()
    expect(rows()).toBe(130)
    expect(nearEnd).toEqual([])
  })
})

describe("the early question", () => {
  const load = async (path: string, response: () => Promise<Response>) => {
    window.history.replaceState(null, "", path)
    const fetched = vi.fn(response)
    vi.stubGlobal("fetch", fetched)
    vi.resetModules()
    const early = await vi.importActual<typeof import("@/lib/inbox/early-list")>("@/lib/inbox/early-list")
    return { fetched, early }
  }
  afterEach(() => { window.history.replaceState(null, "", "/"); vi.useRealTimers() })

  it("is asked once, on a tab loaded on the inbox only, and answers once", async () => {
    const { fetched, early } = await load("/inbox?conversation=sc-1", async () => new Response(JSON.stringify(answer(1))))
    expect(fetched.mock.calls).toEqual([["/api/v1/inbox"]])
    expect(await early.takeEarlyInboxList()).toMatchObject({ success: true })
    expect(await early.takeEarlyInboxList()).toBeNull()
    expect((await load("/dashboard", async () => new Response("{}"))).fetched).not.toHaveBeenCalled()
  })

  it("gives way to the page's own question when it failed or grew old", async () => {
    expect(await (await load("/inbox", async () => new Response("{}", { status: 401 }))).early.takeEarlyInboxList()).toBeNull()
    expect(await (await load("/inbox", async () => { throw new Error("offline") })).early.takeEarlyInboxList()).toBeNull()
    const { early } = await load("/inbox", async () => new Response(JSON.stringify(answer(1))))
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 16_000 })
    expect(await early.takeEarlyInboxList()).toBeNull()
  })
})
