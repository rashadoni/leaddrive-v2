// @vitest-environment jsdom

import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("next-intl", () => ({
  useLocale: () => "ru",
  useTranslations: () => (key: string) => key,
}))
import { PhoneOrderList } from "@/components/pharmacy-orders/phone-order-list"

/**
 * Orders taken on a call and written in WhatsApp in one list (owner 2026-11-29: «в одном разделе …
 * в той же вкладке … при желании отделять … иконка телефон ватсап»): each row says where it came
 * from, and a switch keeps only one of the two. On real React in jsdom.
 */
let container: HTMLDivElement
let root: Root
let requests: string[] = []

const ROWS = [
  { id: "o-1", label: "TS-1002", status: "pending_review", createdAt: "2026-11-29T10:00:00Z", callStartedAt: "2026-11-29T10:00:00Z",
    pharmacyName: "92 Yasamal", pharmacyIdentification: "phone_unique", total: "125.00", currency: "AZN", lineCount: 1, notFoundCount: 0, source: "whatsapp" },
  { id: "o-2", label: "TS-1001", status: "pending_review", createdAt: "2026-11-29T09:00:00Z", callStartedAt: "2026-11-29T09:00:00Z",
    pharmacyName: "14 Nəsimi", pharmacyIdentification: "phone_unique", total: "40.00", currency: "AZN", lineCount: 2, notFoundCount: 0, source: "phone" },
]

beforeEach(() => {
  ;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
  requests = []
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    requests.push(url)
    if (!url.startsWith("/api/v1/pharmacy-orders?") && url !== "/api/v1/pharmacy-orders") return new Response("{}", { status: 404 })
    const source = new URL(url, "http://localhost").searchParams.get("source")
    return new Response(JSON.stringify({ data: ROWS.filter((row) => !source || row.source === source) }), { status: 200 })
  }))
})

afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
})

const flush = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
const marks = () => [...container.querySelectorAll('[data-testid^="order-source-"]')].map((mark) => mark.getAttribute("data-testid"))

describe("one list of orders from the phone and from WhatsApp", () => {
  it("marks each order with where it came from", async () => {
    await act(async () => root.render(createElement(PhoneOrderList)))
    await flush()
    expect(marks()).toEqual(["order-source-whatsapp", "order-source-phone"])
    expect(container.querySelector('[data-testid="order-source-whatsapp"]')!.getAttribute("title")).toBe("sourceWhatsApp")
  })

  it("keeps only WhatsApp or only phone orders when asked, and both again", async () => {
    await act(async () => root.render(createElement(PhoneOrderList)))
    await flush()
    await act(async () => container.querySelector<HTMLButtonElement>('[data-testid="orders-source-whatsapp"]')!.click())
    await flush()
    expect(requests.at(-1)).toBe("/api/v1/pharmacy-orders?status=pending_review&source=whatsapp")
    expect(marks()).toEqual(["order-source-whatsapp"])
    await act(async () => container.querySelector<HTMLButtonElement>('[data-testid="orders-source-phone"]')!.click())
    await flush()
    expect(marks()).toEqual(["order-source-phone"])
    await act(async () => container.querySelector<HTMLButtonElement>('[data-testid="orders-source-all"]')!.click())
    await flush()
    expect(requests.at(-1)).toBe("/api/v1/pharmacy-orders?status=pending_review")
    expect(marks()).toEqual(["order-source-whatsapp", "order-source-phone"])
  })
})
