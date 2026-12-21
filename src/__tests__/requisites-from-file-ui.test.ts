// @vitest-environment jsdom

import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("next-intl", () => ({
  useLocale: () => "ru",
  useTranslations: () => {
    const translate = (key: string, values?: Record<string, unknown>) => (values ? `${key}(${Object.values(values).join(",")})` : key)
    translate.has = () => true
    return translate
  },
}))

import { RequisitesFromFileSheet } from "@/components/contracts/requisites-from-file"

/**
 * «Реквизиты из файла» (owner 2026-12-04, mock «Проверка, реквизиты, документы» — «Давай»): the sheet on real React in
 * jsdom, the server stood in by `fetch`; keys stand in for the translated words. What is checked: the file goes to the
 * server with the form's VÖEN, the result is laid over the form, only ticked values reach the host, and a value with a
 * problem cannot be ticked.
 */
let container: HTMLDivElement
let root: Root
const asked: FormData[] = []
let answer: { status: number; body: unknown }
const GOOD = "AZ98NUMU00000000001234567890"

const CURRENT = { name: "«Xəzər Logistika» MMC", voen: "1400000123", address: "Bakı, Nümunə pr. 21", director: "Rəna Məmmədova", bankName: "«Nümunə Bank» ASC", bankAccount: "AZ70NUMU00000000000000000021" }
const FIELDS = ["name", "voen", "address", "director", "bankName", "bankAccount", "bankSwift", "bankCorrAccount"] as const

const READ = {
  source: "pdf",
  values: { name: "«Xəzər Logistika» MMC", voen: "1400000123", address: "Bakı, Nümunə pr. 25", director: "Elnur Həsənov", bankAccount: GOOD, bankCorrAccount: "AZ03NABZ01350100000000099945" },
  checks: { name: "ok", voen: "ok", address: "ok", director: "ok", bankAccount: "ok", bankCorrAccount: "checksum" },
  register: { name: "«Xəzər Logistika» MMC", address: "Bakı, Nümunə pr. 25", director: "Elnur Həsənov" },
  registerState: "ok",
}

beforeEach(() => {
  ;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
  asked.length = 0
  answer = { status: 200, body: { success: true, data: READ } }
  vi.stubGlobal("fetch", vi.fn(async (_url: string, init?: RequestInit) => {
    asked.push(init?.body as FormData)
    return { ok: answer.status < 400, status: answer.status, json: async () => answer.body } as Response
  }))
})

afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
})

const flush = () => act(async () => { for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r, 0)) })
const q = (testId: string) => document.body.querySelector<HTMLElement>(`[data-testid="${testId}"]`)
const click = (el: Element | null) => act(async () => { (el as HTMLElement).click() })

async function open(onTake = vi.fn(), current: Record<string, string> = CURRENT) {
  await act(async () => root.render(createElement(RequisitesFromFileSheet, { open: true, onOpenChange: vi.fn(), subject: "«Xəzər Logistika» MMC", whose: "theirs", fields: FIELDS, current, onTake })))
  await flush()
  return onTake
}

async function chooseFile() {
  const input = q("requisites-file-input") as HTMLInputElement
  const file = new File([new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d])], "rekvizitler_xezer.pdf", { type: "application/pdf" })
  Object.defineProperty(input, "files", { value: [file], configurable: true })
  await act(async () => { input.dispatchEvent(new Event("change", { bubbles: true })) })
  await flush()
}

