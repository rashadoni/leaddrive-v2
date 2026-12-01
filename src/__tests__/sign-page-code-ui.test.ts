// @vitest-environment jsdom

import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("next/navigation", () => ({ useParams: () => ({ token: "tok-1" }) }))
vi.mock("next-intl", () => ({
  useTranslations: () => (key: string, values?: Record<string, unknown>) => (values ? `${key}${JSON.stringify(values)}` : key),
}))

import SignPortalPage from "@/app/sign/[token]/page"

/**
 * The page a signer opens from the link (owner 2026-12-01, «Подпись с кодом в
 * WhatsApp»): «sign» asks for a code to the signer's own number, the code is
 * typed here and goes with the signature, and the person who signed is offered
 * their copy at once. React in jsdom; the server is `fetch`, and what the page
 * sent it is read back.
 */
let container: HTMLDivElement
let root: Root
const sent: Array<{ url: string; method: string; body: Record<string, unknown> | null }> = []
let replies: Record<string, Array<{ status: number; body: unknown }>> = {}

const reply = (key: string, status: number, body: unknown) => {
  ;(replies[key] ??= []).push({ status, body })
}
const page = (code: { required: boolean; phoneMasked: string | null }) => ({
  success: true,
  data: {
    signer: { fullName: "Elçin Məmmədov", email: null, status: "viewed" },
    envelope: { subject: "Xidmət müqaviləsi № 2026-014", message: null, status: "sent", expiresAt: null },
    contract: { title: "Xidmət müqaviləsi", contractNumber: "2026-014", renderedBody: "1. İcraçı xidmət göstərir." },
    canSignNow: true,
    code,
  },
})

beforeEach(() => {
  ;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
  sent.length = 0
  replies = {}
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? "GET"
      sent.push({ url, method, body: init?.body ? JSON.parse(String(init.body)) : null })
      const queue = replies[`${method} ${url}`] ?? []
      const next = queue.length > 1 ? queue.shift()! : queue[0]
      if (!next) return { ok: false, status: 404, json: async () => ({}) } as Response
      return { ok: next.status < 300, status: next.status, json: async () => next.body } as Response
    }),
  )
})
afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
})

const flush = () => act(async () => { for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0)) })
const q = (id: string) => container.querySelector(`[data-testid="${id}"]`) as HTMLElement | null
const click = async (el: Element | null) => { await act(async () => (el as HTMLElement).click()); await flush() }
const type = async (selector: string, value: string) => {
  const input = container.querySelector(selector) as HTMLInputElement
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value)
    input.dispatchEvent(new Event("input", { bubbles: true }))
  })
}
const render = async () => {
  await act(async () => root.render(createElement(SignPortalPage)))
  await flush()
}
const posts = (url: string) => sent.filter((s) => s.method === "POST" && s.url === url)

