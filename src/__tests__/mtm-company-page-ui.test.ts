// @vitest-environment jsdom
// Personnel → «Şirkət məlumatları» (owner, 2026-12-25; mock docs/mockups/staffdrive-inside — «Давай, строй»): a company
// with Personnel alone writes its name, VÖEN, director, signature and stamp here, and they are the same details invoices
// and contracts use. The server is a stand-in that merges what is sent, as PUT /api/v1/settings/invoice does.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"

vi.mock("next-intl", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next-intl")>()
  const messages = (await import("../../messages/az.json")).default
  return { ...actual, useLocale: () => "az", useTranslations: (namespace: string) => actual.createTranslator({ locale: "az", messages: messages as never, namespace: namespace as never }) }
})
const router = vi.hoisted(() => ({ push: vi.fn() }))
vi.mock("next/navigation", () => ({ useRouter: () => router }))
import { MtmAttendanceCompanyPage } from "@/components/mtm/attendance-company-page"

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })
let kept: Record<string, unknown>, saves: Record<string, unknown>[], asked: unknown[], register: () => Response, saveAnswer: (() => Response) | null
let container: HTMLDivElement, root: Root
beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  kept = { companyName: "", companyVoen: "", companyAddress: "", signerName: "", signerTitle: "Direktor", companyStampUrl: "", signerSignatureUrl: "", bankName: "Nümunə Bank", defaultTaxRate: 0.18 }
  saves = []; asked = []; saveAnswer = null
  register = () => json({ data: { voen: "1234567891", name: "«Nümunə Mebel» MMC", address: "Bakı şəhəri, Nümunə küçəsi 12", director: "Kamran Nümunəvi", active: true, vatPayer: true } })
  vi.stubGlobal("fetch", vi.fn(async (input: string, init?: RequestInit) => {
    const url = String(input), body = init?.body ? JSON.parse(String(init.body)) : null
    if (url.endsWith("/setup-helper/taxpayer")) { asked.push(body); return register() }
    if (url === "/api/v1/settings/invoice" && init?.method === "PUT") { saves.push(body); if (saveAnswer) return saveAnswer(); kept = { ...kept, ...body }; return json({ success: true, data: kept }) }
    if (url === "/api/v1/settings/invoice") return json({ success: true, data: kept })
    throw new Error(`unexpected ${url}`)
  }))
  container = document.createElement("div"); document.body.appendChild(container); root = createRoot(container)
})
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.unstubAllGlobals() })

const settle = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 15)) })
const show = async (canEdit = true) => { await act(async () => root.render(createElement(MtmAttendanceCompanyPage, { canEdit }))); await settle() }
const by = (id: string) => container.querySelector<HTMLElement>(`[data-testid="${id}"]`)
const input = (key: string) => container.querySelector<HTMLInputElement>(`#company-${key}`)!
const click = async (id: string) => { await act(async () => by(id)!.click()); await settle() }
const type = (key: string, value: string) => act(async () => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input(key), value)
  input(key).dispatchEvent(new Event("input", { bubbles: true }))
})

