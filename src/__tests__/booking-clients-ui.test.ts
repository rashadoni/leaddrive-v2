// @vitest-environment jsdom
/**
 * «Müştərilər» on the real screen (owner, 2026-12-13, mockup «Клиенты» — «Давай»). What the server
 * counts is proved on Postgres (booking-client-link-postgres.test.ts); here is what the person sees
 * and what their presses send.
 */
import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import az from "../../messages/az.json"

const nav = vi.hoisted(() => ({ search: "", replaced: [] as string[], pushed: [] as string[], rerender: () => {} }))
vi.mock("next/navigation", () => ({
  usePathname: () => "/meetings/clients",
  useSearchParams: () => new URLSearchParams(nav.search),
  useRouter: () => ({
    replace: (url: string) => { nav.replaced.push(url); nav.search = url.split("?")[1] ?? ""; nav.rerender() },
    push: (url: string) => { nav.pushed.push(url) },
  }),
}))
vi.mock("next-intl", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next-intl")>()
  const { default: messages } = await import("../../messages/az.json")
  const translators = new Map<string, unknown>()
  return {
    ...actual,
    useLocale: () => "az",
    useTranslations: (namespace: string) => {
      if (!translators.has(namespace)) translators.set(namespace, actual.createTranslator({ locale: "az", messages: messages as never, namespace: namespace as never }))
      return translators.get(namespace)
    },
  }
})
const modules = vi.hoisted(() => ({ on: new Set<string>() }))
vi.mock("@/lib/client/use-org-modules", () => ({ useOrgModules: () => ({ has: (id: string) => modules.on.has(id) }) }))
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))
vi.mock("sonner", () => ({ toast }))
const booking = vi.hoisted(() => ({ props: null as null | Record<string, unknown> }))
vi.mock("@/components/booking/booking-create-panel", () => ({ BookingCreatePanel: (props: Record<string, unknown>) => { booking.props = props; return null } }))

import { BookingClientsPanel } from "@/components/booking/booking-clients-panel"

const t = az.booking
const NIGAR = { type: "contact", id: "c-nigar", name: "Nigar Əliyeva", phone: "+994551234567", email: null, origin: "whatsapp", visits: 2, missed: 0, lastVisit: "2026-12-02T11:00:00Z", nextVisit: "2026-12-19T11:00:00Z", firstAt: "2026-11-14T08:00:00Z" }
const ANAR = { type: "contact", id: "c-anar", name: "Anar Hüseynov", phone: null, email: null, origin: "manual", visits: 0, missed: 0, lastVisit: null, nextVisit: null, firstAt: "2026-12-10T08:00:00Z" }
const CARD = { ...NIGAR, note: "Leyla ilə", canEdit: true, canLink: true, visitsList: [
  { id: "b3", startsAt: "2026-12-19T11:00:00Z", state: "upcoming", title: "Saç kəsimi", hostName: "Leyla", bookedAs: "Qızı Aylin" },
  { id: "b2", startsAt: "2026-12-02T11:00:00Z", state: "done", title: "Rəngləmə", hostName: "Leyla", bookedAs: null },
] }

