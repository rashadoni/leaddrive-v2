// @vitest-environment jsdom
/**
 * «Müzakirə» in a deal's card as a colleague uses it (owner 2026-12-13: «Обсуждение в карточке», mock — «начинай»).
 * The real button and panel on real React with the Azerbaijani copy; the routes are stood in by a small server in
 * memory that answers as `record-discussion-postgres.test.ts` shows the real ones do. What is checked is what the
 * person sees and what is sent: nothing typed is ever lost, a message goes once, a name is called by its id.
 */
import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { readFileSync } from "node:fs"

const az = JSON.parse(readFileSync("messages/az.json", "utf8"))
const nav = vi.hoisted(() => ({ search: new URLSearchParams(), role: "manager", shell: null as null | (() => void), shellEnabled: true }))
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: { user: { id: "nigar", role: nav.role, organizationId: "org-1" } }, status: "authenticated" }) }))
vi.mock("next/navigation", () => ({ useSearchParams: () => nav.search }))
// The stream as a page has it: it reads once when the page opens, and then when somebody is told.
vi.mock("@/components/shell-events-provider", async () => {
  const { useEffect } = await import("react")
  return {
    useShellRefresh: (kind: string, refresh: () => void, _ms: number, enabled = true) => {
      if (kind === "teamchat") { nav.shell = refresh; nav.shellEnabled = enabled }
      useEffect(() => { if (enabled) nav.shell?.() }, [enabled])
    },
  }
})
vi.mock("@/components/hint", () => ({ Hint: ({ children }: { children: unknown }) => children }))
vi.mock("@/lib/client/shrink-picture", () => ({ shrinkPicture: async (file: File) => file }))
vi.mock("next-intl", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next-intl")>()
  const made = new Map<string, unknown>()
  return {
    useLocale: () => "az",
    useTranslations: (namespace = "") => {
      if (!made.has(namespace)) made.set(namespace, actual.createTranslator({ locale: "az", messages: az, namespace: (namespace || undefined) as never }))
      return made.get(namespace)
    },
  }
})

import { RecordDiscussion } from "@/components/discussions/record-discussion"
import { panelPlace } from "@/components/side-panel"
import type { DiscussionMessage, DiscussionView } from "@/lib/discussions/model"

const NIGAR = { id: "nigar", name: "Nigar Məmmədova" }
const LEYLA = { id: "leyla", name: "Leyla Əliyeva" }
const ELVIN = { id: "elvin", name: "Elvin Həsənov" }
const API = "/api/v1/deals/deal-1/discussion"
const message = (id: string, author: typeof NIGAR, text: string | null, over: Partial<DiscussionMessage> = {}): DiscussionMessage => ({
  id, author, text, mentions: [], replyTo: null, files: [], createdAt: "2026-12-13T06:00:00.000Z", edited: false, removed: false, ...over,
})

let root: Root
let container: HTMLDivElement
let talk: DiscussionMessage[]
let unreadFrom: string | null
let following: boolean
let offline: boolean
let refuse: { status: number; body?: unknown } | null
let sent: Array<{ method: string; url: string; body: Record<string, unknown> | null }>

const json = (data: unknown, status = 200) => new Response(JSON.stringify(status < 400 ? { success: true, data } : data), { status, headers: { "content-type": "application/json" } })
const unread = () => { const at = talk.findIndex((one) => one.id === unreadFrom); return at < 0 ? 0 : talk.slice(at).filter((one) => one.author?.id !== "nigar").length }

