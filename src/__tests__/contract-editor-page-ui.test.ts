// @vitest-environment jsdom

import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const push = vi.fn()
const who = vi.hoisted(() => ({ role: "manager" }))
vi.mock("next/navigation", () => ({
  useParams: () => ({ id: "ctr-1" }),
  useRouter: () => ({ push, replace: vi.fn(), refresh: vi.fn() }),
}))
vi.mock("next-auth/react", () => ({
  useSession: () => ({ data: { user: { id: "u-me", role: who.role, organizationId: "org-1" } }, status: "authenticated" }),
}))
// one translate for every render, as next-intl gives: the page loads the text again whenever it changes
const translate = vi.hoisted(() => (key: string, values?: Record<string, unknown>) => (values ? `${key}${JSON.stringify(values)}` : key))
vi.mock("next-intl", () => ({ useLocale: () => "ru", useTranslations: () => translate }))
const toastError = vi.fn()
vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: (m: string) => toastError(m), info: vi.fn() }) }))
vi.mock("@/components/help/help-button", () => ({ HelpButton: () => null }))

import ContractEditorPage from "@/app/(dashboard)/contracts/[id]/editor/page"

/**
 * The contract's text editor (audit 2026-12-05), on real React and the real TipTap in jsdom; the server is `fetch`.
 *
 *  - A text that could not be read is an error with «Повторить» and the way back — not an empty canvas to
 *    type into (what was typed there was never saved).
 *  - Someone who only reads contracts gets the text to read: one line says so, the canvas is locked,
 *    nothing is sent to be saved.
 *  - A save the server refused reads «Не сохранилось», never the server's English sentence.
 */
let container: HTMLDivElement
let root: Root
const sent: Array<{ url: string; method: string; body: Record<string, unknown> | null }> = []
let editorAnswer: { status: number; body: unknown }
let saveAnswer: { status: number; body: unknown }

const loaded = (over: Record<string, unknown> = {}) => ({
  status: 200,
  body: { success: true, data: { title: "Xidmət müqaviləsi", contractNumber: "XS/2026-0042", status: "draft", signed: false, maySignedEdit: false, bodyHtml: "<h1>Müqavilə</h1><p>Sifarişçi: {{client_name}}</p>", ...over } },
})
const json = (body: unknown, status = 200) => ({ ok: status < 400, status, json: async () => { if (body === null) throw new SyntaxError("not JSON"); return body } }) as Response

beforeEach(() => {
  ;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  // A browser has it, jsdom does not: TipTap's placeholder asks what is under a point of the viewport.
  if (!document.elementFromPoint) document.elementFromPoint = () => null
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
  sent.length = 0
  push.mockReset()
  toastError.mockReset()
  who.role = "manager"
  editorAnswer = loaded()
  saveAnswer = { status: 200, body: { success: true, data: {} } }
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? "GET"
      sent.push({ url, method, body: typeof init?.body === "string" ? (JSON.parse(init.body) as Record<string, unknown>) : null })
      if (method === "GET" && url === "/api/v1/contracts/ctr-1/editor") return json(editorAnswer.body, editorAnswer.status)
      if (method === "PUT" && url === "/api/v1/contracts/ctr-1/body") return json(saveAnswer.body, saveAnswer.status)
      return json({ success: false, error: "Not found" }, 404)
    }),
  )
})

afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
  document.body.innerHTML = ""
  vi.unstubAllGlobals()
})

const flush = () => act(async () => { for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0)) })
const wait = (ms: number) => act(async () => { await new Promise((r) => setTimeout(r, ms)) })
const q = (id: string) => document.body.querySelector(`[data-testid="${id}"]`) as HTMLElement | null
const canvas = () => document.body.querySelector(".ProseMirror") as HTMLElement | null
const click = async (el: Element | null | undefined) => {
  if (!el) throw new Error("nothing to click")
  await act(async () => (el as HTMLElement).click())
  await flush()
}
const button = (text: string) => [...document.body.querySelectorAll("button")].find((b) => b.textContent?.trim() === text) ?? null
const mount = async () => {
  await act(async () => root.render(createElement(ContractEditorPage)))
  await flush()
}
const saves = () => sent.filter((s) => s.method === "PUT")
/** Fills the one unfilled field from the side panel — the page's own way to change the text and save it. */
const fillClientName = async (value: string) => {
  const field = document.body.querySelector<HTMLInputElement>('input[placeholder=\'valueFor{"name":"client_name"}\']')!
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!
  await act(async () => { setter.call(field, value); field.dispatchEvent(new Event("input", { bubbles: true })) })
  await click(button("fillValues"))
}

