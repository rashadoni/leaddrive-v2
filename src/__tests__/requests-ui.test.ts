// @vitest-environment jsdom

/** The screens of «Sorğular» on real React in jsdom: what reaches the server and what the person is told. */
import { act, createElement, type ReactElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { IntlProvider } from "use-intl"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import az from "../../messages/az.json"

const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }))
const session = vi.hoisted(() => ({ user: { id: "u-me", role: "sales", modules: { approvals: true } } as Record<string, unknown> }))
const toasts = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))
vi.mock("next/navigation", () => ({ useRouter: () => router, useSearchParams: () => new URLSearchParams(), usePathname: () => "/requests" }))
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: session, status: "authenticated" }) }))
vi.mock("next-intl", async () => await import("use-intl"))
vi.mock("sonner", () => ({ toast: toasts }))
vi.mock("@/components/help/help-button", () => ({ HelpButton: () => null }))

import { RequestForm } from "@/components/requests/request-form"
import { RequestList } from "@/components/requests/request-list"
import { RequestPage } from "@/components/requests/request-page"
import { TypeSettings } from "@/components/requests/type-settings"
import { REQUESTS_CHANGED } from "@/lib/requests/requests-changed"
import { READY_TYPES } from "@/lib/requests/types"

let container: HTMLDivElement
let root: Root
let sent: Array<{ method: string; url: string; body: unknown }> = []
let server: (method: string, url: string, body: unknown) => { status?: number; body: unknown } | undefined
const setup = { types: Object.values(READY_TYPES), currency: "AZN", leaveElsewhere: false, mayManage: true, people: [{ id: "u-boss", name: "Aysel Məmmədova", role: "admin" }, { id: "u-two", name: "Rauf İsmayılov", role: "manager" }] }

beforeEach(() => {
  ;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  container = document.body.appendChild(document.createElement("div"))
  root = createRoot(container)
  sent = []
  for (const mock of [router.push, router.replace, toasts.success, toasts.error]) mock.mockClear()
  server = () => undefined
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const body = typeof init?.body === "string" ? JSON.parse(init.body) : init?.body
    const method = init?.method ?? "GET"
    sent.push({ method, url, body })
    const answer = server(method, url, body)
      ?? (method === "GET" && url === "/api/v1/requests/types" ? { body: { data: setup } } : undefined)
      ?? (url.startsWith("/api/v1/requests/deciders") ? { body: { data: { steps: [{ who: "manager", above: null, people: [{ id: "u-boss", name: "Aysel Məmmədova" }] }] } } } : { status: 404, body: {} })
    return { ok: (answer.status ?? 200) < 300, status: answer.status ?? 200, json: async () => answer.body } as Response
  }))
})
afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
})
const flush = (ms = 0) => act(async () => { for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, i === 0 ? ms : 0)) })
const show = async (element: ReactElement) => {
  await act(async () => root.render(createElement(IntlProvider, { locale: "az", messages: az as never, timeZone: "Asia/Baku", children: element })))
  await flush()
}
const q = (id: string) => container.querySelector(`[data-testid="${id}"]`) as HTMLElement | null
const click = async (el: Element | null) => { await act(async () => void el!.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }))); await flush() }
const type = async (el: Element | null, value: string) => {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype
  await act(async () => {
    Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(el, value)
    el!.dispatchEvent(new Event(el instanceof HTMLSelectElement ? "change" : "input", { bubbles: true }))
  })
  await flush()
}
const calls = (method: string) => sent.filter((c) => c.method === method)
const formData = () => JSON.parse((calls("POST").at(-1)!.body as FormData).get("data") as string)

