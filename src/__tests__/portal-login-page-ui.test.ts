// @vitest-environment jsdom

import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { NextIntlClientProvider } from "next-intl"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import az from "../../messages/az.json"
import PortalLoginPage from "@/app/portal/login/page"

/**
 * Until 2027-01-01 a customer who had just signed in read «serviceDesk.portal.…» on «Müraciətlər» until they reloaded:
 * the sign-in page is given the `portal` words alone, and a client-side move keeps the root layout and its words.
 */
let container: HTMLDivElement
let root: Root
const assign = vi.fn()
let answer: { ok: boolean; body: unknown }

beforeEach(async () => {
  ;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
  assign.mockReset()
  vi.stubGlobal("location", { ...window.location, assign })
  vi.stubGlobal("fetch", vi.fn(async () => ({ ok: answer.ok, json: async () => answer.body })))
  await act(async () => {
    root.render(createElement(NextIntlClientProvider, { locale: "az", messages: { portal: az.portal } as never, children: createElement(PortalLoginPage) }))
  })
})

afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
})

const submit = () => act(async () => container.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })))

describe("signing in to the customer portal", () => {
  it("opens the portal with a whole page load, so its words come with it", async () => {
    answer = { ok: true, body: { data: { name: "Nümunə" } } }
    await submit()
    expect(assign).toHaveBeenCalledWith("/portal/tickets")
  })

  it("stays on the page when the sign-in is refused", async () => {
    answer = { ok: false, body: { error: "no" } }
    await submit()
    expect(assign).not.toHaveBeenCalled()
    expect(container.textContent).toContain("no")
  })
})
