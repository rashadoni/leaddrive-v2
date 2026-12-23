// @vitest-environment jsdom
/**
 * A notification about a customer opens his conversation wherever it is pressed — in the inbox itself too.
 *
 * Found while filming «Cavabsız müştəri xəbərdarlığı» (2026-12-23): standing in the inbox, the leader pressed
 * «Müştəri 14 dəq cavabsızdır», the address became /inbox?conversation=…, and nothing opened. The page read the
 * address once, on its first list. The real page, in jsdom; the address moves the way Next moves it.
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

import InboxV2Page from "@/app/(dashboard)/inbox/page"

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const now = new Date().toISOString()
const conversation = (id: string, name: string, channel: string, over: Record<string, unknown> = {}) => ({
  socialConversationId: id, contactId: null, contactName: name, channels: [channel], lastChannel: channel, lastMessageAt: now,
  messageCount: 1, unreadCount: 1, status: "open", participants: [],
  messages: [{ id: `${id}-m1`, direction: "inbound", channelType: channel, from: name, to: "firma", body: `${name} yazır`, status: "received", createdAt: now }],
  ...over,
})
const MURAD = conversation("sc-murad", "Murad", "whatsapp")
const NERGIZ = conversation("sc-nergiz", "Nərgiz", "instagram")

let container: HTMLDivElement
let root: Root
let listed: ReturnType<typeof conversation>[]
let asked: string[]
const replaceState = window.history.replaceState.bind(window.history)

const json = (data: unknown) => new Response(JSON.stringify({ success: true, data }), { headers: { "content-type": "application/json" } })

beforeEach(() => {
  Element.prototype.scrollIntoView = () => {}
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} })
  replaceState(null, "", "/inbox")
  window.history.replaceState = (state, title, url) => { replaceState(state, title, url); for (const told of [...stable.listeners]) told() }
  listed = [MURAD, NERGIZ]
  asked = []
  vi.stubGlobal("fetch", vi.fn(async (input: string) => {
    const url = String(input)
    if (url === "/api/v1/inbox" || url.startsWith("/api/v1/inbox?")) {
      asked.push(url)
      const channel = new URLSearchParams(url.split("?")[1] ?? "").get("channel")
      const rows = listed.filter((row) => !channel || row.channels.includes(channel))
      return json({ conversations: rows, channels: [], stats: { totalMessages: 2, inbound: 2, outbound: 0, conversations: 2 } })
    }
    // A company without telephony: every call route answers 403.
    if (url.startsWith("/api/v1/calls")) return new Response(JSON.stringify({ error: "Forbidden" }), { status: 403, headers: { "content-type": "application/json" } })
    return json([])
  }))
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
  window.history.replaceState = replaceState
  replaceState(null, "", "/")
  vi.unstubAllGlobals()
})

async function flush() {
  for (let i = 0; i < 8; i++) await act(async () => { await Promise.resolve() })
}
async function open() {
  await act(async () => { root.render(createElement(InboxV2Page)) })
  await flush()
}
/** The bell: `router.push` of the notification's address. */
async function pressNotification(id: string) {
  const before = window.location.href
  window.history.pushState(null, "", `/inbox?conversation=${id}`)
  // The same address again is no navigation for Next: nobody is told.
  await act(async () => { if (window.location.href !== before) for (const told of [...stable.listeners]) told() })
  await flush()
}
async function press(element: Element) {
  await act(async () => { element.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true })) })
  await flush()
}
const thread = () => container.querySelector('[data-testid="inbox-thread-header"]')?.textContent ?? null
const row = (name: string) => [...container.querySelectorAll('[data-testid="inbox-conversation-list"] [role="button"]')].find((el) => el.textContent?.includes(name)) ?? null
const reply = () => container.querySelector<HTMLTextAreaElement>('[data-testid="inbox-reply-box"]')
async function type(text: string) {
  const box = reply()!
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(box, text)
    box.dispatchEvent(new Event("input", { bubbles: true }))
  })
}

describe("a notification pressed in the inbox", () => {
  it("opens the conversation it is about, and what was being written to another customer does not follow", async () => {
    await open()
    expect(thread(), "nothing is open yet").toBeNull()
    await pressNotification("sc-murad")
    expect(thread()).toContain("Murad")

    await type("Murad üçün yazılan mətn")
    expect(reply()!.value).toBe("Murad üçün yazılan mətn")
    await pressNotification("sc-nergiz")
    expect(thread()).toContain("Nərgiz")
    expect(reply()!.value, "the draft was for Murad").toBe("")
  })

  it("opens again on the same notification after another conversation was chosen by hand", async () => {
    await open()
    await pressNotification("sc-murad")
    await press(row("Nərgiz")!)
    expect(thread()).toContain("Nərgiz")
    expect(window.location.search, "the address no longer names a thread that is not open").toBe("")
    await pressNotification("sc-murad")
    expect(thread()).toContain("Murad")
  })

  it("opens a conversation the list was hiding: another channel's, or a closed one", async () => {
    listed = [NERGIZ, { ...MURAD, status: "resolved" }]
    await open()
    expect(row("Murad"), "a closed one is not among the open").toBeNull()
    await pressNotification("sc-murad")
    expect(thread()).toContain("Murad")
  })

  it("asks for the list once when the conversation is newer than it, and stops there", async () => {
    listed = [NERGIZ]
    await open()
    listed = [NERGIZ, MURAD]
    await pressNotification("sc-murad")
    expect(thread()).toContain("Murad")

    const settled = asked.length
    await pressNotification("sc-nobody")
    expect(asked.length - settled, "a conversation that is nowhere costs one more request, not a loop").toBe(1)
    expect(thread(), "and what was open stays open").toContain("Murad")
  })

  it("opens from the address the page was loaded with, as before", async () => {
    replaceState(null, "", "/inbox?conversation=sc-nergiz")
    await open()
    expect(thread()).toContain("Nərgiz")
    expect(window.location.search, "a reload keeps the thread").toBe("?conversation=sc-nergiz")
  })
})

describe("a WhatsApp conversation of a company without telephony", () => {
  it("shows no call button and no «Forbidden» over the messages", async () => {
    listed = [{ ...MURAD, messages: [{ ...MURAD.messages[0], from: "+994551000001" }], contactPhone: "+994551000001" } as typeof MURAD]
    await open()
    await pressNotification("sc-murad")
    expect(thread()).toContain("Murad")
    const checks = vi.mocked(fetch).mock.calls.map(([url]) => String(url)).filter((url) => url.includes("/calls/whatsapp/permissions"))
    expect(checks.length, "the button did ask").toBeGreaterThan(0)
    expect(container.textContent).not.toContain("Forbidden")
    expect(container.querySelector('[data-testid="inbox-thread-actions"] svg.lucide-phone')).toBeNull()
  })
})