const request = (over: Record<string, unknown> = {}) => ({
  id: "r1", number: 7, typeKey: "expense", typeName: null, title: "Nahar", note: null, amount: 86.4, currency: "AZN", date: null, periodStart: null, periodEnd: null, startTime: null, endTime: null, items: [], customer: null,
  status: "pending", author: { id: "u-x", name: "Tural Vəliyev" }, createdAt: "2026-12-13T08:00:00Z", decidedAt: null, files: [], events: [],
  steps: [{ id: "s1", who: "manager", status: "active", people: [{ id: "u-me", name: "Aysel Məmmədova" }], decidedBy: null, onBehalfOf: null, decidedAt: null }], stepId: "s1", may: { decide: true, answer: false, withdraw: false, sign: false }, after: null, outcome: null, signDocumentId: null, ...over,
})

describe("a new request", () => {
  it("says at the field what is missing and sends nothing", async () => {
    await show(createElement(RequestForm, { initialType: "expense" }))
    await click(q("request-send"))
    expect(q("request-field-title")?.textContent).toContain("Doldurun")
    expect(q("request-field-amount")?.textContent).toContain("Doldurun")
    expect(q("request-field-date")?.textContent).not.toContain("Doldurun")
    expect(calls("POST")).toHaveLength(0)
  })

  it("sends a sum the way people write it, and one press is one request however often it is repeated", async () => {
    let fail = true
    server = (m, u) => (m === "POST" && u === "/api/v1/requests" ? (fail ? { status: 500, body: {} } : { status: 201, body: { data: { id: "r9", number: 9 } } }) : undefined)
    await show(createElement(RequestForm, { initialType: "expense" }))
    await type(container.querySelector("#request-title"), "Gəncəyə ezamiyyət")
    await type(container.querySelector("#request-amount"), "1 620,50")
    await flush(300)
    expect(calls("GET").some((c) => c.url === "/api/v1/requests/deciders?type=expense&amount=1620.5")).toBe(true)
    expect(q("request-deciders")?.textContent).toContain("Aysel Məmmədova")
    await click(q("request-send"))
    expect(q("request-refused")?.textContent).toContain("göndərilmədi")
    const first = formData()
    expect(first).toMatchObject({ typeKey: "expense", title: "Gəncəyə ezamiyyət", amount: 1620.5 })
    fail = false
    await click(q("request-send"))
    expect(formData().requestKey).toBe(first.requestKey)
    expect(router.push).toHaveBeenCalledWith("/requests/r9")
  })

  it("a few hours are one day with both times", async () => {
    server = (m) => (m === "POST" ? { status: 201, body: { data: { id: "r9" } } } : undefined)
    await show(createElement(RequestForm, { initialType: "leave" }))
    await click(q("request-hours"))
    await type(container.querySelector("#request-from"), "2026-12-22")
    await type(container.querySelector("#request-start"), "14:00")
    await click(q("request-send"))
    expect(q("request-field-period")?.textContent).toContain("Başlanğıc və son saatı yazın")
    await type(container.querySelector("#request-end"), "16:00")
    await click(q("request-send"))
    expect(formData()).toMatchObject({ periodStart: "2026-12-22", periodEnd: "2026-12-22", startTime: "14:00", endTime: "16:00" })
  })

  it("a person whose days are kept in Personnel is told where to ask for leave", async () => {
    server = (m, u) => (u === "/api/v1/requests/types" ? { body: { data: { ...setup, leaveElsewhere: true } } } : undefined)
    await show(createElement(RequestForm, {}))
    expect(q("request-type-expense")?.getAttribute("aria-checked")).toBe("true")
    await click(q("request-type-leave"))
    expect(q("request-leave-elsewhere")?.textContent).toContain("Kadr uçotunda")
    expect(q("request-send")).toBeNull()
  })
})

