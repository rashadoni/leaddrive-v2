// @vitest-environment jsdom
/**
 * The inbox opens without drawing and asking for more than the first screen needs (2027-01-01: seven seconds on a slow
 * computer, of which the server took 0.3). The real page, in jsdom.
 */
import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { readFileSync } from "node:fs"

type Messages = { [key: string]: string | Messages }
const az = JSON.parse(readFileSync("messages/az.json", "utf8")) as Messages

const stable = vi.hoisted(() => ({
  session: { data: { user: { id: "u-me", role: "admin" } }, status: "authenticated" },
  router: { push: () => {}, replace: () => {}, refresh: () => {}, prefetch: () => {} },
  listeners: new Set<() => void>(),
}))
vi.mock("next-auth/react", () => ({ useSession: () => stable.session }))
vi.mock("next/navigation", async () => {
  const { useMemo, useSyncExternalStore } = await import("react")
  return {
    useRouter: () => stable.router,
    usePathname: () => "/inbox",
    // Next's own hook follows pushState and replaceState alike.
    useSearchParams: () => {
      const search = useSyncExternalStore(
        (told) => { stable.listeners.add(told); return () => { stable.listeners.delete(told) } },
        () => window.location.search,
      )
      return useMemo(() => new URLSearchParams(search), [search])
    },
  }
})
vi.mock("next-intl", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next-intl")>()
  const translate = (namespace: string) => actual.createTranslator({
    locale: "az", messages: az as never, namespace: (namespace || undefined) as never, onError: () => {},
  })
  const translators = new Map<string, ReturnType<typeof translate>>()
  return {
    useTranslations: (namespace = "") => {
      if (!translators.has(namespace)) translators.set(namespace, translate(namespace))
      return translators.get(namespace)!
    },
    useLocale: () => "az",
  }
})
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() } }))
vi.mock("@/components/help/help-button", () => ({ HelpButton: () => null }))

import { askFirstListEarly, takeFirstList } from "@/lib/inbox/first-list"
import InboxV2Page from "@/app/(dashboard)/inbox/page"

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const now = new Date().toISOString()
const conversation = (id: string, name: string, channel: string, over: Record<string, unknown> = {}) => ({
  socialConversationId: id, contactId: null, contactName: name, channels: [channel], lastChannel: channel, lastMessageAt: now,
  messageCount: 1, unreadCount: 1, status: "open", participants: [],
  messages: [{ id: `${id}-m1`, direction: "inbound", channelType: channel, from: name, to: "firma", body: `${name} yazır`, status: "received", createdAt: now }],
  ...over,
})
const PEOPLE = Array.from({ length: 120 }, (_, i) => conversation(`sc-${i}`, `Müştəri ${i}`, "whatsapp"))

let container: HTMLDivElement
let root: Root
let lists: number
let nearEnd: (() => void) | null
let refuse: boolean
const json = (data: unknown, status = 200) => new Response(JSON.stringify({ success: status === 200, data }), { status, headers: { "content-type": "application/json" } })

beforeEach(() => {
  Element.prototype.scrollIntoView = () => {}
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} })
  vi.stubGlobal("IntersectionObserver", class {
    constructor(private tell: (entries: Array<{ isIntersecting: boolean }>) => void) {}
    observe() { nearEnd = () => this.tell([{ isIntersecting: true }]) }
    unobserve() {}
    disconnect() { nearEnd = null }
  })
  window.history.replaceState(null, "", "/inbox")
  lists = 0; nearEnd = null; refuse = false
  vi.stubGlobal("fetch", vi.fn(async (input: string) => {
    const url = String(input)
    if (url === "/api/v1/inbox") {
      lists += 1
      if (refuse) { refuse = false; return json(null, 503) }
      return json({ conversations: PEOPLE, channels: [], stats: { totalMessages: 120, inbound: 120, outbound: 0, conversations: 120 } })
    }
    return json([])
  }))
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
})
afterEach(async () => {
  act(() => root.unmount())
  container.remove()
  await takeFirstList()
  window.history.replaceState(null, "", "/")
  vi.unstubAllGlobals()
})

async function flush() { for (let i = 0; i < 8; i++) await act(async () => { await Promise.resolve() }) }
async function open() { await act(async () => { root.render(createElement(InboxV2Page)) }); await flush() }
const drawn = () => container.querySelectorAll('[data-testid="inbox-conversation-preview"]').length

describe("the inbox opens with the first screen", () => {
  it("draws the first rows at once and the rest as the reader comes near the end", async () => {
    await open()
    expect(drawn()).toBe(30)
    for (const rows of [70, 110, 120]) {
      await act(async () => { nearEnd!() })
      expect(drawn()).toBe(rows)
    }
    expect(container.querySelector('[data-testid="inbox-list-more"]')).toBeNull()
  })

  it("draws the whole list where the browser cannot say that the end is near", async () => {
    vi.stubGlobal("IntersectionObserver", undefined)
    delete (window as { IntersectionObserver?: unknown }).IntersectionObserver
    await open()
    expect(drawn()).toBe(120)
  })

  it("asks for the list once: the answer already on its way is the one that is shown", async () => {
    askFirstListEarly()
    expect(lists).toBe(1)
    await open()
    expect(lists).toBe(1)
    expect(drawn()).toBe(30)
  })

  it("asks again when the early answer was refused", async () => {
    refuse = true
    askFirstListEarly()
    await open()
    expect(lists).toBe(2)
    expect(drawn()).toBe(30)
  })

  it("does not ask early on another page, nor give out an old answer", async () => {
    window.history.replaceState(null, "", "/dashboard")
    askFirstListEarly()
    expect(lists).toBe(0)
    window.history.replaceState(null, "", "/inbox")
    askFirstListEarly()
    const later = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 60_000)
    expect(await takeFirstList()).toBeNull()
    later.mockRestore()
  })
})
