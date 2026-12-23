// @vitest-environment jsdom
/**
 * «Müştərilər» on the real screen (owner, 2026-12-13, mockup «Клиенты» — «Давай»). What the server
 * counts is proved on Postgres (booking-client-link-postgres.test.ts); here is what the person sees
 * and what their presses send.
 */
import { act, createElement, useMemo, useSyncExternalStore } from "react"
import { createRoot, type Root } from "react-dom/client"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { Editor } from "@tiptap/react"
import az from "../../messages/az.json"

// The address bar as Next follows it: pushState, replaceState and «Back» reach useSearchParams without a new page.
const nav = vi.hoisted(() => ({ search: "", pushed: [] as string[], listeners: new Set<() => void>() }))
vi.mock("next/navigation", () => ({
  useSearchParams: () => {
    const search = useSyncExternalStore((changed) => { nav.listeners.add(changed); return () => { nav.listeners.delete(changed) } }, () => window.location.search)
    return useMemo(() => new URLSearchParams(search), [search])
  },
  useRouter: () => ({ push: (url: string) => { nav.pushed.push(url) } }),
}))
const follow = () => nav.listeners.forEach((changed) => changed())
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
const THIRD = { ...ANAR, id: "c-third", name: "Üçüncü Müştəri" }
const NO_DETAILS = { birthday: null, instagram: null, heardFrom: null, preferredHost: null, customFields: {} }
const CARD = { ...NIGAR, note: "Leyla ilə", details: NO_DETAILS as Record<string, unknown>, canEditDetails: true, canEdit: true, canLink: true, visitsList: [
  { id: "b3", startsAt: "2026-12-19T11:00:00Z", state: "upcoming", title: "Saç kəsimi", hostName: "Leyla", bookedAs: "Qızı Aylin" },
  { id: "b2", startsAt: "2026-12-02T11:00:00Z", state: "done", title: "Rəngləmə", hostName: "Leyla", bookedAs: null },
] }

