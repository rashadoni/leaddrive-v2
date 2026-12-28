// @vitest-environment jsdom
/**
 * The Service Desk's friendly screens on real React in Azerbaijani, the network stubbed (owner 2026-12-27: «интерактивные,
 * интуитивные, с виджетами»; mock-up docs/mockups/service-desk — «Давай, всё»): what each press sends and what the page says
 * when the server refuses. The rules behind them are in lib-service-desk.test.ts.
 */
import { act, createElement, useState } from "react"
import { createRoot, type Root } from "react-dom/client"
import { readFileSync } from "node:fs"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { CaseArticles, CaseChat } from "@/components/support/desk/desk-case"
import { ComplaintCards } from "@/components/support/desk/desk-complaints"
import { DeadlineTiles } from "@/components/support/desk/desk-deadlines"
import { DeskHome, type DeskRequest } from "@/components/support/desk/desk-home"
import { WhoTakes } from "@/components/support/desk/desk-who"
import PortalTicketsPage from "@/app/portal/tickets/page"

type Json = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const az = JSON.parse(readFileSync("messages/az.json", "utf8")) as Json
const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }))
vi.mock("next/navigation", () => ({ useRouter: () => router }))
vi.mock("next-intl", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next-intl")>()
  const held = new Map<string, unknown>()
  return {
    useTranslations: (namespace = "") => {
      if (!held.has(namespace)) held.set(namespace, actual.createTranslator({ locale: "az", messages: az as never, namespace: (namespace || undefined) as never, onError: (error) => { throw error } }))
      return held.get(namespace)
    },
    useLocale: () => "az",
  }
})

