// @vitest-environment jsdom
/** ERP card 012: «Номенклатура» as a person sees it, on the real components. The API is `fetch`. */
import { readFileSync } from "node:fs"
import { act, createElement, Suspense, type ComponentProps, type FunctionComponent, type ReactNode } from "react"
import { createRoot, type Root } from "react-dom/client"
import { NextIntlClientProvider } from "next-intl"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const nav = vi.hoisted(() => ({ query: "", pushed: [] as string[] }))
const router = vi.hoisted(() => ({ push: (href: string) => { nav.pushed.push(href) }, replace: () => {}, refresh: () => {}, back: () => {} }))
vi.mock("next/navigation", () => ({
  useRouter: () => router, usePathname: () => "/warehouse/nomenclature", useSearchParams: () => new URLSearchParams(nav.query),
}))
vi.mock("next/link", async () => {
  const react = await import("react")
  return { default: react.forwardRef(({ href, children, ...rest }: { href: string; children?: ReactNode }, ref) => react.createElement("a", { href, ref, ...rest }, children)) }
})
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

import { NomenclatureList } from "@/components/erp/nomenclature-list"
import { NomenclatureCard } from "@/components/erp/nomenclature-card"
import { FileLoad } from "@/components/erp/file-load"
import { SUPPLIED_UNITS } from "@/lib/erp/nomenclature"

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
const Provider = NextIntlClientProvider as FunctionComponent<Omit<ComponentProps<typeof NextIntlClientProvider>, "children"> & { children?: ReactNode }>
const words = (locale: string) => JSON.parse(readFileSync(`messages/${locale}.json`, "utf8"))

type Call = { method: string; url: string; body: unknown }
let calls: Call[] = []
let respond: (call: Call) => { status?: number; body: unknown } = () => ({ status: 404, body: { code: "NOT_FOUND" } })
let container: HTMLDivElement
let root: Root
const onError = vi.fn()

beforeEach(() => {
  calls = []
  nav.query = ""
  nav.pushed = []
  onError.mockReset()
  container = document.body.appendChild(document.createElement("div"))
  root = createRoot(container)
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const body = init?.body instanceof FormData ? init.body : init?.body ? JSON.parse(String(init.body)) : null
    const call = { method: init?.method ?? "GET", url, body }
    calls.push(call)
    const answer = respond(call)
    return new Response(JSON.stringify(answer.body), { status: answer.status ?? 200 })
  }))
})
afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
  expect(onError).not.toHaveBeenCalled()
})

const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
async function show(element: ReactNode, locale = "az") {
  await act(async () => root.render(createElement(Provider, { locale, messages: words(locale), timeZone: "UTC", onError }, createElement(Suspense, null, element))))
  await settle()
  await settle()
}
const at = <T extends Element = HTMLElement>(selector: string): T => {
  const found = container.querySelector<T>(selector)
  if (!found) throw new Error(`nothing on the screen for ${selector}`)
  return found
}
const press = async (el: Element) => { await act(async () => el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }))); await settle() }
const ok = (data: unknown) => ({ body: { success: true, data } })

const UNITS = SUPPLIED_UNITS.map((unit) => ({ id: `unit-${unit.code}`, ...unit, supplied: true }))
const ITEM = {
  id: "p1", erpKind: "goods", kindSaid: true, name: "Beton blok", fullName: "Beton blok 390x190x190", sku: "BB-390", folderId: "", unit: "ədəd", vatCode: "",
  nomenclatureGroupId: "", comment: "", price: 12.5, currency: "AZN", priceFromOffer: false, purchasePrice: 8.25,
  vatHistory: [{ id: "r1", validFrom: null, rate: "18" }], vatRate: "18", updatedAt: "2026-12-22T10:00:00.000Z",
}
const directories = (call: Call) => {
  if (call.url.endsWith("/api/v1/warehouse/units")) return ok({ units: UNITS, mayWrite: true, seesCost: true, mayLoad: true })
  if (call.url.endsWith("/api/v1/warehouse/nomenclature-groups")) return ok({ groups: [], mayWrite: true })
  if (call.url.endsWith("/api/v1/warehouse/nomenclature/folders")) return ok({ folders: [{ id: "f1", name: "Metal", parentId: null }] })
  if (call.url.includes("/api/v1/warehouse/barcodes")) return ok({ codes: [], own: null, mayWrite: false })
  return null
}

