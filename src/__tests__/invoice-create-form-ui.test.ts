// @vitest-environment jsdom
/**
 * A new invoice, on the real form with the real Azerbaijani words (filmed for the guide on 2026-12-23: the number field was
 * always empty, «Column» and «Show advanced fields» stood in English, the product landed under an empty row, and an invoice
 * nobody named was called «Invoice 23/12/2026»).
 */
import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import az from "../../messages/az.json"

vi.mock("next-intl", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next-intl")>()
  const translators = new Map<string, unknown>()
  return {
    ...actual,
    useLocale: () => "az",
    useTranslations: (namespace: string) => {
      if (!translators.has(namespace)) translators.set(namespace, actual.createTranslator({ locale: "az", messages: az as never, namespace: namespace as never }))
      return translators.get(namespace)
    },
  }
})
const session = { data: { user: { organizationId: "org-1" } }, status: "authenticated" }
const router = { push: vi.fn(), replace: vi.fn(), back: vi.fn() }
const searchParams = new URLSearchParams()
vi.mock("next-auth/react", () => ({ useSession: () => session }))
vi.mock("next/navigation", () => ({ useRouter: () => router, useSearchParams: () => searchParams }))
vi.mock("@/components/help/help-button", () => ({ HelpButton: () => null }))

import CreateInvoicePage from "@/app/(dashboard)/invoices/create/page"
import { defaultInvoiceTitle, invoiceWord } from "@/lib/invoices/default-title"

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let container: HTMLDivElement
let root: Root

beforeEach(async () => {
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
    const path = new URL(String(input), "http://localhost").pathname
    const data = path === "/api/v1/invoices/next-number"
      ? { number: "INV-2026-00007" }
      : path === "/api/v1/products"
        ? { products: [{ id: "p-1", name: "Qəhvə dənəli 1 kq", price: 19.9 }, { id: "p-2", name: "Yaşıl çay 100 q", price: 3.2 }] }
        : path === "/api/v1/organization/default-currency" ? { defaultCurrency: "AZN" } : []
    return new Response(JSON.stringify({ success: true, data }))
  }))
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
  await act(async () => root.render(createElement(CreateInvoicePage)))
  await settle()
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
})

async function settle() {
  for (let i = 0; i < 6; i++) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
}

const press = async (words: string) => {
  const button = Array.from(container.querySelectorAll("button")).find((candidate) => candidate.textContent?.includes(words))
  expect(button, words).toBeTruthy()
  await act(async () => button!.click())
}
/** The names written in the rows of goods. */
const names = () => Array.from(container.querySelectorAll<HTMLInputElement>("tbody input")).filter((input) => input.placeholder === az.invoices.itemNamePlaceholder).map((input) => input.value)

describe("a new invoice", () => {
  it("shows the number it is going to get", () => {
    expect(Array.from(container.querySelectorAll("input")).map((input) => input.value)).toContain("INV-2026-00007")
  })

  it("speaks Azerbaijani on an Azerbaijani screen", () => {
    for (const english of ["Column", "advanced fields", "optional", "No contracts", "Select company"]) expect(container.textContent).not.toContain(english)
    expect(container.textContent).toContain("Əlavə sahələr: VÖEN, imzalayan, müqavilə, dil")
  })

  it("puts the first product into the empty row the form opens with, the next one under it", async () => {
    expect(names()).toEqual([""])
    await press(az.invoices.fromProducts)
    await press("Qəhvə dənəli 1 kq")
    expect(names()).toEqual(["Qəhvə dənəli 1 kq"])
    await press(az.invoices.fromProducts)
    await press("Yaşıl çay 100 q")
    expect(names()).toEqual(["Qəhvə dənəli 1 kq", "Yaşıl çay 100 q"])
  })
})

describe("an invoice nobody named", () => {
  it("is called in the language of its document", () => {
    expect(defaultInvoiceTitle("az", "2026-12-23")).toBe("Hesab-faktura 23.12.2026")
    expect(defaultInvoiceTitle("ru", "2026-12-23")).toBe("Счёт 23.12.2026")
    expect(defaultInvoiceTitle("en", "2026-12-23")).toBe("Invoice 23/12/2026")
    expect(defaultInvoiceTitle(null, "2026-12-23")).toBe("Hesab-faktura 23.12.2026")
    expect([invoiceWord("ru"), invoiceWord(undefined), invoiceWord("de")]).toEqual(["Счёт", "Hesab-faktura", "Hesab-faktura"])
  })
})
