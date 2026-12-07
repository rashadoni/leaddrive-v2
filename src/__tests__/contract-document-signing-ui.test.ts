// @vitest-environment jsdom

import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }) }))
vi.mock("next-intl", () => ({
  useLocale: () => "az",
  useTranslations: () => {
    const translate = (key: string, values?: Record<string, unknown>) => (values ? `${key}${JSON.stringify(values)}` : key)
    translate.has = () => true
    return translate
  },
}))

// The confirmation is the shared dialog; here it is a button that confirms when open.
vi.mock("@/components/delete-confirm-dialog", async () => {
  const React = await import("react")
  return {
    ConfirmDialog: ({ open, onConfirm, confirmLabel }: { open: boolean; onConfirm: () => Promise<void>; confirmLabel?: string }) =>
      open ? React.createElement("button", { "data-testid": "confirm-dialog", onClick: () => void onConfirm() }, confirmLabel) : null,
  }
})

import { ContractDocumentSigning } from "@/components/contracts/contract-document-signing"
import { readHint } from "./helpers/hint"

/**
 * The «İmza» block on a protocol's or act's page: who signs (the people who
 * signed the contract come first), the links after sending, who signed while
 * it is out, the recall, and the signature sheet once it is signed. React in
 * jsdom; the server is `fetch`.
 */
let container: HTMLDivElement
let root: Root
const sent: Array<{ url: string; method: string; body: Record<string, unknown> | null }> = []
let responses: Record<string, unknown> = {}

