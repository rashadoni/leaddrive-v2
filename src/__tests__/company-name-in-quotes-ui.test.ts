// @vitest-environment jsdom

import { act, createElement, useState } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { createTranslator } from "next-intl"
import az from "../../messages/az.json"
import ru from "../../messages/ru.json"
import en from "../../messages/en.json"

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }))
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock("next-intl", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next-intl")>()
  const messages = (await import("../../messages/az.json")).default
  return {
    ...actual,
    useLocale: () => "az",
    // The real words: a call that forgets an argument of its message shows on the screen as it would in the CRM.
    useTranslations: (namespace: string) => actual.createTranslator({ locale: "az", messages: messages as never, namespace: namespace as never }),
  }
})
vi.mock("@/lib/use-org-default-currency", () => ({
  useCurrencyField: () => ({ currency: "AZN", setCurrency: vi.fn(), resetCurrency: vi.fn() }),
}))

import { CompanyPicker, type PickedCompany } from "@/components/companies/company-picker"
import { LeadCompanyLink } from "@/components/leads/lead-company-link"
import { LeadConvertDialog } from "@/components/lead-convert-dialog"
import { QuoteCustomerPicker } from "@/components/cpq/quote-customer-picker"
import { nameQuoted } from "@/lib/name-in-quotes"

/**
 * A company's name often carries quotation marks of its own, and the «create this company» button put a
 * second pair around it (owner 2026-12-22, the supplier field of a bill read from a file:
 * «««Nümunə Təchizat» MMC» şirkətini yarat»). The four fields that say a company's name before it is a
 * card, real in jsdom with the real Azerbaijani words; the server is `fetch`.
 */
const QUOTED = "«Nümunə Təchizat» MMC"
const STRAIGHT = "\"Nümunə\" MMC"
const PLAIN = "Nümunə Təchizat"

let container: HTMLDivElement
let root: Root
let companies: Array<{ id: string; name: string }> = []

const tick = (ms = 0) => act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)) })
const byTestId = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`)
const words = (el: Element | null | undefined) => (el?.textContent ?? "").replace(/\s+/g, " ").trim()

async function type(input: HTMLInputElement | null, value: string) {
  expect(input, "the input is on the screen").toBeTruthy()
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!
  await act(async () => {
    input!.dispatchEvent(new FocusEvent("focusin", { bubbles: true }))
    setter.call(input, value)
    input!.dispatchEvent(new Event("input", { bubbles: true }))
  })
  // The fields search 250 ms after the last key.
  await tick(320)
  await tick()
}

beforeEach(() => {
  ;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
  companies = []
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input)
    const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } })
    if (url.startsWith("/api/v1/companies?")) {
      const asked = new URL(url, "http://x").searchParams.get("search")?.toLowerCase() ?? ""
      return json({ success: true, data: { companies: companies.filter((c) => c.name.toLowerCase().includes(asked)) } })
    }
    if (url.startsWith("/api/v1/quotes/customers")) return json({ success: true, data: { companies: [], people: [], deals: [] } })
    if (url.startsWith("/api/v1/pipelines")) {
      return json({ success: true, data: [{ id: "pl-1", name: "Sales", isDefault: true, isActive: true, stages: [
        { name: "LEAD", displayName: "Lead", probability: 10, isWon: false, isLost: false, sortOrder: 0 },
      ] }] })
    }
    return json({ success: true, data: [] })
  }))
})

afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
})

/** The field as a form holds it: the typed name is the form's, the chosen card too. */
function HeldPicker() {
  const [text, setText] = useState("")
  const [selected, setSelected] = useState<PickedCompany | null>(null)
  return createElement(CompanyPicker, { id: "supplier", orgId: "org-1", selected, onSelect: setSelected, text, onTextChange: setText, allowCreate: true })
}

describe("which names bring their own quotation marks", () => {
  it("guillemets, straight and curly marks do; an apostrophe and a plain name do not", () => {
    expect(nameQuoted(QUOTED)).toBe("yes")
    expect(nameQuoted(STRAIGHT)).toBe("yes")
    expect(nameQuoted("“Acme” LLC")).toBe("yes")
    expect(nameQuoted("„Muster“ GmbH")).toBe("yes")
    expect(nameQuoted(PLAIN)).toBe("no")
    expect(nameQuoted("O'Brien LLC")).toBe("no")
  })
})

describe("the words that say a company's name before it is a card", () => {
  const SAYINGS = [
    ["companyPicker", "create"],
    ["companyPicker", "sameNameExists"],
    ["leadCompany", "create"],
    ["leadCompany", "willCreate"],
    ["quoteCustomer", "create.company"],
  ] as const
  const LANGUAGES = [["az", az, "«", "»"], ["ru", ru, "«", "»"], ["en", en, "“", "”"]] as const

  for (const [locale, messages, open, close] of LANGUAGES) {
    it(`${locale}: a quoted name is said once, a plain name gets the language's marks`, () => {
      for (const [namespace, key] of SAYINGS) {
        const t = createTranslator({ locale, messages: messages as never, namespace: namespace as never }) as unknown as (key: string, values: Record<string, string>) => string
        for (const name of [QUOTED, STRAIGHT]) {
          const said = t(key, { name, quoted: nameQuoted(name) })
          expect(said, `${locale} ${namespace}.${key}`).toContain(name)
          expect(said, `${locale} ${namespace}.${key}: no second pair around «${name}»`).not.toContain(`${open}${name}${close}`)
        }
        expect(t(key, { name: PLAIN, quoted: nameQuoted(PLAIN) }), `${locale} ${namespace}.${key}`).toContain(`${open}${PLAIN}${close}`)
      }
    })
  }
})

