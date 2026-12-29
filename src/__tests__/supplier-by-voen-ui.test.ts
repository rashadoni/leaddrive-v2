// @vitest-environment jsdom

import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("next-auth/react", () => ({ useSession: () => ({ data: { user: { role: "procurement" } } }) }))
vi.mock("next/link", async () => {
  const { createElement: h } = await import("react")
  return { default: ({ href, children, ...rest }: Record<string, unknown>) => h("a", { href, ...rest }, children as never) }
})
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock("@/components/help/help-button", () => ({ HelpButton: () => null }))
vi.mock("@/components/excel-import-dialog", () => ({ ExcelImportDialog: () => null }))
vi.mock("next-intl", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next-intl")>()
  const messages = (await import("../../messages/az.json")).default
  return {
    ...actual,
    useLocale: () => "az",
    useTranslations: (namespace: string) => actual.createTranslator({ locale: "az", messages: messages as never, namespace: namespace as never }),
  }
})

import SuppliersPage from "@/app/(dashboard)/procurement/suppliers/page"

/**
 * «Təchizatçı əlavə et» by VÖEN (owner 2026-12-29: «почему тут мы не сделали, чтоб добавлялся подрядчик через VÖEN»):
 * the real page and window in jsdom with the real Azerbaijani words; the server is `fetch`.
 */
const VOEN = "1700000001"
const CARD = { name: "«Nümunə Təchizat» MMC", director: "Əli Nümunəli", address: "AZ1000, BAKI ŞƏHƏRİ, ev.1", city: "Bakı", active: true, vatPayer: true }
const NOTHING = { supplier: null, company: null, card: null, problem: null }

let container: HTMLDivElement
let root: Root
let asked: Array<Record<string, unknown>> = []
let saved: Array<Record<string, unknown>> = []
let answers: Array<Record<string, unknown> | Promise<Record<string, unknown>>> = []

const tick = (ms = 0) => act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)) })
const byTestId = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`)
const words = (el: Element | null | undefined) => (el?.textContent ?? "").replace(/\s+/g, " ").trim()
const input = (key: string) => document.querySelector<HTMLInputElement>(`#supplier-${key}`)
const button = (label: string) => Array.from(document.querySelectorAll<HTMLElement>("button, a")).find((el) => words(el) === label)
async function type(key: string, value: string) {
  expect(input(key), key).toBeTruthy()
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!
  await act(async () => {
    setter.call(input(key), value)
    input(key)!.dispatchEvent(new Event("input", { bubbles: true }))
  })
  await tick()
}
async function press(label: string) {
  expect(button(label), label).toBeTruthy()
  await act(async () => { button(label)!.click() })
  await tick()
}
const submit = async () => {
  await act(async () => { document.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })) })
  await tick()
}

beforeEach(async () => {
  ;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
  asked = []
  saved = []
  answers = []
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const json = (data: unknown, status = 200) => ({ ok: status < 400, status, json: async () => ({ success: true, data }) }) as Response
    const body = init?.body ? JSON.parse(String(init.body)) : null
    if (url === "/api/v1/procurement/suppliers/by-voen") {
      asked.push(body)
      return json(await answers.shift())
    }
    if (url === "/api/v1/procurement/suppliers" && init?.method === "POST") {
      saved.push(body)
      return json({ id: "new" }, 201)
    }
    return json({ suppliers: [], total: 0 })
  }))
  await act(async () => { root.render(createElement(SuppliersPage)) })
  await tick(260)
  await press("Təchizatçı əlavə et")
})

afterEach(async () => {
  await act(async () => { root.unmount() })
  container.remove()
  vi.unstubAllGlobals()
})

