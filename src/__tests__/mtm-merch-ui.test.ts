// @vitest-environment jsdom
import { writeFileSync } from "node:fs"
import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { NextIntlClientProvider } from "next-intl"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import messages from "../../messages/az.json"
import type { MerchBoard } from "@/lib/mtm/merch/office"

/** «Merçendayzinq» in the office: the real screens on the real Azerbaijani words; only the server is a stand-in. */
const nav = vi.hoisted(() => ({ query: "", push: vi.fn() }))
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: nav.push }), useSearchParams: () => new URLSearchParams(nav.query), usePathname: () => "/mtm/merchandising" }))
vi.mock("@/components/help/help-button", () => ({ HelpButton: () => null }))
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
import { MerchWorkspace } from "@/components/mtm/merch/merch-workspace"

const at = "2026-12-20T09:00:00.000Z"
const cell = (quantity: number, previous: number | null) => ({ quantity, previous, at })
const BOARD: MerchBoard = {
  levels: { stock: "required", stands: "ask", vinyl: "ask" }, mayManage: true,
  products: [["c", "Vitarel C 1000", "Vitarel"], ["d", "Vitarel D3 damcı", "Vitarel"], ["m", "Vitarel Multi", "Vitarel"], ["k", "Dermavia krem", "Dermavia"]].map(([id, name, brand]) => ({ id, name, brand, category: "Vitaminlər", itemCode: null, fromCatalog: true })),
  stock: [
    { customerId: "n", customerName: "Aptek Nümunə 12", address: "Nizami küç. 5", agentName: "Orxan", at, cells: { c: cell(9, 12), d: cell(0, 8), m: cell(3, 3) } },
    { customerId: "u", customerName: "Aptek Ulduz", address: null, agentName: "Aysel", at, cells: { c: cell(14, null), k: cell(6, 4) } },
  ],
  stands: [
    { id: "s1", name: "Döşəmə stendi", customerId: "n", customerName: "Aptek Nümunə 12", address: null, givenOn: "2026-10-12", check: { state: "OK", at, agentName: "Orxan", photoUrl: null, photoOnWay: true } },
    { id: "s2", name: "Kassa stendi", customerId: "u", customerName: "Aptek Ulduz", address: null, givenOn: "2026-11-03", check: { state: "MISSING", at, agentName: "Aysel", photoUrl: null, photoOnWay: false } },
    { id: "s3", name: "Asma stend", customerId: "u", customerName: "Aptek Ulduz", address: null, givenOn: "2026-12-02", check: null },
  ],
  vinyls: [
    { customerId: "n", customerName: "Aptek Nümunə 12", address: null, quantity: 2, condition: "REPLACE", comment: "Birinin küncü qopub", at, agentName: "Orxan", photoUrl: null, photoOnWay: false },
    { customerId: "u", customerName: "Aptek Ulduz", address: null, quantity: 3, condition: "GOOD", comment: null, at, agentName: "Aysel", photoUrl: null, photoOnWay: false },
  ],
}

let root: Root
let host: HTMLElement
let board: MerchBoard
const calls: { url: string; method: string; body: unknown }[] = []
beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  board = structuredClone(BOARD)
  calls.length = 0
  nav.query = ""
  nav.push.mockClear()
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? "GET"
    calls.push({ url, method, body: init?.body ? JSON.parse(String(init.body)) : undefined })
    const data = url.includes("/catalog") ? { from1c: true, available: true, items: [{ externalId: "e1", name: "Vitarel Sink", itemCode: "", added: false }, { externalId: "e2", name: "Vitarel C 1000", itemCode: "", added: true }] }
      : url.includes("/stores") ? [{ id: "n", name: "Aptek Nümunə 12", address: null }] : method === "POST" ? { added: 1, given: 1 } : board
    return new Response(JSON.stringify({ data }), { status: 200 })
  }))
  host = document.body.appendChild(document.createElement("div"))
  root = createRoot(host)
})
afterEach(() => { act(() => root.unmount()); host.remove(); document.body.innerHTML = ""; vi.unstubAllGlobals() })

