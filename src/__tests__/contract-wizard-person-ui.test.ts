// @vitest-environment jsdom

import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const push = vi.fn()
vi.mock("next/navigation", () => ({ useRouter: () => ({ push, replace: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }) }))
vi.mock("next-intl", () => ({
  useLocale: () => "az",
  useTranslations: () => {
    const translate = (key: string, values?: Record<string, unknown>) => (values ? `${key}${JSON.stringify(values)}` : key)
    translate.has = () => true
    return translate
  },
}))

import { ContractWizard } from "@/components/contracts/contract-wizard"
import { PersonDocumentPanel } from "@/components/contacts/person-document-panel"
import { PartyContracts } from "@/components/contracts/company-contracts"

/**
 * A contract with a private person by FİN (owner 2026-12-02, mock «Договор с физлицом по FİN»): the wizard's
 * «Физлицо» on step 2, the contact card's «Документ человека» and its «Договоры». On real React in jsdom with the
 * server stood in by `fetch`; keys stand in for the translated words. Every person here is invented.
 */
let container: HTMLDivElement
let root: Root
const sent: Array<{ url: string; method: string; body: Record<string, unknown> | null }> = []

const noBank = { bankName: null, bankAccount: null, bankCode: null, bankSwift: null, bankVoen: null, bankCorrAccount: null }
const document_ = {
  legalName: "Quliyeva Nərmin Elçin qızı",
  kind: "id_card",
  fin: "5JK2P7Q",
  number: "AA 1234567",
  issuedAt: "2019-04-12",
  issuedBy: "ASAN xidmət",
  country: null,
  address: "Bakı, Nəsimi r., Nümunə küç. 1",
  bank: noBank,
}
const card = { id: "c-nermin", fullName: "Nərmin Quliyeva", phone: "+994 50 000 00 01", email: null, document: document_ }

const starters = [
  { key: "service", name: "Xidmət müqaviləsi", description: "Bir tərəf xidmət göstərir", textLang: "az", clauseCount: 10, ownFieldCount: 4, defaultDurationMonths: 12, termFields: ["contract_number", "contract_date", "contract_end_date", "contract_amount", "contract_currency"], forPeople: true },
  { key: "supply", name: "Tədarük müqaviləsi", description: "Şirkətlər arasında", textLang: "az", clauseCount: 11, ownFieldCount: 4, defaultDurationMonths: 12, termFields: ["contract_number", "contract_date"], forPeople: false },
]

const context = {
  our: { name: "«Nümunə» MMC", voen: "1402578361", address: "Bakı", director: "Elvin Məmmədov" },
  ourBanks: [{ id: "settings", label: "Kapital Bank · AZ21…1944" }],
  templates: [{ id: "tpl-1", name: "Xidmət (öz şablonumuz)", description: null, clauseCount: 8, ownFieldCount: 1, defaultDurationMonths: 12, termFields: ["contract_amount", "contract_currency"] }],
  starters,
  suggestedNumber: "2026-015",
  defaultCurrency: "AZN",
  today: "2026-12-02",
  deal: null,
}

let served: Record<string, unknown> = context
/** What the preview says about the template: set by a test to play an own template written for a company. */
let warnings: string[] = []
/** The create's answer, set by a test to play a refusal. */
let createAnswer: { status: number; data: unknown } = { status: 201, data: { success: true, data: { contract: { id: "ctr-9" }, contact: { id: "c-nermin" } } } }
/** The contact card's identity, as GET /api/v1/contacts/[id]/identity answers it. */
let identity: unknown = { success: true, canEdit: true, data: { masked: false, document: document_ } }