describe("deciding", () => {
  const rows = (row = request()) => (m: string, u: string) => (m === "GET" && u.startsWith("/api/v1/requests?") ? { body: { data: { rows: [row], more: false, counts: { waiting: 1, mine: 0 } } } } : undefined)

  it("a refusal asks for its reason and names the step the person saw", async () => {
    const list = rows()
    server = (m, u) => list(m, u) ?? (m === "POST" ? { body: { data: request({ status: "rejected" }) } } : undefined)
    const changed = vi.fn()
    window.addEventListener(REQUESTS_CHANGED, changed)
    await show(createElement(RequestList))
    await click(q("request-reject-r1"))
    await click(q("request-send-r1"))
    expect(q("request-decision-r1")?.textContent).toContain("Səbəbi yazın")
    expect(calls("POST")).toHaveLength(0)
    await type(q("request-text-r1"), "Büdcə bitib")
    await click(q("request-send-r1"))
    expect(calls("POST")[0]).toMatchObject({ url: "/api/v1/requests/r1/decide", body: { stepId: "s1", decision: "reject", text: "Büdcə bitib" } })
    expect(changed).toHaveBeenCalled()
    window.removeEventListener(REQUESTS_CHANGED, changed)
  })

  it("somebody else was quicker: it says so and reads the list again", async () => {
    const list = rows()
    server = (m, u) => list(m, u) ?? (m === "POST" ? { status: 409, body: { code: "STEP_MOVED" } } : undefined)
    await show(createElement(RequestList))
    const before = calls("GET").length
    await click(q("request-approve-r1"))
    expect(toasts.error.mock.calls[0][0]).toContain("başqası artıq qərar verib")
    expect(calls("GET").length).toBeGreaterThan(before)
  })

  it("offers no decision where the server would refuse it", async () => {
    server = rows(request({ stepId: null, may: { decide: false, answer: false, withdraw: true } }))
    await show(createElement(RequestList))
    expect(q("request-decision-r1")).toBeNull()
    expect(q("request-row-r1")?.textContent).toContain("Qərar gözlənilir")
  })

  it("the author answers a question on the request's page and can withdraw after one more press", async () => {
    const mine = request({ stepId: null, may: { decide: false, answer: true, withdraw: true }, events: [{ id: "e1", kind: "question", person: { id: "u-b", name: "Aysel" }, text: "Niyə?", via: "telegram", at: "2026-12-13T09:00:00Z" }] })
    server = (m, u) => (u.startsWith("/api/v1/requests/r1") ? { body: { data: mine } } : undefined)
    await show(createElement(RequestPage, { id: "r1" }))
    expect(container.textContent).toContain("Telegram-dan")
    await click(q("request-answer-send"))
    expect(calls("POST")).toHaveLength(0)
    await type(q("request-answer"), "Müştəri xahiş edib")
    await click(q("request-answer-send"))
    expect(calls("POST")[0]).toMatchObject({ url: "/api/v1/requests/r1/answer", body: { text: "Müştəri xahiş edib" } })
    await click(q("request-withdraw"))
    expect(calls("POST")).toHaveLength(1)
    await click(q("request-withdraw-yes"))
    expect(calls("POST")[1].url).toBe("/api/v1/requests/r1/withdraw")
  })
})