describe("a new supplier by its VÖEN", () => {
  it("asks at the tenth digit, once, and fills the form from the registry", async () => {
    answers = [{ ...NOTHING, card: CARD }]
    expect(document.activeElement?.id).toBe("supplier-voen")
    await type("voen", "170000000")
    expect(asked).toEqual([])
    await type("voen", VOEN)
    expect(asked).toEqual([{ voen: VOEN }])
    expect(input("name")!.value).toBe(CARD.name)
    expect(input("director")!.value).toBe(CARD.director)
    expect(input("city")!.value).toBe("Bakı")
    expect(words(byTestId("supplier-card"))).toContain("ƏDV ödəyicisi")
    expect(byTestId("from-registry-name")).toBeTruthy()
    // A space in the same number is not another company.
    await type("voen", "170 000 0001")
    expect(asked).toHaveLength(1)

    await type("phone", "+994 12 000 00 00")
    await press("Sayt və qeyd əlavə et")
    await type("website", "numune.example")
    await submit()
    expect(saved).toEqual([{ name: CARD.name, voen: "170 000 0001", director: CARD.director, phone: "+994 12 000 00 00", email: "", website: "numune.example", address: CARD.address, city: "Bakı", description: "" }])
    expect(input("voen"), "the window is closed").toBeNull()
  })

  it("keeps what was typed by hand and takes back only its own when the VÖEN changes", async () => {
    answers = [{ ...NOTHING, card: CARD }, { ...NOTHING, problem: "NOT_FOUND" }]
    await type("name", "Öz yazdığım ad")
    await type("voen", VOEN)
    expect(input("name")!.value).toBe("Öz yazdığım ad")
    expect(byTestId("from-registry-name")).toBeNull()
    expect(input("director")!.value).toBe(CARD.director)
    await type("director", "Başqa Rəhbər")
    await type("voen", "1700000002")
    expect(input("name")!.value).toBe("Öz yazdığım ad")
    expect(input("director")!.value).toBe("Başqa Rəhbər")
    expect(input("address")!.value, "the previous company's address is gone").toBe("")
    expect(words(byTestId("supplier-problem"))).toContain("Rəqəmləri yoxlayın")
  })

  it("shows the supplier that is already there with the way to its card; a second one only when asked for", async () => {
    answers = [{ ...NOTHING, supplier: { id: "s-1", name: CARD.name, active: true } }, { ...NOTHING, card: CARD }]
    await type("voen", VOEN)
    // The name brings its own quotation marks.
    expect(words(byTestId("supplier-known"))).toContain("«Nümunə Təchizat» MMC artıq təchizatçılarınızdadır.")
    expect(byTestId("open-known-supplier")!.getAttribute("href")).toBe("/procurement/suppliers/s-1")
    expect(input("name"), "nothing to fill in").toBeNull()
    expect(button("Yadda saxla")).toBeUndefined()
    await submit()
    expect(saved).toEqual([])
    await press("Yenə də ikinci kart aç")
    expect(asked).toEqual([{ voen: VOEN }, { voen: VOEN, again: true }])
    expect(input("name")!.value).toBe(CARD.name)
  })

  it("an answer that comes after the VÖEN was changed writes nothing", async () => {
    let late!: (value: Record<string, unknown>) => void
    answers = [new Promise((resolve) => { late = resolve }), { ...NOTHING, card: { ...CARD, name: "İkinci MMC" } }]
    await type("voen", VOEN)
    expect(words(byTestId("supplier-asking"))).toContain("axtarılır")
    await type("voen", "1700000002")
    expect(input("name")!.value).toBe("İkinci MMC")
    late({ ...NOTHING, card: CARD })
    await tick()
    expect(input("name")!.value).toBe("İkinci MMC")
  })

  it("the registry is silent: the form is filled by hand, and «Yenidən yoxla» asks again", async () => {
    answers = [{ ...NOTHING, problem: "UNAVAILABLE" }, { ...NOTHING, card: { ...CARD, active: false } }]
    await type("voen", VOEN)
    await press("Yenidən yoxla")
    expect(asked).toEqual([{ voen: VOEN }, { voen: VOEN }])
    expect(words(byTestId("supplier-card"))).toContain("aktiv deyil")
  })

  it("a foreign supplier has no VÖEN; half a VÖEN is not sent", async () => {
    expect(words(byTestId("supplier-voen-hint"))).toContain("Xarici şirkətdirsə, boş buraxın.")
    await type("name", "Nümunə Kahve A.Ş.")
    await type("voen", "12345")
    await submit()
    expect(saved).toEqual([])
    expect(words(document.getElementById("supplier-voen-short"))).toContain("sizdə 5 rəqəm var")
    await type("voen", "")
    await submit()
    expect(saved).toHaveLength(1)
    expect(asked).toEqual([])
  })
})