let container: HTMLDivElement
let root: Root
let requests: Array<{ url: string; method: string; body: unknown }>
let answerWrite: () => Response
let items: unknown[]
let mayAdd: boolean
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  Element.prototype.scrollIntoView = vi.fn()
  nav.search = ""; nav.replaced = []; nav.pushed = []; modules.on = new Set(); booking.props = null
  requests = []; items = [NIGAR, ANAR]; mayAdd = true
  answerWrite = () => json({ success: true, data: { client: { type: "contact", id: "c-new", name: "Səbinə" } } }, 201)
  vi.stubGlobal("fetch", vi.fn(async (input: string, init?: RequestInit) => {
    const url = String(input), method = init?.method ?? "GET"
    requests.push({ url, method, body: init?.body ? JSON.parse(String(init.body)) : null })
    if (method !== "GET") return answerWrite()
    if (url.includes("view=list")) {
      const filtered = url.includes("q=yoxdur") ? [] : items
      return json({ success: true, data: { items: filtered, matching: filtered.length, stats: { total: 7, fresh: 3, upcoming: 2, away: 1 }, nextOffset: null, mayAdd } })
    }
    if (url.endsWith("/contact/c-nigar")) return json({ success: true, data: CARD })
    return json({ error: "Not found" }, 404)
  }))
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
})
afterEach(() => {
  act(() => root.unmount())
  document.body.innerHTML = ""
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

async function settle(ms = 15) { for (let turn = 0; turn < 5; turn += 1) await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)) }) }
async function open() {
  const client = new QueryClient()
  const draw = () => root.render(createElement(QueryClientProvider, { client }, createElement(BookingClientsPanel, { timezone: "Asia/Baku", pages: [{ id: "p", title: "Saç kəsimi", hostIds: ["h"] }], hosts: [{ id: "h", name: "Leyla" }] })))
  nav.rerender = draw
  await act(async () => draw())
  await settle()
}
const button = (label: string) => [...document.querySelectorAll("button")].find((item) => item.textContent?.trim() === label)
const rows = () => [...document.querySelectorAll<HTMLButtonElement>('[data-testid="booking-client-row"]')]
const card = () => document.querySelector<HTMLElement>('[data-testid="booking-client-card"]')
const press = async (element: Element | undefined | null) => { expect(element).toBeTruthy(); await act(async () => { (element as HTMLElement).click() }); await settle() }
async function type(id: string, value: string) {
  const element = document.querySelector<HTMLInputElement | HTMLTextAreaElement>(`#${id}`)!
  const proto = element instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
  await act(async () => { Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(element, value); element.dispatchEvent(new Event("input", { bubbles: true })) })
}
const writes = () => requests.filter((request) => request.method !== "GET")