beforeEach(() => {
  ;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
  sent.length = 0
  served = context
  warnings = []
  createAnswer = { status: 201, data: { success: true, data: { contract: { id: "ctr-9" }, contact: { id: "c-nermin" } } } }
  identity = { success: true, canEdit: true, data: { masked: false, document: document_ } }
  push.mockReset()
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? "GET"
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null
      sent.push({ url, method, body })
      const json = (data: unknown, status = 200) => ({ ok: status < 400, status, json: async () => data }) as Response
      if (url.startsWith("/api/v1/contracts/wizard/people?q=")) {
        return json({
          success: true,
          data: [{ id: "c-nermin", fullName: "Nərmin Quliyeva", phone: "+994 50 000 00 01", company: null, hasDocument: true, legalName: document_.legalName, fin: "••••P7Q", finMatch: true }],
        })
      }
      if (url === "/api/v1/contracts/wizard/people?id=c-nermin") return json({ success: true, data: card })
      if (url.startsWith("/api/v1/contracts/wizard?")) return json({ success: true, data: served })
      if (url === "/api/v1/contracts/wizard" && body?.preview) {
        const cp = body.counterparty as { name: string }
        return json({
          success: true,
          data: {
            renderedBody: `XİDMƏT MÜQAVİLƏSİ\nfiziki şəxs ${cp.name} (FİN: 5JK2P7Q)`,
            missing: [],
            asked: [],
            standard: ["counterparty_intro", "counterparty_fin"],
            company: null,
            contact: { action: "update", id: "c-nermin", name: cp.name, fields: [] },
            warnings,
            terms: { number: "2026-015", numberTaken: false, date: "2026-12-02", endDate: "2027-12-01", amount: null, currency: "AZN", autoRenew: null },
          },
        })
      }
      if (url === "/api/v1/contracts/wizard") return json(createAnswer.data, createAnswer.status)
      if (url.startsWith("/api/v1/contacts/c-nermin/identity") && method === "GET") return json(identity)
      if (url.startsWith("/api/v1/contacts/c-nermin/identity") && method === "PUT") return json({ success: true })
      if (url.startsWith("/api/v1/contracts/debt?")) return json({ success: true, data: null })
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
const $ = <T extends Element = HTMLElement>(selector: string) => container.querySelector<T>(selector)
const testId = (id: string) => $(`[data-testid="${id}"]`)
const button = (text: string) => [...container.querySelectorAll("button")].find((b) => b.textContent?.includes(text))!
const click = async (el: Element) => { await act(async () => (el as HTMLElement).click()); await flush() }
async function type(id: string, value: string) {
  const input = $<HTMLInputElement>(`#${id}`)!
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!
  await act(async () => {
    setter.call(input, value)
    input.dispatchEvent(new Event("input", { bubbles: true }))
  })
}

describe("the wizard with a private person", () => {
  it("opened from the person's card, step 2 is «Физлицо» filled from the card, and the contract is made for that contact", async () => {
    served = { ...context, person: card }
    await act(async () => root.render(createElement(ContractWizard, { dealId: null, contactId: "c-nermin" })))
    await flush()
    expect(sent[0].url).toBe("/api/v1/contracts/wizard?contact=c-nermin&lang=az")
    await click(button("next"))

    expect(testId("wizard-kind-person")!.getAttribute("aria-checked")).toBe("true")
    expect($<HTMLInputElement>("#wizard-person-name")!.value).toBe("Quliyeva Nərmin Elçin qızı")
    expect($<HTMLInputElement>("#wizard-person-fin")!.value).toBe("5JK2P7Q")
    expect($<HTMLInputElement>("#wizard-person-phone")!.value).toBe("+994 50 000 00 01")
    // the line the contract will open with, in the text's language
    expect(testId("wizard-person-named")!.textContent).toContain(
      "fiziki şəxs Quliyeva Nərmin Elçin qızı (FİN: 5JK2P7Q, şəxsiyyət vəsiqəsi: AA 1234567, 12.04.2019 tarixində ASAN xidmət tərəfindən verilib)",
    )

    await click(button("next"))
    // the template cannot do without an amount: step 3 would keep the person there
    await type("wizard-amount", "900")
    await click(button("check"))
    expect(testId("wizard-contact-plan")!.textContent).toContain("planContactKeep")
    expect(testId("wizard-contact-plan")!.textContent).toContain("personSigns")
    expect(testId("wizard-company-plan")).toBeNull()

    await click(testId("wizard-save-draft")!)
    const create = sent.find((s) => s.url === "/api/v1/contracts/wizard" && s.body?.preview === false)!
    expect(create.body).toMatchObject({
      templateId: "tpl-1",
      companyId: null,
      contactId: "c-nermin",
      counterparty: {
        kind: "person",
        name: "Quliyeva Nərmin Elçin qızı",
        phone: "+994 50 000 00 01",
        email: null,
        saveDocument: true,
        person: { legalName: "Quliyeva Nərmin Elçin qızı", kind: "id_card", fin: "5JK2P7Q", number: "AA 1234567", issuedAt: "2019-04-12", issuedBy: "ASAN xidmət", country: null, address: "Bakı, Nəsimi r., Nümunə küç. 1" },
      },
    })
    expect(create.body).not.toHaveProperty("counterparty.voen")
    expect(push).toHaveBeenCalledWith("/contracts/ctr-9")
  })

  it("finds the person by the whole FİN, shows only its last three signs, and the picked card fills the form", async () => {
    await act(async () => root.render(createElement(ContractWizard, { dealId: null })))
    await flush()
    await click(button("next"))
    expect(testId("wizard-kind-company")!.getAttribute("aria-checked")).toBe("true")
    await click(testId("wizard-kind-person")!)

    await type("wizard-person-search", "5jk2p7q")
    await click(testId("wizard-person-find")!)
    expect(sent.some((s) => s.url === "/api/v1/contracts/wizard/people?q=5jk2p7q")).toBe(true)
    const hits = testId("wizard-person-hits")!
    expect(hits.textContent).toContain("••••P7Q")
    expect(hits.textContent).not.toContain("5JK2P7Q")

    await click(testId("wizard-person-pick-c-nermin")!)
    expect($<HTMLInputElement>("#wizard-person-fin")!.value).toBe("5JK2P7Q")
    expect($<HTMLInputElement>("#wizard-person-address")!.value).toBe("Bakı, Nəsimi r., Nümunə küç. 1")
    await click(button("next"))
    const preview = sent.find((s) => s.url === "/api/v1/contracts/wizard" && s.body?.preview === true)!
    expect(preview.body).toMatchObject({ contactId: "c-nermin", counterparty: { kind: "person", person: { fin: "5JK2P7Q" } } })
  })

  it("does not leave step 2 without a name and a FİN of seven signs, and says why at the field", async () => {
    await act(async () => root.render(createElement(ContractWizard, { dealId: null })))
    await flush()
    await click(button("next"))
    await click(testId("wizard-kind-person")!)
    const onParties = () => testId("wizard-step-parties") !== null
    const said = (id: string) => $(`#${id}`)!.parentElement!.querySelector(':scope > [data-testid="field-problem"]')?.textContent ?? null
    // nothing in red before a try; «Davam et» stays on the step and names the field
    expect(said("wizard-person-name")).toBeNull()
    await click(button("next"))
    expect(onParties()).toBe(true)
    expect(said("wizard-person-name")).toBe("personNameRequired")
    expect(testId("wizard-problems-2")!.textContent).toContain('problemsLeft{"count":1}')

    await type("wizard-person-name", "Həsənov Tural Vüqar oğlu")
    expect(said("wizard-person-name")).toBeNull()
    // an ID card has a FİN
    expect(said("wizard-person-fin")).toBe("personFinRequired")
    await click(button("next"))
    expect(onParties()).toBe(true)
    await type("wizard-person-fin", "5jk2p7qx")
    expect($<HTMLInputElement>("#wizard-person-fin")!.value).toBe("5JK2P7QX")
    expect(testId("wizard-person-fin-problem")!.textContent).toBe('personFinInvalid{"count":8}')
    expect($("#wizard-person-fin")!.getAttribute("aria-invalid")).toBe("true")

    await type("wizard-person-fin", "5jk2p7q")
    expect(testId("wizard-person-fin-problem")).toBeNull()
    expect(testId("wizard-problems-2")).toBeNull()

    // a foreign passport may have no FİN: then it is the number and the country
    await type("wizard-person-fin", "")
    expect(said("wizard-person-fin")).toBe("personFinRequired")
    const kind = $<HTMLSelectElement>("#wizard-person-kind")!
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")!.set!.call(kind, "passport")
      kind.dispatchEvent(new Event("change", { bubbles: true }))
    })
    expect($("#wizard-person-country")).not.toBeNull()
    expect(said("wizard-person-fin")).toBeNull()
    await click(button("next"))
    expect(testId("wizard-step-terms")).not.toBeNull()
  })

  it("«Поставка» is for companies: marked so on step 1, and step 2 sends a person back", async () => {
    served = { ...context, templates: [] }
    await act(async () => root.render(createElement(ContractWizard, { dealId: null })))
    await flush()
    expect(testId("wizard-starter-supply")!.textContent).toContain("companiesOnly")
    expect(testId("wizard-starter-service")!.textContent).not.toContain("companiesOnly")
    await click(testId("wizard-starter-supply")!)
    await click(button("next"))
    await click(testId("wizard-kind-person")!)
    await type("wizard-person-name", "Həsənov Tural Vüqar oğlu")
    await type("wizard-person-fin", "5JK2P7Q")
    expect(testId("wizard-person-template")!.textContent).toBe("errPersonTemplate")
    await click(button("next"))
    expect(testId("wizard-step-parties")).not.toBeNull()
    expect(testId("wizard-problems-2")!.textContent).toContain('problemsLeft{"count":1}')
    // a company is still fine with it
    await click(testId("wizard-kind-company")!)
    expect(testId("wizard-person-template")).toBeNull()
  })

  it("an own template written for a company says so on step 4, with the fields that name a person", async () => {
    served = { ...context, person: card }
    warnings = ["TEMPLATE_NAMES_COMPANY_SIGNER"]
    await act(async () => root.render(createElement(ContractWizard, { dealId: null, contactId: "c-nermin" })))
    await flush()
    await click(button("next"))
    await click(button("next"))
    await type("wizard-amount", "900")
    await click(button("check"))
    const warning = testId("wizard-warning-company-signer")!
    expect(warning.textContent).toContain("warnCompanySigner")
    expect(warning.textContent).toContain("{{counterparty_intro}}")
    expect(warning.textContent).toContain("{{counterparty_fin}}")
    expect(warning.querySelector("a")!.getAttribute("href")).toBe("/contracts/templates/tpl-1")
  })

  it("a person who may not change contacts is told so in words when the contract would make a card", async () => {
    served = { ...context, person: card }
    createAnswer = { status: 403, data: { error: "No right", code: "CONTACT_WRITE_DENIED" } }
    await act(async () => root.render(createElement(ContractWizard, { dealId: null, contactId: "c-nermin" })))
    await flush()
    await click(button("next"))
    await click(button("next"))
    await type("wizard-amount", "900")
    await click(button("check"))
    await click(testId("wizard-save-draft")!)
    expect(container.textContent).toContain("errContactRight")
    expect(push).not.toHaveBeenCalled()
  })
})

