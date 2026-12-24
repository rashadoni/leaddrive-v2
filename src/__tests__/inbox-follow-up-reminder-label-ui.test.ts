// @vitest-environment jsdom
/**
 * A reminder to a silent customer in the inbox thread (lib/inbox/follow-ups): the message nobody typed
 * is signed «Xatırlatma» — not with an employee's name, not as the AI's answer, and not «unknown».
 *
 * The real inbox page on real React, in Azerbaijani, with the network stubbed.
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

const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString()
const message = (id: string, direction: "inbound" | "outbound", body: string, ago: number, metadata: Record<string, unknown> = {}) => ({
  id, direction, channelType: "telegram", from: direction === "inbound" ? "tg-orxan" : "bot", to: direction === "inbound" ? "bot" : "tg-orxan",
  body, status: direction === "inbound" ? "delivered" : "sent", createdAt: minutesAgo(ago), conversationId: "sc-orxan", metadata,
})

let container: HTMLDivElement
let root: Root

const json = (data: unknown) => new Response(JSON.stringify({ success: true, data }), { headers: { "content-type": "application/json" } })

beforeEach(() => {
  Element.prototype.scrollIntoView = () => {}
  window.history.replaceState(null, "", "/inbox?conversation=sc-orxan")
  const messages = [
    message("m-1", "inbound", "3 otaqlı variant varmı?", 300),
    message("m-2", "outbound", "Bəli, var. Planları göndərim?", 299, { authorName: "Aynur Həsənova", authorType: "operator" }),
    message("m-3", "outbound", "Orxan, sualınız qaldısa, buradayam.", 119, { followUp: true, followUpRunId: "run-1", followUpStep: 1 }),
    message("m-4", "inbound", "Bəli, göndərin.", 60),
    message("m-5", "outbound", "Planlar burada.", 59, { aiGenerated: true, aiAutoReply: true }),
    message("m-6", "outbound", "Kataloqu göndərirəm.", 58, { autoReply: true, chatbotRuleId: "rule-1" }),
  ]
  vi.stubGlobal("fetch", vi.fn(async (input: string) => {
    const url = String(input)
    if (url === "/api/v1/inbox" || url.startsWith("/api/v1/inbox?")) {
      return json({
        conversations: [{
          socialConversationId: "sc-orxan", contactId: null, contactName: "Orxan Həsənov", channels: ["telegram"], lastChannel: "telegram",
          lastMessage: "Planlar burada.", lastMessageAt: minutesAgo(59), lastDirection: "outbound", messageCount: messages.length,
          unreadCount: 0, status: "open", participants: [], messages,
        }],
        channels: [], stats: { totalMessages: 5, inbound: 2, outbound: 3, conversations: 1 },
      })
    }
    if (url.endsWith("/convert-to-lead")) return json({ candidates: [], recommendedAssigneeId: null, draft: null })
    // What the AI learned from this conversation's answers: nothing here.
    if (url.includes("/learning")) return json({ answers: {}, learned: [] })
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

describe("a reminder to a silent customer, in the thread", () => {
  it("is signed as a reminder, between an employee's answer and the AI's", async () => {
    await act(async () => { root.render(createElement(InboxV2Page)) })
    for (let i = 0; i < 6; i++) await act(async () => { await Promise.resolve() })

    const signed = [...container.querySelectorAll<HTMLElement>('[data-testid="inbox-message-author"]')]
      .map((node) => ({ text: node.textContent?.replace(/\s+/g, " ").trim(), reminder: node.dataset.reminder ?? null, title: node.getAttribute("title") }))
    expect(signed.map((one) => one.text)).toEqual(["Aynur Həsənova", "Xatırlatma", "AI agent", "Avtomatik cavab"])
    expect(signed.map((one) => one.reminder)).toEqual([null, "true", null, null])
    expect(signed[1].title).toBe("Susan müştəriyə avtomatik xatırlatma («Avtomatik cavablar → Susan müştərilər»)")
  })
})
