// @vitest-environment jsdom
/**
 * A picture on the clipboard goes into the inbox reply as an attachment (owner, 2026-11-27: «сделай
 * функцию чтоб можно было из буфер обмена вставлять фото. сейчас мне приходится сохранять фото а потом
 * выбирать через файл»).
 *
 * The real inbox page on real React with the network stubbed: a pasted screenshot is uploaded through
 * the same route as the paperclip, shows as the attachment chip and leaves with the reply; a paste that
 * carries text (cells of a spreadsheet come with a picture of themselves) stays a text paste and
 * uploads nothing.
 *
 * Owner, 2026-12-10 («сейчас нажимаю command V не вставляется и там нет фото»): every paste reached the
 * server, but the composer held one file under the line «image.png» and each next paste replaced it, so
 * a paste looked like it did nothing. Now a pasted photo shows as its thumbnail, photos pasted one after
 * another all stay and each leaves as its own message, the text with the last; in an answer to an
 * Instagram comment, where Instagram takes text only, the composer says so at once and uploads nothing.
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
// Someone who only commented «+» under a post: Direct reaches them through the comment's one private reply.
const commentedAt = new Date(Date.now() - 3_600_000).toISOString()
const COMMENTED = {
  ...conversation("sc-anar", "anarnemo", "+"),
  lastMessageAt: commentedAt,
  messages: [{
    id: "sc-anar-m1", direction: "inbound", channelType: "instagram", from: "4621", to: "1784", body: "+",
    status: "received", createdAt: commentedAt, conversationId: "sc-anar",
    metadata: { senderId: "4621", igComment: { commentId: "17900000000000009", mediaId: "18047", username: "anarnemo" } },
  }],
}
const CONVERSATIONS = [
  conversation("sc-mirvari", "@mirvari.decor", "Nişan dekoru neçəyədir?"),
  conversation("sc-parviz", "@parviz.aliyev", "Gerek ele Parviz qoyadim adini"),
  COMMENTED,
]

let container: HTMLDivElement
let root: Root
let posts: { url: string; body: Record<string, unknown> }[]
let uploads: File[]
/** The send refused for this file (Meta said no), as the route answers it. */
let refuseFile: string | null
const realCreateObjectURL = URL.createObjectURL
const realRevokeObjectURL = URL.revokeObjectURL
let revoked: string[]

const json = (data: unknown) => new Response(JSON.stringify({ success: true, data }), { headers: { "content-type": "application/json" } })

