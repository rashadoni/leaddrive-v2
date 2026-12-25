// @vitest-environment jsdom
// «Şirkətin göstəriciləri» on screen (owner 2026-12-25, mock-up docs/mockups/analytics): the figures, what is said about
// them, the records behind one, a question and its weekly letter. The figures — saved-reports-postgres.test.ts.
import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("next-intl", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next-intl")>()
  const messages = (await import("../../messages/az.json")).default
  const translators = new Map<string, unknown>()
  return {
    ...actual, useLocale: () => "az",
    useTranslations: (namespace: string) => {
      if (!translators.has(namespace)) translators.set(namespace, actual.createTranslator({ locale: "az", messages: messages as never, namespace: namespace as never, onError: (error) => { throw error } }))
      return translators.get(namespace)
    },
  }
})
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: { user: { id: "u", email: "me@example.test" } }, status: "authenticated" }) }))
vi.mock("@/components/help/help-button", () => ({ HelpButton: () => null }))

const figure = (key: string, block: string, kind: string, good: number, now: number | null, before: number | null, rest = {}) => ({ key, block, kind, good, now, before, standing: false, why: null, ...rest })
const months = Array.from({ length: 11 }, (_, index) => ({ month: `2027-${String(index + 1).padStart(2, "0")}`, won: index === 4 ? 3000 : 0, expected: index === 7 ? 500 : 0 }))
const answer = (over = {}) => ({
  period: "month", currency: "AZN", currencies: ["AZN"], range: { now: { from: "2027-06-01", to: "2027-06-15" }, before: { from: "2027-05-01", to: "2027-05-15" } },
  figures: [
    figure("received", "money", "money", 1, 48200, 43000, { why: { kind: "moved", name: "Nur", by: 5200 } }),
    figure("overdueDebt", "money", "money", -1, 18600, null, { standing: true, why: { kind: "held", names: ["Nur", "Ay"], percent: 62 } }),
    figure("newCustomers", "customers", "count", 1, 26, 21, { why: { kind: "moved", name: "instagram", by: 4 } }),
    figure("firstReply", "customers", "minutes", -1, 12, 8),
  ],
  sales: { months, currentMonth: "2027-06" }, ask: { own: true, ready: ["managers"] }, maySave: true, ...over,
})

let root: Root, host: HTMLElement, calls: Array<{ url: string; body: Record<string, unknown> | null }>, home: unknown, asked: Response
const text = () => (document.body.textContent ?? "").replace(/\u00a0/g, " ")
const button = (label: string) => [...document.querySelectorAll("button")].find((node) => node.textContent?.trim() === label)!
const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)) })
const press = async (node: Element) => { await act(async () => { (node as HTMLElement).click() }); await settle() }

beforeEach(async () => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  calls = []; home = answer()
  asked = Response.json({
    definition: { entity: "deals", columns: ["valueAmount"], groupBy: "assignedTo", filters: [], sortBy: "", sortOrder: "desc" }, conditions: [{ field: "stageChangedAt", op: "date_range", value: "this_month" }],
    columns: [{ key: "assignedTo", type: "string" }, { key: "currency", type: "string" }, { key: "_count", type: "number" }, { key: "valueAmount", type: "number" }],
    rows: [{ assignedTo: "Aysel", currency: "AZN", _count: 2, valueAmount: 24600 }, { assignedTo: null, currency: "AZN", _count: 1, valueAmount: 6200 }], total: 3, grouped: true,
  })
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    calls.push({ url, body: init?.body ? JSON.parse(String(init.body)) : null })
    if (url.includes("/records")) return Response.json({ records: [{ id: "1", title: "Nur", note: "INV-7", on: "2027-06-05", amount: 300, href: "/invoices/1" }] })
    if (url.includes("/ask")) return asked
    if (url.includes("/builder")) return Response.json({ success: true }, { status: 201 })
    return home ? Response.json(home) : Response.json({}, { status: 500 })
  }))
  host = document.createElement("div"); document.body.append(host); root = createRoot(host)
})
afterEach(async () => { await act(async () => { root.unmount() }); host.remove(); vi.unstubAllGlobals() })
async function open() {
  const { default: Page } = await import("@/app/(dashboard)/reports/page")
  await act(async () => { root.render(createElement(QueryClientProvider, { client: new QueryClient() }, createElement(Page))) })
  await settle()
}