let container: HTMLDivElement
let root: Root
let requests: Array<{ url: string; method: string; body: unknown }>
let answerWrite: () => Response
let items: unknown[]
let mayAdd: boolean
let ownFields: Array<Record<string, unknown>>
let mayDefine: boolean
let birthdays: { items: Array<Record<string, unknown>>; known: boolean; text: string; textLocale: string; textIsDefault: boolean; mayEditText: boolean }
let nigarDetails: Record<string, unknown>
let rest: { items: unknown[]; fails: boolean } | null
let holdCard: Promise<void> | null
const own = (fieldLabel: string, more: Record<string, unknown> = {}) => ({ id: `f-${fieldLabel}`, fieldName: fieldLabel === "Saç tipi" ? "sach_tipi" : fieldLabel, fieldLabel, fieldType: "text", options: [], isRequired: false, isRecommended: false, adminOnly: false, defaultValue: null, sortOrder: 0, description: null, ...more })
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  Element.prototype.scrollIntoView = vi.fn()
  nav.search = ""; nav.pushed = []; modules.on = new Set(); booking.props = null
  for (const method of ["pushState", "replaceState"] as const) {
    const real = History.prototype[method]
    vi.spyOn(window.history, method).mockImplementation(function (this: History, ...args) {
      // Next lets an entry that carries its own state through unread: the page would not hear of it.
      expect(args[0]).toBeNull()
      real.apply(window.history, args); follow()
    })
  }
  window.addEventListener("popstate", follow)
  requests = []; items = [NIGAR, ANAR]; mayAdd = true
  ownFields = []; mayDefine = false; nigarDetails = NO_DETAILS; rest = null; holdCard = null
  vi.stubGlobal("innerWidth", 1440)
  birthdays = { items: [], known: false, text: "{{name}}, ad gününüz mübarək!", textLocale: "az", textIsDefault: true, mayEditText: true }
  answerWrite = () => json({ success: true, data: { client: { type: "contact", id: "c-new", name: "Səbinə" } } }, 201)
  vi.stubGlobal("fetch", vi.fn(async (input: string, init?: RequestInit) => {
    const url = String(input), method = init?.method ?? "GET"
    requests.push({ url, method, body: init?.body ? JSON.parse(String(init.body)) : null })
    if (url === "/api/v1/custom-fields") { ownFields = [...ownFields, own(String((init?.body && JSON.parse(String(init.body)).fieldLabel)))]; return json({ success: true }, 201) }
    if (url.endsWith("/greet")) return json({ success: true })
    if (url.endsWith("/clients/birthdays")) {
      if (method === "PUT") birthdays = { ...birthdays, text: requests.at(-1)!.body ? (requests.at(-1)!.body as { text: string }).text : "", textIsDefault: false }
      return json({ success: true, data: birthdays })
    }
    if (url.endsWith("/clients/own-fields")) return json({ success: true, data: { fields: ownFields, editable: true, mayChangeLocked: mayDefine, mayDefine } })
    if (method !== "GET") return answerWrite()
    if (url.includes("view=list")) {
      const more = url.includes("offset=2")
      if (more && rest?.fails) return json({ error: "down" }, 503)
      const filtered = url.includes("q=yoxdur") ? [] : more ? rest!.items : items
      return json({ success: true, data: { items: filtered, matching: filtered.length ? items.length + (rest?.items.length ?? 0) : 0, stats: { total: 7, fresh: 3, upcoming: 2, away: 1 }, nextOffset: rest && !more ? 2 : null, mayAdd } })
    }
    await holdCard
    if (url.endsWith("/contact/c-nigar")) return json({ success: true, data: { ...CARD, details: nigarDetails } })
    if (url.endsWith("/contact/c-anar")) return json({ success: true, data: { ...ANAR, note: null, details: NO_DETAILS, canEditDetails: true, canEdit: true, canLink: true, visitsList: [] } })
    if (url.endsWith("/contact/c-third")) return json({ success: true, data: { ...THIRD, note: null, details: NO_DETAILS, canEditDetails: true, canEdit: true, canLink: true, visitsList: [1, 2, 3, 4, 5, 6].map((n) => ({ id: `v${n}`, startsAt: "2026-12-02T11:00:00Z", state: "done", title: `Vizit ${n}`, hostName: null, bookedAs: null })) } })
    return json({ error: "Not found" }, 404)
  }))
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
})
afterEach(() => {
  act(() => root.unmount())
  document.body.innerHTML = ""
  window.removeEventListener("popstate", follow)
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

async function settle(ms = 15) { for (let turn = 0; turn < 5; turn += 1) await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)) }) }
async function open() {
  window.history.replaceState(null, "", `/meetings/clients${nav.search ? `?${nav.search}` : ""}`)
  const client = new QueryClient()
  const draw = () => root.render(createElement(QueryClientProvider, { client }, createElement(BookingClientsPanel, { timezone: "Asia/Baku", pages: [{ id: "p", title: "Saç kəsimi", hostIds: ["h"] }], hosts: [{ id: "h", name: "Leyla" }] })))
  await act(async () => draw())
  await settle()
}
const button = (label: string) => [...document.querySelectorAll("button")].find((item) => item.textContent?.trim() === label)
const rows = () => [...document.querySelectorAll<HTMLButtonElement>('[data-testid="booking-client-row"]')]
const card = () => document.querySelector<HTMLElement>('[data-testid="booking-client-card"]')
const panel = () => document.querySelector<HTMLElement>('[data-testid="booking-client-panel"]')
const address = () => `${window.location.pathname}${window.location.search}`
const press = async (element: Element | undefined | null) => { expect(element).toBeTruthy(); await act(async () => { (element as HTMLElement).click() }); await settle() }
async function type(id: string, value: string) {
  const element = document.querySelector<HTMLInputElement | HTMLTextAreaElement>(`#${id}`)!
  const proto = element instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
  await act(async () => { Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(element, value); element.dispatchEvent(new Event("input", { bubbles: true })) })
}
async function choose(id: string, value: string) {
  const element = document.querySelector<HTMLSelectElement>(`#${id}`)!
  await act(async () => { element.value = value; element.dispatchEvent(new Event("change", { bubbles: true })) })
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
    expect(panel()).toBeNull()
  })

  it("opens the picked client's card: visits, whom one was for, WhatsApp, and the visit itself", async () => {
    await open()
    await press(rows()[0])
    expect(address()).toBe("/meetings/clients?client=contact%3Ac-nigar")
    expect(card()!.textContent).toContain("Leyla ilə")
    expect(card()!.textContent).toContain("Qızı Aylin")
    expect(card()!.querySelector('a[href="https://wa.me/994551234567"]')).toBeTruthy()
    // A salon without the CRM is not sent to a page it does not have.
    expect(card()!.querySelector('a[href^="/contacts/"]')).toBeNull()
    await press([...card()!.querySelectorAll("button")].find((item) => item.textContent?.includes("Rəngləmə")))
    expect(nav.pushed).toEqual(["/meetings?booking=b2"])
  })

  it("keeps the list in its place: the card stands beside it and the pressed row stays under the pointer", async () => {
    const scroller = document.createElement("div")
    scroller.style.overflowY = "auto"
    document.body.appendChild(scroller); scroller.appendChild(container)
    await open()
    scroller.scrollTop = 3000
    // What stands over the list takes 40 px more once the page is narrower, and gives them back on closing.
    vi.spyOn(rows()[1], "getBoundingClientRect").mockImplementation(() => ({ top: (panel() ? 440 : 400) + 3000 - scroller.scrollTop }) as DOMRect)
    await press(rows()[1])
    expect(panel()?.dataset.place).toBe("beside")
    expect(scroller.scrollTop).toBe(3040)
    expect(rows()[1].getBoundingClientRect().top).toBe(400)
    expect(Element.prototype.scrollIntoView).not.toHaveBeenCalled()
    expect(rows()[1].getAttribute("aria-pressed")).toBe("true")
    // The same row pressed again closes the card.
    await press(rows()[1])
    expect(panel()).toBeNull()
    expect(address()).toBe("/meetings/clients")
    expect(scroller.scrollTop).toBe(3000)
  })

  it("draws the card from the pressed row before the server has answered", async () => {
    let answer = () => {}
    holdCard = new Promise<void>((resolve) => { answer = resolve })
    await open()
    await press(rows()[0])
    expect(card()!.textContent).toContain("Nigar Əliyeva")
    expect(card()!.textContent).toContain("+994 55 123 45 67")
    expect(card()!.textContent).not.toContain("Rəngləmə")
    expect(button(t.clientsBook)?.disabled).toBe(true)
    answer(); await settle()
    expect(card()!.textContent).toContain("Rəngləmə")
    expect(button(t.clientsBook)?.disabled).toBe(false)
  })

  const key = async (name: string, from: Element = document.body) => { await act(async () => { from.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true })) }); await settle() }
  const position = () => document.querySelector('[data-testid="booking-client-position"]')?.textContent

  it("goes through the clients with the arrows, past what is loaded, and closes on Esc", async () => {
    rest = { items: [THIRD], fails: false }
    await open()
    expect(rows()).toHaveLength(2)
    await press(rows()[0])
    expect(position()).toBe("1 / 3")
    const entries = window.history.length
    await key("ArrowDown")
    expect(card()!.textContent).toContain("Anar Hüseynov")
    await press(document.querySelector(`[aria-label="${t.clientsNext}"]`))
    expect(rows()).toHaveLength(3)
    expect(card()!.textContent).toContain("Üçüncü Müştəri")
    expect(position()).toBe("3 / 3")
    expect(document.querySelector<HTMLButtonElement>(`[aria-label="${t.clientsNext}"]`)!.disabled).toBe(true)
    // Browsing is one step of «Back», not one per client, and never a new page from the server.
    expect(window.history.length).toBe(entries)
    // Many visits do not push the details down the card until asked for.
    expect(card()!.textContent).not.toContain("Vizit 5")
    await press(button(t.clientsVisitsAll.replace("{count}", "6")))
    expect(card()!.textContent).toContain("Vizit 6")
    await key("ArrowUp")
    expect(position()).toBe("2 / 3")
    // In the search the arrows belong to the text.
    await key("ArrowUp", document.querySelector(`input[aria-label="${t.clientsSearch}"]`)!)
    expect(position()).toBe("2 / 3")
    await key("Escape")
    expect(panel()).toBeNull()
    expect(address()).toBe("/meetings/clients")
  })

  it("closes on the browser's own «Back»", async () => {
    await open()
    await press(rows()[0])
    expect(panel()).toBeTruthy()
    await act(async () => { window.history.back() }); await settle(30)
    expect(panel()).toBeNull()
    expect(rows()).toHaveLength(2)
  })

  it("takes the whole screen of a phone, with the way back to the list", async () => {
    vi.stubGlobal("innerWidth", 390)
    await open()
    await press(rows()[0])
    expect(panel()?.dataset.place).toBe("full")
    expect(document.activeElement).toBe(panel())
    await press([...panel()!.querySelectorAll("button")].find((item) => item.textContent === t.clientsTab))
    expect(panel()).toBeNull()
    await settle(30)
    expect(document.activeElement).toBe(rows()[0])
  })

  it("keeps what is loaded when the rest of the list does not come", async () => {
    rest = { items: [THIRD], fails: true }
    await open()
    await press(button(t.clientsMore))
    expect(rows()).toHaveLength(2)
    expect(container.textContent).toContain(t.clientsMoreFailed)
    rest.fails = false
    await press(button(t.clientsMore))
    expect(rows()).toHaveLength(3)
    expect(container.textContent).not.toContain(t.clientsMoreFailed)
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
    expect(address()).toBe("/meetings/clients?client=contact%3Ac-new")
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

// Owner, 2026-12-13: «еще добавь некоторые строки не обязательные, такие как день рождение» — «Давай».
describe("what is kept besides the number", () => {
  it("stays out of the way until asked for, and goes with the client when filled", async () => {
    await open()
    await press(button(t.clientsNew))
    expect(document.querySelector("#booking-client-birthday-day")).toBeNull()
    await type("booking-client-name", "Günay")
    await press(button(t.clientsExtra))
    await choose("booking-client-birthday-day", "14")
    await choose("booking-client-birthday-month", "12")
    await type("booking-client-instagram", "@gunay.s")
    await choose("booking-client-heard", "friend")
    await choose("booking-client-host", "h")
    await press(button(t.clientsSave))
    expect(writes()[0].body).toEqual({ name: "Günay", phone: null, email: null, note: null, birthday: { day: 14, month: 12, year: null }, instagram: "@gunay.s", heardFrom: "friend", preferredHostUserId: "h" })
  })

  it("says beside the field that there is no such day, and sends nothing", async () => {
    await open()
    await press(button(t.clientsNew))
    await type("booking-client-name", "Günay")
    await press(button(t.clientsExtra))
    await choose("booking-client-birthday-month", "2")
    // February offers no 31st, and a month without a day is not a birthday.
    expect(document.querySelectorAll("#booking-client-birthday-day option")).toHaveLength(30)
    await press(button(t.clientsSave))
    expect(document.querySelector('[data-testid="field-problem"]')?.textContent).toBe(az.birthday.problem)
    expect(writes()).toEqual([])
    await choose("booking-client-birthday-day", "29")
    answerWrite = () => json({ code: "INVALID", field: "instagram" }, 400)
    await type("booking-client-instagram", "Günay Səfərova")
    await press(button(t.clientsSave))
    expect(document.querySelector('[data-testid="field-problem"]')?.textContent).toBe(t.clientsInstagramProblem)
  })

  it("shows only what is filled, and an edit sends only what changed", async () => {
    ownFields = [own("Saç tipi")]
    nigarDetails = { birthday: { day: 14, month: 12, year: 1990 }, instagram: "nigar.a", heardFrom: null, preferredHost: { id: "h", name: "Leyla" }, customFields: { sach_tipi: "Qıvrım" } }
    nav.search = "client=contact:c-nigar"
    await open()
    const text = card()!.textContent!
    expect(text).toContain("14 dekabr 1990")
    expect(text).toContain("Saç tipi")
    expect(text).toContain("Qıvrım")
    expect(text).not.toContain(t.clientsHeard)
    expect(card()!.querySelector('a[href="https://www.instagram.com/nigar.a/"]')?.textContent).toBe("@nigar.a")
    await press(button(t.clientsEdit))
    // Filled details are there at once: nobody should look for what they came to change.
    expect(document.querySelector<HTMLInputElement>("#booking-client-birthday-year")?.value).toBe("1990")
    await type("booking-client-birthday-year", "")
    answerWrite = () => json({ success: true, data: { client: { type: "contact", id: "c-nigar", name: "Nigar Əliyeva" } } })
    await press(button(t.clientsSaveChanges))
    expect(writes()[0].body).toEqual({ birthday: { day: 14, month: 12, year: null } })
    // «Vizitə yaz» starts with the person they prefer.
    await press(button(t.clientsBook))
    expect(booking.props?.preferredHostId).toBe("h")
  })

  it("lets an administrator add the business's own field in place, keeping what is typed", async () => {
    mayDefine = true
    await open()
    await press(button(t.clientsNew))
    await type("booking-client-name", "Günay")
    await press(button(t.clientsExtra))
    await type("booking-client-instagram", "gunay")
    await press(button(t.clientsOwnAdd))
    await type("booking-own-name", "Saç tipi")
    await press(button(t.clientsOwnCreate))
    expect(writes()[0]).toMatchObject({ url: "/api/v1/custom-fields", body: { entityType: "contact", fieldName: "sach_tipi", fieldLabel: "Saç tipi", fieldType: "text" } })
    expect(document.querySelector<HTMLInputElement>("#booking-client-instagram")?.value).toBe("gunay")
    await type("booking-client-own-sach_tipi", "Qıvrım")
    await press(button(t.clientsSave))
    expect(writes().at(-1)!.body).toMatchObject({ name: "Günay", instagram: "gunay", customFields: { sach_tipi: "Qıvrım" } })
  })

  it("does not let a new client go without a field the business made required, and leaves a rename alone", async () => {
    ownFields = [own("Saç tipi", { isRequired: true })]
    await open()
    await press(button(t.clientsNew))
    await type("booking-client-name", "Günay")
    expect(document.querySelector("#booking-client-own-sach_tipi")).toBeTruthy()
    await press(button(t.clientsSave))
    expect(writes()).toEqual([])
    act(() => root.unmount()); root = createRoot(container); nav.search = "client=contact:c-nigar"
    await open()
    await press(button(t.clientsEdit))
    await type("booking-client-name", "Nigar Ə.")
    await press(button(t.clientsSaveChanges))
    expect(writes().at(-1)!.body).toEqual({ name: "Nigar Ə." })
  })
})

describe("«Ad günləri»", () => {
  const block = () => document.querySelector<HTMLElement>('[data-testid="booking-birthdays"]')
  const GUNAY = { id: "c-gunay", name: "Günay Səfərova", phone: "+994500004567", day: 14, month: 12, turns: null, inDays: 1, on: "2026-12-14", greetedAt: null }

  it("is not there until somebody's birthday is known", async () => {
    await open()
    expect(block()).toBeNull()
    act(() => root.unmount()); root = createRoot(container); birthdays = { ...birthdays, known: true }
    await open()
    expect(block()!.textContent).toContain(t.birthdaysNone)
  })

  it("opens WhatsApp with the client's name in the text, marks them greeted, and takes it back", async () => {
    birthdays = { ...birthdays, known: true, items: [GUNAY, { ...GUNAY, id: "c-2", name: "Leyla", phone: null, inDays: 5 }] }
    await open()
    expect(block()!.textContent).toContain(t.birthdaysTomorrow)
    expect(block()!.textContent).toContain(t.birthdaysNoPhone)
    const link = block()!.querySelector<HTMLAnchorElement>('a[href^="https://wa.me/994500004567"]')!
    expect(new URL(link.href).searchParams.get("text")).toBe("Günay, ad gününüz mübarək!")
    link.addEventListener("click", (event) => event.preventDefault())
    await press(link)
    expect(writes()).toEqual([{ url: "/api/v1/bookings/clients/contact/c-gunay/greet", method: "POST", body: null }])
    expect(block()!.textContent).toContain(t.birthdaysGreeted)
    await press(button(t.birthdaysUndo))
    expect(writes().at(-1)).toMatchObject({ method: "DELETE" })
    expect(block()!.querySelector('a[href^="https://wa.me/"]')).toBeTruthy()
  })

  // Owner, 2026-12-13, about the first version with «[Müştərinin adı]» typed into a plain field: «случайно
  // если скобку заденет, то потом будет жаловаться, что не ушло».
  it("keeps the client's name as one tag, says when it is gone and puts it back, and adds a gift by a press", async () => {
    birthdays = { ...birthdays, known: true, items: [GUNAY] }
    await open()
    await press(button(t.birthdaysText))
    const field = () => document.querySelector<HTMLElement & { editor: Editor }>('[data-testid="booking-greeting-text"]')!
    // The dialog comes in its own chunk and its editor after it: on a slow runner that takes longer than any fixed pause.
    for (let wait = 0; wait < 100 && !field()?.editor; wait++) await settle(40)
    await settle(60)
    const preview = () => document.querySelector('[data-testid="booking-greeting-preview"]')?.textContent
    const tag = () => field().querySelector("[data-client-name]")
    expect(tag()?.textContent).toBe(t.birthdaysInsertName)
    expect(tag()?.getAttribute("contenteditable")).toBe("false")
    expect(preview()).toBe("Günay, ad gününüz mübarək!")

    // One Backspace right after it takes the whole tag, never a letter of it.
    await act(async () => { field().editor.commands.setTextSelection(2); field().editor.commands.deleteSelection(); field().editor.commands.setNodeSelection(1); field().editor.commands.deleteSelection() })
    expect(tag()).toBeNull()
    expect(document.querySelector('[data-testid="booking-greeting-nameless"]')?.textContent).toContain(t.birthdaysNameLost)
    await press(button(t.birthdaysNameBack))
    expect(tag()).toBeTruthy()
    expect(preview()).toBe("Günay, ad gününüz mübarək!")
    expect(document.querySelector('[data-testid="booking-greeting-nameless"]')).toBeNull()

    await press(button(t.birthdaysGift_off10))
    expect(preview()).toBe("Günay, ad gününüz mübarək!\nBu ay sizə 10% endirim edirik.")
    await press(button(t.birthdaysGift_off20))
    expect(button(t.birthdaysGift_off20)?.getAttribute("aria-pressed")).toBe("true")
    await act(async () => { field().editor.commands.insertContentAt(field().editor.state.doc.content.size - 1, " Gözləyirik!") })
    await press(button(t.birthdaysTextSave))
    const text = "{{name}}, ad gününüz mübarək!\nBu ay sizə 20% endirim edirik. Gözləyirik!"
    expect(writes()).toEqual([{ url: "/api/v1/bookings/clients/birthdays", method: "PUT", body: { text } }])
    const link = block()!.querySelector<HTMLAnchorElement>('a[href^="https://wa.me/"]')!
    expect(new URL(link.href).searchParams.get("text")).toBe(text.replace("{{name}}", "Günay"))
    act(() => root.unmount()); root = createRoot(container); birthdays = { ...birthdays, mayEditText: false }
    await open()
    expect(button(t.birthdaysText)).toBeUndefined()
  })
})