describe("the company field of a form (a bill's supplier, a lead, a contact, a deal)", () => {
  it("offers to make the company under its name as written, quoted or not", async () => {
    await act(async () => { root.render(createElement(HeldPicker)) })
    await type(document.querySelector<HTMLInputElement>("#supplier"), QUOTED)
    expect(words(byTestId("company-picker-create"))).toBe(`${QUOTED} şirkətini yarat`)

    await type(document.querySelector<HTMLInputElement>("#supplier"), PLAIN)
    expect(words(byTestId("company-picker-create"))).toBe(`«${PLAIN}» şirkətini yarat`)
  })

  it("says a company of that name is already there, without a second pair of marks", async () => {
    companies = [{ id: "co-1", name: QUOTED }]
    await act(async () => { root.render(createElement(HeldPicker)) })
    const input = document.querySelector<HTMLInputElement>("#supplier")
    await type(input, QUOTED)
    // The hint stands once the field is left with the name typed and no card chosen.
    await act(async () => { input!.dispatchEvent(new FocusEvent("focusout", { bubbles: true })) })
    await tick(250)
    expect(words(byTestId("company-picker-unlinked"))).toBe(`${QUOTED} şirkəti artıq var — bağlamaq üçün siyahıdan seçin.`)
  })
})

describe("the other fields that make a company from a name", () => {
  it("a lead's company on its page", async () => {
    await act(async () => {
      root.render(createElement(LeadCompanyLink, { leadId: "lead-1", orgId: "org-1", editable: true, onChanged: vi.fn(), company: null, companyName: QUOTED }))
    })
    await act(async () => { byTestId("lead-company-begin")!.click() })
    await tick(320)
    expect(words(byTestId("lead-company-create"))).toBe(`${QUOTED} şirkətini yarat`)
  })

  it("the convert window, for a lead whose company is only a name", async () => {
    await act(async () => {
      root.render(createElement(LeadConvertDialog, {
        open: true, onOpenChange: vi.fn(), onConverted: vi.fn(), orgId: "org-1",
        lead: { id: "lead-1", contactName: "Rauf", companyName: QUOTED } as never,
      }))
    })
    await tick(320)
    await tick()
    const said = words(document.querySelector("[role=dialog]"))
    expect(said).toContain(`${QUOTED} şirkəti yaradılacaq`)
    expect(said).not.toContain(`«${QUOTED}»`)
  })

  it("a quote's customer", async () => {
    function Held() {
      const [value, setValue] = useState<never | null>(null)
      return createElement(QuoteCustomerPicker, { value, onChange: (choice) => setValue(choice as never) })
    }
    await act(async () => { root.render(createElement(Held)) })
    const input = document.querySelector<HTMLInputElement>('[data-testid="quote-customer"] input')
    await act(async () => { input!.focus(); input!.click() })
    await type(input, QUOTED)
    expect(words(byTestId("quote-customer-create-company"))).toBe(`${QUOTED} şirkətini yarat`)
    // A person's name gets the marks as before: it brings none of its own.
    await type(input, "Rauf Əliyev")
    expect(words(byTestId("quote-customer-create-person"))).toBe("«Rauf Əliyev» şəxsini yarat")
  })
})