const settle = () => act(async () => { await new Promise((done) => setTimeout(done, 350)) })
async function show(query = "") {
  nav.query = query
  await act(async () => root.render(createElement(NextIntlClientProvider, { locale: "az", messages, timeZone: "UTC" } as never, createElement(MerchWorkspace))))
  await settle()
  if (process.env.MERCH_SHOTS) writeFileSync(`${process.env.MERCH_SHOTS}/${query.replace("tab=", "") || "stock"}.html`, host.innerHTML)
}
const button = (text: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find((node) => node.textContent?.trim() === text)!
const press = async (node: HTMLElement) => { await act(async () => node.click()); await settle() }
const type = (selector: string, value: string) => act(async () => {
  const input = document.querySelector<HTMLInputElement>(selector)!
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value)
  input.dispatchEvent(new Event("input", { bubbles: true }))
})

describe("merchandising in the office", () => {
  it("says what ran out where, and keeps «not checked» apart from «none»", async () => {
    await show()
    expect([...document.querySelectorAll("[role=tab]")].map((tab) => tab.querySelector("strong")?.textContent)).toEqual(["1", "1", "5"])
    await press(button("Vitarel"))
    expect(host.textContent).toContain("Vitarel D3 damcı (1 aptekdə)")
    const rows = [...host.querySelectorAll("tbody tr")].map((row) => [...row.querySelectorAll("td")].map((node) => node.textContent))
    expect(rows).toEqual([["9−3", "Yox−8", "3eyni"], ["14ilk dəfə", "yoxlanmayıb", "yoxlanmayıb"]])
    await press(button("Bitənlər"))
    expect(host.querySelectorAll("tbody tr")).toHaveLength(1)
  })

  it("finds a pharmacy typed in plain letters", async () => {
    await show("tab=stands")
    expect(host.querySelectorAll("li")).toHaveLength(3)
    await type("input", "numune")
    expect([...host.querySelectorAll("li")].map((row) => row.textContent)).toEqual([expect.stringContaining("Aptek Nümunə 12")])
    expect(host.textContent).toContain("Şəkil yoldadır")
  })

  it("does not give a stand to nobody, and says what is missing", async () => {
    await show("tab=stands")
    await press(button("Aptekə stend ver"))
    await press(button("Ver"))
    expect(document.querySelector("[role=alert]")?.textContent).toBe("Ən azı bir aptek seçin.")
    await press(document.querySelector<HTMLElement>("[role=dialog] input[type=checkbox]")!)
    await press(button("1 aptekə ver"))
    expect(calls.find((call) => call.method === "POST")).toMatchObject({ url: "/api/v1/mtm/merch/stands", body: { customerIds: ["n"], name: "Döşəmə stendi" } })
  })

  it("shows vinyls with their condition and the agent's words", async () => {
    await show("tab=vinyl")
    expect(host.textContent).toContain("Birinin küncü qopub")
    expect(host.textContent).toContain("Dəyişmək lazımdır: 2")
    await press(button("Yaxşı"))
    expect(host.querySelectorAll("li")).toHaveLength(1)
  })

  it("adds products of one brand from 1C, and changes a level with one press", async () => {
    await show("tab=settings")
    await press([...document.querySelectorAll<HTMLElement>("[role=radiogroup]")][1].querySelectorAll<HTMLElement>("[role=radio]")[2])
    expect(calls.find((call) => call.method === "PUT")).toMatchObject({ url: "/api/v1/mtm/settings", body: { merchStands: "required" } })
    await press(button("Məhsul əlavə et"))
    await type("#merch-search", "vitarel")
    await settle()
    const [sink, already] = [...document.querySelectorAll<HTMLInputElement>("[role=dialog] input[type=checkbox]")]
    expect(already.disabled).toBe(true)
    await press(sink)
    await press(button("1 məhsul əlavə et"))
    expect(document.querySelector("[role=alert]")?.textContent).toBe("Brendi yazın.")
    await type("#merch-brand", "Vitarel")
    expect(document.querySelector<HTMLInputElement>("#merch-category")!.value).toBe("Vitaminlər")
    await press(button("1 məhsul əlavə et"))
    expect(calls.find((call) => call.method === "POST")).toMatchObject({ url: "/api/v1/mtm/merch/products", body: { brand: "Vitarel", category: "Vitaminlər", externalIds: ["e1"] } })
  })

  it("starts an empty section with choosing products, and does not offer it to a team's manager", async () => {
    board = { ...BOARD, products: [], stock: [], stands: [], vinyls: [] }
    await show()
    expect(button("Məhsulları seç")).toBeTruthy()
    board = { ...board, mayManage: false }
    await act(async () => root.unmount())
    root = createRoot(host)
    await show()
    expect(button("Məhsulları seç")).toBeUndefined()
    expect(host.textContent).toContain("Məhsulları administrator seçir.")
  })
})