describe("a text that could not be read", () => {
  it("is an error with «Повторить» and the way back — no canvas to type into — and opens once it can be read", async () => {
    editorAnswer = { status: 500, body: { success: false, error: "Internal server error" } }
    await mount()
    expect(q("contract-load-error")?.textContent).toContain("cardLoadError")
    expect(q("contract-load-back")?.getAttribute("href")).toBe("/contracts")
    expect(canvas()).toBeNull()
    expect(document.body.textContent).not.toContain("Internal server error")
    editorAnswer = loaded()
    await click(q("contract-load-retry"))
    expect(q("editor-load-problem")).toBeNull()
    expect(canvas()?.textContent).toContain("Müqavilə")
    expect(canvas()?.getAttribute("contenteditable")).toBe("true")
  })

  it("an answer that is not JSON at all is the same error, not an editable blank", async () => {
    editorAnswer = { status: 502, body: null }
    await mount()
    expect(q("contract-load-error")).not.toBeNull()
    expect(canvas()).toBeNull()
  })

  it("a contract that is not there, or not this person's, says which — «Повторить» would not help", async () => {
    editorAnswer = { status: 404, body: { error: "Not found" } }
    await mount()
    expect(q("contract-load-not_found")?.textContent).toContain("cardNotFound")
    expect(q("contract-load-retry")).toBeNull()
    await act(async () => root.unmount())
    root = createRoot(container)
    editorAnswer = { status: 403, body: { error: "Forbidden" } }
    await mount()
    expect(q("contract-load-forbidden")?.textContent).toContain("cardNoAccess")
  })
})

describe("someone who only reads contracts", () => {
  it("reads the text: one line says it is read-only, the canvas is locked, nothing is saved", async () => {
    who.role = "viewer"
    await mount()
    const banner = q("editor-readonly-banner")!
    expect(banner.dataset.lock).toBe("reader")
    expect(banner.textContent).toBe("readOnlyReader")
    expect(canvas()?.textContent).toContain("Sifarişçi")
    expect(canvas()?.getAttribute("contenteditable")).toBe("false")
    // the field for an unfilled value and its button are not theirs to use
    expect(button("fillValues")?.hasAttribute("disabled")).toBe(true)
    await wait(1400)
    expect(saves()).toHaveLength(0)
  })

  it("a reader is not offered to unlock a contract in approval — that would send it back to draft", async () => {
    who.role = "viewer"
    editorAnswer = loaded({ status: "approved" })
    await mount()
    expect(q("editor-readonly-banner")?.dataset.lock).toBe("reader")
    expect(q("editor-reapproval-unlock")).toBeNull()
  })
})

describe("someone who writes contracts", () => {
  it("has the canvas open, and a change is saved by itself", async () => {
    await mount()
    expect(q("editor-readonly-banner")).toBeNull()
    expect(canvas()?.getAttribute("contenteditable")).toBe("true")
    await fillClientName("«Nümunə» MMC")
    await wait(1400)
    expect(saves()).toHaveLength(1)
    expect(String(saves()[0].body?.bodyHtml)).toContain("«Nümunə» MMC")
  })

  it("a save the server refused reads «Не сохранилось» — not the server's sentence", async () => {
    saveAnswer = { status: 500, body: { error: "Internal server error" } }
    await mount()
    await fillClientName("ASC")
    await wait(1400)
    expect(saves()).toHaveLength(1)
    expect(toastError).toHaveBeenCalledWith("saveFailed")
    expect(toastError.mock.calls.flat().join(" ")).not.toContain("Internal server error")
  })

  it("a contract that went for signature meanwhile locks, in words", async () => {
    saveAnswer = { status: 409, body: { error: "Cannot edit the body while a signature is in progress.", code: "ENVELOPE_IN_FLIGHT" } }
    await mount()
    await fillClientName("ASC")
    await wait(1400)
    expect(toastError).toHaveBeenCalledWith("readOnlyEnvelope")
    expect(q("editor-readonly-banner")?.dataset.lock).toBe("envelope")
    expect(canvas()?.getAttribute("contenteditable")).toBe("false")
  })
})