beforeEach(() => {
  ;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  Object.assign(nav, { search: new URLSearchParams(), role: "manager", shell: null, shellEnabled: true })
  talk = [message("m1", NIGAR, "Müştəri 8% endirim istəyir"), message("m2", ELVIN, "Marja 12%-ə düşür"), message("m3", LEYLA, "@Nigar Məmmədova 7% ver", { mentions: [NIGAR] })]
  unreadFrom = "m2"; following = true; offline = false; refuse = null; sent = []
  Element.prototype.scrollIntoView = vi.fn()
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input), method = init?.method ?? "GET"
    const body = typeof init?.body === "string" ? JSON.parse(init.body) : null
    if (method !== "GET") sent.push({ method, url, body })
    if (offline) throw new TypeError("Failed to fetch")
    if (refuse && method === "POST") return json(refuse.body ?? { error: "no" }, refuse.status)
    if (url === `${API}?summary=1`) return json({ total: talk.length, unread: unread() })
    if (url === `${API}/people`) return json([ELVIN, LEYLA])
    if (url === `${API}/files`) { const file = (init!.body as FormData).get("file") as File; return json({ id: `f-${file.name}`, name: file.name, size: file.size, mimeType: "application/pdf", url: "/uploads/x" }, 201) }
    if (url === API && method === "POST") {
      const replied = talk.find((one) => one.id === body.replyToId)
      const repeated = talk.some((one) => one.id === `s-${body.clientMessageId}`)
      if (!repeated) talk = [...talk, message(`s-${body.clientMessageId}`, NIGAR, body.text, {
        mentions: [ELVIN, LEYLA].filter((one) => body.mentions.includes(one.id)),
        replyTo: replied ? { id: replied.id, author: replied.author, text: replied.text, removed: false, files: 0 } : null,
      })]
      return json({ id: "x", repeated }, 201)
    }
    if (url === API && method === "PATCH") { if ("readUpTo" in body) unreadFrom = null; else following = body.following; return json(null) }
    if (url.startsWith(`${API}/messages/`)) {
      const id = url.split("/").pop()
      talk = talk.map((one) => one.id !== id ? one : method === "DELETE" ? { ...one, text: null, removed: true } : { ...one, text: body.text, edited: true })
      return json(null)
    }
    if (url.startsWith(API)) {
      const view: DiscussionView = { me: NIGAR, total: talk.length, unread: unread(), messages: structuredClone(talk), older: false, firstUnreadId: unreadFrom, following, followers: [NIGAR, LEYLA] }
      return json(view)
    }
    throw new Error(`unexpected ${method} ${url}`)
  }))
  document.body.innerHTML = '<div><div></div><div id="dashboard-side-panel"></div></div>'
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
})
afterEach(async () => { await act(async () => root.unmount()); vi.unstubAllGlobals(); window.history.replaceState(null, "", "/") })

const flush = () => act(async () => { for (let i = 0; i < 12; i++) await new Promise((resolve) => setTimeout(resolve, 0)) })
const q = <T extends HTMLElement = HTMLElement>(id: string, scope: ParentNode = document) => scope.querySelector<T>(`[data-testid="${id}"]`)
const all = (id: string) => [...document.querySelectorAll<HTMLElement>(`[data-testid="${id}"]`)]
const press = async (target: HTMLElement | null | undefined) => { expect(target, "the control is on the screen").toBeTruthy(); await act(async () => target!.click()); await flush() }
const field = () => q<HTMLTextAreaElement>("discussion-text")!
const type = async (value: string) => {
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!
  await act(async () => { const input = field(); setter.call(input, value); input.setSelectionRange(value.length, value.length); input.dispatchEvent(new Event("input", { bubbles: true })) })
  await flush()
}
const key = async (name: string, over: KeyboardEventInit = {}) => { await act(async () => { field().dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true, ...over })) }); await flush() }
const card = createElement(RecordDiscussion, { record: "deal", recordId: "deal-1", title: "Ofis təchizatı" })
const mount = async () => { await act(async () => root.render(card)); await flush() }
const open = async () => { await mount(); await press(q("discussion-open")) }
const posts = () => sent.filter((one) => one.method === "POST" && one.url === API)