beforeEach(() => {
  ;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
  sent.length = 0
  responses = {}
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? "GET"
      sent.push({ url, method, body: init?.body ? JSON.parse(String(init.body)) : null })
      const reply = responses[`${method} ${url.split("?")[0]}`]
      return reply === undefined ? ({ ok: false, status: 404, json: async () => ({}) } as Response) : ({ ok: true, status: 200, json: async () => reply } as Response)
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
const BASE = "/api/v1/contracts/ctr-1/documents/pp-1"

async function render(status: "draft" | "in_signing" | "signed", over: { unsaved?: boolean; hasLines?: boolean } = {}) {
  const onChanged = vi.fn()
  await act(async () =>
    root.render(createElement(ContractDocumentSigning, { contractId: "ctr-1", docId: "pp-1", status, hasLines: over.hasLines ?? true, unsaved: over.unsaved ?? false, onChanged })),
  )
  await flush()
  return onChanged
}

describe("sending a document for signing", () => {
  it("offers the contract's signers with their numbers, sends the saved document, and shows who was sent what", async () => {
    responses[`GET ${BASE}/esign`] = { success: true, data: { envelopes: [] } }
    responses["GET /api/v1/contracts/ctr-1/esign"] = {
      success: true,
      data: [{ id: "env-c", status: "completed", signers: [{ id: "a", fullName: "Rəşad", email: "r@x.az", phone: "+994505550147", role: "signer" }, { id: "b", fullName: "Mühasib", email: "acc@x.az", role: "cc" }, { id: "c", fullName: "Fərid", email: "f@kaspi.az", role: "signer" }] }],
    }
    responses[`POST ${BASE}/esign`] = {
      success: true,
      data: {
        signingLinks: [{ signerId: "s1", fullName: "Rəşad", email: "r@x.az", phone: "+994505550147", signingLink: "https://app/sign/t1" }],
        signers: [
          {
            id: "s1", fullName: "Rəşad", email: "r@x.az", phone: "+994505550147", order: 1, role: "signer", status: "sent", signedAt: null,
            codeRequired: true, whatsapp: { status: "sent", at: "2026-12-01T10:01:00Z", error: null }, emailSentAt: "2026-12-01T10:01:00Z",
          },
        ],
      },
    }
    const onChanged = await render("draft")
    await click(q("document-send-open"))
    expect((container.querySelector("#signer-name-0") as HTMLInputElement).value).toBe("Rəşad")
    // the number the contract was signed with comes along, written the way a person reads it
    expect((container.querySelector("#signer-phone-0") as HTMLInputElement).value).toBe("+994 50 555 01 47")
    expect((container.querySelector("#signer-email-1") as HTMLInputElement).value).toBe("f@kaspi.az")
    expect(container.querySelector("#signer-name-2")).toBeNull() // a copy recipient of the contract does not sign the protocol
    await click(q("document-send"))
    expect(sent.find((s) => s.method === "POST")?.body).toEqual({
      signers: [
        { fullName: "Rəşad", phone: "+994 50 555 01 47", email: "r@x.az" },
        { fullName: "Fərid", phone: null, email: "f@kaspi.az" },
      ],
      lang: "az",
    })
    // not a list of long links: who was sent what, and the link only behind «copy»
    const sentBlock = q("document-signing-links")!
    expect(sentBlock.textContent).toContain("Rəşad")
    expect(sentBlock.textContent).toContain("+994 50 555 01 47 · r@x.az")
    expect(sentBlock.textContent).toContain("esignWaSent")
    expect(sentBlock.textContent).toContain("esignEmailSent")
    expect(sentBlock.textContent).not.toContain("https://app/sign/t1")
    expect(onChanged).toHaveBeenCalled()
  })

  it("does not send a signer who has neither a number nor an address, and shows the server's word on a number it cannot read", async () => {
    responses[`GET ${BASE}/esign`] = { success: true, data: { envelopes: [] } }
    responses["GET /api/v1/contracts/ctr-1/esign"] = { success: true, data: [] }
    const onChanged = await render("draft")
    await click(q("document-send-open"))
    const type = async (selector: string, value: string) => {
      const input = container.querySelector(selector) as HTMLInputElement
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value)
        input.dispatchEvent(new Event("input", { bubbles: true }))
      })
    }
    await type("#signer-name-0", "Elçin")
    expect((q("document-send") as HTMLButtonElement).disabled).toBe(true) // a name alone reaches nobody
    await type("#signer-phone-0", "05O 555")
    expect((q("document-send") as HTMLButtonElement).disabled).toBe(false) // the format is the server's to judge
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init?: RequestInit) =>
        init?.method === "POST"
          ? ({ ok: false, status: 400, json: async () => ({ code: "SIGNER_CONTACT", problem: "bad_phone", index: 0 }) } as Response)
          : ({ ok: true, status: 200, json: async () => ({ success: true, data: { envelopes: [] } }) } as Response),
      ),
    )
    await click(q("document-send"))
    expect(q("document-signing-error")?.textContent).toBe("esignSignerBadPhone")
    expect(q("document-signing-links")).toBeNull()
    expect(onChanged).not.toHaveBeenCalled()
  })

  // Audit 2026-12-05: the contract itself can stand in the way, and the network can give no answer at all.
  const sendWith = async (post: () => Promise<Response>) => {
    responses[`GET ${BASE}/esign`] = { success: true, data: { envelopes: [] } }
    responses["GET /api/v1/contracts/ctr-1/esign"] = { success: true, data: [{ id: "env-c", status: "completed", signers: [{ id: "a", fullName: "Rəşad", email: "r@x.az", role: "signer" }] }] }
    const onChanged = await render("draft")
    await click(q("document-send-open"))
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init?: RequestInit) =>
        init?.method === "POST" ? post() : ({ ok: true, status: 200, json: async () => ({ success: true, data: { envelopes: [] } }) } as Response),
      ),
    )
    await click(q("document-send"))
    return onChanged
  }

  it("a contract that is not signed yet, or is closed, is said in words — not «try again»", async () => {
    await sendWith(async () => ({ ok: false, status: 409, json: async () => ({ code: "CONTRACT_NOT_SIGNED", error: "Contract has not taken effect" }) }) as Response)
    expect(q("document-signing-error")?.textContent).toBe("errContractNotSigned")
  })

  it("a closed contract's document is not sent, and the block says why", async () => {
    await sendWith(async () => ({ ok: false, status: 409, json: async () => ({ code: "CONTRACT_CLOSED", error: "Contract is closed" }) }) as Response)
    expect(q("document-signing-error")?.textContent).toBe("errContractClosed")
  })

  it("no answer from the server: it says so and keeps the signers as typed", async () => {
    const onChanged = await sendWith(async () => { throw new TypeError("Failed to fetch") })
    expect(q("document-signing-error")?.textContent).toBe("errSend")
    expect((container.querySelector("#signer-name-0") as HTMLInputElement).value).toBe("Rəşad")
    expect((q("document-send") as HTMLButtonElement).disabled).toBe(false)
    expect(onChanged).not.toHaveBeenCalled()
  })

  it("asks to save first while there are unsaved edits", async () => {
    responses[`GET ${BASE}/esign`] = { success: true, data: { envelopes: [] } }
    await render("draft", { unsaved: true })
    const open = q("document-send-open")! as HTMLButtonElement
    expect(open.disabled).toBe(true)
    expect(await readHint(open.closest("span") ?? open)).toBe("saveFirst")
  })
})

