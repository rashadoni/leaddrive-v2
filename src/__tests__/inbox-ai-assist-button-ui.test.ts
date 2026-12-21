// @vitest-environment jsdom
/**
 * The AI button of the inbox reply box (owner 2026-11-29, a screenshot of the menu with four greyed
 * items: «а для чего другие оставил? которые не активные»). Rewrite, shorten, polite and translate
 * change typed text; with nothing typed the one thing the button can do is suggest a reply — so it does
 * that at once, for the open conversation. With text typed it opens the menu of all five.
 *
 * The real inbox page on real React; only the network is stubbed.
 */
import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { readFileSync } from "node:fs"

type Messages = { [key: string]: string | Messages }
const az = JSON.parse(readFileSync("messages/az.json", "utf8")) as Messages

// The same session, router and translator on every render, as the app hands
// them: a fresh object per render re-fires the page's effects keyed on them.
const stable = vi.hoisted(() => ({
  session: { data: { user: { id: "u-me", role: "admin" } }, status: "authenticated" },
  router: { push: () => {}, replace: () => {}, refresh: () => {}, prefetch: () => {} },
}))
vi.mock("next-auth/react", () => ({ useSession: () => stable.session }))
vi.mock("next/navigation", () => ({
  useRouter: () => stable.router,
  usePathname: () => "/inbox",
  useSearchParams: () => new URLSearchParams(),
}))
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
const conversation = (id: string, name: string, body: string) => ({
  socialConversationId: id,
  contactId: null,
  contactName: name,
  channels: ["instagram"],
  lastChannel: "instagram",
  lastMessageAt: now,
  messageCount: 1,
  unreadCount: 0,
  status: "open",
  participants: [],
  messages: [{ id: `${id}-m1`, direction: "inbound", channelType: "instagram", from: name, to: "fanumsec", body, status: "received", createdAt: now }],
})
const CONVERSATIONS = [
  conversation("sc-mirvari", "@mirvari.decor", "Nişan dekoru neçəyədir?"),
  conversation("sc-parviz", "@parviz.aliyev", "Gerek ele Parviz qoyadim adini"),
]

let container: HTMLDivElement
let root: Root
let posts: { url: string; body: Record<string, unknown> }[]
/** What /ai-assist answers; a case sets its own. */
let assistReply: Record<string, unknown>

const json = (data: unknown) => new Response(JSON.stringify({ success: true, data }), { headers: { "content-type": "application/json" } })

beforeEach(() => {
  Element.prototype.scrollIntoView = () => {}
  // The thread opens the way a link from analytics opens it.
  window.history.replaceState(null, "", "/inbox?conversation=sc-mirvari")
  posts = []
  assistReply = { suggestion: "Salam! Dekor 150 AZN-dən başlayır." }
  vi.stubGlobal("fetch", vi.fn(async (input: string, init?: RequestInit) => {
    const url = String(input)
    if (init?.method === "POST" && (url === "/api/v1/inbox" || url === "/api/v1/inbox/ai-assist")) {
      posts.push({ url, body: JSON.parse(String(init.body)) as Record<string, unknown> })
      return url.endsWith("/ai-assist") ? json(assistReply) : json({ id: "sent-1" })
    }
    if (url === "/api/v1/inbox" || url.startsWith("/api/v1/inbox?")) {
      return json({ conversations: CONVERSATIONS, channels: [], stats: { totalMessages: 2, inbound: 2, outbound: 0, conversations: 2 } })
    }
    if (url.endsWith("/convert-to-lead")) return json({ candidates: [], recommendedAssigneeId: null, draft: null })
    return json([])
  }))
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
  window.history.replaceState(null, "", "/")
})

async function flush() {
  for (let i = 0; i < 6; i++) await act(async () => { await Promise.resolve() })
}

async function renderInbox() {
  await act(async () => { root.render(createElement(InboxV2Page)) })
  await flush()
}

const box = () => container.querySelector<HTMLTextAreaElement>('[data-testid="inbox-reply-box"]')!

/** Types or pastes `text` into the box the way the browser reports it to React. */
async function fill(text: string) {
  const setValue = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!
  await act(async () => {
    setValue.call(box(), text)
    box().dispatchEvent(new Event("input", { bubbles: true }))
  })
  await flush()
}

