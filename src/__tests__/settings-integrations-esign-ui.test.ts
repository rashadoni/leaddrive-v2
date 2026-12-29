// @vitest-environment jsdom
import { readFileSync } from "node:fs"
import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { NextIntlClientProvider } from "next-intl"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

/**
 * «Настройки → Интеграции», the e-signature block: the link signature works by itself, and the organization's
 * own DocuSign is connected here (src/components/settings/docusign-connect.tsx). The page says «Подключён»
 * only when the server says DocuSign let the CRM in: until 2026-11-30 it said so about any saved secret.
 *
 * Real React in jsdom, real messages; the network is a small server.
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
const d = ru.docusign as Record<string, string> & { where: Record<string, string>; field: Record<string, string> }

let connection: null | { state: string; environment: string; accountName: string; consentUrl?: string }
let answer: { status: number; body: unknown; then?: typeof connection } | null
let writes: Array<{ method: string; body: Record<string, unknown> | null }>
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })

let container: HTMLDivElement
let root: Root
const flush = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
async function render() {
  const { default: IntegrationsPage } = await import("@/app/(dashboard)/settings/integrations/page")
  const intl = { locale: "ru", timeZone: "Asia/Baku", messages: ru } as Parameters<typeof NextIntlClientProvider>[0]
  await act(async () => root.render(createElement(NextIntlClientProvider, intl, createElement(IntegrationsPage))))
  await flush()
}
const row = () => container.querySelector('[data-testid="esign-docusign-row"]') as HTMLElement
const buttons = () => [...row().querySelectorAll("button")].map((button) => button.textContent?.trim() ?? "")
const press = async (label: string) => {
  const button = [...document.querySelectorAll("button")].filter((b) => b.textContent?.trim() === label).pop()
  if (!button) throw new Error(`no button «${label}»`)
  await act(async () => button.click())
  await flush()
}
const type = async (id: string, value: string) => {
  const field = document.getElementById(id) as HTMLInputElement | HTMLTextAreaElement
  const proto = field.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
  await act(async () => {
    Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(field, value)
    field.dispatchEvent(new Event("input", { bubbles: true }))
  })
}

beforeEach(() => {
  connection = null
  answer = null
  writes = []
  vi.stubGlobal("fetch", vi.fn<typeof fetch>(async (input, init) => {
    const method = init?.method ?? "GET"
    if (!String(input).startsWith("/api/v1/integrations/esign-provider")) return json({ success: true, data: [] })
    if (method === "GET") return json({ success: true, data: { redirectUri: "https://crm.test/settings/integrations", docusign: connection } })
    writes.push({ method, body: init?.body ? JSON.parse(String(init.body)) : null })
    if (answer && "then" in answer) connection = answer.then ?? null
    return json(answer?.body ?? { success: true }, answer?.status ?? 200)
  }))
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
  it("not connected: the link signature works, DocuSign is an offer and not a promise", async () => {
    await render()
    expect(container.textContent).toContain(m.esignProviderSubtitle)
    expect(row().textContent).toContain(d.offHint)
    expect(row().textContent).not.toContain(d.connected)
    expect(buttons()).toEqual([d.connect])
  })

  it("asks for four things, says where each is, and puts a refusal at its own field", async () => {
    await render()
    await press(d.connect)
    expect(row().textContent).toContain("https://crm.test/settings/integrations")
    for (const words of Object.values(d.where)) expect(row().textContent).toContain(words)
    await type("docusign-integrationKey", "key")
    await type("docusign-userId", "admin@firma.az")
    await type("docusign-privateKey", "-----BEGIN")
    answer = { status: 400, body: { code: "FIELD", field: "userId" } }
    await act(async () => (row().querySelector("form") as HTMLFormElement).requestSubmit())
    await flush()
    expect(writes).toEqual([{ method: "POST", body: { provider: "docusign", creds: { integrationKey: "key", userId: "admin@firma.az", privateKey: "-----BEGIN", accountId: "", environment: "production" } } }])
    expect(document.getElementById("docusign-userId")!.getAttribute("aria-invalid")).toBe("true")
    expect(row().textContent).toContain(d.field.userId)
    // What was typed is still there to correct.
    expect((document.getElementById("docusign-integrationKey") as HTMLInputElement).value).toBe("key")

    answer = { status: 200, body: { success: true, data: { state: "consent" } }, then: { state: "consent", environment: "production", accountName: "", consentUrl: "https://account.docusign.com/oauth/auth" } }
    await act(async () => (row().querySelector("form") as HTMLFormElement).requestSubmit())
    await flush()
    // One thing left to do, and it is not called connected.
    expect(row().textContent).toContain(d.consentHint)
    expect(row().textContent).not.toContain(d.connected)
    expect(row().querySelector("form")).toBeNull()

    answer = { status: 200, body: { success: true, data: { state: "connected" } }, then: { state: "connected", environment: "production", accountName: "Bakı Servis" } }
    await press(d.check)
    expect(writes.at(-1)).toEqual({ method: "POST", body: { provider: "docusign", recheck: true } })
    expect(row().textContent).toContain("Bakı Servis")
    expect(row().textContent).toContain(d.connected)
  })

  it("a test account says its signatures have no force; disconnecting under a contract is refused in words", async () => {
    connection = { state: "connected", environment: "demo", accountName: "Test" }
    await render()
    expect(row().textContent).toContain(d.demoNote)
    answer = { status: 409, body: { code: "DOCUSIGN_IN_USE", count: 2 } }
    await press(d.disconnect)
    await press(d.disconnect)
    expect(writes).toEqual([{ method: "DELETE", body: null }])
    expect(row().textContent).toContain("ещё 2 договора")
    expect(row().textContent).toContain(d.connected)
  })
})
