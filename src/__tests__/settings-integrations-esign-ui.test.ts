// @vitest-environment jsdom
import { readFileSync } from "node:fs"
import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { NextIntlClientProvider } from "next-intl"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

/**
 * «Настройки → Интеграции», the e-signature block. A contract is signed with
 * the built-in link signature; DocuSign sends nothing (src/lib/esign/providers
 * is a stub and the send route answers 501 to any external provider). Until
 * 2026-11-30 the page still offered «+ DocuSign», took a client secret and then
 * showed «Подключён» — a promise in the product's own settings. Now the row is
 * named, marked «Скоро», and offers nothing to connect; credentials stored
 * earlier can be removed, and the removal names the stored row (it did not: the
 * button called the handler with no id, so nothing was ever deleted).
 *
 * Real React in jsdom, real messages; the network is a recorder.
 */
;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

vi.mock("@/lib/prisma", () => ({ prisma: {} }))
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: { user: { organizationId: "org-1" } }, status: "authenticated" }) }))
vi.mock("@/components/tour/tour-provider", () => ({ useAutoTour: () => {} }))
vi.mock("@/components/tour/tour-replay-button", () => ({ TourReplayButton: () => null }))
vi.mock("@/components/help/help-button", () => ({ HelpButton: () => null }))
vi.mock("@/components/settings/web-tracking-card", () => ({ WebTrackingCard: () => null }))

const ru = JSON.parse(readFileSync("messages/ru.json", "utf8"))
const m = ru.integrationsPage as Record<string, string>

let stored: Array<{ id: string; provider: string; isActive: boolean }>
let calls: Array<{ url: string; method: string }>
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })

let container: HTMLDivElement
let root: Root
async function render() {
  const { default: IntegrationsPage } = await import("@/app/(dashboard)/settings/integrations/page")
  const intl = { locale: "ru", timeZone: "Asia/Baku", messages: ru } as Parameters<typeof NextIntlClientProvider>[0]
  await act(async () => root.render(createElement(NextIntlClientProvider, intl, createElement(IntegrationsPage))))
  await flush()
}
const flush = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
const row = () => container.querySelector('[data-testid="esign-docusign-row"]') as HTMLElement
const buttons = (within: ParentNode) => [...within.querySelectorAll("button")].map((button) => button.textContent?.trim() ?? "")

beforeEach(() => {
  stored = []
  calls = []
  vi.stubGlobal("fetch", vi.fn<typeof fetch>(async (input, init) => {
    const url = String(input)
    const method = init?.method ?? "GET"
    calls.push({ url, method })
    if (url.startsWith("/api/v1/integrations/esign-provider")) {
      if (method === "DELETE") stored = stored.filter((config) => config.id !== new URL(url, "https://crm.test").searchParams.get("id"))
      return json({ success: true, data: stored })
    }
    return json({ success: true, data: [] })
  }))
  vi.stubGlobal("confirm", vi.fn(() => true))
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
})
afterEach(() => {
  act(() => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
})

describe("the e-signature block of the integrations page", () => {
  it("is honest about what signs a contract today: the product's own provider refuses to send through DocuSign", async () => {
    // Asked of the product, not assumed: the day this stops throwing, the page
    // may offer DocuSign again — and this test is the reminder to say so.
    const { DocuSignProvider } = await import("@/lib/esign/providers")
    await expect(new DocuSignProvider().send({ id: "e1", subject: "s" }, [], {})).rejects.toThrow(/DocuSign/)
  })

  it("names DocuSign as «Скоро» and offers nothing to connect", async () => {
    await render()

    expect(row().textContent).toContain("DocuSign")
    expect(row().textContent).toContain(m.esignProviderSoon)
    expect(row().textContent).toContain(m.esignProviderDocuSignSoonHint)
    expect(row().textContent).not.toContain(m.esignProviderConnected)
    expect(buttons(row())).toEqual([])
    // No way into a credentials form from anywhere on the page.
    expect(buttons(container).filter((text) => /DocuSign/i.test(text))).toEqual([])
    expect(container.querySelector('input[type="password"]')).toBeNull()
    // The built-in signature is what works, and the page says so.
    expect(container.textContent).toContain(m.esignProviderBuiltInOn)
    expect(container.textContent).toContain(m.esignProviderSubtitle)
    expect(calls.filter((call) => call.url.includes("esign-provider") && call.method !== "GET")).toEqual([])
  })

  it("does not call stored credentials a connection, and removes the stored row by its id", async () => {
    stored = [{ id: "cfg-7", provider: "docusign", isActive: true }]
    await render()

    expect(row().textContent).toContain(m.esignProviderDocuSignStoredHint)
    expect(row().textContent).toContain(m.esignProviderSoon)
    expect(row().textContent).not.toContain(m.esignProviderConnected)
    expect(buttons(row())).toEqual([m.esignProviderRemove])

    await act(async () => row().querySelector("button")!.click())
    await flush()

    expect(calls.filter((call) => call.method === "DELETE")).toEqual([{ url: "/api/v1/integrations/esign-provider?id=cfg-7", method: "DELETE" }])
    expect(row().textContent).toContain(m.esignProviderDocuSignSoonHint)
    expect(buttons(row())).toEqual([])
  })

  it("says the same in all three languages", () => {
    for (const locale of ["en", "ru", "az"]) {
      const page = JSON.parse(readFileSync(`messages/${locale}.json`, "utf8")).integrationsPage as Record<string, string>
      for (const key of ["esignProviderSoon", "esignProviderDocuSignSoonHint", "esignProviderDocuSignStoredHint", "esignProviderBuiltInOn", "esignProviderSubtitle"]) {
        expect(page[key], `${locale}.${key}`).toBeTruthy()
      }
      // Nothing left that invites a connection.
      expect(page.esignProviderSubtitle).not.toMatch(/Connect an external|Подключите внешний|provayderini qoşun/)
      expect(Object.keys(page).filter((key) => /esignProvider(ClientId|ClientSecret|AccountId|OAuthNote|NotConnected)/.test(key))).toEqual([])
    }
  })
})