const aiButton = () => container.querySelector<HTMLButtonElement>('[data-testid="inbox-ai-assist"]')!
const menuItems = () => [...container.querySelectorAll('[data-testid^="inbox-ai-assist-"]')]
const click = async (element: Element) => {
  await act(async () => { element.dispatchEvent(new MouseEvent("click", { bubbles: true })) })
  await flush()
}

/** A conversation whose newest customer message is an Instagram comment under a post. */
const COMMENT_CONVERSATION = {
  ...conversation("sc-elvin", "elvin.gurbanov299", "+"),
  lastIsComment: true,
  hasComment: true,
  messages: [{
    id: "sc-elvin-m1", direction: "inbound", channelType: "instagram", from: "4621", to: "fanumsec", body: "+",
    status: "delivered", createdAt: now, conversationId: "sc-elvin",
    metadata: { igComment: { commentId: "c1", mediaId: "m1", caption: "Gecə 23:47. Direktə «GECƏ» yazın", permalink: "https://www.instagram.com/p/x/" } },
  }],
}

describe("inbox AI button on a comment", () => {
  beforeEach(() => {
    CONVERSATIONS.push(COMMENT_CONVERSATION)
    window.history.replaceState(null, "", "/inbox?conversation=sc-elvin")
  })
  afterEach(() => { CONVERSATIONS.pop() })

  // Owner 2026-12-01: «тут указано директ, а он сделал ответ такой, как будто я в коммент отвечаю».
  it("asks for a suggestion written for Direct while «Direct-ə yaz» is chosen", async () => {
    await renderInbox()
    await click(aiButton())

    expect(posts).toHaveLength(1)
    expect(posts[0].body).toMatchObject({ action: "suggest", conversationId: "sc-elvin", commentMode: "direct" })
  })

  it("asks for one written for under the post once «Şərhə cavab» is chosen", async () => {
    await renderInbox()
    await click(container.querySelector('[data-testid="inbox-comment-mode-public"]')!)
    await click(aiButton())

    expect(posts[0].body).toMatchObject({ action: "suggest", commentMode: "public" })
  })

  // Owner 2026-12-01: the suggestion had no price, and the line under it said «a price or discount
  // that is not in the knowledge». The rule had found a promise of a time; the line now says so.
  it("the warning under a flagged suggestion names the rule it broke and the sentence", async () => {
    const sentence = "Bütün yazışma səhər sizə danışır."
    assistReply = {
      suggestion: `Salam! ${sentence}`,
      unverifiedOffer: true,
      unverified: { reasons: ["unconfirmed_time"], sentence },
    }
    await renderInbox()
    await click(aiButton())

    expect(box().value).toBe(`Salam! ${sentence}`)
    const text = container.textContent ?? ""
    expect(text).toContain(`Göndərməzdən əvvəl yoxlayın — AI cavabında vaxt vədi var: «${sentence}»`)
    expect(text).not.toContain("biliklərdə olmayan qiymət")
  })
})

describe("inbox AI button", () => {
  it("names no comment mode on an ordinary Direct conversation", async () => {
    await renderInbox()
    await click(aiButton())

    expect(posts[0].body).not.toHaveProperty("commentMode")
  })


  it("with nothing typed suggests a reply to the open conversation at once, with no menu of greyed items", async () => {
    await renderInbox()
    await click(aiButton())

    expect(menuItems()).toHaveLength(0)
    expect(posts).toHaveLength(1)
    expect(posts[0].url).toBe("/api/v1/inbox/ai-assist")
    expect(posts[0].body.action).toBe("suggest")
    expect(posts[0].body.conversationId).toBe("sc-mirvari")
    expect(box().value).toBe("Salam! Dekor 150 AZN-dən başlayır.")
  })

  it("with text typed opens the menu, every item usable, and sends nothing until one is chosen", async () => {
    await renderInbox()
    await fill("salam dekor qiymet")
    await click(aiButton())

    const items = menuItems() as HTMLButtonElement[]
    expect(items.map((b) => b.dataset.testid)).toEqual([
      "inbox-ai-assist-rewrite", "inbox-ai-assist-shorten", "inbox-ai-assist-polite",
      "inbox-ai-assist-translate", "inbox-ai-assist-suggest",
    ])
    expect(items.every((b) => !b.disabled)).toBe(true)
    expect(posts).toHaveLength(0)

    await click(items[0])
    expect(posts).toHaveLength(1)
    expect(posts[0].body).toMatchObject({ action: "rewrite", draft: "salam dekor qiymet" })
  })
})