describe("the button in the card's header", () => {
  it("says how many messages are new, then — once they were read — how many there are", async () => {
    await mount()
    expect(q("discussion-unread")?.textContent).toBe("2")
    expect(q("discussion-panel")).toBeNull()
    await press(q("discussion-open"))
    expect(q("discussion-panel")?.closest("#dashboard-side-panel")).toBeTruthy()
    expect(sent).toEqual([{ method: "PATCH", url: API, body: { readUpTo: "m3" } }])
    await press(q("discussion-close"))
    expect(q("discussion-unread")).toBeNull()
    expect(q("discussion-total")?.textContent).toBe("3")
  })

  it("hears of a new message without the card being opened again", async () => {
    unreadFrom = null
    await mount()
    expect(q("discussion-unread")).toBeNull()
    talk = [...talk, message("m4", LEYLA, "Göndərdin?")]; unreadFrom = "m4"
    await act(async () => nav.shell!()); await flush()
    expect(q("discussion-unread")?.textContent).toBe("1")
  })

  it("is not drawn for an outside reviewer, and nothing is asked", async () => {
    nav.role = "reviewer"
    await mount()
    expect(q("discussion-open")).toBeNull()
    expect(nav.shellEnabled).toBe(false)
    expect(fetch).not.toHaveBeenCalled()
  })

  it("lies beside the card where both fit, over it where they do not, and over everything on a phone", () => {
    expect(panelPlace(1440, 1184)).toBe("beside")
    expect(panelPlace(1280, 1024)).toBe("over")
    expect(panelPlace(390, 390)).toBe("full")
  })
})

describe("reading", () => {
  it("draws the line where the new ones begin and keeps it while the person reads", async () => {
    await open()
    const divider = () => document.querySelector("[data-new-messages]")
    const following = () => divider()!.compareDocumentPosition(all("discussion-message")[1]) & Node.DOCUMENT_POSITION_FOLLOWING
    expect(divider()).toBeTruthy()
    expect(following()).toBeTruthy()
    await act(async () => nav.shell!()); await flush()
    expect(divider()).toBeTruthy()
    // closed and opened again — there is nothing new any more
    await press(q("discussion-close")); await press(q("discussion-open"))
    expect(divider()).toBeNull()
  })

  it("opens on the message a notification names, and takes it out of the address", async () => {
    window.history.replaceState(null, "", "/deals/deal-1?tab=sale&talk=m1")
    nav.search = new URLSearchParams("tab=sale&talk=m1")
    await mount()
    expect(q("discussion-panel")).toBeTruthy()
    expect(vi.mocked(fetch).mock.calls.map(([url]) => String(url))).toContain(`${API}?from=m1`)
    expect(window.location.search).toBe("?tab=sale")
  })

  it("goes to a message that came while the panel was closed, when its notification is pressed", async () => {
    await open(); await press(q("discussion-close"))
    talk = [...talk, message("m4", LEYLA, "@Nigar Məmmədova bax", { mentions: [NIGAR] })]; unreadFrom = "m4"
    vi.mocked(Element.prototype.scrollIntoView).mockClear()
    nav.search = new URLSearchParams("talk=m4")
    await act(async () => root.render(createElement(RecordDiscussion, { record: "deal", recordId: "deal-1", title: "Ofis təchizatı", className: "x" }))); await flush()
    expect(q("discussion-open")!.getAttribute("aria-expanded")).toBe("true")
    expect(vi.mocked(Element.prototype.scrollIntoView).mock.contexts.map((one) => (one as HTMLElement).dataset.messageId)).toContain("m4")
  })
})

