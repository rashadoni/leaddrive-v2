// @vitest-environment jsdom

import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

let role = "admin"
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: { user: { role } }, status: "authenticated" }) }))
vi.mock("next-intl", () => ({
  useLocale: () => "az",
  useTranslations: () => {
    const translate = (key: string) => key
    translate.has = () => true
    return translate
  },
}))
const toastError = vi.fn()
const toastSuccess = vi.fn()
vi.mock("sonner", () => ({ toast: { error: (m: string) => toastError(m), success: (m: string) => toastSuccess(m) } }))

import { OurRequisitesForm, REQUISITE_MARK_FIELDS, REQUISITE_TEXT_FIELDS, requisiteGaps, requisitesBody, type Requisites } from "@/components/contracts/our-requisites-form"

/**
 * «Bizim rekvizitlər» (owner 2026-12-03, mock «Bizim rekvizitlər», «Давай»): our side of a contract on a page of the
 * contracts module, so an organization with Contracts and no Finance can fill it. One setting, not two: the page
 * reads and writes GET/PUT /api/v1/settings/invoice, the same keys «Hesab-faktura ayarları» keeps. On real React in
 * jsdom with the server stood in by `fetch`; keys stand in for the translated words.
 */
let container: HTMLDivElement
let root: Root
const sent: Array<{ url: string; method: string; body: Record<string, unknown> | null }> = []
let putAnswer: { status: number; data: Record<string, unknown> } = { status: 200, data: {} }

const stored = {
  companyName: "«Nümunə» MMC",
  companyVoen: "",
  companyAddress: "Bakı, Nizami küç. 10",
  companyPhone: "+994 12 555 00 00",
  companyEmail: "",
  bankName: "Kapital Bank ASC",
  bankCode: "",
  bankSwift: "",
  bankAccount: "",
  bankCorrAccount: "",
  bankVoen: "",
  signerName: "Rəşad Rəhimov",
  signerTitle: "Direktor",
  companyStampUrl: "",
  signerSignatureUrl: "/api/v1/settings/invoice/marks/signature",
  // the Finance page's own keys come along on GET and must not go back from here
  numberPrefix: "INV-",
  defaultTaxRate: 0.18,
  emailTemplates: { az: { greeting: "Salam" } },
}

beforeEach(() => {
  ;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
  sent.length = 0
  role = "admin"
  putAnswer = { status: 200, data: {} }
  toastError.mockReset()
  toastSuccess.mockReset()
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null
      sent.push({ url, method: init?.method ?? "GET", body })
      const json = (data: unknown, status = 200) => ({ ok: status < 400, status, json: async () => data }) as Response
      if (url === "/api/v1/settings/invoice" && !init) return json({ success: true, data: stored })
      if (url === "/api/v1/settings/invoice" && init?.method === "PUT") {
        return putAnswer.status < 400 ? json({ success: true, data: { ...stored, ...body, ...putAnswer.data } }) : json(putAnswer.data, putAnswer.status)
      }
      return json({ error: "unexpected " + url }, 500)
    }),
  )
})

afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
})

const flush = () => act(async () => { for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0)) })
const q = (testId: string) => container.querySelector(`[data-testid="${testId}"]`)
async function type(id: string, value: string) {
  const input = container.querySelector<HTMLInputElement>(`#${id}`)!
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!
  await act(async () => {
    setter.call(input, value)
    input.dispatchEvent(new Event("input", { bubbles: true }))
  })
}
const click = async (el: Element) => { await act(async () => (el as HTMLElement).click()); await flush() }
const gapsShown = () => [...container.querySelectorAll('[data-testid^="requisites-gap-"]')].map((el) => el.getAttribute("data-testid")!.replace("requisites-gap-", ""))

async function render(mode: "page" | "sheet", onSaved?: () => void) {
  await act(async () => root.render(createElement(OurRequisitesForm, { mode, onSaved })))
  await flush()
}

const full = (): Requisites => ({
  ...(Object.fromEntries([...REQUISITE_TEXT_FIELDS, ...REQUISITE_MARK_FIELDS].map((k) => [k, "x"])) as Requisites),
})