describe("Personnel → company details", () => {
  it("fills itself from the tax register by the VÖEN and saves only what changed", async () => {
    await show()
    expect(by("company-missing")!.textContent).toContain("VÖEN, Şirkətin adı, Hüquqi ünvan, Direktor")
    expect((by("company-save") as HTMLButtonElement).disabled).toBe(true)
    await type("companyVoen", "123 456 7891"); await click("company-find")
    expect(asked).toEqual([{ voen: "1234567891" }])
    expect(["companyVoen", "companyName", "companyAddress", "signerName", "signerTitle"].map(key => input(key).value)).toEqual(["1234567891", "«Nümunə Mebel» MMC", "Bakı şəhəri, Nümunə küçəsi 12", "Kamran Nümunəvi", "Direktor"])
    // Nothing is written until the person says so.
    expect(saves).toEqual([])
    await click("company-save")
    expect(saves).toEqual([{ companyVoen: "1234567891", companyName: "«Nümunə Mebel» MMC", companyAddress: "Bakı şəhəri, Nümunə küçəsi 12", signerName: "Kamran Nümunəvi" }])
    expect(by("company-saved")).not.toBeNull(); expect(by("company-missing")).toBeNull()
    expect(kept.bankName).toBe("Nümunə Bank")
    expect(container.textContent).not.toMatch(/personnelCompany\.|\{[a-z]+\}|undefined/)
  })

  it("keeps the signer the company named: the register's director does not replace them", async () => {
    kept.signerName = "Leyla Nümunəli"
    await show(); await type("companyVoen", "1234567891"); await click("company-find")
    expect(input("signerName").value).toBe("Leyla Nümunəli")
  })

  it("says at the VÖEN why nothing was found, and does not save a VÖEN that is not ten digits", async () => {
    await show(); await type("companyVoen", "12345"); await click("company-find")
    expect(asked).toEqual([]); expect(by("company-voen-problem")!.textContent).toContain("VÖEN 10 rəqəmdir")
    await click("company-save"); expect(saves).toEqual([])
    register = () => json({ code: "NOT_FOUND" }, 404)
    await type("companyVoen", "1234567891"); await click("company-find")
    expect(by("company-voen-problem")!.textContent).toContain("tapılmadı")
    register = () => json({ code: "REGISTRY_UNAVAILABLE" }, 502)
    await click("company-find"); expect(by("company-voen-problem")!.textContent).toContain("cavab vermir")
  })

  it("keeps what was typed when saving fails", async () => {
    saveAnswer = () => json({ error: "x" }, 500)
    await show(); await type("companyName", "Nümunə MMC"); await click("company-save")
    expect(by("company-save-problem")!.textContent).toBe("Yadda saxlamaq alınmadı. Yenə cəhd edin.")
    expect(input("companyName").value).toBe("Nümunə MMC"); expect(by("company-saved")).toBeNull()
  })

  it("removes a picture only by the person's word, and leaves a stored one alone", async () => {
    Object.assign(kept, { companyName: "A", companyStampUrl: "/api/v1/settings/invoice/marks/stamp?v=1", signerSignatureUrl: "/api/v1/settings/invoice/marks/signature?v=1" })
    await show(); await type("signerTitle", "İcraçı direktor"); await click("company-save")
    expect(saves[0]).toEqual({ signerTitle: "İcraçı direktor" })
    await click("company-stamp-remove"); await click("company-save")
    expect(saves[1]).toEqual({ companyStampUrl: "" })
  })

  it("asks before leaving with something typed and not saved, and only then", async () => {
    const link = document.createElement("a"); link.href = "/mtm/attendance/people"; document.body.appendChild(link)
    const press = async () => { const event = new MouseEvent("click", { bubbles: true, cancelable: true }); link.addEventListener("click", e => e.preventDefault(), { once: true }); await act(async () => { link.dispatchEvent(event) }); await settle() }
    const asked = () => [...document.querySelectorAll('[role="dialog"], [role="alertdialog"]')].length > 0
    try {
      await show(); await press(); expect(asked()).toBe(false)
      await type("companyName", "Nümunə MMC"); await press()
      expect(asked()).toBe(true); expect(router.push).not.toHaveBeenCalled()
    } finally { link.remove() }
  })

  it("is read-only for HR who may not change the settings", async () => {
    kept.companyName = "«Nümunə Mebel» MMC"
    await show(false)
    expect(input("companyName").value).toBe("«Nümunə Mebel» MMC"); expect(input("companyName").disabled).toBe(true)
    expect(by("company-read-only")!.textContent).toContain("administrator")
    for (const id of ["company-save", "company-find", "company-stamp-input"]) expect(by(id)).toBeNull()
  })
})
