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
 * What the company's client reads when the link is not «sign here» (audit 2026-12-05): they signed
 * already, they declined, everyone signed, the sender recalled it, the link is dead, the network
 * failed — each its own sentence, and a refusal of a press in words, never the server's English.
 * React in jsdom; the server is `fetch`.
 */
let container: HTMLDivElement
let root: Root
const sent: Array<{ url: string; method: string }> = []
let replies: Record<string, Array<{ status: number; body: unknown } | "network">> = {}

const reply = (key: string, status: number, body: unknown) => {
  ;(replies[key] ??= []).push({ status, body })
}
const LOAD = "GET /api/v1/sign/tok-1"
const page = (signerStatus = "viewed", extra: Record<string, unknown> = {}) => ({
  success: true,
  data: {
    signer: { fullName: "Elçin Məmmədov", email: null, status: signerStatus },
    envelope: { subject: "Xidmət müqaviləsi № 2026-014", message: null, status: "in_progress", expiresAt: null },
    contract: { title: "Xidmət müqaviləsi", contractNumber: "2026-014", renderedBody: "1. İcraçı xidmət göstərir." },
    canSignNow: true,
    code: { required: false, phoneMasked: null },
    ...extra,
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
      sent.push({ url, method })
      const queue = replies[`${method} ${url}`] ?? []
      const next = queue.length > 1 ? queue.shift()! : queue[0]
      if (next === "network") throw new TypeError("Failed to fetch")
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
const render = async () => {
  await act(async () => root.render(createElement(SignPortalPage)))
  await flush()
}

describe("the signing link when there is nothing to sign", () => {
  it("shows a signer who already signed their answer and their copy, not the form again", async () => {
    reply(LOAD, 200, page("signed", { copyToken: "copy-1" }))
    await render()

    expect(q("sign-already-signed")?.textContent).toBe("alreadySignedTitle")
    expect(q("sign-success-note")?.textContent).toBe("alreadySignedMessage")
    expect(q("sign-download-copy")?.getAttribute("href")).toContain("/api/v1/sign/copy/copy-1")
    expect(q("sign-submit")).toBeNull()
  })

  it("tells a signer who declined that they declined", async () => {
    reply(LOAD, 200, page("declined"))
    await render()

    expect(q("sign-already-declined")?.textContent).toBe("alreadyDeclinedMessage")
    expect(q("sign-submit")).toBeNull()
  })

  it("says «everyone signed» of a completed envelope — with the copy when the server offers it", async () => {
    reply(LOAD, 410, { error: "This signing session is no longer active (envelope completed)", code: "ENVELOPE_COMPLETED", copyToken: "copy-2" })
    await render()

    expect(q("sign-completed")?.textContent).toContain("completedTitle")
    expect(q("sign-completed")?.textContent).toContain("completedWithCopy")
    expect(q("sign-download-copy")?.getAttribute("href")).toContain("/api/v1/sign/copy/copy-2")
    expect(container.textContent).not.toContain("errorExpired")
    expect(container.textContent).not.toContain("no longer active")
  })

  it("offers no copy of a completed envelope to a link that did not sign it", async () => {
    reply(LOAD, 410, { error: "…", code: "ENVELOPE_COMPLETED" })
    await render()

    expect(q("sign-completed")?.textContent).toContain("completedMessage")
    expect(q("sign-download-copy")).toBeNull()
  })

  it.each([
    ["ENVELOPE_VOIDED", 410, "voided", "closedVoided"],
    ["ENVELOPE_DECLINED", 410, "declined", "closedDeclined"],
    ["ENVELOPE_EXPIRED", 410, "expired", "errorExpired"],
    ["LINK_EXPIRED", 410, "expired", "errorExpired"],
    ["LINK_INVALID", 401, "invalid", "errorInvalidToken"],
  ])("gives %s its own sentence", async (code, status, reason, text) => {
    reply(LOAD, status as number, { error: "English from the server", code })
    await render()

    expect(q(`sign-closed-${reason}`)?.textContent).toBe(text)
    expect(container.textContent).not.toContain("English from the server")
    expect(q("sign-retry")).toBeNull()
  })

  it("calls a failed connection a failed connection, and reads the link again on «try again»", async () => {
    replies[LOAD] = ["network", { status: 200, body: page() }]
    await render()

    expect(q("sign-closed-load")?.textContent).toBe("errorLoadFailed")
    expect(container.textContent).not.toContain("errorInvalidToken")

    await click(q("sign-retry"))
    expect(q("sign-submit")).not.toBeNull()
    expect(sent.filter((r) => r.method === "GET")).toHaveLength(2)
  })

  it("answers a server error the same way — the link is not called invalid", async () => {
    reply(LOAD, 500, { error: "Internal server error" })
    await render()

    expect(q("sign-closed-load")).not.toBeNull()
    expect(q("sign-retry")).not.toBeNull()
  })
})

describe("a refused press on the signing page", () => {
  it("tells a copy recipient in words that there is nothing for them to sign", async () => {
    reply(LOAD, 200, page())
    reply("POST /api/v1/sign/tok-1", 403, { error: "Only signers may submit a signature", code: "NOT_A_SIGNER" })
    await render()
    await click(q("sign-submit"))

    expect(container.textContent).toContain("refusalNotSigner")
    expect(container.textContent).not.toContain("Only signers")
  })

  it("closes the page with the sender's recall when the document was recalled meanwhile", async () => {
    reply(LOAD, 200, page())
    reply("POST /api/v1/sign/tok-1", 410, { error: "Envelope is not in a signable state (voided)", code: "ENVELOPE_VOIDED" })
    await render()
    await click(q("sign-submit"))

    expect(q("sign-closed-voided")?.textContent).toBe("closedVoided")
    expect(q("sign-submit")).toBeNull()
  })

  it("reads the link again when the signature was already given in another tab", async () => {
    replies[LOAD] = [{ status: 200, body: page() }, { status: 200, body: page("signed", { copyToken: "copy-3" }) }]
    reply("POST /api/v1/sign/tok-1", 409, { error: "Cannot sign from status \"signed\"", code: "ALREADY_SIGNED" })
    await render()
    await click(q("sign-submit"))

    expect(q("sign-already-signed")).not.toBeNull()
    expect(q("sign-download-copy")?.getAttribute("href")).toContain("copy-3")
    expect(container.textContent).not.toContain("Cannot sign")
  })

  it("never prints an unknown refusal's English text", async () => {
    reply(LOAD, 200, page())
    reply("POST /api/v1/sign/tok-1", 409, { error: "Something the page does not know" })
    await render()
    await click(q("sign-submit"))

    expect(container.textContent).toContain("errSign")
    expect(container.textContent).not.toContain("Something the page")
  })
})

describe("the words and labels of the signing form", () => {
  it("ties the name to its field and translates «clear» of the drawn signature", async () => {
    reply(LOAD, 200, page())
    await render()

    const name = container.querySelector("#sign-typed-name") as HTMLInputElement
    expect(container.querySelector('label[for="sign-typed-name"]')?.textContent).toBe("typeNameLabel")
    expect(name.value).toBe("Elçin Məmmədov")

    const drawnTab = Array.from(container.querySelectorAll("button")).find((b) => b.textContent === "tabDrawn")
    await click(drawnTab ?? null)
    expect(container.textContent).toContain("clearDrawing")
    expect(Array.from(container.querySelectorAll("button")).some((b) => b.textContent?.trim() === "Clear")).toBe(false)
  })
})