describe("«Документ человека» on the contact card", () => {
  it("whole for someone who may change contacts, and changed in place", async () => {
    await act(async () => root.render(createElement(PersonDocumentPanel, { contactId: "c-nermin", contactName: "Nərmin Quliyeva" })))
    await flush()
    expect(testId("person-document-fin")!.textContent).toBe("5JK2P7Q")
    expect(testId("person-document")!.textContent).toContain("Bakı, Nəsimi r., Nümunə küç. 1")
    expect(testId("person-document")!.textContent).toContain("AA 1234567 · 12.04.2019 · ASAN xidmət")

    await click(testId("person-document-edit")!)
    await type("person-doc-fin", "5JK2P7")
    expect(testId("person-document-save")!.hasAttribute("disabled")).toBe(true)
    await type("person-doc-fin", "7ab3cd9")
    await click(testId("person-document-save")!)
    const put = sent.find((s) => s.method === "PUT")!
    expect(put.url).toBe("/api/v1/contacts/c-nermin/identity")
    expect(put.body).toMatchObject({ document: { legalName: "Quliyeva Nərmin Elçin qızı", kind: "id_card", fin: "7AB3CD9", number: "AA 1234567", address: "Bakı, Nəsimi r., Nümunə küç. 1" } })
  })

  it("only the name, the kind and «••••P7Q» for someone who only reads contacts, with nothing to change", async () => {
    identity = { success: true, canEdit: false, data: { masked: true, document: { legalName: document_.legalName, kind: "id_card", fin: "••••P7Q" } } }
    await act(async () => root.render(createElement(PersonDocumentPanel, { contactId: "c-nermin", contactName: "Nərmin Quliyeva" })))
    await flush()
    expect(testId("person-document-fin")!.textContent).toBe("••••P7Q")
    expect(testId("person-document")!.textContent).not.toContain("Nəsimi")
    expect(testId("person-document")!.textContent).toContain("maskedNote")
    expect(testId("person-document-edit")).toBeNull()
  })

  it("draws nothing when there is no document and nobody here may add one", async () => {
    identity = { success: true, canEdit: false, data: null }
    await act(async () => root.render(createElement(PersonDocumentPanel, { contactId: "c-nermin", contactName: "Nərmin Quliyeva" })))
    await flush()
    expect(testId("person-document")).toBeNull()
  })

  it("the person's «Договоры» read the debt by the contact and open the wizard for them", async () => {
    await act(async () => root.render(createElement(PartyContracts, { party: { kind: "contact", id: "c-nermin" }, rows: [] })))
    await flush()
    expect(sent.some((s) => s.url === "/api/v1/contracts/debt?contactId=c-nermin")).toBe(true)
    expect(container.textContent).toContain("emptyPerson")
    expect([...container.querySelectorAll("a")].some((a) => a.getAttribute("href") === "/contracts/new?contact=c-nermin")).toBe(true)
  })
})
