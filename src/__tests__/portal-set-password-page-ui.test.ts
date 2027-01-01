// @vitest-environment jsdom
/** The page behind the password link: its token reaches the server in a header only, and never stays in the address after «?». */
import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { NextIntlClientProvider } from "next-intl"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import az from "../../messages/az.json"
import SetPasswordPage from "@/app/portal/set-password/page"

let container: HTMLDivElement
let root: Root
let asked: Array<{ url: string; link: string | null; addressThen: string }>

beforeEach(() => {
  ;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  asked = []
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    asked.push({ url, link: new Headers(init?.headers).get("x-portal-link"), addressThen: window.location.search })
    return { ok: true, json: async () => ({ success: true, data: { fullName: "Aysel", email: "a@b.test", mode: "reset" } }) }
  }))
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
})
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.unstubAllGlobals(); window.history.replaceState(null, "", "/") })

const open = (address: string) => {
  window.history.replaceState(null, "", address)
  return act(async () => { root.render(createElement(NextIntlClientProvider, { locale: "az", messages: { portal: az.portal } } as never, createElement(SetPasswordPage))) })
}

describe("the password link's page", () => {
  it.each(["/portal/set-password#token=abc", "/portal/set-password?token=abc", "/portal/set-password?token=abc&mode=reset"])("opens %s without telling the address", async (address) => {
    await open(address)
    expect(asked).toEqual([{ url: "/api/v1/public/portal-auth/set-password", link: "abc", addressThen: "" }])
    expect(container.querySelectorAll("input[type=password]").length).toBeGreaterThan(0)
  })

  it("without a token says the link is wrong and asks nothing", async () => {
    await open("/portal/set-password")
    expect(asked).toEqual([])
    expect(container.textContent).toContain(az.portal.invalidLink)
  })
})
