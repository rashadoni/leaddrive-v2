// @vitest-environment jsdom
/**
 * The two screens of «MCP Connect», on the real components and the real texts of the three languages: what a person is
 * told before they allow it, and the administrator's switch and list.
 */
import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { NextIntlClientProvider } from "next-intl"
import { readFileSync } from "node:fs"
import { afterEach, describe, expect, it, vi } from "vitest"
import { ConsentView } from "@/components/mcp-connect/consent-view"
import { MCP_MODULES } from "@/lib/mcp/company-modules"
import { McpConnectSettings } from "@/components/mcp-connect/mcp-connect-settings"

const texts = (locale: string) => JSON.parse(readFileSync(`messages/${locale}.json`, "utf8"))
const answer = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
let root: Root | null = null
const show = async (element: React.ReactElement, locale = "az") => {
  const host = document.body.appendChild(document.createElement("div"))
  root = createRoot(host)
  await act(async () => { root!.render(createElement(NextIntlClientProvider, { locale, messages: texts(locale), timeZone: "Asia/Baku" } as never, element)) })
}
const page = () => document.body.textContent ?? ""
const button = (label: string) => [...document.querySelectorAll("button")].find((one) => one.textContent === label)!
const press = (one: Element) => act(async () => { (one as HTMLElement).click() })

afterEach(async () => {
  await act(async () => root?.unmount())
  document.body.innerHTML = ""
  vi.unstubAllGlobals()
})

describe("the consent page", () => {
  const props = { app: "claude" as const, person: "Leyla", company: "Nümunə MMC", mayWrite: false, request: { client_id: "x", state: "s" } }

  it.each(["az", "ru", "en"])("says who connects what, what it sees and where it goes (%s)", async (locale) => {
    await show(createElement(ConsentView, props), locale)
    for (const word of ["Claude", "Leyla", "Nümunə MMC", "Anthropic"]) expect(page()).toContain(word)
    expect(page()).not.toContain("mcpConnect.")
  })

  it("asks for creating apart, not ticked, and only where the company allows it", async () => {
    const fetched = vi.fn(async (...call: [string, RequestInit]) => answer(call.length ? 403 : 500, { code: "turned_off" }))
    vi.stubGlobal("fetch", fetched)
    await show(createElement(ConsentView, props))
    expect(document.querySelector('input[type="checkbox"]')).toBeNull()
    await show(createElement(ConsentView, { ...props, mayWrite: true }))
    const tick = document.querySelector<HTMLInputElement>('input[type="checkbox"]')!
    expect(tick.checked).toBe(false)
    await press(tick)
    await press([...document.querySelectorAll("button")].filter((one) => one.textContent === "İcazə ver").pop()!)
    expect(JSON.parse(String(fetched.mock.calls[0][1].body)).write).toBe(true)
  })

  it("says the reason when the answer is no, and lets the person press again", async () => {
    const fetched = vi.fn(async (...call: [string, RequestInit]) => answer(call.length ? 403 : 500, { code: "turned_off" }))
    vi.stubGlobal("fetch", fetched)
    await show(createElement(ConsentView, props), "ru")
    await press(button("Разрешить"))
    expect(document.querySelector('[role="alert"]')?.textContent).toContain("не включил MCP Connect")
    expect(JSON.parse(String(fetched.mock.calls[0][1].body))).toEqual({ request: props.request, allow: true, write: false })
    expect(button("Разрешить").disabled).toBe(false)
  })
})

