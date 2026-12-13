// @vitest-environment jsdom

/**
 * The screens of «İmzalar» on real React in jsdom: the server is `fetch`, pdf.js is a stand-in (its own
 * file is tested beside). What is checked is what reaches the server and what the person is told.
 */
import { act, createElement, type ReactElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { IntlProvider } from "use-intl"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import az from "../../messages/az.json"

const router = vi.hoisted(() => ({ push: vi.fn() }))
const session = vi.hoisted(() => ({ user: { id: "u-me", role: "sales", modules: { approvals: true } } as Record<string, unknown> }))
vi.mock("next/navigation", () => ({ useRouter: () => router, useSearchParams: () => new URLSearchParams(), useParams: () => ({ token: "tok-1" }), usePathname: () => "/signatures" }))
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: session, status: "authenticated" }) }))
vi.mock("next-intl", async () => await import("use-intl"))
vi.mock("@/components/help/help-button", () => ({ HelpButton: () => null }))
vi.mock("@/lib/client/pdf-view", () => ({ canvasDensity: () => 1, openPdf: vi.fn(async () => ({ numPages: 1, getPage: async () => ({ getViewport: () => ({ width: 595, height: 842 }), render: () => ({ promise: Promise.resolve(), cancel() {} }) }), destroy: async () => undefined })) }))

import SignPortalPage from "@/app/sign/[token]/page"
import { CardSignatures } from "@/components/signatures/card-signatures"
import { BatchPage } from "@/components/signatures/batch-page"
import { TemplateList } from "@/components/signatures/template-list"
import { SignDocumentPage } from "@/components/signatures/document-page"
import { SignatureList } from "@/components/signatures/signature-list"

let container: HTMLDivElement
let root: Root
let sent: Array<{ method: string; url: string; body: unknown }> = []
let server: (method: string, url: string, body: unknown) => { status?: number; body: unknown } | undefined

beforeEach(() => {
  ;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  container = document.body.appendChild(document.createElement("div"))
  root = createRoot(container)
  sent = []
  router.push.mockClear()
  session.user = { id: "u-me", role: "sales", modules: { approvals: true } }
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const body = typeof init?.body === "string" ? JSON.parse(init.body) : init?.body
    const method = init?.method ?? "GET"
    sent.push({ method, url, body })
    const answer = server(method, url, body) ?? (url.includes("/signatures/links") ? { body: { data: { me: "u-me", users: [{ id: "u-me", name: "Aysel Məmmədova", phone: "+994550000011", email: "a@n.az" }], contacts: [{ id: "c1", fullName: "Kənan Quliyev", phone: "0500000000", email: null }], companies: [], deals: [] } } } : { status: 404, body: {} })
    return { ok: (answer.status ?? 200) < 300, status: answer.status ?? 200, json: async () => answer.body } as Response
  }))
})
afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
})
const flush = (ms = 0) => act(async () => { for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, i === 0 ? ms : 0)) })
const show = async (element: ReactElement) => {
  await act(async () => root.render(createElement(IntlProvider, { locale: "az", messages: az as never, timeZone: "Asia/Baku", children: element })))
  await flush()
}
const q = (id: string) => container.querySelector(`[data-testid="${id}"]`) as HTMLElement | null
const click = async (el: Element | null, at?: { clientX: number; clientY: number }) => { await act(async () => void el!.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, ...at }))); await flush() }
const type = async (el: Element | null, value: string) => {
  const input = el as HTMLInputElement
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value)
    input.dispatchEvent(new Event("input", { bubbles: true }))
  })
  await flush()
}
const calls = (method: string) => sent.filter((c) => c.method === method)

const doc = (over: Record<string, unknown> = {}) => ({
  id: "d1", title: "Akt № 14", fileName: "akt.pdf", fileSize: 10, pages: [{ width: 595, height: 842 }], places: [], draft: { signers: [], copies: [], expiresInDays: 14, message: "", each: false },
  status: "draft", company: null, contact: null, deal: null, createdAt: "2026-12-13T08:00:00Z", updatedAt: "2026-12-13T08:00:00Z", sentBy: null, may: { manage: true, edit: true, sign: false }, envelope: null, history: [], ...over,
})