describe("what is still empty", () => {
  it("nothing, when everything a contract or a letter prints is there", () => {
    expect(requisiteGaps(full())).toEqual([])
  })

  it("spaces are empty, and a bank needs both its name and the account", () => {
    expect(requisiteGaps({ ...full(), companyVoen: "  ", bankAccount: "" })).toEqual(["companyVoen", "bank"])
    expect(requisiteGaps({ ...full(), bankName: "" })).toEqual(["bank"])
  })

  it("the signature is not a gap — a paper letter is signed by hand; the stamp is", () => {
    expect(requisiteGaps({ ...full(), signerSignatureUrl: "" })).toEqual([])
    expect(requisiteGaps({ ...full(), companyStampUrl: "" })).toEqual(["stamp"])
  })
})

describe("what the server is sent", () => {
  it("the page sends every text field and both pictures; the sheet only the fields it names", () => {
    const values = full()
    expect(Object.keys(requisitesBody(values, true)).sort()).toEqual([...REQUISITE_TEXT_FIELDS, ...REQUISITE_MARK_FIELDS].sort())
    expect(requisitesBody(values, false, ["companyVoen", "bankName"])).toEqual({ companyVoen: "x", bankName: "x" })
  })
})

describe("«Bizim rekvizitlər» page", () => {
  it("reads the invoice settings, names what is empty, and saves our side without the Finance page's keys", async () => {
    await render("page")
    expect(sent[0]).toMatchObject({ url: "/api/v1/settings/invoice", method: "GET" })
    expect(container.querySelector<HTMLInputElement>("#req-companyName")!.value).toBe("«Nümunə» MMC")
    expect(gapsShown()).toEqual(["companyVoen", "bank", "stamp"])
    // the empty VÖEN is drawn amber; a filled field is not
    expect(container.querySelector("#req-companyVoen")!.className).toContain("border-amber")
    expect(container.querySelector("#req-companyName")!.className).not.toContain("border-amber")

    await type("req-companyVoen", "1402578361")
    await type("req-bankAccount", "AZ21AIIB38060019441106513201")
    expect(gapsShown()).toEqual(["stamp"])
    await click(q("requisites-save")!)

    const put = sent.find((x) => x.method === "PUT")!
    expect(put.body).toMatchObject({ companyVoen: "1402578361", bankAccount: "AZ21AIIB38060019441106513201", companyPhone: "+994 12 555 00 00" })
    // a stored picture goes back as its own address — the server keeps it; an empty one stays empty
    expect(put.body!.signerSignatureUrl).toBe("/api/v1/settings/invoice/marks/signature")
    expect(put.body!.companyStampUrl).toBe("")
    for (const key of ["numberPrefix", "defaultTaxRate", "emailTemplates"]) expect(put.body).not.toHaveProperty(key)
    expect(toastSuccess).toHaveBeenCalledWith("savedSuccessfully")
  })

  it("a refusal for the role is said in words, not as «failed»", async () => {
    putAnswer = { status: 403, data: { error: "Forbidden" } }
    await render("page")
    await click(q("requisites-save")!)
    expect(toastError).toHaveBeenCalledWith("adminOnly")
  })

  it("a picture the server refuses is named", async () => {
    putAnswer = { status: 400, data: { error: "bad", code: "MARK_INVALID" } }
    await render("page")
    await click(q("requisites-save")!)
    expect(toastError).toHaveBeenCalledWith("markInvalid")
  })

  it("someone who may not change them sees them, with no save and a line saying who can", async () => {
    role = "manager"
    await render("page")
    expect(q("requisites-save")).toBeNull()
    expect(q("requisites-admin-only")?.textContent).toBe("adminOnly")
    expect(container.querySelector<HTMLInputElement>("#req-companyName")!.disabled).toBe(true)
  })

  it("says where these details are used", async () => {
    await render("page")
    for (const key of ["whereWizard", "whereLetter", "whereDocs"]) expect(container.textContent).toContain(key)
  })
})

describe("the wizard's short form", () => {
  it("sends the six fields it shows, no pictures, and tells the wizard it saved", async () => {
    const onSaved = vi.fn()
    await render("sheet", onSaved)
    expect(container.querySelector("#req-companyPhone")).toBeNull()
    expect(q("requisites-sheet-page-link")?.getAttribute("href")).toBe("/contracts/requisites")
    await type("req-companyVoen", "1402578361")
    await click(q("requisites-save")!)
    const put = sent.find((x) => x.method === "PUT")!
    expect(Object.keys(put.body!).sort()).toEqual(["bankAccount", "bankName", "companyAddress", "companyName", "companyVoen", "signerName"])
    expect(onSaved).toHaveBeenCalledTimes(1)
  })
})