describe("writing", () => {
  it("shows the message at once and sends it once, calling a colleague by id", async () => {
    await open()
    await type("@el")
    const names = [...q("discussion-mentions")!.querySelectorAll("[role=option]")].map((one) => one.textContent)
    expect(names.some((name) => name?.includes("Elvin Həsənov"))).toBe(true)
    await key("Enter")
    expect(field().value).toBe("@Elvin Həsənov ")
    expect(posts()).toHaveLength(0)
    await type("@Elvin Həsənov hesabla")
    await key("Enter")
    expect(posts()).toHaveLength(1)
    expect(posts()[0].body).toMatchObject({ text: "@Elvin Həsənov hesabla", mentions: ["elvin"], fileIds: [], replyToId: null })
    expect(field().value).toBe("")
    expect(all("discussion-outgoing")).toHaveLength(0)
    expect(all("discussion-message").at(-1)!.textContent).toContain("hesabla")
  })

  it("calls nobody when the name was rubbed out, and Shift+Enter is a new line, not a send", async () => {
    await open()
    await type("@el"); await key("Enter")
    await type("hesabla")
    await key("Enter", { shiftKey: true })
    expect(posts()).toHaveLength(0)
    await key("Enter")
    expect(posts()[0].body).toMatchObject({ text: "hesabla", mentions: [] })
  })

  it("keeps a message that did not go, says why, and sends the same one again", async () => {
    await open()
    offline = true
    await type("Bu gün göndərirəm"); await key("Enter")
    const waiting = q("discussion-outgoing")!
    expect(waiting.textContent).toContain("Bu gün göndərirəm")
    expect(waiting.textContent).toContain("internet yoxdur")
    offline = false
    await press(q("discussion-resend"))
    expect(posts()).toHaveLength(2)
    expect(posts()[1].body!.clientMessageId).toBe(posts()[0].body!.clientMessageId)
    expect(talk.filter((one) => one.text === "Bu gün göndərirəm")).toHaveLength(1)
    expect(q("discussion-outgoing")).toBeNull()
  })

  it("does not say «no internet» when it was the server that refused", async () => {
    await open()
    refuse = { status: 429 }
    await type("Salam"); await key("Enter")
    expect(q("discussion-outgoing")!.textContent).not.toContain("internet yoxdur")
    expect(q("discussion-resend")).toBeTruthy()
  })

  it("keeps a half-written message when the panel is closed, and sends nothing by itself", async () => {
    await open()
    await type("yarımçıq")
    await key("Escape")
    expect(q("discussion-open")!.getAttribute("aria-expanded")).toBe("false")
    expect(posts()).toHaveLength(0)
    await press(q("discussion-open"))
    expect(field().value).toBe("yarımçıq")
  })

  it("attaches a file to the message, and refuses a wrong kind before it leaves the computer", async () => {
    await open()
    const input = q<HTMLInputElement>("discussion-file-input")!
    const choose = async (...files: File[]) => { Object.defineProperty(input, "files", { value: files, configurable: true }); await act(async () => { input.dispatchEvent(new Event("change", { bubbles: true })) }); await flush() }
    await choose(new File(["x"], "virus.exe"))
    expect(all("discussion-held")).toHaveLength(0)
    expect(q("discussion-note")!.textContent).toContain("virus.exe")
    await choose(new File(["%PDF"], "marja.pdf", { type: "application/pdf" }))
    expect(q("discussion-held")!.textContent).toContain("marja.pdf")
    await press(q("discussion-send"))
    expect(sent.filter((one) => one.url === `${API}/files`)).toHaveLength(1)
    expect(posts()[0].body).toMatchObject({ text: "", fileIds: ["f-marja.pdf"] })
  })
})

describe("answering and correcting", () => {
  it("answers a colleague's message, and only one's own can be corrected or removed", async () => {
    await open()
    const [mine, elvins] = all("discussion-message")
    expect(q("discussion-edit", elvins)).toBeNull()
    expect(q("discussion-remove", elvins)).toBeNull()
    await press(q("discussion-reply", elvins))
    await type("Oldu"); await key("Enter")
    expect(posts()[0].body).toMatchObject({ text: "Oldu", replyToId: "m2" })
    expect(q("discussion-quote", all("discussion-message").at(-1)!)!.textContent).toContain("Marja 12%-ə düşür")

    await press(q("discussion-edit", all("discussion-message")[0]))
    expect(field().value).toBe("Müştəri 8% endirim istəyir")
    await type("Müştəri 7% istəyir"); await key("Enter")
    expect(sent.at(-1)).toMatchObject({ method: "PATCH", url: `${API}/messages/m1`, body: { text: "Müştəri 7% istəyir" } })
    expect(mine.textContent).toContain("redaktə edilib")
    expect(field().value).toBe("")
  })

  it("asks before it removes", async () => {
    await open()
    const mine = () => all("discussion-message")[0]
    await press(q("discussion-remove", mine()))
    expect(sent.some((one) => one.method === "DELETE")).toBe(false)
    await press(q("discussion-remove-yes", mine()))
    expect(sent.some((one) => one.method === "DELETE" && one.url === `${API}/messages/m1`)).toBe(true)
    expect(mine().textContent).toContain("Mesaj silinib")
    expect(mine().textContent).not.toContain("endirim")
  })

  it("stops following with one press", async () => {
    await open()
    await press(q("discussion-follow"))
    expect(sent.at(-1)).toMatchObject({ method: "PATCH", url: API, body: { following: false } })
    expect(q("discussion-follow")!.textContent).toContain("İzlə")
  })
})