describe("preparing a document", () => {
  const pressPage = async () => {
    const page = q("pdf-page-1")!
    page.getBoundingClientRect = () => ({ left: 0, top: 0, width: 595, height: 842, right: 595, bottom: 842, x: 0, y: 0, toJSON() {} }) as DOMRect
    await click(page, { clientX: 300, clientY: 600 })
  }

  it("says at the person what is missing and sends nothing", async () => {
    server = (m, u) => (m === "GET" && u === "/api/v1/signatures/d1" ? { body: { data: doc() } } : undefined)
    await show(createElement(SignDocumentPage, { id: "d1" }))
    await click(q("signature-send"))
    expect(q("signature-refusal")?.textContent).toContain("Kimin imzalayacağını yazın")
    await type(container.querySelector("#signer-name-1"), "Tural")
    await click(q("signature-send"))
    const problems = [...q("signer-1")!.querySelectorAll('[data-testid="field-problem"]')].map((p) => p.textContent)
    expect(problems).toEqual(["WhatsApp nömrəsi və ya e-poçt yazın.", "Səhifədə imza yerini göstərin."])
    expect(calls("PATCH")).toHaveLength(0)
    expect(calls("POST")).toHaveLength(0)
  })

  it("a contact is taken from the list, the place is where the page was pressed, and what is sent is what is seen", async () => {
    let stored = doc()
    server = (m, u, body) => {
      if (m === "PATCH") { stored = doc({ ...(body as object) }); return { body: { success: true } } }
      if (u === "/api/v1/signatures/d1/send") { stored = doc({ status: "waiting", may: { manage: true, edit: false, sign: false } }); return { status: 201, body: { data: { signer: { fullName: "Kənan Quliyev" }, mine: false, signingPath: null, delivery: { whatsapp: "sent", email: null } } } } }
      if (u === "/api/v1/signatures/d1") return { body: { data: stored } }
    }
    await show(createElement(SignDocumentPage, { id: "d1" }))
    await click(q("signer-add"))
    await type(container.querySelector("#signer-name-1"), "Kən")
    await flush(300)
    await click([...q("signer-options")!.querySelectorAll("button")].find((b) => b.textContent!.includes("Kənan Quliyev"))!)
    await pressPage()
    await click(q("signature-send"))

    expect(calls("PATCH")).toHaveLength(1)
    const saved = calls("PATCH")[0].body as { draft: { signers: unknown[] }; places: Array<Record<string, number | string>> }
    expect(saved.draft.signers).toEqual([{ fullName: "Kənan Quliyev", phone: "0500000000", email: "", userId: null }])
    expect(saved.places).toHaveLength(1)
    expect(saved.places[0]).toMatchObject({ signer: 1, kind: "signature", page: 1 })
    expect((saved.places[0].x as number) + (saved.places[0].w as number) / 2).toBeCloseTo(300 / 595, 2)
    expect(calls("POST").map((c) => c.url)).toEqual(["/api/v1/signatures/d1/send"])
    // the page follows: the document is out
    expect(q("signature-recall")).toBeTruthy()
    expect(q("signature-send")).toBeNull()
  })

  it("a number the server cannot read is said at that person", async () => {
    const draft = { signers: [{ fullName: "A", phone: "+994550000011", email: "", userId: null }, { fullName: "B", phone: "+994500000000", email: "", userId: null }], copies: [], expiresInDays: 14, message: "", each: false }
    const places = [1, 2].map((signer) => ({ id: `p${signer}`, signer, kind: "signature", page: 1, x: 0.1 * signer, y: 0.5, w: 0.2, h: 0.05 }))
    server = (m, u) => {
      if (m === "PATCH") return { body: { success: true } }
      if (u.endsWith("/send")) return { status: 400, body: { code: "SIGNER_CONTACT", problem: "bad_phone", signer: 1 } }
      if (u === "/api/v1/signatures/d1") return { body: { data: doc({ draft, places }) } }
    }
    await show(createElement(SignDocumentPage, { id: "d1" }))
    await click(q("signature-send"))
    expect(q("signer-2")!.textContent).toContain("Nömrə düz deyil")
    expect(q("signer-1")!.querySelector('[data-testid="field-problem"]')).toBeNull()
  })

  it("the one who signs first goes straight to their own signing page", async () => {
    const assign = vi.fn()
    vi.stubGlobal("location", { ...window.location, assign, href: "http://localhost/signatures/d1", origin: "http://localhost", pathname: "/signatures/d1", search: "" })
    const draft = { signers: [{ fullName: "Aysel", phone: "+994550000011", email: "", userId: "u-me" }], copies: [], expiresInDays: 14, message: "", each: false }
    server = (m, u) => {
      if (m === "PATCH") return { body: { success: true } }
      if (u.endsWith("/send")) return { status: 201, body: { data: { signer: { fullName: "Aysel" }, mine: true, signingPath: "/sign/abc", delivery: null } } }
      if (u === "/api/v1/signatures/d1") return { body: { data: doc({ draft, places: [{ id: "p", signer: 1, kind: "signature", page: 1, x: 0.1, y: 0.1, w: 0.2, h: 0.05 }] }) } }
    }
    await show(createElement(SignDocumentPage, { id: "d1" }))
    await click(q("signature-send"))
    expect(assign).toHaveBeenCalledWith("/sign/abc?back=%2Fsignatures%2Fd1")
  })

  it("somebody who only signs gets no field to change and no way to take it back", async () => {
    server = (m, u) => (u === "/api/v1/signatures/d1" ? { body: { data: doc({ status: "waiting", may: { manage: false, edit: false, sign: true }, envelope: { id: "e", message: null, sentAt: null, completedAt: null, expiresAt: null, signers: [{ id: "s", fullName: "Aysel", role: "signer", order: 1, status: "sent", state: "turn", me: true, declineReason: null, email: null, signedAt: null }] } }) } } : undefined)
    await show(createElement(SignDocumentPage, { id: "d1" }))
    expect(q("signature-sign")).toBeTruthy()
    expect(q("signature-recall")).toBeNull()
    expect(container.querySelector('[data-testid^="signer-remind-"]')).toBeNull()
  })
})

