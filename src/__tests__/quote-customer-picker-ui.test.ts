// @vitest-environment jsdom

import { act, createElement, useState } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const toasts = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))
vi.mock("sonner", () => ({ toast: toasts }))
vi.mock("next-intl", () => ({
  useLocale: () => "ru",
  useTranslations: () => (key: string, values?: Record<string, unknown>) => (values ? `${key}${JSON.stringify(values)}` : key),
}))
vi.mock("@/lib/use-org-default-currency", () => ({
  useCurrencyField: () => ({ currency: "AZN", setCurrency: vi.fn(), resetCurrency: vi.fn() }),
}))

import { QuoteCustomerPicker } from "@/components/cpq/quote-customer-picker"
import { QuoteCreateDialog } from "@/components/cpq/quote-create-dialog"
import type { QuoteCustomerChoice } from "@/lib/cpq/quote-customer"

/**
 * The quote's «Customer» field (owner 2026-12-07: «кп может быть и конкретному человеку и компании так как
 * может запросить физ лицо»). The real field and the real «new quote» window in jsdom; the server is
 * `fetch`, and what they asked and sent is read back. The route and the rules behind it are in
 * `quote-client-link-postgres.test.ts` and `lib-quote-customer.test.ts`.
 */
const FOUND = {
  companies: [{ id: "c-shop", name: "Oyuncaq mağazası" }],
  people: [
    { id: "p-azad", fullName: "Azad Gülmuradov", company: { id: "c-shop", name: "Oyuncaq mağazası" } },
    { id: "p-leyla", fullName: "Leyla Kərimova", company: null },
  ],
  deals: [{ id: "d-zeytun", name: "Zeytun Pharma CRM", company: { name: "Zeytun Pharmaceuticals" } }],
}

let container: HTMLDivElement
let root: Root
let asked: string[] = []
let posted: Array<Record<string, unknown>> = []
let found: unknown = FOUND
const picked: Array<QuoteCustomerChoice | null> = []

beforeEach(() => {
  ;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  vi.useFakeTimers()
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
  asked = []
  posted = []
  found = FOUND
  picked.length = 0
  toasts.success.mockReset()
  toasts.error.mockReset()
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === "POST") {
        posted.push(JSON.parse(String(init.body)))
        return { ok: true, status: 201, json: async () => (url === "/api/v1/quotes" ? { quote: { id: "q-new" } } : { success: true, data: { id: "c-new" } }) } as Response
      }
      asked.push(url)
      return { ok: true, status: 200, json: async () => ({ success: true, data: found }) } as Response
    }),
  )
})
afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

/** Lets the field's 250 ms pause and the answer pass. */
const settle = () => act(async () => { await vi.advanceTimersByTimeAsync(300) })
const q = (id: string) => document.querySelector(`[data-testid="${id}"]`) as HTMLElement | null
const input = () => document.querySelector('[data-testid="quote-customer"] input') as HTMLInputElement
/** The person goes to the field: focus the first time, a click when the cursor never left it. */
const focus = async () => { await act(async () => { input().focus(); input().click() }); await settle() }
const type = async (value: string) => {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input(), value)
    input().dispatchEvent(new Event("input", { bubbles: true }))
  })
  await settle()
}
const click = async (el: Element | null) => {
  expect(el, "the control is on the page").not.toBeNull()
  await act(async () => (el as HTMLElement).click())
  await settle()
}

/** The field as a page holds it: what is picked becomes its value. */
function Held({ start = null, disabled = false }: { start?: QuoteCustomerChoice | null; disabled?: boolean }) {
  const [value, setValue] = useState<QuoteCustomerChoice | null>(start)
  return createElement(QuoteCustomerPicker, { value, disabled, onChange: (choice) => { picked.push(choice); setValue(choice) } })
}
const show = async (props: { start?: QuoteCustomerChoice | null; disabled?: boolean } = {}) => {
  await act(async () => root.render(createElement(Held, props)))
}

