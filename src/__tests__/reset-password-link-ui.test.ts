// @vitest-environment jsdom
/** «Forgot password» of the CRM: the link's token is taken from the address without the server seeing it, and sets the password. */
import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { NextIntlClientProvider } from "next-intl"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import az from "../../messages/az.json"
import ResetPasswordPage from "@/app/(auth)/reset-password/page"

let container: HTMLDivElement
let root: Root
const sent = vi.fn()

beforeEach(() => {
  ;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  sent.mockReset()
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => { sent(url, JSON.parse(String(init.body)), window.location.search); return { ok: true, json: async () => ({ success: true }) } }))
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
})
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.unstubAllGlobals(); window.history.replaceState(null, "", "/") })

const open = (address: string) => {
  window.history.replaceState(null, "", address)
  return act(async () => { root.render(createElement(NextIntlClientProvider, { locale: "az", messages: { auth: az.auth } } as never, createElement(ResetPasswordPage))) })
}
const type = (id: string, value: string) => act(async () => {
  const input = container.querySelector<HTMLInputElement>(`#${id}`)!
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value)
  input.dispatchEvent(new Event("input", { bubbles: true }))
})

describe("the staff reset link", () => {
  it.each(["/reset-password#token=abc", "/reset-password?token=abc"])("%s sets the password, and the address says nothing", async (address) => {
    await open(address)
    await type("password", "New-pass-2027!")
    await type("confirm", "New-pass-2027!")
    await act(async () => { container.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })) })
    expect(sent).toHaveBeenCalledWith("/api/v1/auth/reset-password", { token: "abc", password: "New-pass-2027!" }, "")
    expect(container.textContent).toContain(az.auth.passwordChanged)
  })

  it("without a token offers a new link", async () => {
    await open("/reset-password")
    expect(container.querySelector("form")).toBeNull()
    expect(container.querySelector("a[href='/forgot-password']")).not.toBeNull()
  })
})