describe("the list", () => {
  const data = (rows: unknown[], counts = { waiting: 1, signed: 0, closed: 0, draft: 0 }) => ({ body: { data: { rows, more: false, counts, tiles: { mine: { count: 0, first: null }, others: { count: 1, oldestDays: 5 }, signed: { count: 0, averageHours: null }, expiring: { count: 0, next: null } } } } })
  const row = { id: "d1", kind: "pdf", title: "Akt № 14", about: "Xəzər Ofis", href: "/signatures/d1", status: "waiting", signed: 1, total: 2, at: new Date().toISOString(), expiresAt: null, signers: [{ id: "s1", fullName: "Aysel", state: "signed", at: new Date().toISOString() }, { id: "s2", fullName: "Kənan", state: "viewed", at: null }], action: { kind: "remind", signerId: "s2", url: "/api/v1/signatures/d1/signers/s2" } }

  it("shows who has signed and reminds whoever has not in one press", async () => {
    server = (m, u) => (m === "POST" ? { body: { success: true } } : u.startsWith("/api/v1/signatures?") ? data([row]) : undefined)
    await show(createElement(SignatureList))
    expect(q("signature-row-d1")!.textContent).toMatch(/imzaladı, bu gün.*açıb, imzalamayıb.*1 \/ 2 imza/)
    await click(q("signature-action-d1"))
    expect(calls("POST").map((c) => c.url)).toEqual(["/api/v1/signatures/d1/signers/s2"])
  })

  it("a file that cannot be signed is explained and no page opens; a PDF opens its page", async () => {
    let code: string | null = "SIGNED"
    server = (m, u) => (m === "POST" ? (code ? { status: 400, body: { code } } : { status: 201, body: { data: { id: "new" } } }) : u.startsWith("/api/v1/signatures?") ? data([], { waiting: 0, signed: 0, closed: 0, draft: 0 }) : undefined)
    await show(createElement(SignatureList))
    expect(q("signatures-empty")).toBeTruthy()
    const choose = async () => {
      const input = q("signatures-file") as HTMLInputElement
      Object.defineProperty(input, "files", { configurable: true, value: [new File(["%PDF"], "a.pdf")] })
      await act(async () => void input.dispatchEvent(new Event("change", { bubbles: true })))
      await flush()
    }
    await choose()
    expect(q("upload-problem")!.textContent).toContain("rəqəmsal imza")
    expect(router.push).not.toHaveBeenCalled()
    code = null
    await choose()
    expect(router.push).toHaveBeenCalledWith("/signatures/new")
  })

  it("a reader gets no button to send; a card shows nothing to who has no «İmzalar»", async () => {
    session.user = { id: "u", role: "viewer", modules: { approvals: true } }
    server = (m, u) => (u.startsWith("/api/v1/signatures?") ? data([]) : undefined)
    await show(createElement(SignatureList))
    expect(q("signatures-upload")).toBeNull()
    session.user = { id: "u", role: "sales", modules: { crm: true } }
    sent = []
    await show(createElement(CardSignatures, { companyId: "c1" }))
    expect(container.textContent).toBe("")
    expect(sent).toEqual([])
  })
})

