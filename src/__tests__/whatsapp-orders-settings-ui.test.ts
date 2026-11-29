// @vitest-environment jsdom

import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("next-intl", () => ({
  useTranslations: () => (key: string, values?: Record<string, string>) => (values ? `${key}:${JSON.stringify(values)}` : key),
}))
import { WhatsAppOrdersSettings } from "@/components/pharmacy-orders/whatsapp-orders-settings"

/**
 * The line «Заказы в WhatsApp» above the phone orders (owner 2026-11-29: «показывай какой номер
 * подключается при подключении»): the number is named with the phone itself, on the line and in the
 * list it is chosen from. On real React in jsdom.
 */
let container: HTMLDivElement
let root: Root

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

const flush = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })

async function render(data: unknown) {
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ data }), { status: 200 })))
  await act(async () => root.render(createElement(WhatsAppOrdersSettings)))
  await flush()
}

describe("the line that says which WhatsApp number takes pharmacy orders", () => {
  const numbers = [
    { id: "wa-1", name: "Zeytun Pharmaceuticals", number: "+994 12 345 67 89" },
    { id: "wa-2", name: "Satış", number: null },
  ]

  it("names the number with the phone itself", async () => {
    await render({ numbers, channelConfigId: "wa-1", onlyFrom: [], canEdit: true })
    expect(container.querySelector('[data-testid="whatsapp-orders-number"]')!.textContent)
      .toContain('chatOn:{"channel":"Zeytun Pharmaceuticals (+994 12 345 67 89)"}')
  })

  it("shows each number's phone in the list it is chosen from, and the name alone when no phone is stored", async () => {
    await render({ numbers, channelConfigId: null, onlyFrom: [], canEdit: true })
    const edit = [...container.querySelectorAll("button")].find((button) => button.textContent === "chatEdit")!
    await act(async () => edit.click())
    const options = [...container.querySelectorAll("option")].map((option) => option.textContent)
    expect(options).toEqual(["chatOffOption", "Zeytun Pharmaceuticals (+994 12 345 67 89)", "Satış"])
  })
})