describe("«Şirkətin göstəriciləri»", () => {
  it("says what grew, what got worse and on what days it was compared", async () => {
    await open()
    expect(text()).toContain("01.06.2027 – 15.06.2027")
    expect(text()).toContain("Daxil olan pul: 48 200 ₼, əvvəlki dövrdən 12% çox. Ən çox pisləşən: İlk cavab, adətən.")
    const changed = [...document.querySelectorAll('[data-testid="home-changed"] li')].map((row) => row.textContent!.replace(/\u00a0/g, " "))
    expect(changed).toEqual(["İlk cavab, adətən +50%Əvvəl 8 dəq, indi 12 dəq", "Müştərilərin gecikmiş borcu 18 600 ₼Bunun 62%-i: Nur, Ay", "Yeni müştərilər +24%Ən çox dəyişən: Instagram, +4", "Daxil olan pul +12%Ən çox dəyişən: Nur, +5 200 ₼"])
    expect(document.querySelector('[data-row="overdueDebt"]')!.textContent).toContain("bu günə")
    expect([...document.querySelectorAll("[data-block]")].map((node) => (node as HTMLElement).dataset.block)).toEqual(["money", "customers"])
  })

  it("opens the records behind a figure, and closes them with the period", async () => {
    await open()
    await press(document.querySelector('[data-row="received"]')!)
    expect(calls.at(-1)!.url).toContain("figure=received&period=month&currency=AZN")
    expect(document.querySelector('[data-testid="home-records"]')!.textContent).toContain("05.06.2027")
    expect(document.querySelector('[data-testid="home-records"] a')!.getAttribute("href")).toBe("/invoices/1")
    await press(button("Bu il"))
    expect(document.querySelector('[data-testid="home-records"]')).toBeNull()
    expect(calls.at(-1)!.url).toBe("/api/v1/reports/home?period=year")
  })

  it("answers a ready question and mails it every week", async () => {
    await open()
    await press(button("Bu ay hansı menecer daha çox satıb?"))
    const shown = document.querySelector('[data-testid="home-answer"]')!.textContent!.replace(/\u00a0/g, " ")
    expect(shown).toContain("Mərhələ dəyişib: Bu ay")
    expect(shown).toContain("Aysel24 600 ₼")
    expect(shown).toContain("Göstərilməyib6 200 ₼")
    await press(button("Hər həftə e-poçtuma göndər"))
    expect(calls.at(-1)).toMatchObject({ url: "/api/v1/reports/builder", body: { name: "Bu ay hansı menecer daha çox satıb?", scheduleFreq: "weekly", scheduleEmails: ["me@example.test"], config: { entity: "deals", groupBy: "assignedTo" } } })
    expect(text()).toContain("me@example.test")
  })

  it("says it in words when a question is not understood, the page did not open, or there is nothing yet", async () => {
    asked = Response.json({ code: "NOT_UNDERSTOOD" }, { status: 422 })
    await open()
    await press(button("Bu ay hansı menecer daha çox satıb?"))
    expect(document.querySelector('[role="alert"]')!.textContent).toContain("cavab verə bilmədim")
    await act(async () => { root.unmount() }); root = createRoot(host)
    home = null
    await open()
    expect(text()).toContain("Analitika açılmadı.")
    home = answer({ figures: [], sales: null, ask: { own: false, ready: [] }, maySave: false })
    await press(button("Yenidən cəhd et"))
    expect(text()).toContain("Hələ göstəriləcək rəqəm yoxdur")
    expect(document.querySelector("form")).toBeNull()
  })
})
