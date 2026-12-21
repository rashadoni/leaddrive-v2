// @vitest-environment jsdom
/**
 * The browser call from a contact's or a company's card (owner, 2026-12-21: «мне нужно чтоб все звонки попадали»).
 * Only a call in the browser is recorded as two tracks for «Söhbət analitikası», and until this day only a lead's
 * card had one: the phone icon on a contact or a company rings the salesperson's own phone first, and nothing
 * records that call. The real button, rendered; the microphone, the audio path and the server are stood in.
 *
 *  - a company's call names the company and dials without a lead's claim, which only a lead gets;
 *  - a lead's call still refuses to go on without its claim — two people must not call one lead at once.
 */
import { act, createElement, type ReactNode } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const mocks = vi.hoisted(() => ({
  prepareBrowserAudio: vi.fn(),
  connectBrowserCall: vi.fn(),
  toastError: vi.fn(),
  toastSuccess: vi.fn(),
}))

vi.mock("next-intl", () => ({
  useLocale: () => "en",
  useTranslations: () => (key: string) => key,
}))
vi.mock("sonner", () => ({ toast: { error: mocks.toastError, success: mocks.toastSuccess } }))
vi.mock("@/components/ui/button", () => ({
  Button: ({ children, variant: _variant, size: _size, ...props }: { children?: ReactNode; variant?: string; size?: string; [key: string]: unknown }) => {
    void _variant
    void _size
    return createElement("button", props, children)
  },
}))
vi.mock("@/components/ui/input", () => ({ Input: (props: Record<string, unknown>) => createElement("input", props) }))
vi.mock("@/lib/voip/browser-call-audio", () => ({
  prepareBrowserAudio: mocks.prepareBrowserAudio,
  connectBrowserCall: mocks.connectBrowserCall,
}))

import { BrowserCallAction, LeadBrowserCallAction } from "@/components/leads/lead-browser-call-action"

type Sent = { url: string; method: string; body: Record<string, unknown> | null }

describe("the browser call from a contact's or a company's card", () => {
  let container: HTMLDivElement
  let root: Root
  let sent: Sent[]
  /** What the server answers the call request: a lead's call gets its claim, a company's call none. */
  let answer: Record<string, unknown>

  beforeEach(() => {
    vi.clearAllMocks()
    container = document.createElement("div")
    document.body.appendChild(container)
    root = createRoot(container)
    sent = []
    answer = { callLogId: "call-1", parkTicket: "ticket", relayUrl: "wss://relay.example.test/browser" }
    vi.stubGlobal("isSecureContext", true)
    const track = { stop: vi.fn() }
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: { getUserMedia: vi.fn(async () => ({ getTracks: () => [track] })) },
    })
    mocks.prepareBrowserAudio.mockResolvedValue({ dispose: vi.fn() })
    mocks.connectBrowserCall.mockReturnValue({ hangUp: vi.fn() })
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      const method = init?.method || "GET"
      sent.push({ url, method, body: typeof init?.body === "string" ? JSON.parse(init.body) : null })
      const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json" } })
      if (url === "/api/v1/voip/capabilities") return json({ browserCalls: true })
      if (url === "/api/v1/calls" && method === "POST") return json(answer)
      if (url.endsWith("/end") || url.endsWith("/lead-claim")) return json({ ok: true })
      throw new Error(`unexpected request: ${method} ${url}`)
    }))
  })

  afterEach(async () => {
    await act(async () => root.unmount())
    container.remove()
    vi.unstubAllGlobals()
  })

  async function press() {
    const button = await vi.waitFor(() => {
      const candidate = Array.from(container.querySelectorAll("button")).find((element) => element.textContent?.includes("browserCall"))
      expect(candidate).toBeTruthy()
      return candidate!
    })
    await act(async () => button.click())
  }

  it("calls a company in the browser, names the company and asks for no lead's claim", async () => {
    await act(async () => root.render(createElement(BrowserCallAction, { companyId: "company-1", phone: "+994501234567" })))
    await press()
    await vi.waitFor(() => expect(mocks.connectBrowserCall).toHaveBeenCalledTimes(1))

    const call = sent.find((request) => request.url === "/api/v1/calls")
    expect(call?.body).toEqual({ provider: "voip", toNumber: "+994501234567", companyId: "company-1", browserAudio: true })
    expect(mocks.connectBrowserCall.mock.calls[0][1]).toMatchObject({ relayUrl: "wss://relay.example.test/browser", ticket: "ticket" })
    expect(mocks.toastError).not.toHaveBeenCalled()
    // Nothing was hung up and no lead was claimed.
    expect(sent.some((request) => request.url.endsWith("/end") || request.url.endsWith("/lead-claim"))).toBe(false)
  })

  it("calls a contact in the browser by the contact", async () => {
    await act(async () => root.render(createElement(BrowserCallAction, { contactId: "contact-1", phone: "+994501234567" })))
    await press()
    await vi.waitFor(() => expect(mocks.connectBrowserCall).toHaveBeenCalledTimes(1))
    expect(sent.find((request) => request.url === "/api/v1/calls")?.body).toMatchObject({ contactId: "contact-1", browserAudio: true })
  })

  it("does not go on with a lead's call the server did not claim", async () => {
    await act(async () => root.render(createElement(LeadBrowserCallAction, { leadId: "lead-1", phone: "+994501234567" })))
    await press()
    await vi.waitFor(() => expect(mocks.toastError).toHaveBeenCalledWith("manualCallFailed"))
    expect(sent.find((request) => request.url === "/api/v1/calls")?.body).toMatchObject({ leadId: "lead-1", browserAudio: true })
    expect(mocks.connectBrowserCall).not.toHaveBeenCalled()
  })

  it("draws nothing for a card with no phone", async () => {
    await act(async () => root.render(createElement(BrowserCallAction, { companyId: "company-1", phone: null })))
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)) })
    expect(container.querySelector("button")).toBeNull()
  })
})
