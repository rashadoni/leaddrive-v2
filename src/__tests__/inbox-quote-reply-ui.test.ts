// @vitest-environment jsdom
/**
 * Answering one message of a thread, and correcting one of our own (owner, 2026-12-20, for the
 * Zeytun pharmacy: «изменять сообщение, но чтоб было видно, какое сообщение изменил»).
 *
 * The real inbox page on real React, in Azerbaijani, with the network stubbed: what the operator
 * sees over the composer and in the thread, and what the composer actually sends. A correction is
 * a new message quoting the wrong one — no Meta API rewrites a message already delivered — so the
 * screen must say that, strike the old one through, and never offer it where it cannot work.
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

const ASKED = "Ketonal gel neçəyədir?"
const ANSWERED = "Ketonal gel 10 qutu qeydə alındı"
const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString()

function message(extra: Record<string, unknown>) {
  return {
    channelType: "whatsapp", from: "994501234567", to: "994555555555", status: "delivered",
    conversationId: "sc-narmin", ...extra,
  }
}

function conversation(messages: Record<string, unknown>[], channel = "whatsapp") {
  return {
    socialConversationId: "sc-narmin", contactId: "c-1", contactName: "Nərmin",
    channels: [channel], lastChannel: channel, lastMessage: ASKED, lastMessageAt: ago(5),
    lastDirection: "inbound", messageCount: messages.length, unreadCount: 0, status: "open",
    participants: [], messages,
  }
}

const THREAD = [
  message({ id: "m-asked", direction: "inbound", body: ASKED, createdAt: ago(20), externalId: "wamid.ASKED" }),
  message({ id: "m-answered", direction: "outbound", body: ANSWERED, createdAt: ago(10), externalId: "wamid.ANSWERED" }),
]

let conversations: unknown[] = []
let posts: Record<string, unknown>[] = []
/** What the reply route answers; a refusal for Meta's closed window is one of the cases. */
let sendRefusal: string | null = null
let container: HTMLDivElement
let root: Root

const json = (data: unknown) => new Response(JSON.stringify({ success: true, data }), { headers: { "content-type": "application/json" } })