describe("«Номенклатура»", () => {
  it("u1-A-51: the list shows its groups first and the four columns of the program", async () => {
    respond = (call) => directories(call) ?? ok({
      folders: [{ id: "f1", name: "Metal", parentId: null }],
      items: [{ id: "p1", name: "Beton blok", sku: "BB-390", unit: "ədəd", vatRate: "18", erpKind: "goods", folderId: null, active: true }, { id: "p2", name: "CRM məhsulu", sku: "", unit: "", vatRate: null, erpKind: null, folderId: null, active: true }],
      more: false, mayWrite: true, mayLoad: true,
    })
    await show(createElement(NomenclatureList))
    const az = words("az").erpNomenclature
    expect([...at("[data-testid=items-table] thead tr").querySelectorAll("th")].slice(0, 4).map((th) => th.textContent)).toEqual([az.columns.name, az.columns.sku, az.columns.unit, az.columns.vat])
    const rows = [...at("[data-testid=items-table] tbody").querySelectorAll("tr")]
    expect(rows[0].getAttribute("data-folder")).toBe("Metal")
    expect([...rows[1].querySelectorAll("td")].slice(1, 4).map((td) => td.textContent)).toEqual(["BB-390", "ədəd", "18%"])
    expect(rows[1].querySelector("a")?.textContent).toBe("Beton blok")
    // A product the CRM made and the books have not described yet says so, not a made-up rate.
    expect(rows[2].querySelectorAll("td")[3].textContent).toBe(az.rateNotSaid)
    expect(at("a[href='/warehouse/nomenclature/p1']")).toBeTruthy()
    expect(at("[data-testid=item-create]").getAttribute("href")).toBe("/warehouse/nomenclature/new")
  })

  it("u1-A-45#012: «Виды номенклатуры» are goods, materials, services, what the workshop makes and what the company works with, and materials are not used yet", async () => {
    nav.query = "tab=kinds"
    respond = (call) => directories(call) ?? ok({ folders: [], items: [], more: false, mayWrite: true, mayLoad: true })
    await show(createElement(NomenclatureList), "ru")
    const ru = words("ru").erpNomenclature
    const rows = [...at("[data-testid=kinds-list]").querySelectorAll("div")].map((row) => row.textContent)
    expect(rows).toEqual([`${ru.kinds.goods}${ru.kindUsed}`, `${ru.kinds.materials}${ru.kindNotUsed}`, `${ru.kinds.services}${ru.kindUsed}`, `${ru.kinds.product}${ru.kindUsed}`, `${ru.kinds.equipment}${ru.kindUsed}`])
  })
})