describe("signing a PDF by the link", () => {
  const page = (over: Record<string, unknown> = {}) => ({ body: { data: { signer: { fullName: "Kənan Quliyev", email: null, status: "viewed" }, envelope: { subject: "Akt № 14", message: null, status: "sent", expiresAt: null }, contract: { title: "Akt № 14", contractNumber: "", renderedBody: null }, canSignNow: true, code: { required: false, phoneMasked: null }, file: { title: "Akt № 14", organizationName: "Nümunə MMC", pages: [{ width: 595, height: 842 }], places: [{ id: "s", kind: "signature", page: 1, x: 0.1, y: 0.1, w: 0.2, h: 0.05 }, { id: "t", kind: "text", page: 1, x: 0.1, y: 0.2, w: 0.2, h: 0.02, label: "Vəzifəsi" }] }, ...over } } })

  it("an empty field is shown in the document and nothing is signed; filled, it goes with the signature", async () => {
    server = (m) => (m === "POST" ? { body: { data: { copyToken: "c", envelopeCompleted: true, finalCopy: {} } } } : page())
    await show(createElement(SignPortalPage))
    expect(container.textContent).toContain("Nümunə MMC")
    await click(q("sign-submit"))
    expect(calls("POST")).toHaveLength(0)
    const field = container.querySelector("#sign-place-t") as HTMLInputElement
    expect(field.getAttribute("aria-invalid")).toBe("true")
    expect(field.placeholder).toBe("Vəzifəsi")
    await type(field, "Direktor")
    await click(q("sign-submit"))
    expect(calls("POST")[0].body).toMatchObject({ method: "typed", placeValues: { t: "Direktor" } })
    expect(q("sign-download-copy")).toBeTruthy()
  })

  it("a file the server cannot read is said in words: the signature was not taken", async () => {
    server = (m) => (m === "POST" ? { status: 503, body: { code: "FILE_UNAVAILABLE", error: "English" } } : page())
    await show(createElement(SignPortalPage))
    await type(container.querySelector("#sign-place-t"), "Direktor")
    await click(q("sign-submit"))
    expect(container.textContent).toContain("imza qəbul edilmədi")
    expect(container.textContent).not.toContain("English")
  })
})

