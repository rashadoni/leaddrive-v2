// @vitest-environment jsdom
/**
 * «Tapıntılar» on real React, in Azerbaijani, with the network stubbed (owner 2026-12-25, docs/mockups/social-monitoring).
 * Which finding stands where is the server's word, proved in social-findings-postgres.test.ts; here is what the screen
 * does with it: what it asks for, what a press sends, and that the page's address opens this screen.
 */
import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { readFileSync } from "node:fs"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

type Json = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const az = JSON.parse(readFileSync("messages/az.json", "utf8")) as Json

vi.mock("next/link", () => ({ default: ({ href, children, ...rest }: Json) => createElement("a", { href, ...rest }, children) }))
vi.mock("next-intl", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next-intl")>()
  const translators = new Map<string, unknown>()
  return {
    useTranslations: (namespace = "") => {
      if (!translators.has(namespace)) translators.set(namespace, actual.createTranslator({ locale: "az", messages: az as never, namespace: (namespace || undefined) as never, onError: (error) => { throw error } }))
      return translators.get(namespace)
    },
    useLocale: () => "az",
  }
})
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), info: vi.fn() }))
vi.mock("sonner", () => ({ toast }))
vi.mock("@/components/help/help-button", () => ({ HelpButton: () => null }))

import { FindingsBoard } from "@/components/social/findings/findings-board"

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const row = (id: string, over: Json = {}): Json => ({ id, shelf: "new", tone: "neu", place: "youtube", kind: "video", brands: ["b1"], words: ["Nümunə"], author: `Müəllif ${id}`, handle: null, at: "2026-12-20T10:00:00.000Z", title: null, text: `Nümunə haqqında ${id}`, url: `https://video.example/${id}`, parentUrl: null, image: null, views: null, reprints: [], phone: null, wantsToBuy: false, decision: null, undo: false, ...over })
const ALL = { write: true, ticket: true, task: true, lead: true, legal: true, seeLegal: true }
const pageOf = (rows: Json[], over: Json = {}): Json => ({ brands: [{ id: "b1", name: "Nümunə Çay", logoUrl: null, active: true }, { id: "b2", name: "Nümunə Su", logoUrl: null, active: true }], counts: { new: rows.length, work: 1, legal: 0, done: 2, any: 5, own: 3 }, calm: 2, rows, total: rows.length, places: ["youtube"], capped: false, zone: "Asia/Baku", asOf: "2026-12-21T08:00:00.000Z", can: ALL, ...over })