describe("the kinds of requests", () => {
  it("a step above a sum needs the sum to be asked; the saved kind carries the step", async () => {
    server = (m) => (m === "PUT" ? { body: { data: { key: "purchase" } } } : undefined)
    await show(createElement(TypeSettings, { typeKey: "purchase" }))
    expect((q("type-save") as HTMLButtonElement).disabled).toBe(true)
    await click(q("type-step-add"))
    await click(q("type-save"))
    expect(q("type-step-1")?.textContent).toContain("Şəxsi seçin")
    await type(q("type-person-1"), "u-two")
    await click(q("type-limited-1"))
    await type(q("type-above-1"), "1 500")
    expect(q("type-step-1")?.textContent).toContain("«Məbləğ» sahəsi «Mütləq» olmalıdır")
    await click(q("type-save"))
    expect(calls("PUT")).toHaveLength(0)
    await click(q("type-amount-required"))
    await click(q("type-save"))
    expect(calls("PUT")[0]).toMatchObject({ url: "/api/v1/requests/types/purchase", body: { fields: { amount: "required" }, steps: [{ who: "manager", above: null }, { who: "user", userIds: ["u-two"], above: 1500 }] } })
  })

  it("a new kind needs a name", async () => {
    server = (m) => (m === "POST" ? { status: 201, body: { data: { key: "own-1" } } } : undefined)
    await show(createElement(TypeSettings, { typeKey: "new" }))
    await click(q("type-save"))
    expect(calls("POST")).toHaveLength(0)
    await type(container.querySelector("#type-name"), "Ezamiyyət")
    await click(q("type-save"))
    expect(calls("POST")[0].body).toMatchObject({ name: "Ezamiyyət", steps: [{ who: "manager" }] })
    expect(router.replace).toHaveBeenCalledWith("/requests/types/own-1")
  })

  it("is closed to anybody but an administrator", async () => {
    server = (m, u) => (u === "/api/v1/requests/types" ? { body: { data: { ...setup, mayManage: false, people: [] } } } : undefined)
    await show(createElement(TypeSettings, { typeKey: "expense" }))
    expect(container.textContent).toContain("yalnız administrator")
    expect(q("type-save")).toBeNull()
  })
})

describe("after the approval, and what waits elsewhere", () => {
  const done = { status: "approved", stepId: null, may: { decide: false, answer: false, withdraw: false, sign: true }, after: "payment", outcome: { kind: "payment_order", id: "p1", number: "ПП-012" } }
  afterEach(() => { session.user = { id: "u-me", role: "sales", modules: { approvals: true } } })

  it("the prepared payment is named to everyone and linked only for who can open Finance", async () => {
    server = () => ({ body: { data: request(done) } })
    await show(createElement(RequestPage, { id: "r1" }))
    expect(q("request-outcome")?.textContent).toContain("ПП-012")
    expect(q("request-outcome")?.querySelector("a")).toBeNull()
    await act(async () => root.unmount())
    root = createRoot(container)
    session.user = { id: "u-me", role: "admin", modules: { approvals: true, finance: true } }
    await show(createElement(RequestPage, { id: "r1" }))
    expect(q("request-outcome")?.querySelector("a")?.getAttribute("href")).toBe("/finance?tab=payments")
  })

  it("«İmzaya göndər» opens the document it made", async () => {
    server = (m) => (m === "POST" ? { status: 201, body: { data: { id: "doc1" } } } : { body: { data: request(done) } })
    await show(createElement(RequestPage, { id: "r1" }))
    await click(q("request-sign"))
    expect(calls("POST")[0].url).toBe("/api/v1/requests/r1/sign")
    expect(router.push).toHaveBeenCalledWith("/signatures/doc1")
  })

  it("a contract waiting for this person is listed even when no request does", async () => {
    server = (m, u) => (u.startsWith("/api/v1/requests?") ? { body: { data: { rows: [], more: false, counts: { waiting: 1, mine: 0 }, elsewhere: [{ kind: "contract", id: "c1", number: "2026-043", about: "Xidmət", amount: 12400, currency: "AZN", author: "Leyla", at: "2026-12-12T08:00:00Z", href: "/contracts/c1" }] } } } : undefined)
    await show(createElement(RequestList))
    expect(q("elsewhere-c1")?.textContent).toContain("Müqavilə 2026-043")
    expect(q("elsewhere-c1")?.querySelector("a")?.getAttribute("href")).toBe("/contracts/c1")
  })

  it("the switch of a section the company does not have is not offered, and one whose field is not required is off", async () => {
    server = (m, u) => (m === "GET" && u === "/api/v1/requests/types" ? { body: { data: { ...setup, outcomes: { payment: true, purchase: false } } } } : undefined)
    await show(createElement(TypeSettings, { typeKey: "free" }))
    expect(q("type-after-purchase")).toBeNull()
    expect((q("type-after-payment") as HTMLButtonElement).disabled).toBe(true)
  })
})