describe("the card of an item", () => {
  it("u1-A-53: «Код НДС» stands seventh — after «Единица», before «% НДС» — and is not marked required", async () => {
    respond = (call) => directories(call) ?? ok({ item: ITEM })
    await show(createElement(NomenclatureCard, { id: "p1" }))
    expect([...container.querySelectorAll("[data-field]")].map((el) => el.getAttribute("data-field"))).toEqual([
      "erpKind", "name", "fullName", "sku", "folderId", "unit", "vatCode", "vatRate", "nomenclatureGroupId", "comment",
    ])
    const az = words("az").erpNomenclature
    const label = (field: string) => at(`[data-field=${field}] label`).textContent
    expect(label("vatCode")).toBe(az.fields.vatCode)
    expect(label("name")).toContain("*")
    expect(label("unit")).toContain("*")
    // «% НДС» with its «История».
    expect(at("[data-testid=item-vat-now]").textContent).toBe("18%")
    expect(at("[data-testid=vat-history]").textContent).toContain(az.history)
  })

  it("u1-A-52: the card writes the VAT code it is given and an empty one too", async () => {
    respond = (call) => directories(call) ?? (call.method === "PATCH" ? ok({ item: { ...ITEM, vatCode: "6810.11" } }) : ok({ item: ITEM }))
    await show(createElement(NomenclatureCard, { id: "p1" }))
    const input = at<HTMLInputElement>("#item-vatCode")
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "6810.11")
      input.dispatchEvent(new Event("input", { bubbles: true }))
    })
    await press(at("[data-testid=item-save]"))
    const sent = calls.find((one) => one.method === "PATCH")!
    expect(sent.body).toMatchObject({ vatCode: "6810.11", updatedAt: ITEM.updatedAt })
  })

  it("u2-B-205: «Цены по умолчанию» show the purchase and the sale price, the sale is the catalog's", async () => {
    respond = (call) => directories(call) ?? ok({ item: ITEM })
    await show(createElement(NomenclatureCard, { id: "p1" }), "ru")
    const ru = words("ru").erpNomenclature
    const block = at("[data-testid=default-prices]")
    expect(block.querySelector("h2")?.textContent).toBe(ru.prices.title)
    expect(at<HTMLInputElement>("#item-purchasePrice").value).toBe("8.25")
    expect(at<HTMLInputElement>("#item-price").value).toBe("12.5")
    expect(block.textContent).toContain(ru.prices.purchase)
    expect(block.textContent).toContain(ru.prices.sale)
    expect(block.textContent).toContain(ru.prices.saleIsCatalog)
  })
})

describe("«Загрузка данных из файла»", () => {
  it("u1-A-65: step 3 does not open without a table, the blank names its required columns, and bad rows are named by number", async () => {
    respond = (call) => (call.method === "POST" ? ok({
      rows: [
        { row: 2, values: { name: "Mismar" }, problems: [] },
        { row: 3, values: { name: "Vint" }, problems: [{ column: "Vahid", problem: "required" }] },
      ],
      good: 1, newFolders: [], newGroups: [], created: null, ignored: [],
    }) : ok({}))
    await show(createElement(FileLoad))
    const az = words("az").erpNomenclature.load
    await press(at("[data-testid=load-step-3]"))
    expect(at("[data-testid=load-no-table]").textContent).toBe(az.fillTable)
    expect(container.querySelector("[data-testid=load-plan]")).toBeNull()
    // Only directories, and counterparties are not among them.
    expect(container.querySelector("[data-testid=load-catalog-counterparties]")).toBeNull()
    expect(at("[data-testid=load-catalog-bankAccounts]").hasAttribute("disabled")).toBe(false)

    await press(at("[data-testid=load-next]"))
    const bold = [...at("[data-testid=blank-columns]").querySelectorAll("span.font-semibold")].map((el) => el.textContent)
    expect(bold).toEqual(["Adı", "Nomenklaturanın növü", "Vahid"])
    expect(at("[data-testid=blank-columns]").querySelectorAll("li")).toHaveLength(20)

    const input = at<HTMLInputElement>("[data-testid=load-file]")
    Object.defineProperty(input, "files", { value: [new File(["x"], "mallar.xlsx")], configurable: true })
    await act(async () => input.dispatchEvent(new Event("change", { bubbles: true })))
    await settle()
    const sent = calls.find((one) => one.method === "POST")!
    expect((sent.body as FormData).get("apply")).toBeNull()
    expect(at("[data-testid=load-plan]")).toBeTruthy()
    expect([...at("[data-testid=load-bad-rows] tbody").querySelectorAll("tr")].map((tr) => tr.getAttribute("data-row"))).toEqual(["3"])
    expect(at("[data-testid=load-bad-rows] tbody").textContent).toContain(az.problems.required)
  })
})