describe("a copy for everyone, and templates", () => {
  const any = (id: string) => document.querySelector(`[data-testid="${id}"]`) as HTMLElement | null
  const signature = { id: "p", signer: 1, kind: "signature", page: 1, x: 0.1, y: 0.1, w: 0.2, h: 0.05 }

  it("colleagues are ticked, the places stay one, and the sending opens its own page", async () => {
    server = (m, u) => {
      if (u.endsWith("everyone=1")) return { body: { data: { me: "u-me", users: [{ id: "u1", name: "Aysel", phone: "+994550000011", email: "a@n.az" }, { id: "u2", name: "Tural", phone: "", email: "t@n.az" }], contacts: null, companies: null, deals: null } } }
      if (m === "PATCH") return { body: { success: true } }
      if (u.endsWith("/send")) return { status: 201, body: { data: { batchId: "d1", total: 2, reached: 2 } } }
      if (u === "/api/v1/signatures/d1") return { body: { data: doc({ places: [signature, { ...signature, id: "p2", signer: 2 }], draft: { signers: [{ fullName: "X", phone: "", email: "", userId: null }, { fullName: "Y", phone: "", email: "", userId: null }], copies: [], expiresInDays: 14, message: "", each: false } }) } }
    }
    await show(createElement(SignDocumentPage, { id: "d1" }))
    await click(q("mode-each"))
    for (const label of ["removeSigner", "removeSigner"]) await click(container.querySelector(`[aria-label="${(az as never as { signatures: Record<string, string> }).signatures[label]}"]`))
    await click(q("each-choose"))
    await click(any("each-everyone"))
    await click(any("each-chosen"))
    expect(q("each-count")?.textContent).toBe("2 nəfər")
    await click(q("signature-send"))
    const saved = calls("PATCH")[0].body as { draft: { each: boolean; signers: Array<{ userId: string }> }; places: Array<{ id: string }> }
    expect(saved.draft).toMatchObject({ each: true, signers: [{ userId: "u1" }, { userId: "u2" }] })
    expect(saved.places.map((one) => one.id)).toEqual(["p"])
    expect(router.push).toHaveBeenCalledWith("/signatures/batch/d1")
  })

  it("a taken template name is said in the dialog and replaced only when pressed", async () => {
    server = (m, u, body) => {
      if (m === "PATCH") return { body: { success: true } }
      if (m === "POST") return (body as { replace?: boolean }).replace ? { body: { data: { id: "t" } } } : { status: 409, body: { code: "NAME_TAKEN", mayReplace: true } }
      if (u === "/api/v1/signatures/d1") return { body: { data: doc({ places: [signature], draft: { signers: [{ fullName: "Aysel", phone: "+994550000011", email: "", userId: "u-me" }], copies: [], expiresInDays: 14, message: "", each: false } }) } }
    }
    await show(createElement(SignDocumentPage, { id: "d1" }))
    await click(q("template-save"))
    await act(async () => void document.querySelector("#template-name")!.closest("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })))
    await flush()
    expect(any("template-problem")?.textContent).toContain("Bu adda şablon var")
    await click(any("template-replace"))
    expect(calls("POST").map((c) => c.body)).toEqual([{ documentId: "d1", title: "Akt № 14" }, { documentId: "d1", title: "Akt № 14", replace: true }])
    expect(any("template-problem")).toBeNull()
  })

  it("a template opens a new document; a sending reminds everybody in one press", async () => {
    server = (m, u) => {
      if (u.endsWith("/use")) return { status: 201, body: { data: { id: "d9" } } }
      if (u.endsWith("/templates")) return { body: { data: { templates: [{ id: "t1", title: "Akt", pages: 2, places: 3, each: false, signers: ["Aysel", ""], mayDelete: false }] } } }
      if (u.endsWith("/remind")) return { body: { data: { reminded: 2, recently: 0 } } }
      if (u.endsWith("/batch/b1")) return { body: { data: { id: "b1", title: "Təlimat", status: "waiting", signed: 1, total: 3, sentAt: null, expiresAt: null, people: [["a", "signed", "signed"], ["b", "waiting", "sent"], ["c", "waiting", "viewed"]].map(([id, status, state]) => ({ documentId: id, status, state, fullName: id, at: null })) } } }
    }
    await show(createElement(TemplateList))
    expect(q("template-t1")?.textContent).toContain("Aysel, Qarşı tərəf")
    await click(q("template-use-t1"))
    expect(router.push).toHaveBeenCalledWith("/signatures/d9")
    await act(async () => root.unmount())
    root = createRoot(container)
    await show(createElement(BatchPage, { id: "b1" }))
    expect(container.textContent).toContain("3 nəfərdən 1 nəfər imzalayıb")
    await click(q("batch-waiting"))
    expect(container.querySelectorAll('[data-testid^="batch-person-"]')).toHaveLength(2)
    await click(q("batch-remind"))
    expect(calls("POST").at(-1)?.url).toBe("/api/v1/signatures/batch/b1/remind")
  })
})