beforeEach(() => {
  Element.prototype.scrollIntoView = () => {}
  window.history.replaceState(null, "", "/inbox?conversation=sc-narmin")
  posts = []
  sendRefusal = null
  vi.stubGlobal("fetch", vi.fn(async (input: string, init?: RequestInit) => {
    const url = String(input)
    if (init?.method === "POST" && url === "/api/v1/inbox") {
      posts.push(JSON.parse(String(init.body)) as Record<string, unknown>)
      if (sendRefusal) {
        return new Response(JSON.stringify({ success: false, error: sendRefusal }), {
          status: 400, headers: { "content-type": "application/json" },
        })
      }
      return json({ id: "sent-1" })
    }
    if (url.endsWith("/whatsapp-templates")) {
      return json({
        windowOpen: false,
        hoursSince: 45,
        templates: [{
          name: "order_update", language: "az", category: "UTILITY", headerType: null, headerText: null,
          bodyText: "Sifarişiniz hazırdır.", footerText: null, variables: [], valueCount: 0,
        }],
      })
    }
    if (url === "/api/v1/inbox" || url.startsWith("/api/v1/inbox?")) {
      return json({ conversations, channels: [], stats: { totalMessages: 2, inbound: 1, outbound: 1, conversations: 1 } })
    }
    if (url.endsWith("/convert-to-lead")) return json({ candidates: [], recommendedAssigneeId: null, draft: null })
    if (url.endsWith("/learning")) return json(null)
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
const all = (testId: string) => [...container.querySelectorAll<HTMLElement>(`[data-testid="${testId}"]`)]
/** The bubble row of one message, by its id. */
function row(id: string) {
  const found = container.querySelector<HTMLElement>(`[data-testid="inbox-message-row"][data-message-id="${id}"]`)
  if (!found) throw new Error(`no row for ${id}`)
  return found
}
async function click(el: HTMLElement) {
  await act(async () => { el.click() })
  await flush()
}
async function typeAndSend(text: string) {
  const box = q("inbox-reply-box") as HTMLTextAreaElement
  const setValue = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!
  await act(async () => {
    setValue.call(box, text)
    box.dispatchEvent(new Event("input", { bubbles: true }))
  })
  await flush()
  await act(async () => { box.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })) })
  await flush()
}

describe("answering one message", () => {
  it("names the message the operator pressed, and lets go of it", async () => {
    conversations = [conversation(THREAD)]
    await renderInbox()

    await click(row("m-asked").querySelector<HTMLElement>('[data-testid="inbox-message-reply"]')!)
    const strip = q("inbox-quote-strip")!
    expect(strip.textContent).toContain("Cavab verilir")
    expect(strip.textContent).toContain(ASKED)

    await typeAndSend("24 AZN")
    expect(posts).toHaveLength(1)
    expect(posts[0]).toMatchObject({ channel: "whatsapp", body: "24 AZN", replyToMessageId: "m-asked" })
    expect(posts[0].correction).toBeUndefined()
    // Sent — the next reply answers nobody until the operator says so again.
    expect(q("inbox-quote-strip")).toBeNull()

    await click(row("m-asked").querySelector<HTMLElement>('[data-testid="inbox-message-reply"]')!)
    await click(q("inbox-quote-cancel")!)
    expect(q("inbox-quote-strip")).toBeNull()
    await typeAndSend("əlavə")
    expect(posts[1].replyToMessageId).toBeUndefined()
  })

  it("corrects only our own message, and says the old one stays with the customer", async () => {
    conversations = [conversation(THREAD)]
    await renderInbox()

    // The customer's own message is answerable but not correctable.
    expect(row("m-asked").querySelector('[data-testid="inbox-message-correct"]')).toBeNull()

    await click(row("m-answered").querySelector<HTMLElement>('[data-testid="inbox-message-correct"]')!)
    const strip = q("inbox-quote-strip")!
    expect(strip.textContent).toContain("Düzəliş")
    expect(strip.textContent).toContain("Müştəriyə çatmış mesajı dəyişmək olmur")
    // The wrong words are in the box, ready to be fixed rather than retyped.
    expect((q("inbox-reply-box") as HTMLTextAreaElement).value).toBe(ANSWERED)

    await typeAndSend("Ketonal gel 1 qutu qeydə alındı")
    expect(posts[0]).toMatchObject({ replyToMessageId: "m-answered", correction: true })
  })

  it("offers nothing to quote where the provider carries no quote", async () => {
    conversations = [conversation([
      message({ id: "m-mail", direction: "inbound", channelType: "email", body: ASKED, createdAt: ago(20) }),
    ], "email")]
    await renderInbox()

    expect(all("inbox-message-reply")).toHaveLength(0)
    expect(all("inbox-message-correct")).toHaveLength(0)
  })
})

describe("when Meta's 24 hours are over", () => {
  it("offers the approved template where the refusal is shown", async () => {
    sendRefusal = "outside_window_no_template"
    conversations = [conversation(THREAD)]
    await renderInbox()

    await typeAndSend("24 AZN")
    // The refusal says what Meta's rule is — and the one legal answer is one press away.
    expect(container.textContent).toContain("təsdiqlənmiş şablon")
    await click(q("inbox-send-error-template")!)

    expect(q("inbox-template-window-note")?.textContent).toContain("45 saat əvvəl")
    expect(all("inbox-template-option")).toHaveLength(1)
  })

  it("does not offer it when the send went through", async () => {
    conversations = [conversation(THREAD)]
    await renderInbox()

    await typeAndSend("24 AZN")
    expect(q("inbox-send-error-template")).toBeNull()
  })
})

describe("what the thread shows afterwards", () => {
  it("draws the quoted message over the answer and strikes the corrected one through", async () => {
    conversations = [conversation([
      ...THREAD,
      message({
        id: "m-correction", direction: "outbound", body: "Ketonal gel 1 qutu", createdAt: ago(9),
        externalId: "wamid.CORRECTION",
        metadata: { replyTo: { id: "m-answered", preview: ANSWERED, direction: "outbound", correction: true } },
      }),
    ])]
    // The corrected message carries the mark the server wrote once the new words went.
    const thread = (conversations[0] as { messages: Record<string, unknown>[] }).messages
    thread[1] = { ...thread[1], metadata: { correctedAt: ago(9), correctedById: "m-correction" } }
    await renderInbox()

    const quote = q("inbox-message-quote")!
    expect(quote.textContent).toContain("Düzəliş")
    expect(quote.textContent).toContain(ANSWERED)

    const old = row("m-answered")
    expect(old.querySelector('[data-testid="inbox-message-corrected"]')?.textContent).toContain("düzəldilib")
    expect(old.querySelector(".line-through")).not.toBeNull()
  })

  it("shows what the customer answered, and that they rewrote their own message", async () => {
    conversations = [conversation([
      message({ id: "m-asked", direction: "inbound", body: ASKED, createdAt: ago(20), externalId: "wamid.ASKED" }),
      message({
        id: "m-reply", direction: "inbound", body: "1 qutu olsun", createdAt: ago(3), externalId: "wamid.REPLY",
        metadata: { editedAt: ago(2), editedWas: "10 qutu olsun", replyToExternalId: "wamid.ASKED" },
      }),
    ])]
    await renderInbox()

    // Their reply quotes a message of this very thread — read from the row, not from a copy.
    expect(q("inbox-message-quote")?.textContent).toContain(ASKED)
    const edited = row("m-reply").querySelector<HTMLElement>('[data-testid="inbox-message-edited"]')!
    expect(edited.textContent).toContain("müştəri dəyişib")
    expect(edited.getAttribute("title")).toContain("10 qutu olsun")
  })
})