describe("the quote's «Customer» field", () => {
  it("asks nothing until opened; opened, it lists companies, people and deals under their own names", async () => {
    await show()
    await settle()
    expect(asked).toEqual([])
    expect(q("quote-customer-list")).toBeNull()
    expect(q("quote-customer-chosen")!.textContent).toBe("hint")

    await focus()
    expect(asked).toEqual(["/api/v1/quotes/customers?q="])
    const list = q("quote-customer-list")!
    expect([...list.querySelectorAll("p")].map((head) => head.textContent)).toEqual(["group.company", "group.person", "group.deal"])
    // A person shows whose they are; a private person is called one; a deal shows its name beside its company.
    expect(q("quote-customer-person-p-azad")!.textContent).toBe("Azad GülmuradovOyuncaq mağazası")
    expect(q("quote-customer-person-p-leyla")!.textContent).toBe("Leyla KərimovaprivatePerson")
    expect(q("quote-customer-deal-d-zeytun")!.textContent).toBe("Zeytun PharmaceuticalsZeytun Pharma CRM")
    expect(q("quote-customer-company-c-shop")!.textContent).toBe("Oyuncaq mağazası")
  })

  it("typing searches by what was typed, once the typing pauses", async () => {
    await show()
    await focus()
    await type("aza")
    expect(asked.at(-1)).toBe("/api/v1/quotes/customers?q=aza")
    await type("Oyuncaq mağ")
    expect(asked.at(-1)).toBe(`/api/v1/quotes/customers?q=${encodeURIComponent("Oyuncaq mağ")}`)
  })

  it("a person of a company is picked with their company; the field says in words what was chosen", async () => {
    await show()
    await focus()
    await click(q("quote-customer-person-p-azad"))
    expect(picked).toEqual([{ kind: "person", id: "p-azad", label: "Azad Gülmuradov", detail: "Oyuncaq mağazası", companyId: "c-shop" }])
    expect(input().value).toBe("Azad Gülmuradov")
    expect(q("quote-customer-chosen")!.textContent).toBe('chosen.personOf{"company":"Oyuncaq mağazası"}')
    expect(q("quote-customer-list")).toBeNull()
  })

  it("a private person, a company and a deal each say what they are", async () => {
    await show()
    await focus()
    await click(q("quote-customer-person-p-leyla"))
    expect(q("quote-customer-chosen")!.textContent).toBe("chosen.privatePerson")
    await focus()
    await click(q("quote-customer-company-c-shop"))
    expect(picked.at(-1)).toEqual({ kind: "company", id: "c-shop", label: "Oyuncaq mağazası", detail: null, companyId: "c-shop" })
    expect(q("quote-customer-chosen")!.textContent).toBe("chosen.company")
    await focus()
    await click(q("quote-customer-deal-d-zeytun"))
    expect(picked.at(-1)).toMatchObject({ kind: "deal", id: "d-zeytun" })
    expect(q("quote-customer-chosen")!.textContent).toBe('chosen.deal{"name":"Zeytun Pharma CRM"}')
  })

  it("«remove the customer» leaves nobody; a field of an answered quote offers neither the list nor the button", async () => {
    const shop: QuoteCustomerChoice = { kind: "company", id: "c-shop", label: "Oyuncaq mağazası", detail: null, companyId: "c-shop" }
    await show({ start: shop })
    expect(input().value).toBe("Oyuncaq mağazası")
    await click(q("quote-customer-clear"))
    expect(picked).toEqual([null])
    expect(input().value).toBe("")
    expect(q("quote-customer-clear")).toBeNull()

    await show({ start: shop, disabled: true })
    await act(async () => root.unmount())
    root = createRoot(container)
    await show({ start: shop, disabled: true })
    expect(input().disabled).toBe(true)
    expect(q("quote-customer-clear")).toBeNull()
  })

  it("nobody by that name: the field says so and makes them here, as a company or as a person (owner 2026-12-14)", async () => {
    found = { companies: [], people: [], deals: [] }
    await show()
    await focus()
    expect(q("quote-customer-list")!.textContent).toBe("nobodyYet")
    await type("Qurban")
    expect(q("quote-customer-list")!.textContent).toContain('nothingFound{"query":"Qurban"}')
    await click(q("quote-customer-create-company"))
    expect(posted).toEqual([{ name: "Qurban" }])
    expect(picked).toEqual([{ kind: "company", id: "c-new", label: "Qurban", detail: null, companyId: "c-new" }])
  })

  it("a company already called that is chosen, not made twice; a person of that name may still be made", async () => {
    await show()
    await focus()
    await type("oyuncaq mağazası")
    expect(q("quote-customer-create-company")).toBeNull()
    await click(q("quote-customer-create-person"))
    expect(posted).toEqual([{ fullName: "oyuncaq mağazası" }])
    expect(picked).toEqual([{ kind: "person", id: "c-new", label: "oyuncaq mağazası", detail: null, companyId: null }])
  })

  it("a group the role may not read is not drawn", async () => {
    found = { companies: FOUND.companies, people: null, deals: null }
    await show()
    await focus()
    expect([...q("quote-customer-list")!.querySelectorAll("p")].map((head) => head.textContent)).toEqual(["group.company"])
  })
})

describe("«new quote» is made out to whoever was chosen", () => {
  const dialog = async () => {
    await act(async () => root.render(createElement(QuoteCreateDialog, { open: true, onOpenChange: vi.fn(), onCreated: vi.fn() })))
    await settle()
  }
  const create = async () => {
    const button = [...document.querySelectorAll("button")].find((one) => one.textContent === "dialog.createDraft")
    await click(button ?? null)
  }

  it("a person: their id and their company's; a company: its id; nobody: no customer at all", async () => {
    await dialog()
    await create()
    expect(posted.at(-1)).not.toHaveProperty("dealId")
    expect(posted.at(-1)).not.toHaveProperty("companyId")
    expect(posted.at(-1)).not.toHaveProperty("contactId")

    await focus()
    await click(q("quote-customer-person-p-azad"))
    await create()
    expect(posted.at(-1)).toMatchObject({ dealId: null, companyId: "c-shop", contactId: "p-azad" })

    await focus()
    await click(q("quote-customer-deal-d-zeytun"))
    await create()
    expect(posted.at(-1)).toMatchObject({ dealId: "d-zeytun", companyId: null, contactId: null })
  })
})
