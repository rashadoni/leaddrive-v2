// @vitest-environment jsdom

/**
 * «Həftəlik hesabat» as a manager meets it: the real page of «Söhbət analitikası» in Azerbaijani, the server stood in
 * at `fetch`. The routes and the Monday pass are checked on a real Postgres in call-quality-postgres.test.ts.
 */
import { act, createElement, type ComponentProps } from "react"
import { createRoot, type Root } from "react-dom/client"
import { NextIntlClientProvider } from "next-intl"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const who = vi.hoisted(() => ({ role: "manager" }))
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: { user: { id: "u1", role: who.role } }, status: "authenticated" }) }))
vi.mock("@/components/help/help-button", () => ({ HelpButton: () => null }))
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams(window.location.search) }))

import ConversationInsightsPage from "@/app/(dashboard)/voip/insights/page"
import az from "../../messages/az.json"

const PEOPLE = [{ id: "p1", name: "Nərgiz", email: "nergiz@example.test" }, { id: "p2", name: "Kamran", email: "kamran@example.test" }]
let settings: { enabled: boolean; enabledAt: string | null; people: string[] }
let preview: unknown
let sent: Array<{ method: string; body: unknown }>
let refuse: number | null
let root: Root
let box: HTMLDivElement

const find = (id: string) => box.querySelector<HTMLElement>(`[data-testid="${id}"]`)
const press = async (id: string) => { await act(async () => { find(id)!.click() }) }
async function open(address: string) {
  window.history.replaceState(null, "", address)
  await act(async () => {
    root.render(createElement(NextIntlClientProvider, { locale: "az", messages: az, timeZone: "Asia/Baku" } as unknown as ComponentProps<typeof NextIntlClientProvider>, createElement(ConversationInsightsPage)))
  })
}

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  who.role = "manager"
  settings = { enabled: false, enabledAt: null, people: [] }
  preview = { period: "14.12 – 20.12.2026", current: false, html: "<p>MƏKTUB</p>" }
  sent = []
  refuse = null
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (!String(url).includes("/conversation-insights/report")) return Response.json({ error: "x" }, { status: 500 })
    const method = init?.method ?? "GET"
    if (method !== "GET") sent.push({ method, body: init?.body ? JSON.parse(String(init.body)) : null })
    if (method !== "GET" && refuse) return Response.json({ error: "x" }, { status: refuse })
    if (method === "PUT") { settings = { ...settings, ...JSON.parse(String(init!.body)) }; return Response.json({ success: true }) }
    if (method === "POST") return Response.json({ success: true, data: { sentTo: "nergiz@example.test" } })
    return Response.json({ success: true, data: { settings, people: PEOPLE, recipients: settings.people.length ? settings.people : ["p1", "p2"], nextDay: "2026-12-28", preview } })
  }))
  box = document.createElement("div")
  document.body.append(box)
  root = createRoot(box)
})
afterEach(async () => {
  await act(async () => root.unmount())
  box.remove()
  vi.unstubAllGlobals()
})

describe("the weekly report on the screen", () => {
  it("shows the letter before anything is switched on, and switches it on with one press", async () => {
    await open("/voip/insights?view=report")
    expect(find("report-state")!.textContent).toBe("Söndürülüb")
    expect(find("report-letter")!.getAttribute("srcdoc")).toContain("MƏKTUB")
    // No script may run in the letter's frame.
    expect(find("report-letter")!.getAttribute("sandbox")).not.toContain("allow-scripts")
    expect(find("report-period")!.textContent).toContain("14.12 – 20.12.2026")
    expect(find("report-next")).toBeNull()

    await press("report-toggle")
    expect(sent).toEqual([{ method: "PUT", body: { enabled: true } }])
    expect(find("report-state")!.textContent).toBe("Yandırılıb")
    expect(find("report-next")!.textContent).toContain("28.12.2026")
    expect(find("report-said")!.textContent).toBe("Yadda saxlanıldı")
  })

  it("lets the manager choose the people, one press each, and return to everybody", async () => {
    await open("/voip/insights?view=report")
    expect(find("report-person-p1")).toBeNull()
    await press("report-who-some")
    expect(sent).toEqual([])
    expect(box.textContent).toContain("Ən azı bir nəfəri seçin.")
    await press("report-person-p2")
    expect(sent.at(-1)).toEqual({ method: "PUT", body: { people: ["p2"] } })
    expect(find("report-person-p2")!.getAttribute("aria-checked")).toBe("true")
    expect(find("report-person-p1")!.getAttribute("aria-checked")).toBe("false")
    await press("report-who-all")
    expect(sent.at(-1)).toEqual({ method: "PUT", body: { people: [] } })
    expect(find("report-person-p1")).toBeNull()
  })

  it("sends the letter to the manager, names the address, and says so when it did not go", async () => {
    await open("/voip/insights?view=report")
    await press("report-send-me")
    expect(sent).toEqual([{ method: "POST", body: null }])
    expect(find("report-said")!.textContent).toBe("Göndərildi: nergiz@example.test")
    refuse = 502
    await press("report-send-me")
    expect(find("report-said")!.textContent).toBe("Məktub göndərilmədi. Bir az sonra yenidən cəhd edin.")
    await press("report-toggle")
    expect(find("report-said")!.textContent).toBe("Yadda saxlamaq alınmadı. Yenidən cəhd edin.")
    expect(find("report-state")!.textContent).toBe("Söndürülüb")
  })

  it("has nothing to send while there are no calls", async () => {
    preview = null
    await open("/voip/insights?view=report")
    expect(find("report-empty")).not.toBeNull()
    expect(find("report-send-me")).toBeNull()
    expect(find("report-toggle")).not.toBeNull()
  })

  it("is not offered to an operator, not even by its address", async () => {
    who.role = "sales"
    await open("/voip/insights?view=report")
    expect(find("insights-tab-report")).toBeNull()
    expect(find("weekly-report")).toBeNull()
    expect(find("insights-tab-attention")!.getAttribute("aria-selected")).toBe("true")
  })
})