describe("the administrator's page", () => {
  const one = { id: "c1", person: "Leyla", app: "chatgpt", connectedAt: "2027-01-01T08:00:00.000Z", lastUsedAt: null, calls: 0, expiresAt: "2027-04-01T08:00:00.000Z", canWrite: false }

  it.each(["az", "ru", "en"])("lets the administrator close one module, by its name, and open all again (%s)", async (locale) => {
    const state = { opened: true, enabled: true, write: true, modules: [...MCP_MODULES].map((id) => ({ id: id as string, open: id !== "health" })), address: "https://app.leaddrivecrm.org/api/mcp", connections: [] }
    const sent: Array<{ enabled: boolean; write?: boolean; closed: string[] }> = []
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.method === "PUT") {
        sent.push(JSON.parse(String(init.body)))
        state.modules = state.modules.map((module) => ({ ...module, open: !sent.at(-1)!.closed.includes(module.id) }))
      }
      return answer(200, { data: init?.method ? { enabled: true, write: true, closed: sent.at(-1)!.closed } : state })
    }))
    await show(createElement(McpConnectSettings), locale)
    expect(page()).not.toMatch(/moduleWall|mcpConnect\./)
    const warehouse = texts(locale).moduleWall.modules.warehouse.name
    await press(document.querySelector(`[role="switch"][aria-label="${warehouse}"]`)!)
    expect(sent[0]).toEqual({ enabled: true, closed: ["warehouse", "health"] })
    await press(button(texts(locale).mcpConnect.settings.modulesAll))
    expect(sent[1].closed).toEqual([])
    expect([...document.querySelectorAll('[role="switch"]')].every((one) => one.getAttribute("aria-checked") === "true")).toBe(true)
  })

  it("switches it, shows the address while it is on, and ends a connection after a second press", async () => {
    const state = { opened: true, enabled: false, write: false, modules: [{ id: "crm", open: true }, { id: "warehouse", open: true }, { id: "settings", open: true }], address: "https://app.leaddrivecrm.org/api/mcp", connections: [one] }
    const sent: string[] = []
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method) sent.push(`${init.method} ${url}`)
      if (init?.method === "PUT") Object.assign(state, { write: false }, JSON.parse(String(init.body)))
      if (init?.method === "DELETE") state.connections = []
      return answer(200, { data: state })
    }))
    await show(createElement(McpConnectSettings))
    expect(page()).toContain("Leyla · ChatGPT")
    expect(page()).not.toContain(state.address)
    await press(document.querySelector('[role="switch"]')!)
    expect(page()).toContain(state.address)
    await press(document.querySelectorAll('[role="switch"]')[1])
    expect(state).toMatchObject({ enabled: true, write: true })
    await press(button("Ayır"))
    expect(sent).toEqual(["PUT /api/v1/settings/mcp-connect", "PUT /api/v1/settings/mcp-connect"])
    await press(button("Bəli, ayır"))
    expect(page()).toContain("Hələ heç kim qoşulmayıb.")
    expect(sent[2]).toBe("DELETE /api/v1/settings/mcp-connect/connections/c1")
  })

  it.each(["az", "ru", "en"])("leads to Claude's connectors and gives the employee the steps up to the first question (%s)", async (locale) => {
    const state = { opened: true, enabled: true, write: false, modules: [], address: "https://app.leaddrivecrm.org/api/mcp", connections: [] }
    vi.stubGlobal("fetch", vi.fn(async () => answer(200, { data: state })))
    const written: string[] = []
    vi.stubGlobal("navigator", { clipboard: { writeText: async (text: string) => { written.push(text) } } })
    await show(createElement(McpConnectSettings), locale)
    expect(document.querySelector<HTMLAnchorElement>('a[target="_blank"]')?.href).toBe("https://claude.ai/customize/connectors")
    await press(button(texts(locale).mcpConnect.settings.copyGuide))
    for (const word of [state.address, "Add custom connector", texts(locale).mcpConnect.consent.allow, "«+»", "Plugins"]) expect(written[0]).toContain(word)
    expect(page()).toContain(texts(locale).mcpConnect.settings.copied)
    expect(page()).not.toContain("mcpConnect.")
  })

  it("offers no switch to a company it is not open for", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => answer(200, { data: { opened: false, enabled: false, address: "", connections: [] } })))
    await show(createElement(McpConnectSettings))
    expect(page()).toContain("hələ açılmayıb")
    expect(document.querySelector('[role="switch"]')).toBeNull()
  })
})
