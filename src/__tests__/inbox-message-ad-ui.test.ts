// @vitest-environment jsdom
/**
 * A Messenger message sent by tapping an ad, on the inbox screen (Zeytun, 2026-12-03: «LeadDrive-da
 * hansı reklamdan gəldiyi görmür» — the team opened Instagram on a phone to see the product).
 *
 * The real inbox page on real React, in Azerbaijani, with the network stubbed: the message shows the
 * ad's title and its picture above Meta's prefilled words, and the side panel names the ad too.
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

const AD_TEXT = "Salam qiymətbnecedi"
const KEPT = "/uploads/inbox/org_zeytun/9f86d081884c7d659a2feaa0.jpg"
const at = new Date(Date.now() - 600_000).toISOString()

function adConversation(adReferral: Record<string, unknown> | null) {
  return {
    socialConversationId: "sc-ramiz", contactId: null, contactName: "Ramiz Yusubov", channels: ["facebook"],
    lastChannel: "facebook", lastMessage: AD_TEXT, lastMessageAt: at, lastDirection: "inbound",
    messageCount: 1, unreadCount: 1, status: "open", participants: [],
    ...(adReferral ? { adReferralAt: at, adSourceType: "ad", adSourceId: "120211234567890", adHeadline: adReferral.headline, adImageUrl: adReferral.imageUrl } : {}),
    messages: [{
      id: "m-ad", direction: "inbound", channelType: "facebook", from: "psid-ramiz", to: "page", body: AD_TEXT,
      status: "delivered", createdAt: at, conversationId: "sc-ramiz",
      metadata: { senderId: "psid-ramiz", ...(adReferral ? { adReferral } : {}) },
    }],
  }
}

let conversations: unknown[] = []
let container: HTMLDivElement
let root: Root
let posts: Record<string, unknown>[]

const json = (data: unknown) => new Response(JSON.stringify({ success: true, data }), { headers: { "content-type": "application/json" } })

beforeEach(() => {
  Element.prototype.scrollIntoView = () => {}
  window.history.replaceState(null, "", "/inbox?conversation=sc-ramiz")
  posts = []
  vi.stubGlobal("fetch", vi.fn(async (input: string, init?: RequestInit) => {
    const url = String(input)
    if (init?.method === "POST" && url === "/api/v1/inbox") {
      posts.push(JSON.parse(String(init.body)) as Record<string, unknown>)
      return json({ id: "sent-1" })
    }
    if (url === "/api/v1/inbox" || url.startsWith("/api/v1/inbox?")) {
      return json({ conversations, channels: [], stats: { totalMessages: 2, inbound: 2, outbound: 0, conversations: 2 } })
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
const q = (testId: string) => container.querySelector<HTMLElement>(`[data-testid="${testId}"]`)
async function click(el: HTMLElement) {
  await act(async () => { el.click() })
  await flush()
}

describe("a message that came from an ad", () => {
  it("shows the ad's title and picture above the words Meta sent", async () => {
    conversations = [adConversation({ adId: "120211234567890", headline: "Nurofen 200 mq — 20 həb", imageUrl: KEPT })]
    await renderInbox()

    const card = q("inbox-message-ad")!
    expect(card.textContent).toContain("Reklamdan")
    expect(card.textContent).toContain("Nurofen 200 mq — 20 həb")
    expect(card.querySelector("img")?.getAttribute("src")).toBe(KEPT)
    // The words are still there, under the ad, in the same message.
    expect(card.parentElement?.textContent).toContain(AD_TEXT)
    // The customer panel names the ad and shows its picture as well.
    await click(q("inbox-contact-panel-toggle")!)
    const panel = q("inbox-contact-panel")!
    expect(panel.textContent).toContain("Reklamdan gəlib")
    expect(panel.textContent).toContain("Nurofen 200 mq — 20 həb")
    expect(panel.querySelector(`img[src="${KEPT}"]`)).not.toBeNull()
  })

  it("draws no picture it did not keep itself", async () => {
    conversations = [adConversation({ adId: "1", headline: "Kampaniya", imageUrl: "https://scontent.xx.fbcdn.net/ad.jpg" })]
    await renderInbox()
    expect(q("inbox-message-ad")!.textContent).toContain("Kampaniya")
    expect(q("inbox-message-ad")!.querySelector("img")).toBeNull()
  })

  it("a message that came on its own has no ad card", async () => {
    conversations = [adConversation(null)]
    await renderInbox()
    expect(container.textContent).toContain(AD_TEXT)
    expect(q("inbox-message-ad")).toBeNull()
  })
})
