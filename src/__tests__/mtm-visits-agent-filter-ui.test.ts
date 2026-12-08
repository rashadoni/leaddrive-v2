// @vitest-environment jsdom
/**
 * Owner, 2026-12-08, on «Vizitlər»: «нет фильтра искать визиты по сотруднику и
 * не просто чтоб был выбор, а можно было и в поиске писать его имя». The
 * filter is a pill whose list opens with a box to type in; the choice goes to
 * the server as ?agentId= (the whole period, not only the rows loaded) and
 * lives in the address, so «Визиты сотрудника» links from elsewhere land on it.
 */
import { readFileSync } from "node:fs"
import { act, createElement, type ComponentProps } from "react"
import { createRoot, type Root } from "react-dom/client"
import { NextIntlClientProvider } from "next-intl"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const nav = vi.hoisted(() => ({ params: new URLSearchParams(), replaced: [] as string[] }))
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: (href: string) => { nav.replaced.push(href) }, push: vi.fn() }),
  usePathname: () => "/mtm/visits",
  useSearchParams: () => nav.params,
}))
const session = { data: { user: { organizationId: "org-1", id: "user-1" } }, status: "authenticated" }
vi.mock("next-auth/react", () => ({ useSession: () => session }))
vi.mock("@/components/help/help-button", () => ({ HelpButton: () => null }))
vi.mock("@/components/ai/advisor-record-widget", () => ({ AdvisorRecordWidget: () => null }))
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
const ru = JSON.parse(readFileSync("messages/ru.json", "utf8"))
const T = ru.mtmVisitsPage

// Invented employees; one name with the Azerbaijani letters.
const AGENTS = [
  { id: "agent-c", name: "Ceyhun Quliyev" },
  { id: "agent-s", name: "Səbinə Əliyeva" },
  { id: "agent-e", name: "Elnur Məmmədov" },
]
let viewerRole: string
let visitRequests: URL[]
const json = (body: unknown) => new Response(JSON.stringify(body))
const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
  const url = new URL(String(input), "https://crm.test")
  if (url.pathname === "/api/v1/mtm/visits/active") return json({ success: true, data: { visits: [], viewer: { agentId: viewerRole === "AGENT" ? "agent-c" : null, role: viewerRole }, longOpenMinutes: 120 } })
  if (url.pathname === "/api/v1/mtm/agents") return json({ success: true, data: { agents: AGENTS } })
  if (url.pathname === "/api/v1/mtm/visits") {
    visitRequests.push(url)
    return json({ success: true, data: { visits: [], total: 0, totalExact: true, sourceTruncated: false, candidateLimit: null, page: 1, limit: 20, range: "today", timezone: "Asia/Baku", geofenceRadius: 300 } })
  }
  return json({ success: true, data: {} })
})

let container: HTMLDivElement
let root: Root
async function flush() {
  for (let i = 0; i < 12; i += 1) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
}
async function mount() {
  const { default: Page } = await import("@/app/(dashboard)/mtm/visits/page")
  const intl: ComponentProps<typeof NextIntlClientProvider> = { locale: "ru", timeZone: "Asia/Baku", messages: ru, onError: () => {}, children: null }
  await act(async () => root.render(createElement(NextIntlClientProvider, intl, createElement(Page))))
  await flush()
}
const picker = () => container.querySelector<HTMLButtonElement>('[data-testid="mtm-visits-agent"]')
const options = () => [...document.querySelectorAll<HTMLButtonElement>('[role="option"]')].map((option) => option.textContent)
function type(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!
  setter.call(input, value)
  input.dispatchEvent(new Event("input", { bubbles: true }))
}

beforeEach(() => {
  nav.params = new URLSearchParams()
  nav.replaced = []
  visitRequests = []
  viewerRole = "ADMIN"
  vi.stubGlobal("fetch", fetchMock)
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} })
  container = document.createElement("div")
  document.body.append(container)
  root = createRoot(container)
})
afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
  document.body.innerHTML = ""
  vi.unstubAllGlobals()
  fetchMock.mockClear()
})

describe("visits by employee", () => {
  it("finds the employee by a part of his name typed in the list, without the Azerbaijani letters, and asks the address for his visits", async () => {
    await mount()
    expect(picker()?.textContent).toBe(T.agentFilter)
    await act(async () => { picker()!.click() })
    expect(options()).toEqual([T.allAgents, "Ceyhun Quliyev", "Elnur Məmmədov", "Səbinə Əliyeva"])

    const box = document.querySelector<HTMLInputElement>('[data-testid="mtm-visits-agent-search"]')!
    expect(box.placeholder).toBe(T.agentSearchPlaceholder)
    await act(async () => { type(box, "sebine") })
    expect(options()).toEqual(["Səbinə Əliyeva"])
    await act(async () => { type(box, "nobody") })
    expect(document.body.textContent).toContain(T.agentNoMatch)

    await act(async () => { type(box, "ELNUR") })
    await act(async () => { box.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })) })
    expect(nav.replaced).toEqual(["/mtm/visits?agentId=agent-e"])
  })

  it("asks the server for the chosen employee's visits and shows his name on the pill", async () => {
    nav.params = new URLSearchParams("agentId=agent-s")
    await mount()
    expect(visitRequests.length).toBeGreaterThan(0)
    expect(visitRequests.every((url) => url.searchParams.get("agentId") === "agent-s")).toBe(true)
    expect(picker()?.textContent).toBe(`${T.agentFilter}: Səbinə Əliyeva`)
    // × goes back to everybody.
    const clear = container.querySelector<HTMLButtonElement>(`[aria-label="${T.agentFilter}: ${T.allAgents}"]`)!
    await act(async () => { clear.click() })
    expect(nav.replaced).toEqual(["/mtm/visits"])
  })

  it("is not offered to an agent, who sees only his own visits", async () => {
    viewerRole = "AGENT"
    await mount()
    expect(picker()).toBeNull()
    expect(fetchMock.mock.calls.some(([input]) => String(input).startsWith("/api/v1/mtm/agents"))).toBe(false)
  })
})