beforeEach(() => {
  Element.prototype.scrollIntoView = () => {}
  window.history.replaceState(null, "", "/inbox?conversation=sc-mirvari")
  posts = []
  uploads = []
  refuseFile = null
  revoked = []
  // The browser's own copy of a picked or pasted file — what the thumbnail shows (jsdom has none).
  let blobs = 0
  URL.createObjectURL = (() => `blob:photo-${++blobs}`) as typeof URL.createObjectURL
  URL.revokeObjectURL = ((url: string) => { revoked.push(url) }) as typeof URL.revokeObjectURL
  vi.stubGlobal("fetch", vi.fn(async (input: string, init?: RequestInit) => {
    const url = String(input)
    if (init?.method === "POST" && url.startsWith("/api/v1/inbox/upload/parts?")) {
      // Small files are one part; the name and the type travel in the address.
      const asked = new URLSearchParams(url.split("?")[1])
      const file = new File([init.body as Blob], asked.get("name")!, { type: asked.get("type")! })
      uploads.push(file)
      return json({ url: `/uploads/inbox-media/org-1/pasted-${uploads.length}.png`, name: file.name, type: file.type })
    }
    if (init?.method === "POST" && url === "/api/v1/inbox") {
      const body = JSON.parse(String(init.body)) as Record<string, unknown>
      posts.push({ url, body })
      if (refuseFile && body.attachmentUrl === refuseFile) {
        return new Response(JSON.stringify({ success: false, error: "instagram send failed" }), { status: 502, headers: { "content-type": "application/json" } })
      }
      return json({ id: `sent-${posts.length}` })
    }
    if (url === "/api/v1/inbox" || url.startsWith("/api/v1/inbox?")) {
      return json({ conversations: CONVERSATIONS, channels: [], stats: { totalMessages: 2, inbound: 2, outbound: 0, conversations: 2 } })
    }
    if (url === "/api/v1/inbox/materials") return json({ mayEdit: false, materials: [
      { id: "m-plan", kind: "image", name: "3 otaqlının planı", whenToSend: "", language: "any", fileUrl: "/uploads/inbox/o/a.jpg", thumbUrl: "/uploads/inbox/o/t.jpg", mimeType: "image/jpeg", sizeBytes: 90_000, linkUrl: null },
      { id: "m-catalogue", kind: "document", name: "Kataloq", whenToSend: "", language: "any", fileUrl: "/uploads/inbox/o/b.pdf", thumbUrl: null, mimeType: "application/pdf", sizeBytes: 38 * 1024 * 1024, linkUrl: null },
      { id: "m-tour", kind: "link", name: "3D tur", whenToSend: "", language: "any", fileUrl: null, thumbUrl: null, mimeType: null, sizeBytes: null, linkUrl: "https://example.com/tur" },
    ] })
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
  URL.createObjectURL = realCreateObjectURL
  URL.revokeObjectURL = realRevokeObjectURL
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

/** The clipboard as Chrome hands it to a paste: its text, and its files as items. */
function clipboard(text: string, files: File[]) {
  return {
    getData: (format: string) => (format === "text/plain" ? text : ""),
    items: files.map((file) => ({ kind: "file", type: file.type, getAsFile: () => file })),
    files,
  }
}

async function paste(text: string, files: File[]) {
  const event = new Event("paste", { bubbles: true, cancelable: true })
  Object.defineProperty(event, "clipboardData", { value: clipboard(text, files) })
  await act(async () => { box().dispatchEvent(event) })
  await flush()
  return event
}

const screenshot = () => new File([new Uint8Array([137, 80, 78, 71])], "image.png", { type: "image/png" })
const thumbnails = () => [...container.querySelectorAll<HTMLImageElement>('[data-testid="inbox-reply-attachment"] img')].map((img) => img.getAttribute("src"))
async function pressEnter() {
  await act(async () => {
    box().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }))
  })
  await flush()
}
async function type(text: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!
  await act(async () => { setter.call(box(), text); box().dispatchEvent(new Event("input", { bubbles: true })) })
}

describe("inbox reply — a picture pasted from the clipboard", () => {
  it("is uploaded like a picked file, shows as the attachment and leaves with the reply", async () => {
    await renderInbox()
    const event = await paste("", [screenshot()])

    expect(event.defaultPrevented, "the picture is not pasted into the text").toBe(true)
    expect(uploads.map((f) => [f.name, f.type])).toEqual([["image.png", "image/png"]])
    expect(thumbnails(), "the photo shows as itself, not as a line «image.png»").toEqual(["blob:photo-1"])
    expect(box().value).toBe("")

    await pressEnter()
    expect(posts).toHaveLength(1)
    expect(posts[0].body.attachmentUrl).toBe("/uploads/inbox-media/org-1/pasted-1.png")
    expect(posts[0].body.conversationId).toBe("sc-mirvari")
    expect(thumbnails(), "a sent photo leaves the composer").toEqual([])
    expect(revoked).toEqual(["blob:photo-1"])
  })

  it("keeps every photo pasted one after another; each leaves as its own message, the text with the last", async () => {
    await renderInbox()
    await paste("", [screenshot()])
    await paste("", [screenshot()])
    expect(uploads).toHaveLength(2)
    expect(thumbnails(), "the second paste joins the first, it does not replace it").toEqual(["blob:photo-1", "blob:photo-2"])
    expect(container.querySelector('[data-testid="inbox-reply-attachments-note"]')?.textContent).toBe(
      "2 fayl — hər biri ayrıca mesaj kimi gedəcək, mətn sonuncu ilə.",
    )

    await type("Visitor Analytics haqqında")
    await pressEnter()
    expect(posts.map((p) => [p.body.attachmentUrl, p.body.body])).toEqual([
      ["/uploads/inbox-media/org-1/pasted-1.png", ""],
      ["/uploads/inbox-media/org-1/pasted-2.png", "Visitor Analytics haqqında"],
    ])
    expect(new Set(posts.map((p) => p.body.deliveryIdempotencyKey)).size, "each message its own send").toBe(2)
    expect(thumbnails()).toEqual([])
    expect(box().value).toBe("")
  })

  it("a photo removed with ✕ does not go", async () => {
    await renderInbox()
    await paste("", [screenshot()])
    await paste("", [screenshot()])
    const remove = container.querySelectorAll<HTMLButtonElement>('[data-testid="inbox-reply-attachment"] button')[0]
    expect(remove.getAttribute("aria-label")).toBe("Çıxar: image.png")
    await act(async () => { remove.click() })
    expect(thumbnails()).toEqual(["blob:photo-2"])
    await pressEnter()
    expect(posts.map((p) => p.body.attachmentUrl)).toEqual(["/uploads/inbox-media/org-1/pasted-2.png"])
  })

  it("a refusal stops the series: what went leaves the composer, the rest and the text stay", async () => {
    await renderInbox()
    await paste("", [screenshot()])
    await paste("", [screenshot()])
    await type("Qiymət siyahısı")
    refuseFile = "/uploads/inbox-media/org-1/pasted-2.png"
    await pressEnter()
    expect(posts.map((p) => p.body.attachmentUrl)).toEqual(["/uploads/inbox-media/org-1/pasted-1.png", "/uploads/inbox-media/org-1/pasted-2.png"])
    expect(thumbnails(), "the refused photo waits for another try").toEqual(["blob:photo-2"])
    expect(box().value).toBe("Qiymət siyahısı")
  })

  it("in an answer to a comment says at once that Instagram takes text only, and uploads nothing", async () => {
    window.history.replaceState(null, "", "/inbox?conversation=sc-anar")
    await renderInbox()
    expect(container.querySelector('[data-testid="inbox-comment-reply"]'), "the reply answers the comment").not.toBeNull()
    expect(container.querySelector('[data-testid="inbox-comment-no-photo"]')).toBeNull()
    expect(container.querySelector('[data-testid="inbox-materials-open"]'), "nor are the company's files offered").toBeNull()
    expect(container.querySelector('[data-testid="inbox-comment-direct-only-one"]'), "the «only one message» line").not.toBeNull()

    const event = await paste("", [screenshot()])
    expect(event.defaultPrevented, "the picture does not land in the text either").toBe(true)
    expect(uploads).toHaveLength(0)
    expect(thumbnails()).toEqual([])
    expect(container.querySelector('[data-testid="inbox-comment-no-photo"]')?.textContent).toBe(
      ((az.inboxV2 as Messages).commentPhotoPrivate as string),
    )
    expect(container.querySelector('[data-testid="inbox-comment-direct-only-one"]'), "one amber line, not two").toBeNull()

    // Under the post: text only as well, in its own words.
    await act(async () => { container.querySelector<HTMLButtonElement>('[data-testid="inbox-comment-mode-public"]')!.click() })
    expect(container.querySelector('[data-testid="inbox-comment-no-photo"]')?.textContent).toBe(
      ((az.inboxV2 as Messages).commentPhotoPublic as string),
    )
    // The text still goes, as the comment's answer.
    await type("Direct-ə baxın")
    await pressEnter()
    expect(posts).toHaveLength(1)
    expect(posts[0].body).toMatchObject({ body: "Direct-ə baxın", commentReply: { messageId: "sc-anar-m1", mode: "public" } })
    expect(posts[0].body.attachmentUrl).toBeUndefined()
  })

  it("stays a text paste when the clipboard carries text with the picture", async () => {
    await renderInbox()
    const event = await paste("Qiymət\t25 AZN", [screenshot()])

    expect(event.defaultPrevented, "the browser pastes the text").toBe(false)
    expect(uploads).toHaveLength(0)
  })
})

describe("inbox reply — a file of «Materiallar»", () => {
  const offered = (id: string) => document.querySelector<HTMLButtonElement>(`[data-testid="material-picker"] [data-material="${id}"]`)!
  const openMaterials = async () => {
    await act(async () => { container.querySelector<HTMLButtonElement>('[data-testid="inbox-materials-open"]')!.click() })
    await flush()
  }
  const pick = async (id: string) => { await openMaterials(); await act(async () => { offered(id).click() }); await flush() }

  it("is chosen by its name, joins the reply and is sent by its id — the text with the last", async () => {
    await renderInbox()
    await openMaterials()
    expect(offered("m-catalogue").disabled, "Instagram does not take 38 MB").toBe(true)
    expect(offered("m-catalogue").textContent).toContain("getmir: hədd 25 MB, fayl 38 MB")
    await act(async () => { offered("m-plan").click() })
    await flush()
    expect(thumbnails()).toEqual(["/uploads/inbox/o/t.jpg"])
    await pick("m-tour")
    await type("Buyurun")
    await pressEnter()
    expect(posts.map((p) => [p.body.materialId, p.body.attachmentUrl, p.body.body])).toEqual([["m-plan", undefined, ""], ["m-tour", undefined, "Buyurun"]])
    expect(uploads).toHaveLength(0)
    expect(revoked, "the tile's picture is not the browser's own copy").toEqual([])
  })

  it("a file the channel does not carry is said before it is uploaded", async () => {
    await renderInbox()
    const heavy = new File(["%PDF-1.7"], "Kataloq.pdf", { type: "application/pdf" })
    Object.defineProperty(heavy, "size", { value: 31 * 1024 * 1024 })
    const input = container.querySelector<HTMLInputElement>('[data-testid="inbox-composer"] input[type="file"]')!
    Object.defineProperty(input, "files", { configurable: true, value: [heavy] })
    await act(async () => { input.dispatchEvent(new Event("change", { bubbles: true })) })
    await flush()
    expect(uploads).toHaveLength(0)
    expect(container.querySelector('[data-testid="inbox-composer"]')!.textContent).toContain("Kataloq.pdf — getmir: hədd 25 MB, fayl 31 MB")
  })
})