describe("while it is out for signing, and once it is signed", () => {
  const envelope = (status: string, signerStatus: string) => ({
    id: "env-d", status, sentAt: "2026-11-25T10:00:00Z", completedAt: status === "completed" ? "2026-11-26T10:00:00Z" : null, boundContentHash: "ab".repeat(32),
    signers: [{ id: "s1", fullName: "Fərid", email: "f@kaspi.az", order: 1, role: "signer", status: signerStatus, signedAt: signerStatus === "signed" ? "2026-11-26T10:00:00Z" : null, signatureMethod: "typed", signedIpAddress: "5.191.10.4" }],
  })

  it("shows how each signer was reached, reminds one who has not signed, and says when it may be done again", async () => {
    const waiting = {
      ...envelope("in_progress", "viewed"),
      signers: [
        {
          id: "s1", fullName: "Fərid", email: null, phone: "+994505550147", order: 1, role: "signer", status: "viewed", signedAt: null,
          viewedAt: "2026-12-01T10:05:00Z", codeRequired: true, whatsapp: { status: "delivered", at: "2026-12-01T10:01:00Z", error: null },
        },
      ],
    }
    responses[`GET ${BASE}/esign`] = { success: true, data: { envelopes: [waiting] } }
    responses["POST /api/v1/contracts/ctr-1/esign/env-d/signers/s1"] = { success: true, data: { signer: null, delivery: { whatsapp: "sent" } } }
    await render("in_signing")
    const line = q("signer-line-s1")!
    expect(line.textContent).toContain("+994 50 555 01 47")
    expect(line.textContent).toContain("esignWaDelivered")
    expect(line.textContent).toContain("esignWillAskCode")
    await click(q("signer-remind-s1"))
    expect(sent.find((s) => s.method === "POST")?.url).toBe("/api/v1/contracts/ctr-1/esign/env-d/signers/s1")
    expect(q("signer-line-s1")?.textContent).toContain("esignRemindedNow")
  })

  it("a corrected number is saved and the link goes to it; a signer left with nothing is not saved", async () => {
    const waiting = {
      ...envelope("in_progress", "sent"),
      signers: [
        {
          id: "s1", fullName: "Fərid", email: null, phone: "+994505550147", order: 1, role: "signer", status: "sent", signedAt: null,
          codeRequired: true, whatsapp: { status: "failed", at: "2026-12-01T10:01:00Z", error: "meta_131026" },
        },
      ],
    }
    responses[`GET ${BASE}/esign`] = { success: true, data: { envelopes: [waiting] } }
    responses["PATCH /api/v1/contracts/ctr-1/esign/env-d/signers/s1"] = { success: true, data: { signer: null, delivery: { whatsapp: "sent" } } }
    await render("in_signing")
    expect(q("signer-line-s1")?.textContent).toContain("esignWaFailed") // the number WhatsApp refused is said so
    await click(q("signer-fix-s1"))
    const field = (id: string) => document.querySelector(`#${id}`) as HTMLInputElement
    const type = async (id: string, value: string) => {
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field(id), value)
        field(id).dispatchEvent(new Event("input", { bubbles: true }))
      })
    }
    expect(field("fix-signer-phone").value).toBe("+994 50 555 01 47")
    const save = () => document.querySelector('[data-testid="signer-fix-save"]')
    await type("fix-signer-phone", "")
    await click(save())
    expect(sent.some((s) => s.method === "PATCH")).toBe(false) // neither a number nor an address: nothing is sent
    expect(document.body.textContent).toContain("esignSignerContactRequired")
    await type("fix-signer-phone", "055 555 02 19")
    await click(save())
    expect(sent.find((s) => s.method === "PATCH")).toMatchObject({
      url: "/api/v1/contracts/ctr-1/esign/env-d/signers/s1",
      body: { phone: "055 555 02 19", email: null },
    })
    expect(q("signer-line-s1")?.textContent).toContain("esignFixed")
  })

  it("does not offer a second reminder until the gap has passed", async () => {
    const reminded = {
      ...envelope("in_progress", "sent"),
      signers: [
        {
          id: "s1", fullName: "Fərid", email: "f@kaspi.az", phone: null, order: 1, role: "signer", status: "sent", signedAt: null,
          emailSentAt: "2026-12-01T10:01:00Z", nextReminderAt: new Date(Date.now() + 60 * 60_000).toISOString(),
        },
      ],
    }
    responses[`GET ${BASE}/esign`] = { success: true, data: { envelopes: [reminded] } }
    await render("in_signing")
    expect((q("signer-remind-s1") as HTMLButtonElement).disabled).toBe(true)
    expect(q("signer-line-s1")?.textContent).not.toContain("esignWillAskCode") // no number — no code
  })

  it("shows who has not signed yet and recalls the document", async () => {
    responses[`GET ${BASE}/esign`] = { success: true, data: { envelopes: [envelope("in_progress", "viewed")] } }
    responses[`DELETE ${BASE}/esign`] = { success: true }
    const onChanged = await render("in_signing")
    expect(q("document-in-signing")?.textContent).toContain("signer_viewed")
    await click(q("document-recall"))
    expect(sent.some((s) => s.method === "DELETE")).toBe(false) // nothing happens before the confirmation
    await click(q("confirm-dialog"))
    expect(sent.find((s) => s.method === "DELETE")?.url).toBe(`${BASE}/esign`)
    expect(onChanged).toHaveBeenCalled()
  })

  it("shows the signature sheet with the signed PDF", async () => {
    responses[`GET ${BASE}/esign`] = { success: true, data: { envelopes: [envelope("completed", "signed")] } }
    await render("signed")
    const sheet = q("esign-signature-sheet")!
    expect(sheet.textContent).toContain("Fərid")
    expect(sheet.textContent).toContain("esignFingerprintPlain")
    const open = vi.fn()
    vi.stubGlobal("open", open)
    await click([...sheet.querySelectorAll("button")].find((b) => b.textContent?.includes("esignSignedPdf"))!)
    expect(open.mock.calls[0][0]).toMatch(/^\/api\/v1\/contracts\/ctr-1\/documents\/pp-1\/pdf\?lang=az&signed=1&download=1&tz=/)
  })
})
