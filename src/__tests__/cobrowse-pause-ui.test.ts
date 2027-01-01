// @vitest-environment jsdom
/**
 * «Pause» of a shared screen on both pages, real React in jsdom; the WebRTC wrapper is stood in and its events are
 * played by the test (what it does to the picture itself is in lib-cobrowse-client.test.ts).
 */
import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { CobrowseLifecycle } from "@/lib/cobrowse/client"

const peer = vi.hoisted(() => ({ tell: null as ((event: unknown) => void) | null, state: "new" }))
vi.mock("@/lib/cobrowse/client", () => ({
  createCobrowsePeer: ({ onLifecycle }: { onLifecycle: (event: unknown) => void }) => {
    peer.tell = onLifecycle
    return { connect: async () => {}, close: () => {}, handleIncomingSignal: async () => {}, getState: () => peer.state }
  },
}))
const router = vi.hoisted(() => ({ push: () => {} }))
vi.mock("next/navigation", () => ({ useRouter: () => router, useParams: () => ({ id: "session-1" }) }))
vi.mock("next-intl", () => { const t = (key: string) => key; return { useTranslations: () => t, useLocale: () => "en" } })
vi.mock("@/components/help/help-button", () => ({ HelpButton: () => null }))

import { CobrowseCustomerWidget } from "@/components/cobrowse/customer-widget"
import AgentPage from "@/app/(dashboard)/cobrowse/[id]/page"

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let container: HTMLDivElement
let root: Root
let status: string
const settle = async () => { for (let i = 0; i < 8; i += 1) await act(async () => { await Promise.resolve() }) }
const tell = async (event: CobrowseLifecycle) => { await act(async () => { peer.tell!(event) }); await settle() }
const press = async (word: string) => {
  const button = [...container.querySelectorAll("button")].find((node) => node.textContent?.trim() === word)!
  await act(async () => { button.click() })
  await settle()
}
const says = () => container.textContent ?? ""

beforeEach(() => {
  peer.tell = null; peer.state = "new"; status = "active"
  HTMLMediaElement.prototype.play = async () => {}
  vi.stubGlobal("EventSource", class { static CLOSED = 2; readyState = 1; onmessage = null; onerror = null; addEventListener() {} close() {} })
  vi.stubGlobal("fetch", vi.fn(async (_url: string, init?: RequestInit) => {
    if (init?.method === "PATCH") status = JSON.parse(String(init.body)).status
    return new Response(JSON.stringify({ success: true, session: { id: "session-1", status, joinToken: "t", startedAt: "2027-01-01T08:00:00Z" } }))
  }))
  Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getDisplayMedia: async () => ({ getTracks: () => [{ stop: () => {} }], getVideoTracks: () => [] }) } })
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
})
afterEach(async () => { await act(async () => { root.unmount() }); container.remove(); vi.unstubAllGlobals() })

describe("the customer's page", () => {
  it("says the screen is not sent during a pause, also after the connection came back", async () => {
    await act(async () => { root.render(createElement(CobrowseCustomerWidget, { joinToken: "t", sessionId: "session-1", initialStatus: "active", organizationName: "Firma" })) })
    await settle()
    await tell({ kind: "connected" })
    expect(says()).toContain("status.sharingExplain")
    await tell({ kind: "peer-paused" })
    await tell({ kind: "connected" })
    expect(says()).toContain("status.pausedExplain")
    expect(says()).not.toContain("status.sharingExplain")
    await tell({ kind: "peer-resumed" })
    expect(says()).toContain("status.sharingLive")
  })
})

describe("the agent's page", () => {
  const picture = () => !container.querySelector("video")!.className.includes("hidden")

  it("hides the picture on «Pause» and brings it back on «Resume»", async () => {
    await act(async () => { root.render(createElement(AgentPage)) })
    await settle()
    peer.state = "connected"
    await tell({ kind: "connected" })
    expect(picture()).toBe(true)

    await press("Pause")
    expect(status).toBe("paused")
    expect(picture()).toBe(false)
    expect(says()).toContain("is not being sent")

    await press("Resume")
    expect(status).toBe("active")
    expect(picture()).toBe(true)
    expect(says()).toContain("Live")
  })
})
