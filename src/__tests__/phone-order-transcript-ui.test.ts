// @vitest-environment jsdom

import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("next-intl", () => ({
  useLocale: () => "ru",
  useTranslations: () => (key: string, values?: Record<string, unknown>) => (values ? `${key} ${JSON.stringify(values)}` : key),
}))
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: unknown }) => createElement("a", { href, ...rest }, children as never),
}))
vi.mock("@/components/voip/call-recording-player", () => ({ CallRecordingPlayer: () => createElement("div", { "data-testid": "recording" }) }))

import { PhoneOrderCard } from "@/components/pharmacy-orders/phone-order-card"
import { TRANSCRIPT_TURNS_SHOWN } from "@/components/pharmacy-orders/phone-order-transcript"

/**
 * The order's card says what was said on the call and what the pharmacy answered to its list (owner
 * 2026-12-13: the manager «не успевает переслушивать каждый звонок, чтобы понять, что именно заказали»).
 * On real React in jsdom: the card as the page draws it, the order as the API gives it.
 */
let container: HTMLDivElement
let root: Root
let draws = 0

const turns = (count: number) => Array.from({ length: count }, (_, index) => index % 2
  ? { role: "agent", text: `Qeyd etdim, ${index}` } : { role: "customer", text: `Nurofen ${index} qutu` })

function order(extra: Record<string, unknown> = {}) {
  return {
    id: "o-1", label: "TS-1012", status: "pending_review", revision: 3, createdAt: "2026-12-13T08:00:10Z", updatedAt: "2026-12-13T08:05:00Z",
    callStartedAt: "2026-12-13T08:00:00Z", source: "phone", conversationId: null, callerPhone: "+994501234567", callerPhoneMasked: "+994501 ••• 67",
    pharmacy: { identification: "phone_unique", guid: "g-1", name: "92 Yasamal", address: null, company: null },
    catalog: { version: "v", observedAt: "2026-12-13T06:00:00Z" }, total: "165.00", currency: "AZN",
    confirmedAt: null, confirmedBy: null, rejectedAt: null, rejectedBy: null, rejectReason: null,
    managerNotice: null, pharmacyReceipt: null, pharmacyNotice: null,
    erp: { connection: "off", state: null, attemptAt: null, document: null, errors: [], differences: [] }, edits: 0,
    call: { id: "c-1", duration: 95, recordingPlaybackUrl: null, transcript: turns(4) },
    lines: [{ id: "l-1", position: 1, status: "resolved", externalId: "e-1", itemCode: "1", productName: "No-şpa", spokenText: "Noşpa on qutu",
      quantity: 10, unit: "qutu", unitPrice: "12.50", lineTotal: "125.00" }],
    ...extra,
  }
}

async function draw(data: ReturnType<typeof order>) {
  vi.stubGlobal("fetch", vi.fn(async (url: string) => url === "/api/v1/pharmacy-orders/o-1"
    ? new Response(JSON.stringify({ data }), { status: 200 })
    // The pharmacy chooser's own question: nothing to choose from here.
    : new Response(JSON.stringify({ data: { spoken: null, byPhone: false, candidates: [] } }), { status: 200 })))
  // A new key: the card is opened anew each time, as a page load does.
  await act(async () => root.render(createElement(PhoneOrderCard, { orderId: "o-1", key: ++draws })))
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
}
const spoken = () => [...container.querySelectorAll('[data-testid="order-transcript"] li')].map((row) => [row.getAttribute("data-role"), row.lastElementChild!.textContent])

beforeEach(() => {
  ;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
})

afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
})

describe("the call's transcript and the pharmacy's answer on the order's card", () => {
  it("shows what the pharmacy and the assistant said, in the call's order", async () => {
    await draw(order())
    expect(spoken()).toEqual([["customer", "Nurofen 0 qutu"], ["agent", "Qeyd etdim, 1"], ["customer", "Nurofen 2 qutu"], ["agent", "Qeyd etdim, 3"]])
    expect(container.querySelector('[data-testid="order-transcript"]')!.textContent).toContain("transcriptTitle")
    expect(container.querySelector('[data-testid="order-transcript"] button')).toBeNull()
  })

  it("names the manager the AI handed the call to as the manager, not the assistant", async () => {
    await draw(order({ call: { id: "c-1", duration: 120, recordingPlaybackUrl: null, transcript: [
      { role: "agent", text: "Sizi menecerə qoşuram." }, { role: "manager", text: "Salam, mən Aysel." }, { role: "customer", text: "İki qutu yazın." },
    ] } }))
    expect(spoken()).toEqual([["agent", "Sizi menecerə qoşuram."], ["manager", "Salam, mən Aysel."], ["customer", "İki qutu yazın."]])
    const labels = [...container.querySelectorAll('[data-testid="order-transcript"] li')].map((row) => row.firstElementChild!.textContent)
    expect(labels).toEqual(["transcriptAgent", "transcriptManager", "transcriptPharmacy"])
  })

  it("opens a long call with its first turns and gives the rest with one press", async () => {
    await draw(order({ call: { id: "c-1", duration: 600, recordingPlaybackUrl: null, transcript: turns(30) } }))
    expect(spoken()).toHaveLength(TRANSCRIPT_TURNS_SHOWN)
    const more = container.querySelector('[data-testid="order-transcript"] button') as HTMLButtonElement
    expect(more.textContent).toBe('transcriptShowAll {"count":30}')
    await act(async () => more.click())
    expect(spoken()).toHaveLength(30)
    expect(container.querySelector('[data-testid="order-transcript"] button')).toBeNull()
  })

  it("draws no transcript block for a call that left none, or an order written in WhatsApp", async () => {
    await draw(order({ call: { id: "c-1", duration: 5, recordingPlaybackUrl: null, transcript: [] } }))
    expect(container.querySelector('[data-testid="order-transcript"]')).toBeNull()
    await draw(order({ source: "whatsapp", call: null }))
    expect(container.querySelector('[data-testid="order-transcript"]')).toBeNull()
  })

  it("says in the history that the pharmacy corrected its list in WhatsApp, or agreed with it, and links the chat", async () => {
    await draw(order({ conversationId: "conv-9", pharmacyReceipt: { status: "sent", at: "2026-12-13T08:02:00Z", format: "review",
      review: { at: "2026-12-13T08:10:00Z", changed: true, corrections: 2 } } }))
    expect(container.querySelector('[data-testid="pharmacy-review"]')!.textContent).toBe('historyPharmacyCorrected {"count":2}')
    expect([...container.querySelectorAll("a")].map((link) => link.getAttribute("href"))).toContain("/inbox?conversation=conv-9")
    await draw(order({ pharmacyReceipt: { status: "sent", at: "2026-12-13T08:02:00Z", format: "text", review: { at: "2026-12-13T08:10:00Z", changed: false, corrections: 0 } } }))
    expect(container.querySelector('[data-testid="pharmacy-review"]')!.textContent).toBe("historyPharmacyAgreed")
    // The list went by the older template: the card says the pharmacy was not asked for corrections.
    await draw(order({ pharmacyReceipt: { status: "sent", at: "2026-12-13T08:02:00Z", format: "received" } }))
    expect(container.textContent).toContain("historyReceiptOldTemplate")
    expect(container.querySelector('[data-testid="pharmacy-review"]')).toBeNull()
  })
})