describe("requisites from the client's file", () => {
  it("the file goes to the server with whose it is and the form's VÖEN", async () => {
    await open()
    expect(q("requisites-file-drop")).not.toBeNull()
    await chooseFile()
    expect(asked).toHaveLength(1)
    expect((asked[0].get("file") as File).name).toBe("rekvizitler_xezer.pdf")
    expect(asked[0].get("whose")).toBe("theirs")
    expect(asked[0].get("voen")).toBe("1400000123")
  })

  it("changes are ticked, the account with failing check digits cannot be, the same ones are folded away", async () => {
    await open()
    await chooseFile()
    expect(q("requisites-file-change-address")?.textContent).toContain("Bakı, Nümunə pr. 25")
    expect(q("requisites-file-change-address")?.textContent).toContain("why_register")
    expect((q("requisites-file-take-director") as HTMLInputElement).checked).toBe(true)
    expect(q("requisites-file-change-bankAccount")?.textContent).toContain("why_checksum")
    expect(q("requisites-file-broken-bankCorrAccount")?.textContent).toContain("problem_checksum")
    expect(q("requisites-file-take-bankCorrAccount")).toBeNull()
    expect(q("requisites-file-same")?.textContent).toContain("field_name")
    expect(q("requisites-file-apply")?.textContent).toBe("takeN(3)")
  })

  it("only the ticked values reach the form", async () => {
    const onTake = await open()
    await chooseFile()
    await click(q("requisites-file-take-address"))
    expect(q("requisites-file-apply")?.textContent).toBe("takeN(2)")
    await click(q("requisites-file-apply"))
    expect(onTake).toHaveBeenCalledWith({ director: "Elnur Həsənov", bankAccount: GOOD })
  })

  it("a value the tax register writes otherwise is ticked, both spellings shown, the register's taken unless the file's is picked", async () => {
    // owner 2026-12-08: such rows used to stay unticked, and the name, the address and the director never reached the form
    answer = { status: 200, body: { success: true, data: { ...READ, register: { ...READ.register, director: "Aydın Quliyev", address: "AZ1000, Bakı şəhəri, Nümunə prospekti 25" } } } }
    const onTake = await open()
    await chooseFile()
    expect((q("requisites-file-take-director") as HTMLInputElement).checked).toBe(true)
    expect(q("requisites-file-pick-director")?.textContent).toContain("Aydın Quliyev")
    expect(q("requisites-file-pick-director")?.textContent).toContain("Elnur Həsənov")
    expect((q("requisites-file-pick-director-register") as HTMLInputElement).checked).toBe(true)
    expect(q("requisites-file-apply")?.textContent).toBe("takeN(3)")
    await click(q("requisites-file-pick-address-file"))
    expect((q("requisites-file-pick-address-file") as HTMLInputElement).checked).toBe(true)
    await click(q("requisites-file-apply"))
    expect(onTake).toHaveBeenCalledWith({ address: "Bakı, Nümunə pr. 25", director: "Aydın Quliyev", bankAccount: GOOD })
  })

  it("picking a spelling of an unticked row ticks it", async () => {
    answer = { status: 200, body: { success: true, data: { ...READ, register: { ...READ.register, director: "Aydın Quliyev" } } } }
    const onTake = await open()
    await chooseFile()
    await click(q("requisites-file-take-director"))
    expect((q("requisites-file-take-director") as HTMLInputElement).checked).toBe(false)
    await click(q("requisites-file-pick-director-file"))
    expect((q("requisites-file-take-director") as HTMLInputElement).checked).toBe(true)
    await click(q("requisites-file-apply"))
    expect(onTake).toHaveBeenCalledWith({ address: "Bakı, Nümunə pr. 25", director: "Elnur Həsənov", bankAccount: GOOD })
  })

  it("another company's file: a warning, and nothing ticked until the person ticks it", async () => {
    answer = { status: 200, body: { success: true, data: { ...READ, values: { ...READ.values, voen: "1300000789" } } } }
    await open()
    await chooseFile()
    expect(q("requisites-file-other-company")?.textContent).toContain("1300000789")
    expect(q("requisites-file-apply")?.textContent).toBe("takeNone")
    expect((q("requisites-file-apply") as HTMLButtonElement).disabled).toBe(true)
  })

  it("the server's refusal is said in words, and the person can try again", async () => {
    answer = { status: 503, body: { success: false, code: "AI_UNAVAILABLE", reason: "not_connected" } }
    await open()
    await chooseFile()
    expect(q("requisites-file-error")?.textContent).toContain("errNoAi")
    expect(q("requisites-file-pick")).not.toBeNull()
  })

  it("the text of a letter can be pasted instead of a file", async () => {
    await open()
    await click(q("requisites-file-paste"))
    const area = q("requisites-file-text") as HTMLTextAreaElement
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!
      setter.call(area, "VÖEN 1400000123, H/h AZ98 NUMU 0000 0000 0012 3456 7890")
      area.dispatchEvent(new Event("input", { bubbles: true }))
    })
    await click(q("requisites-file-read-text"))
    await flush()
    expect(asked[0].get("text")).toContain("1400000123")
    expect(q("requisites-file-result")).not.toBeNull()
  })
})