describe("«Müştərilər»", () => {
  it("draws the server's numbers and a row per client, in the meeting's own time", async () => {
    await open()
    expect(container.textContent).toContain(t.clientsTileTotal)
    expect(container.textContent).toContain("7")
    expect(rows()).toHaveLength(2)
    expect(rows()[0].textContent).toContain("Nigar Əliyeva")
    expect(rows()[0].textContent).toContain("15:00")
    expect(rows()[0].textContent).toContain("+994 55 123 45 67")
    expect(rows()[1].textContent).toContain(t.clientsNoPhone)
    expect(container.textContent).toContain(t.clientsPick)
  })

  it("opens the picked client's card: visits, whom one was for, WhatsApp, and the visit itself", async () => {
    await open()
    await press(rows()[0])
    expect(nav.replaced.at(-1)).toBe("/meetings/clients?client=contact%3Ac-nigar")
    expect(card()!.textContent).toContain("Leyla ilə")
    expect(card()!.textContent).toContain("Qızı Aylin")
    expect(card()!.querySelector('a[href="https://wa.me/994551234567"]')).toBeTruthy()
    // A salon without the CRM is not sent to a page it does not have.
    expect(card()!.querySelector('a[href^="/contacts/"]')).toBeNull()
    await press([...card()!.querySelectorAll("button")].find((item) => item.textContent?.includes("Rəngləmə")))
    expect(nav.pushed).toEqual(["/meetings?booking=b2"])
  })

  it("links to the same card in the CRM where the organisation has one", async () => {
    modules.on.add("crm")
    nav.search = "client=contact:c-nigar"
    await open()
    expect(card()!.querySelector('a[href="/contacts/c-nigar"]')?.textContent).toBe(t.clientsOpenContact)
  })

  it("books a visit with the client already chosen", async () => {
    nav.search = "client=contact:c-nigar"
    await open()
    await press(button(t.clientsBook))
    expect(booking.props?.initialClient).toMatchObject({ link: { type: "contact", id: "c-nigar", name: "Nigar Əliyeva" }, phone: "+994551234567", linkable: true })
  })

  it("asks for a name before it sends anything, then saves and opens the new card", async () => {
    await open()
    await press(button(t.clientsNew))
    await press(button(t.clientsSave))
    expect(document.querySelector('[data-testid="field-problem"]')?.textContent).toBe(t.clientsNameRequired)
    expect(writes()).toEqual([])
    await type("booking-client-name", "Səbinə")
    await type("booking-client-phone", "070 333 22 11")
    await type("booking-client-note", "allergiya")
    await press(button(t.clientsSave))
    expect(writes()).toEqual([{ url: "/api/v1/bookings/clients", method: "POST", body: { name: "Səbinə", phone: "070 333 22 11", email: null, note: "allergiya" } }])
    expect(document.querySelector('[data-testid="booking-client-dialog"]')).toBeNull()
    expect(nav.replaced.at(-1)).toBe("/meetings/clients?client=contact%3Ac-new")
  })

  it("offers the card that already holds the number instead of a second one", async () => {
    answerWrite = () => json({ code: "CLIENT_EXISTS", existing: { type: "contact", id: "c-nigar", name: "Nigar Əliyeva" }, visible: true }, 409)
    await open()
    await press(button(t.clientsNew))
    await type("booking-client-name", "Nigar")
    await type("booking-client-phone", "0551234567")
    await press(button(t.clientsSave))
    expect(document.querySelector('[data-testid="booking-client-exists"]')?.textContent).toContain("Nigar Əliyeva")
    await press(button(t.clientsOpenExisting))
    expect(card()!.textContent).toContain("Nigar Əliyeva")
  })

  it("books a known contact who is on no list yet, with the number just typed", async () => {
    answerWrite = () => json({ code: "CLIENT_EXISTS", existing: { type: "contact", id: "c-writer", name: "Yazan" }, visible: false }, 409)
    await open()
    await press(button(t.clientsNew))
    await type("booking-client-name", "Yazan")
    await type("booking-client-phone", "0551231230")
    await press(button(t.clientsSave))
    expect(document.querySelector('[data-testid="booking-client-exists"]')?.textContent).toContain(t.clientsExistsHidden)
    await press(button(t.clientsBook))
    expect(booking.props?.initialClient).toMatchObject({ link: { id: "c-writer" }, phone: "0551231230" })
  })

  it("says only that the number is taken to a person who may not see numbers", async () => {
    answerWrite = () => json({ code: "CLIENT_EXISTS", existing: null, visible: false }, 409)
    await open()
    await press(button(t.clientsNew))
    await type("booking-client-name", "X Y")
    await press(button(t.clientsSave))
    const box = document.querySelector('[data-testid="booking-client-exists"]')!
    expect(box.textContent).toBe(t.clientsExistsPlain)
    expect(box.querySelector("button")).toBeNull()
  })

  it("sends only what was changed, and says in words when the server refuses", async () => {
    answerWrite = () => json({ code: "FORBIDDEN" }, 403)
    nav.search = "client=contact:c-nigar"
    await open()
    await press(button(t.clientsEdit))
    await type("booking-client-note", "")
    await press(button(t.clientsSaveChanges))
    expect(writes()).toEqual([{ url: "/api/v1/bookings/clients/contact/c-nigar", method: "PATCH", body: { note: null } }])
    expect(document.querySelector('[data-testid="booking-client-dialog"]')?.textContent).toContain(t.clientsForbidden)
  })

  it("offers to add the name that found nobody, and nothing to add to a person who may not", async () => {
    await open()
    const search = container.querySelector<HTMLInputElement>(`input[aria-label="${t.clientsSearch}"]`)!
    search.id = "client-search"
    await type("client-search", "yoxdur")
    await settle(80)
    await press(button(t.clientsAddTyped.replace("{name}", "yoxdur")))
    expect(document.querySelector<HTMLInputElement>("#booking-client-name")?.value).toBe("yoxdur")
    act(() => root.unmount()); root = createRoot(container); mayAdd = false; items = []
    await open()
    expect(button(t.clientsNew)).toBeUndefined()
    expect(container.textContent).toContain(t.clientsEmpty)
  })
})