const NOW = Date.now()
const HOUR = 3_600_000
let root: Root
let host: HTMLElement
let sent: Array<{ method: string; path: string; body: Json | null }>
let answers: Record<string, (body: Json | null) => { status?: number; body: unknown }>
beforeEach(() => {
  ;(globalThis as Json).IS_REACT_ACT_ENVIRONMENT = true
  localStorage.clear()
  sent = []
  answers = {}
  router.push.mockClear()
  host = document.body.appendChild(document.createElement("div"))
  root = createRoot(host)
  vi.stubGlobal("fetch", vi.fn(async (path: string, init: RequestInit = {}) => {
    const method = init.method ?? "GET"
    const body = typeof init.body === "string" ? (JSON.parse(init.body) as Json) : null
    if (method !== "GET") sent.push({ method, path, body })
    const made = (answers[`${method} ${path}`] ?? answers[`${method} ${path.split("?")[0]}`])?.(body) ?? { status: 404, body: {} }
    return new Response(JSON.stringify(made.body), { status: made.status ?? 200 })
  }))
})
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals() })
const show = async (element: React.ReactElement) => { await act(async () => { root.render(element) }); await act(async () => { await new Promise((done) => setTimeout(done, 0)) }) }
const at = (id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"]`)
const press = async (id: string) => { const target = at(id); expect(target, id).not.toBeNull(); await act(async () => { target!.click(); await new Promise((done) => setTimeout(done, 0)) }) }

describe("«Müraciətlər» as cards", () => {
  const row = (id: string, over: Partial<DeskRequest> = {}): DeskRequest => ({ id, ticketNumber: `TK-${id}`, subject: `Mövzu ${id}`, status: "open", priority: "medium", createdAt: new Date(NOW - HOUR).toISOString(), slaDueAt: new Date(NOW + 3 * HOUR).toISOString(), assignedTo: null, turn: "us", requesterName: "Kəmalə", lastWord: `Söz ${id}`, ...over })
  const rows = [row("1", { slaDueAt: new Date(NOW - HOUR).toISOString() }), row("2"), row("3", { turn: "them" }), row("4", { status: "resolved" }), row("5", { slaDueAt: new Date(NOW + 60 * HOUR).toISOString(), assignedTo: "n", assigneeName: "Nigar" })]
  const calls = { open: vi.fn(), take: vi.fn(), query: vi.fn() }
  const home = (over: Json = {}) => createElement(DeskHome, { requests: rows, found: null, query: "", onQuery: calls.query, now: NOW, team: [{ id: "n", name: "Nigar" }, { id: "o", name: "Orxan" }], me: "o", mayWrite: true, newIds: new Set<string>(), takingId: null, categoryOf: () => "Çatdırılma", channelOf: () => "Portal", onOpen: calls.open, onTake: calls.take, onEdit: vi.fn(), switcher: null, ...over } as React.ComponentProps<typeof DeskHome>)
  const cards = () => [...host.querySelectorAll("[data-testid=desk-card]")].map((card) => card.getAttribute("data-request"))

  it("puts the customer who has waited longest first, with one press to answer or to take", async () => {
    await show(home())
    expect(at("desk-main")!.textContent).toContain("Mövzu 1")
    expect(at("desk-main")!.textContent).toContain("Vaxt keçib: 1 saat")
    expect(at("desk-main")!.textContent).toContain("Söz 1")
    await press("desk-answer-main")
    expect(calls.open).toHaveBeenLastCalledWith("1")
    await press("desk-take-1")
    expect(calls.take).toHaveBeenLastCalledWith(expect.objectContaining({ id: "1" }))
    await press("desk-next")
    expect(at("desk-main")!.textContent).toContain("Mövzu 2")
    expect(at("desk-promise")!.textContent).toMatch(/3 \/ 4.*Gecikənlər: 1/)
  })

  it("a shelf shows exactly what its number counts", async () => {
    await show(home())
    for (const [shelf, ids] of [["first", ["1", "2"]], ["us", ["1", "2", "5"]], ["them", ["3"]], ["done", ["4"]]] as const) {
      await press(`desk-shelf-${shelf}`)
      expect(at(`desk-shelf-${shelf}`)!.textContent).toContain(String(ids.length))
      expect(cards()).toEqual(ids)
    }
    expect(at("desk-team")!.textContent).toMatch(/Nigar1 müraciət.*Orxanboşdur/)
  })

  it("shows what the search found and offers nothing to whoever may only read", async () => {
    await show(home({ found: [rows[3]], query: "4", mayWrite: false }))
    expect(cards()).toEqual(["4"])
    expect(host.querySelector("[data-testid^=desk-take]")).toBeNull()
    await show(home({ requests: [rows[3]], found: null }))
    expect(at("desk-calm")!.textContent).toContain("Cavab gözləyən müştəri yoxdur")
  })
})

describe("one request's conversation", () => {
  it("keeps the customer, the team and the note for colleagues apart", async () => {
    const said = (id: string, over: Json) => ({ id, comment: id, userId: null, isInternal: false, createdAt: new Date(NOW).toISOString(), ...over })
    await show(createElement(CaseChat, { customer: "Kəmalə", description: "Gəlməyib", createdAt: new Date(NOW).toISOString(), comments: [said("answer", { userId: "n", userName: "Nigar" }), said("again", {}), said("secret", { userId: "n", userName: "Nigar", isInternal: true })] }))
    expect([...host.querySelectorAll("[data-testid=case-message]")].map((row) => row.getAttribute("data-side"))).toEqual(["team", "customer", "note"])
    expect(host.textContent).toContain("Gəlməyib")
    expect(host.querySelector("[data-side=note]")!.textContent).toContain("Yalnız komanda görür")
  })
})

describe("complaints", () => {
  const row = (id: string, risk: string | null, status = "open") => ({ id, ticketNumber: id, subject: `Şikayət ${id}`, description: "Sözlər", status, priority: "medium", createdAt: new Date(NOW).toISOString(), slaDueAt: null, complaintMeta: { externalRegistryNumber: 7, riskLevel: risk, responsibleDepartment: null }, contact: null })
  it("stands the most dangerous one on top and answers it by one press", async () => {
    const onStatus = vi.fn()
    const page = (mayWrite: boolean) => createElement(ComplaintCards, { rows: [row("none", null), row("low", "low"), row("up", "high", "escalated"), row("high", "high"), row("old", "high", "closed")], now: NOW, mayWrite, savingId: null, riskLabel: (risk: string) => risk, onOpen: vi.fn(), onStatus })
    await show(page(true))
    const ids = () => [...host.querySelectorAll("[data-testid=complaint-card]")].map((card) => card.getAttribute("data-complaint"))
    expect(ids()).toEqual(["up", "high", "low", "none"])
    await press("complaint-raise-high")
    expect(onStatus).toHaveBeenLastCalledWith("high", "escalated")
    expect(at("complaint-raise-up")).toBeNull()
    await press("complaint-solve-up")
    expect(onStatus).toHaveBeenLastCalledWith("up", "resolved")
    await press("complaint-shelf-low")
    expect(ids()).toEqual(["low"])
    await press("complaint-shelf-low")
    expect(ids()).toHaveLength(4)
    await show(page(false))
    expect(at("complaint-solve-high")).toBeNull()
  })
})

describe("deadlines", () => {
  const policy = { id: "p", priority: "high" as const, firstResponseHours: 1, resolutionHours: 8, businessHoursOnly: false, isActive: true }
  it("moves the example at once and promises nothing before «Yadda saxla»", async () => {
    const onSave = vi.fn(async () => true)
    await show(createElement(DeadlineTiles, { policies: [policy], mayWrite: true, priorityLabel: (key: string) => key, onSave }))
    expect(at("deadline-high")!.textContent).toMatch(/11:00.*18:00/)
    await press("deadline-high-solve-more")
    expect(at("deadline-high")!.textContent).toContain("22:00")
    expect(onSave).not.toHaveBeenCalled()
    await press("deadline-high-save")
    expect(onSave).toHaveBeenLastCalledWith("high", policy, { first: 1, solve: 12 })
    // Nobody can solve before answering.
    for (let step = 0; step < 6; step += 1) await press("deadline-high-solve-less")
    expect(at("deadline-high-solve")!.textContent).toBe("1 saat")
    expect(at("deadline-high")!.textContent).toContain("Həll ilk cavabdan tez ola bilməz")
    await press("deadline-low-start")
    await press("deadline-low-save")
    expect(onSave).toHaveBeenLastCalledWith("low", undefined, { first: 24, solve: 72 })
  })
  it("only shows the figures to whoever may not change them", async () => {
    await show(createElement(DeadlineTiles, { policies: [policy], mayWrite: false, priorityLabel: (key: string) => key, onSave: vi.fn() }))
    expect(at("deadline-high-first")!.textContent).toBe("1 saat")
    expect(at("deadline-high-first-more")).toBeNull()
    expect(at("deadline-low-start")).toBeNull()
  })
})

describe("who takes what", () => {
  const agents = [{ id: "a", name: "Orxan", role: "support", skills: ["delivery"], isAvailable: true, isActive: true }, { id: "b", name: "Nigar", role: "support", skills: [], isAvailable: true, isActive: true }]
  const queues = [{ id: "q", name: "Q", skills: ["delivery"], priority: 1, autoAssign: true, assignMethod: "least_loaded", isActive: true, createdAt: "" }]
  const queued = vi.fn()
  function Page() { const [people, setPeople] = useState(agents); return createElement(WhoTakes, { queues, agents: people, kinds: ["billing", "delivery"], mayWrite: true, onAgents: setPeople, onQueue: queued }) }
  it("answers the question from the marks below and takes a refused mark back", async () => {
    answers["GET /api/v1/ticket-categories"] = () => ({ body: { data: { categories: [{ slug: "delivery", name: "Çatdırılma" }] } } })
    answers["PATCH /api/v1/skill-routing/agents"] = () => ({ body: { success: true } })
    answers["PUT /api/v1/skill-routing/agents"] = () => ({ status: 500, body: {} })
    await show(createElement(Page))
    await press("who-kind-delivery")
    expect(at("who-kind-delivery")!.textContent).toBe("Çatdırılma")
    expect(at("who-answer")!.textContent).toContain("Orxan")
    expect(at("who-answer")!.textContent).not.toContain("Nigar")
    await press("who-knows-b-delivery")
    expect(sent.at(-1)).toEqual({ method: "PATCH", path: "/api/v1/skill-routing/agents", body: { agentIds: ["b"], skills: ["delivery"], mode: "add" } })
    expect(at("who-answer")!.textContent).toContain("Nigar")
    // Marked, but no queue: the page says why the mark does not work and makes the queue.
    await press("who-knows-b-billing")
    expect(at("who-asks")!.getAttribute("data-outcome")).toBe("no_queue")
    answers["POST /api/v1/ticket-queues"] = () => ({ status: 201, body: { success: true } })
    await press("who-make-queue")
    expect(sent.at(-1)).toMatchObject({ method: "POST", body: { name: "Ödəniş", skills: ["billing"], autoAssign: true } })
    expect(queued).toHaveBeenCalledTimes(1)
    await press("who-kind-delivery")
    await press("who-here-a")
    expect(sent.at(-1)!.body).toEqual({ agentId: "a", isAvailable: false })
    expect(host.textContent).toContain("Dəyişiklik saxlanmadı")
    expect(at("who-answer")!.textContent).toContain("Orxan")
  })
})

describe("the customer's portal", () => {
  beforeEach(() => {
    localStorage.setItem("portal-user", JSON.stringify({ contactId: "c", fullName: "Kəmalə Rəhimova" }))
    answers["GET /api/v1/public/portal-tickets"] = () => ({ body: { success: true, data: [{ id: "t1", ticketNumber: "TK-1", subject: "Köhnə", status: "resolved", createdAt: new Date(NOW).toISOString() }] } })
    answers["GET /api/v1/public/portal-config"] = () => ({ body: { data: { features: {}, categories: [{ slug: "delivery", name: "Çatdırılma" }, { slug: "complaint", name: "Şikayət" }] } } })
    answers["GET /api/v1/public/portal-kb"] = () => ({ body: { data: [{ id: "k", title: "Nə vaxt gətirirsiniz?", content: "Qısa", tags: [], category: { id: "1", name: "Çatdırılma" } }] } })
    answers["GET /api/v1/public/portal-kb?id=k"] = () => ({ body: { data: { content: "<p>İki iş günü ərzində</p><script>1</script>" } } })
    answers["POST /api/v1/public/portal-tickets"] = () => ({ body: { success: true, data: { id: "t2" } } })
  })
  it("greets, shows the ready answer first, and one text is enough to write", async () => {
    await show(createElement(PortalTicketsPage))
    expect(host.querySelector("h1")!.textContent).toBe("Salam, Kəmalə!")
    expect(at("portal-kind-complaint")).toBeNull()
    expect(at("portal-path")!.getAttribute("data-step")).toBe("3")
    await press("portal-kind-delivery")
    const ready = at("portal-ready-answers")!.querySelector("button")!
    await act(async () => { ready.click(); await new Promise((done) => setTimeout(done, 0)) })
    expect(at("portal-ready-answers")!.textContent).toContain("İki iş günü ərzində")
    expect(at("portal-ready-answers")!.querySelector("script")).toBeNull()
    const text = at("portal-new-ticket-description") as HTMLTextAreaElement
    await act(async () => { Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(text, "Paltaryuyan gəlməyib. Üç gündür gözləyirəm."); text.dispatchEvent(new Event("input", { bubbles: true })) })
    await press("portal-new-ticket-submit")
    expect(sent.at(-1)!.body).toMatchObject({ subject: "Paltaryuyan gəlməyib", description: "Paltaryuyan gəlməyib. Üç gündür gözləyirəm.", category: "delivery" })
    expect(router.push).toHaveBeenCalledWith("/portal/tickets/t2")
  })
  it("keeps the title the chat gave", async () => {
    localStorage.setItem("portal:new-ticket", JSON.stringify({ subject: "Çatdan", description: "Uzun söhbət", category: "general", clientRequestId: "0f8fad5b-d9cb-469f-a165-70867728950e", updatedAt: new Date().toISOString() }))
    await show(createElement(PortalTicketsPage))
    expect((at("portal-new-ticket-subject") as HTMLInputElement).value).toBe("Çatdan")
    await press("portal-new-ticket-submit")
    expect(sent.at(-1)!.body).toMatchObject({ subject: "Çatdan", description: "Uzun söhbət" })
  })
})

it("a request stands when an article about it has a category (the category comes as a whole row, and the card fell on it)", async () => {
  const category = { id: "c1", organizationId: "o1", name: "Zəmanət", parentId: null, sortOrder: 0 }
  await show(createElement(CaseArticles, { articles: [{ id: "a1", title: "Zəmanət nəyi əhatə edir?", category }, { id: "a2", title: "Kuryer", category: null }] }))
  expect(at("case-articles")!.textContent).toContain("Zəmanət nəyi əhatə edir?Zəmanət")
  expect(at("case-articles")!.textContent).toContain(az.tickets.generalCategory)
})