describe("«Tapıntılar»", () => {
  let root: Root | null = null
  let host: HTMLDivElement
  let sent: Array<{ method: string; url: URL; body: Json | null }> = []
  let data: Json
  let doubts: Json[]
  let refuse: number | null

  const settle = async () => { for (let i = 0; i < 5; i += 1) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) }) }
  const all = (id: string) => [...host.querySelectorAll<HTMLElement>(`[data-testid="${id}"]`)]
  const el = (id: string) => { const node = all(id)[0]; if (!node) throw new Error(`not on the screen: ${id}`); return node }
  const press = async (node: HTMLElement) => { await act(async () => { node.click() }); await settle() }
  const button = (words: string) => { const found = [...host.querySelectorAll<HTMLElement>("button")].find((one) => one.textContent?.trim() === words); if (!found) throw new Error(`no button: ${words}`); return found }
  const asked = () => sent.filter((one) => one.method === "GET" && one.url.pathname === "/api/v1/social/findings").at(-1)!.url.searchParams
  const wrote = () => sent.filter((one) => one.method !== "GET")
  const open = async (search = "scope=all&view=mentions") => {
    window.history.replaceState(null, "", `/social-monitoring?${search}`)
    host = document.createElement("div"); document.body.append(host); root = createRoot(host)
    await act(async () => { root!.render(createElement(FindingsBoard, { search })) }); await settle()
  }

  beforeEach(() => {
    sent = []; refuse = null; doubts = []
    data = pageOf([row("bad", { tone: "bad" }), row("a"), row("b")])
    vi.clearAllMocks()
    vi.stubGlobal("open", vi.fn())
    vi.stubGlobal("fetch", vi.fn(async (input: string, init?: RequestInit) => {
      const url = new URL(input, "http://localhost")
      const method = init?.method ?? "GET"
      sent.push({ method, url, body: init?.body ? JSON.parse(String(init.body)) : null })
      const json = (body: Json, status = 200) => new Response(JSON.stringify(body), { status })
      if (method !== "GET" && refuse) return json({ error: "no", code: "MOVED" }, refuse)
      if (url.pathname === "/api/v1/social/findings") return json({ success: true, data })
      if (url.pathname === "/api/v1/social/ingest-envelopes") return json({ success: true, data: { envelopes: doubts, total: doubts.length } })
      if (url.pathname === "/api/v1/users/assignable") return json({ data: [{ id: "u2", name: "Aysel", email: "a@example.test" }] })
      if (url.pathname.endsWith("/ai-drafts")) return json({ success: true, data: { id: "d1", replyText: "Təşəkkür edirik.", status: "draft" } })
      if (url.pathname.endsWith("/seen")) return json({ success: true, data: { count: 2 } })
      return json({ success: true, data: {} })
    }))
  })
  afterEach(async () => { await act(async () => { root?.unmount() }); root = null; host?.remove(); vi.unstubAllGlobals() })

  it("opens on what is not decided, the unhappy on top, the brand's name marked and the original one press away", async () => {
    await open()
    expect(asked().get("shelf")).toBe("new")
    expect([...host.querySelectorAll("h2")].map((one) => one.textContent)[0]).toBe("Əvvəlcə narazılar")
    expect(all("finding").map((one) => one.dataset.finding)).toEqual(["bad", "a", "b"])
    expect(el("finding").querySelector("mark")?.textContent).toBe("Nümunə")
    expect(el("finding").querySelector("a")?.getAttribute("href")).toBe("https://video.example/bad")
  })

  it("reads what to show from the address, the old spelling of a link too, and writes there what is chosen", async () => {
    await open("scope=all&view=mentions&sentiment=negative&subjectId=b1&days=7")
    expect(Object.fromEntries(asked())).toMatchObject({ tone: "bad", brand: "b1", days: "7", shelf: "new" })
    await press(el("shelf-done")); await press(button("Nümunə Su"))
    expect(Object.fromEntries(asked())).toMatchObject({ shelf: "done", brand: "b2", tone: "bad" })
    expect(Object.fromEntries(new URLSearchParams(window.location.search))).toEqual({ scope: "all", view: "mentions", shelf: "done", subjectId: "b2", tone: "bad", days: "7" })
    await press(button("Hamısını göstər"))
    expect([asked().get("tone"), asked().get("days"), asked().get("brand")]).toEqual([null, null, "b2"])
  })

  it("«seen» is one press, and the message can take it back", async () => {
    await open()
    await press(button("Baxdım"))
    expect(wrote()[0]).toMatchObject({ method: "POST", body: { action: "seen" } })
    expect(wrote()[0].url.pathname).toBe("/api/v1/social/findings/bad")
    await act(async () => { toast.success.mock.calls[0][1].action.onClick() }); await settle()
    expect(wrote()[1].body).toEqual({ action: "undo" })
  })

  it("closes the calm ones as of when they were read, never by itself", async () => {
    await open()
    await press(el("all-calm-seen"))
    expect(wrote()).toHaveLength(1)
    expect(wrote()[0].body).toEqual({ asOf: "2026-12-21T08:00:00.000Z" })
  })

  it("a reply: AI writes, the person corrects, copies, and says it is done — the CRM sends nothing", async () => {
    await open()
    await press(el("finding-toggle")); await press(el("act-reply"))
    expect((el("reply-text") as HTMLTextAreaElement).value).toBe("Təşəkkür edirik.")
    expect(wrote()[0].body).toEqual({ autoSendPositive: false })
    await press(button("Daha qısa"))
    expect(wrote()[1].body).toEqual({ autoSendPositive: false, regenerateReason: "too_long", sourceDraftId: "d1" })
    await press(el("reply-done"))
    expect(wrote()[2].body).toEqual({ action: "replied" })
  })

  it("a task goes to the person pressed", async () => {
    await open()
    await press(el("finding-toggle")); await press(el("act-task")); await press(el("task-person"))
    expect(wrote()[0].url.pathname).toBe("/api/v1/social/mentions/bad/convert-to-task")
    expect(wrote()[0].body).toEqual({ assignedTo: "u2" })
  })

  it("a finding a colleague has decided is said so, and the list is read again", async () => {
    await open()
    refuse = 409
    const before = sent.length
    await press(button("Baxdım"))
    expect(toast.error).toHaveBeenCalledWith(az.socialFindings.moved)
    expect(toast.success).not.toHaveBeenCalled()
    expect(sent.slice(before).some((one) => one.method === "GET" && one.url.pathname === "/api/v1/social/findings")).toBe(true)
  })

  it("one at a time: decided ones leave the pile, and it ends", async () => {
    data = pageOf([row("bad", { tone: "bad" }), row("bad2", { tone: "bad" })])
    await open()
    await press(el("one-by-one-start"))
    expect(Object.fromEntries(asked())).toMatchObject({ tone: "bad", shelf: "new" })
    expect(el("one-count").textContent).toBe("1 / 2")
    await press(el("finding-seen"))
    expect([el("one-count").textContent, el("finding").dataset.finding]).toEqual(["2 / 2", "bad2"])
    await press(el("finding-seen"))
    expect(host.textContent).toContain("Hamısına baxdınız")
  })

  it("comes from «Panel» straight to the unhappy, one at a time, and leaves a clean address", async () => {
    await open("scope=all&view=mentions&tone=bad&one=1")
    expect(el("one-count").textContent).toBe("1 / 3")
    expect(new URLSearchParams(window.location.search).has("one")).toBe(false)
  })

  it("asks about what the search is not sure of, and sends the answer", async () => {
    doubts = [{ id: "e1", platform: "tiktok", text: "Nümunə", openUrl: null, publishedAt: null, createdAt: "2026-12-20T10:00:00.000Z", subjects: [{ id: "b1", name: "Nümunə Çay" }], suggestedSubjectId: "b1" }]
    await open("scope=all&view=mentions&shelf=doubt")
    expect(el("shelf-doubt").textContent).toContain("1")
    await press(button("Bəli, bizim haqdadır"))
    expect(wrote()[0].body).toEqual({ action: "accept", subjectId: "b1" })
  })

  it("whoever may only read is offered nothing to decide", async () => {
    data = pageOf([row("bad", { tone: "bad" }), row("a")], { can: Object.fromEntries(Object.keys(ALL).map((key) => [key, false])) })
    await open()
    expect([all("finding-toggle"), all("all-calm-seen"), all("one-by-one-start"), all("shelf-legal")].map((one) => one.length)).toEqual([0, 0, 0, 0])
  })

  it("the page opens this screen for its old addresses and keeps no second list of its own", () => {
    const page = readFileSync("src/app/(dashboard)/social-monitoring/page.tsx", "utf8")
    expect(page).toContain('view === "mentions" || view === "replies" ? <FindingsBoard')
    expect(page).not.toContain("ingest-envelopes")
  })
})