describe("signing with a confirmation code", () => {
  beforeEach(() => reply("GET /api/v1/sign/tok-1", 200, page({ required: true, phoneMasked: "+994 50 ••• •• 47" })))

  it("«sign» first sends a code to the signer's number, and the signature goes only with the code typed", async () => {
    reply("POST /api/v1/sign/tok-1/code", 200, { success: true, data: { phoneMasked: "+994 50 ••• •• 47", expiresInSeconds: 600, resendAfterSeconds: 60 } })
    reply("POST /api/v1/sign/tok-1", 200, {
      success: true,
      data: { envelopeCompleted: false, copyToken: "copy-tok", finalCopy: { whatsapp: true, email: false } },
    })
    await render()
    expect(q("sign-code")).toBeNull() // no code field before it is asked for
    expect(q("sign-submit")?.textContent).toBe("signButton")

    await click(q("sign-submit"))
    expect(posts("/api/v1/sign/tok-1/code")).toHaveLength(1)
    expect(posts("/api/v1/sign/tok-1")).toHaveLength(0) // nothing is signed yet
    expect(q("sign-code")?.textContent).toContain('codeSentTo{"phone":"+994 50 ••• •• 47"}')
    expect(q("sign-submit")?.textContent).toBe("codeConfirm")
    expect(q("sign-code-wait")?.textContent).toContain("codeResendIn")
    expect(q("sign-code-resend")).toBeNull() // not while the minute runs

    // a code that is not six digits does not leave the page
    await type("#sign-code-input", "4829")
    await click(q("sign-submit"))
    expect(posts("/api/v1/sign/tok-1")).toHaveLength(0)
    expect(container.textContent).toContain("codeNeedsDigits")

    await type("#sign-code-input", "482 916")
    expect((container.querySelector("#sign-code-input") as HTMLInputElement).value).toBe("482916")
    await click(q("sign-submit"))
    expect(posts("/api/v1/sign/tok-1")[0].body).toEqual({ method: "typed", payload: { typedName: "Elçin Məmmədov", font: "dancing-script" }, code: "482916" })

    // signed: the copy at once, and where the final one will come
    expect(container.textContent).toContain("successTitle")
    expect(q("sign-success-note")?.textContent).toBe("successWithCode")
    const download = q("sign-download-copy") as HTMLAnchorElement
    expect(download.textContent).toBe("downloadCopy")
    expect(download.getAttribute("href")).toMatch(/^\/api\/v1\/sign\/copy\/copy-tok\?tz=/)
    expect(q("sign-final-copy-note")?.textContent).toBe("finalCopyWhatsapp")
  })

  it("a wrong code says how many tries are left and clears the field; the page stays on the code", async () => {
    reply("POST /api/v1/sign/tok-1/code", 200, { success: true, data: { phoneMasked: "+994 50 ••• •• 47", resendAfterSeconds: 60 } })
    reply("POST /api/v1/sign/tok-1", 422, { error: "x", code: "CODE_WRONG", attemptsLeft: 3 })
    await render()
    await click(q("sign-submit"))
    await type("#sign-code-input", "000000")
    await click(q("sign-submit"))
    expect(container.textContent).toContain('codeWrong{"left":3}')
    expect((container.querySelector("#sign-code-input") as HTMLInputElement).value).toBe("")
    expect(container.textContent).not.toContain("successTitle")
    expect(q("sign-code")).not.toBeNull()
  })

  it("a code that could not be sent leaves the page where it was, with the reason", async () => {
    reply("POST /api/v1/sign/tok-1/code", 502, { error: "x", code: "CODE_NOT_SENT" })
    await render()
    await click(q("sign-submit"))
    expect(container.textContent).toContain("codeNotSent")
    expect(q("sign-code")).toBeNull()
    expect(q("sign-submit")?.textContent).toBe("signButton") // «sign» can be pressed again
  })

  it("a second tap within the minute opens the field for the code already sent", async () => {
    reply("POST /api/v1/sign/tok-1/code", 429, { error: "x", code: "CODE_TOO_SOON", retryAfterSeconds: 42 })
    await render()
    await click(q("sign-submit"))
    expect(q("sign-code")).not.toBeNull()
    expect(q("sign-code-wait")?.textContent).toContain("codeResendIn")
    expect(container.textContent).not.toContain("codeNotSent")
  })
})

describe("signing by the link alone", () => {
  it("a signer who needs no code signs as before, and is offered the copy and told it will come by e-mail", async () => {
    reply("GET /api/v1/sign/tok-1", 200, page({ required: false, phoneMasked: null }))
    reply("POST /api/v1/sign/tok-1", 200, { success: true, data: { envelopeCompleted: true, copyToken: "copy-2", finalCopy: { whatsapp: false, email: true } } })
    await render()
    await click(q("sign-submit"))
    expect(posts("/api/v1/sign/tok-1/code")).toHaveLength(0)
    expect(posts("/api/v1/sign/tok-1")[0].body).toEqual({ method: "typed", payload: { typedName: "Elçin Məmmədov", font: "dancing-script" } })
    expect(q("sign-success-note")?.textContent).toBe("successMessage")
    expect(q("sign-download-copy")).not.toBeNull()
    expect(q("sign-final-copy-note")?.textContent).toBe("finalCopySent") // the last signature: the copy is already on its way
  })

  it("a page loaded by a build that knows nothing of codes still signs", async () => {
    const old = page({ required: false, phoneMasked: null })
    delete (old.data as Record<string, unknown>).code
    reply("GET /api/v1/sign/tok-1", 200, old)
    reply("POST /api/v1/sign/tok-1", 200, { success: true, data: { envelopeCompleted: false } })
    await render()
    await click(q("sign-submit"))
    expect(container.textContent).toContain("successTitle")
    expect(q("sign-download-copy")).toBeNull() // no token — no button that leads nowhere
    expect(q("sign-final-copy-note")).toBeNull()
  })
})
