// @vitest-environment jsdom

import { act, createElement, Fragment } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const push = vi.fn()
vi.mock("next/navigation", () => ({ useRouter: () => ({ push, replace: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }) }))
// «Bizim rekvizitlər» in the wizard's sheet reads the role the way the page does
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: { user: { role: "admin" } }, status: "authenticated" }) }))
vi.mock("next-intl", () => ({
  useLocale: () => "az",
  useTranslations: () => {
    const translate = (key: string, values?: Record<string, unknown>) => (values ? `${key}${JSON.stringify(values)}` : key)
    translate.has = () => true
    return translate
  },
}))

import { ContractWizard } from "@/components/contracts/contract-wizard"
import { CompanyForm } from "@/components/company-form"
import { readHint } from "./helpers/hint"

/**
 * «Yeni müqavilə» as the owner's mock has it (2026-11-25): template → parties
 * by VÖEN → terms → check. On real React in jsdom with the server stood in by
 * `fetch`: what the person sees at each step and what is sent. Keys stand in
 * for the translated words.
 */
let container: HTMLDivElement
let root: Root
const sent: Array<{ url: string; body: Record<string, unknown> | null }> = []

const starters = [
  { key: "service", name: "Xidmət müqaviləsi", description: "Bir tərəf xidmət göstərir", textLang: "az", clauseCount: 10, ownFieldCount: 4, defaultDurationMonths: 12, termFields: ["contract_number", "contract_date", "contract_end_date", "contract_amount", "contract_currency"] },
  { key: "nda", name: "Məxfilik haqqında saziş", description: "Danışıqlardan əvvəl", textLang: "az", clauseCount: 7, ownFieldCount: 3, defaultDurationMonths: 24, termFields: ["contract_number", "contract_date", "contract_end_date"] },
]

const context = {
  our: { name: "«Nümunə» MMC", voen: "1402578361", address: "Bakı", director: "Rəşad Rəhimov" },
  ourBanks: [{ id: "settings", label: "Kapital Bank · AZ21…1944" }],
  templates: [{ id: "tpl-1", name: "Alğı-satqı müqaviləsi", description: null, clauseCount: 10, ownFieldCount: 3, defaultDurationMonths: 12, termFields: ["contract_amount", "contract_currency"] }],
  starters,
  suggestedNumber: "2026-014",
  defaultCurrency: "AZN",
  vatRate: 0.18,
  today: "2026-11-30",
  deal: { id: "deal-1", name: "Kaspi — 400 palet", valueAmount: 48000, currency: "AZN", company: null },
}

/** «Bizim rekvizitlər» as GET /api/v1/settings/invoice has them: no VÖEN, no bank. */
const invoiceSettings = {
  companyName: "«Nümunə» MMC", companyVoen: "", companyAddress: "Bakı", companyPhone: "", companyEmail: "",
  bankName: "", bankCode: "", bankSwift: "", bankAccount: "", bankCorrAccount: "", bankVoen: "",
  signerName: "Rəşad Rəhimov", signerTitle: "Direktor", companyStampUrl: "", signerSignatureUrl: "/api/v1/settings/invoice/marks/signature",
  numberPrefix: "INV-", defaultTaxRate: 0.18,
}

/** What the wizard starts from; a test swaps it for an organization with no templates or no deal. */
let served: Record<string, unknown> = context
/** Set by a test to play a number another contract already has. */
let numberTaken = false
/** The director the tax registry names; a test changes it between two checks. */
let registryDirector = "Fərid Qəhrəmanov"
/** Set by a test: the server fails on the preview or on the save with words of its own, and no code. */
let serverBreaks: null | "preview" | "create" = null
/** Set by a test: standard fields the cards left empty, which the server asks of the manager. */
let askedStandard: Array<{ name: string; type: string; required: boolean }> = []
/** What a save of an edited contract changes, as the server would count it (contract-wizard-edit.ts). */
let editPreview: unknown = null

interface SentTerms { number: string | null; date: string | null; endDate: string | null; amount: number | null; currency: string | null; autoRenew?: { months: number; noticeDays: number } | null }

function previewFor(body: Record<string, unknown>) {
  const typed = (body.typed ?? {}) as Record<string, string>
  const terms = body.terms as SentTerms
  const missing = typed.predmet ? [] : ["predmet"]
  return {
    renderedBody: `ALĞI-SATQI\n«Kaspi Logistika» MMC alır: ${typed.predmet ?? "________"}.\n\nTƏRƏFLƏRİN REKVİZİTLƏRİ`,
    missing,
    asked: [
      { name: "we_sell", type: "boolean", required: false, default: true, label: "Malı biz satırıq" },
      { name: "predmet", type: "string", required: true, label: "Müqavilənin predmeti", placeholder: "məs.: ofis kreslosu" },
      // a term the text needs and nobody filled comes back as «asked»: the wizard shows it in its own block, not here
      ...(terms.amount === null ? [{ name: "contract_amount", type: "string", required: true }] : []),
      ...askedStandard,
    ],
    standard: ["counterparty_name", "contract_number", "contract_date", ...(terms.amount === null ? [] : ["contract_amount"]), "contract_currency"],
    company: { action: "update", id: "co-kaspi", name: "Kaspi", fields: ["director", "bankAccount"] },
    ...(body.contractId ? { edit: editPreview } : {}),
    terms: {
      number: terms.number ?? "2026-014", numberTaken, date: terms.date, endDate: terms.endDate, amount: terms.amount, currency: terms.currency, autoRenew: terms.autoRenew ?? null,
      // a contract in two parts: the server's own count (src/lib/clm/contract-parts.ts)
      ...((terms as { parts?: unknown }).parts
        ? { amount: 22684.32, parts: { oneTime: { totalAmount: 6372, discountPct: 10 }, monthly: { totalAmount: 1359.36, discountPct: 4 }, invoices: { count: 12, open: false, first: "2026-12-10", last: "2027-11-10" }, shares: [3823.2, 2548.8], problem: null } }
        : {}),
    },
  }
}

beforeEach(() => {
  ;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
  sent.length = 0
  served = context
  numberTaken = false
  registryDirector = "Fərid Qəhrəmanov"
  serverBreaks = null
  askedStandard = []
  editPreview = null
  push.mockReset()
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null
      sent.push({ url, body })
      const json = (data: unknown, status = 200) => ({ ok: status < 400, status, json: async () => data }) as Response
      if (url.startsWith("/api/v1/contracts/wizard") && !init) return json({ success: true, data: served })
      // the contracts module's own lookup and check: the registry's card, the check, and the company the CRM has, with its bank
      if (url === "/api/v1/contracts/wizard/registry-check") {
        const card = { voen: "1307137771", name: "«Kaspi Logistika» MMC", legalForm: "MMC", legalAddress: "Bakı, Xətai r.", director: registryDirector, active: true, vatPayer: true }
        return json({
          success: true,
          data: {
            card,
            check: {
              voen: String(body?.voen),
              facts: { voen: String(body?.voen), card, risky: { listed: false, since: null }, changes: [], debt: { amount: 0, asOf: "2026-11-29" } },
              questions: 0,
              checkedAt: "2026-11-30T09:00:00.000Z",
              checkedBy: { id: "u-1", name: "Aytən Quliyeva" },
            },
            duplicate: { id: "co-kaspi", name: "Kaspi", address: null, director: null, bankName: "ABB", bankAccount: "AZ77IBAZ3801", bankCode: null, bankSwift: null, bankVoen: null, bankCorrAccount: null },
          },
        })
      }
      if (url === "/api/v1/settings/invoice" && !init) return json({ success: true, data: invoiceSettings })
      if (url === "/api/v1/settings/invoice" && init?.method === "PUT") {
        // what the wizard reads next is what was saved: our side complete, the settings bank offered
        served = { ...served, our: { ...context.our, voen: body?.companyVoen ?? null }, ourBanks: [{ id: "settings", label: `${body?.bankName} · ${body?.bankAccount}` }] }
        return json({ success: true, data: { ...invoiceSettings, ...body } })
      }
      if (url === "/api/v1/contracts/wizard" && serverBreaks === (body?.preview ? "preview" : "create")) return json({ success: false, error: "Internal server error" }, 500)
      if (url === "/api/v1/contracts/wizard" && body?.preview) return json({ success: true, data: previewFor(body) })
      if (url === "/api/v1/contracts/wizard" && body?.contractId) {
        return json({ success: true, data: { contract: { id: body.contractId }, changed: true, returnedToDraft: true, versionNo: 3, protocol: null } })
      }
      if (url === "/api/v1/contracts/wizard") return json({ success: true, data: { contract: { id: "ctr-1" }, company: { id: "co-kaspi" } } }, 201)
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
const button = (text: string) => [...container.querySelectorAll("button")].find((b) => b.textContent?.includes(text))!
const click = async (el: Element) => { await act(async () => (el as HTMLElement).click()); await flush() }
async function type(id: string, value: string) {
  const input = container.querySelector<HTMLInputElement>(`#${id}`)!
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!
  await act(async () => {
    setter.call(input, value)
    input.dispatchEvent(new Event("input", { bubbles: true }))
  })
}

/** An input found by its test id — the lines of a contract's parts have no ids of their own. */
async function typeIn(testId: string, value: string) {
  const input = container.querySelector<HTMLInputElement>(`[data-testid="${testId}"]`)!
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!
  await act(async () => {
    setter.call(input, value)
    input.dispatchEvent(new Event("input", { bubbles: true }))
  })
}

async function choose(id: string, value: string) {
  const select = container.querySelector<HTMLSelectElement>(`#${id}`)!
  const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")!.set!
  await act(async () => {
    setter.call(select, value)
    select.dispatchEvent(new Event("change", { bubbles: true }))
  })
}

/** The line said in red under a field after a try (field-problem.tsx): the field's own block, or the one around it. */
function problemUnder(id: string): string | null {
  let node = container.querySelector(`#${id}`)?.parentElement ?? null
  for (let i = 0; i < 3 && node; i++, node = node.parentElement) {
    const found = node.querySelector(':scope > [data-testid="field-problem"]')
    if (found) return found.textContent
  }
  return null
}

async function toStepFour() {
  await act(async () => root.render(createElement(ContractWizard, { dealId: "deal-1" })))
  await flush()
  await click(container.querySelector('[data-testid="wizard-template-tpl-1"]')!)
  await click(button("next"))
  await type("wizard-voen", "1307137771")
  await click(container.querySelector('[data-testid="wizard-lookup"]')!)
  await click(button("next"))
  await type("wizard-var-predmet", "Taxta palet")
  await click(button("check"))
}

describe("the contract wizard", () => {
  it("starts from the deal and shows the library's templates with how many fields a person fills", async () => {
    await act(async () => root.render(createElement(ContractWizard, { dealId: "deal-1" })))
    await flush()
    expect(sent[0].url).toBe("/api/v1/contracts/wizard?deal=deal-1&lang=az")
    const card = container.querySelector('[data-testid="wizard-template-tpl-1"]')!
    expect(card.textContent).toContain('templateMeta{"clauses":10,"fields":3}')
    // the organization's own template is what the wizard starts on; the ready-made ones stand below it
    expect(card.getAttribute("aria-pressed")).toBe("true")
    expect(container.querySelector('[data-testid="wizard-own-templates"]')?.textContent).toContain("ownTemplates")
    expect(container.querySelector('[data-testid="wizard-starter-service"]')?.getAttribute("aria-pressed")).toBe("false")
    expect(container.querySelector('[data-testid="wizard-template-blank"]')).not.toBeNull()
    expect(container.textContent).toContain("Kaspi — 400 palet")
  })

  it("«Новый договор по шаблону» right after a template is saved starts on that template; one it does not know — as usual", async () => {
    served = { ...context, templates: [{ ...context.templates[0], id: "tpl-0", name: "Köhnə" }, ...context.templates] }
    await act(async () => root.render(createElement(ContractWizard, { dealId: null, templateId: "tpl-1" })))
    await flush()
    expect(container.querySelector('[data-testid="wizard-template-tpl-1"]')?.getAttribute("aria-pressed")).toBe("true")
    expect(container.querySelector('[data-testid="wizard-template-tpl-0"]')?.getAttribute("aria-pressed")).toBe("false")

    await act(async () => root.unmount())
    root = createRoot(container)
    await act(async () => root.render(createElement(ContractWizard, { dealId: null, templateId: "tpl-gone" })))
    await flush()
    expect(container.querySelector('[data-testid="wizard-template-tpl-0"]')?.getAttribute("aria-pressed")).toBe("true")
  })

  it("an organization with no templates of its own starts on a ready-made one, and the contract is made from it", async () => {
    served = { ...context, templates: [], deal: null }
    await act(async () => root.render(createElement(ContractWizard, { dealId: null })))
    await flush()
    expect(sent[0].url).toBe("/api/v1/contracts/wizard?lang=az")
    expect(container.querySelector('[data-testid="wizard-own-templates"]')).toBeNull()
    const starter = container.querySelector('[data-testid="wizard-starter-service"]')!
    expect(starter.getAttribute("aria-pressed")).toBe("true")
    expect(starter.textContent).toContain("Xidmət müqaviləsi")
    expect(starter.textContent).toContain("Bir tərəf xidmət göstərir")
    expect(container.querySelector('[data-testid="wizard-starters"]')?.textContent).toContain("starterNote")

    await click(container.querySelector('[data-testid="wizard-starter-nda"]')!)
    await click(button("next"))
    await type("wizard-name", "«Kaspi Logistika» MMC")
    await click(button("next"))
    // the saziş's usual term is two years: the end date follows the template picked
    expect(container.querySelector<HTMLInputElement>("#wizard-end-date")!.value).toBe("2028-11-29")
    const preview = sent.find((s) => s.url === "/api/v1/contracts/wizard" && s.body?.preview === true)!
    expect(preview.body).toMatchObject({ templateId: null, starter: "nda", dealId: null })
  })

  it("an organization's own wording of a ready-made template stands in its place among them, the same card (owner 2026-12-09)", async () => {
    // «Xidmət müqaviləsi» replaced by the organization's Word contract: the server offers the others and names the
    // wording's place; its own other template stays above, apart
    served = {
      ...context,
      templates: [
        { id: "tpl-word", name: "Xidmət müqaviləsi", description: null, clauseCount: 12, ownFieldCount: 0, ready: { key: "service", order: 0, description: "Bir tərəf xidmət göstərir" } },
        ...context.templates,
      ],
      starters: [{ ...starters[1], order: 6 }],
      deal: null,
    }
    await act(async () => root.render(createElement(ContractWizard, { dealId: null })))
    await flush()
    const ready = container.querySelector('[data-testid="wizard-starters"]')!
    const cards = [...ready.querySelectorAll("button")].map((b) => b.getAttribute("data-testid"))
    expect(cards).toEqual(["wizard-template-tpl-word", "wizard-starter-nda", "wizard-template-blank"])
    const mine = ready.querySelector('[data-testid="wizard-template-tpl-word"]')!
    // the ready-made one's words, the «your text» mark and the same full-height card as its neighbours
    expect(mine.textContent).toContain("starterMine")
    expect(mine.textContent).toContain("Bir tərəf xidmət göstərir")
    const shape = (el: Element) => el.className.replace("border-primary bg-primary/5", "").trim()
    expect(shape(mine)).toBe(shape(ready.querySelector('[data-testid="wizard-starter-nda"]')!))
    // the own template with no ready-made one behind it stays among «Sizin şablonlar», on the same card
    const own = container.querySelector('[data-testid="wizard-own-templates"]')!
    expect([...own.querySelectorAll("button")].map((b) => b.getAttribute("data-testid"))).toEqual(["wizard-template-tpl-1"])
    expect(own.querySelector('[data-testid="wizard-template-tpl-1"]')!.className).toContain("h-full")

    await click(mine)
    await click(button("next"))
    await type("wizard-name", "«Kaspi Logistika» MMC")
    await click(button("next"))
    expect(sent.find((x) => x.url === "/api/v1/contracts/wizard" && x.body?.preview === true)!.body).toMatchObject({ templateId: "tpl-word", starter: null })
  })

  it("opened from the company's «Договоры» tab, the counterparty is that company and the contract is made for it", async () => {
    served = {
      ...context,
      deal: null,
      company: { id: "co-kaspi", name: "Kaspi", voen: "1307137771", address: "Bakı, Xətai r.", director: "Fərid Qəhrəmanov", bank: { bankName: "ABB", bankAccount: "AZ77IBAZ3801", bankCode: null, bankSwift: null, bankVoen: null, bankCorrAccount: null } },
    }
    await act(async () => root.render(createElement(ContractWizard, { dealId: null, companyId: "co-kaspi" })))
    await flush()
    expect(sent[0].url).toBe("/api/v1/contracts/wizard?company=co-kaspi&lang=az")
    await click(button("next"))
    expect(container.querySelector<HTMLInputElement>("#wizard-name")!.value).toBe("Kaspi")
    await click(button("next"))
    const preview = sent.find((s) => s.url === "/api/v1/contracts/wizard" && s.body?.preview === true)!
    expect(preview.body).toMatchObject({ companyId: "co-kaspi", dealId: null, counterparty: { voen: "1307137771", name: "Kaspi" } })
  })

  it("by VÖEN fills the counterparty from the registry and its bank from the card the CRM already has", async () => {
    await act(async () => root.render(createElement(ContractWizard, { dealId: "deal-1" })))
    await flush()
    await click(button("next"))
    await type("wizard-voen", "1307137771")
    const lookup = container.querySelector('[data-testid="wizard-lookup"]')!
    expect(lookup.textContent).toBe("lookupCheck")
    expect(await readHint(lookup.closest("span") ?? lookup)).toBe("lookupCheckHint")
    // before the press the panel already names the six things it will ask
    expect(container.querySelectorAll('[data-testid^="tax-check-wait-"]')).toHaveLength(6)
    await click(lookup)

    expect(sent.find((s) => s.url === "/api/v1/contracts/wizard/registry-check")?.body).toEqual({ voen: "1307137771" })
    // nothing of the CRM module: an organization with Contracts alone fills by VÖEN too
    expect(sent.some((s) => s.url.startsWith("/api/v1/companies"))).toBe(false)
    // the contract names the company as the registry does; the card «Kaspi» is not renamed (server: companyChanges)
    expect(container.querySelector<HTMLInputElement>("#wizard-name")!.value).toBe("«Kaspi Logistika» MMC")
    expect(container.querySelector<HTMLInputElement>("#wizard-address")!.value).toBe("Bakı, Xətai r.")
    expect(container.querySelector<HTMLInputElement>("#wizard-director")!.value).toBe("Fərid Qəhrəmanov")
    expect(container.querySelector<HTMLInputElement>("#wizard-bankAccount")!.value).toBe("AZ77IBAZ3801")
    // the check beside the fields: no questions, the signer is the registry's director
    expect(container.querySelector('[data-testid="tax-check-verdict"]')?.getAttribute("data-tone")).toBe("ok")
    expect(container.querySelector('[data-testid="tax-check-row-representative"]')?.getAttribute("data-state")).toBe("good")
    expect(container.querySelector('[data-testid="tax-check-row-vat"]')?.textContent).toContain("vatYes")
    expect(container.querySelector('[data-testid="tax-check-when"]')?.textContent).toContain("Aytən Quliyeva")
    expect(container.querySelector('[data-testid="wizard-company-known"]')).not.toBeNull()
  })

  it("the check: another signer is a question with «Сделать подписантом»; «Проверить снова» keeps what was typed", async () => {
    await act(async () => root.render(createElement(ContractWizard, { dealId: "deal-1" })))
    await flush()
    await click(button("next"))
    await type("wizard-voen", "1307137771")
    await click(container.querySelector('[data-testid="wizard-lookup"]')!)
    // the person signs by power of attorney: another name in the signer's field
    await type("wizard-director", "Leyla Əliyeva")
    expect(container.querySelector('[data-testid="tax-check-row-representative"]')?.getAttribute("data-state")).toBe("warn")
    expect(container.querySelector('[data-testid="tax-check-verdict"]')?.getAttribute("data-tone")).toBe("ask")

    // asked again, the registry has a new director: the field the person typed stays, the panel says it differs
    registryDirector = "Elnur Həsənov"
    await click(container.querySelector('[data-testid="tax-check-recheck"]')!)
    expect(sent.filter((s) => s.url === "/api/v1/contracts/wizard/registry-check")).toHaveLength(2)
    expect(container.querySelector<HTMLInputElement>("#wizard-director")!.value).toBe("Leyla Əliyeva")
    expect(container.querySelector<HTMLInputElement>("#wizard-name")!.value).toBe("«Kaspi Logistika» MMC")
    expect(container.querySelector('[data-testid="tax-check-row-representative"]')?.textContent).toContain("Elnur Həsənov")

    await click(container.querySelector('[data-testid="tax-check-make-signer"]')!)
    expect(container.querySelector<HTMLInputElement>("#wizard-director")!.value).toBe("Elnur Həsənov")
    expect(container.querySelector('[data-testid="tax-check-row-representative"]')?.getAttribute("data-state")).toBe("good")
    expect(container.querySelector('[data-testid="tax-check-verdict"]')?.getAttribute("data-tone")).toBe("ok")

    // another VÖEN typed: the old answer is not shown for it; Enter asks again
    await type("wizard-voen", "1307137772")
    expect(container.querySelector('[data-testid="tax-check"]')?.getAttribute("data-state")).toBe("idle")
    await act(async () => {
      container.querySelector<HTMLInputElement>("#wizard-voen")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }))
    })
    await flush()
    expect(sent.filter((s) => s.url === "/api/v1/contracts/wizard/registry-check").at(-1)?.body).toEqual({ voen: "1307137772" })
  })

  it("a VÖEN that is not ten digits is said under the field, and the registry is not asked", async () => {
    await act(async () => root.render(createElement(ContractWizard, { dealId: "deal-1" })))
    await flush()
    await click(button("next"))
    await type("wizard-voen", "13071")
    await click(container.querySelector('[data-testid="wizard-lookup"]')!)
    expect(container.querySelector('[data-testid="wizard-voen-error"]')?.textContent).toBe("errVoen")
    expect(container.querySelector("#wizard-voen")?.getAttribute("aria-invalid")).toBe("true")
    expect(sent.some((s) => s.url === "/api/v1/contracts/wizard/registry-check")).toBe(false)
  })

  it("asks on step 3 only for the template's own field, by its label, and says it is still empty", async () => {
    await act(async () => root.render(createElement(ContractWizard, { dealId: "deal-1" })))
    await flush()
    await click(button("next"))
    await type("wizard-name", "«Kaspi Logistika» MMC")
    await click(button("next"))
    const terms = container.querySelector('[data-testid="wizard-step-terms"]')!
    // the contract's own terms, then the template's two questions — and no field of the text shown twice
    expect([...terms.querySelectorAll("input")].map((i) => i.id)).toEqual(["wizard-number", "wizard-date", "wizard-end-date", "wizard-amount", "wizard-auto-renew", "wizard-var-we_sell", "wizard-var-predmet"])
    expect(terms.textContent).toContain("Müqavilənin predmeti")
    // the field's technical name is a hover for the template's author, not a line a manager reads
    expect(terms.textContent).not.toContain("{{")
    expect(container.querySelector('label[for="wizard-var-predmet"]')?.getAttribute("title")).toBe("{{predmet}}")
    expect(container.querySelector<HTMLInputElement>("#wizard-var-predmet")!.placeholder).toBe("məs.: ofis kreslosu")
    // a yes/no question shows the template's own answer until a person changes it
    expect(container.querySelector<HTMLInputElement>("#wizard-var-we_sell")!.checked).toBe(true)
    expect(container.querySelector('[data-testid="wizard-filled-count"]')?.textContent).toBe('filledCount{"filled":2,"total":3}')
    // nothing is said in red before the person tries to go on (owner 2026-12-09)
    expect(container.querySelector('[data-testid="field-problem"]')).toBeNull()
    expect(container.querySelector('[data-testid="wizard-missing"]')).toBeNull()
    // «Yoxlamaya keç» with the field empty: the step stays, and the field itself says it — not a line at the bottom
    await click(button("check"))
    expect(container.querySelector('[data-testid="wizard-step-terms"]')).not.toBeNull()
    expect(problemUnder("wizard-var-predmet")).toBe("problemFill")
    expect(container.querySelector("#wizard-var-predmet")!.getAttribute("aria-invalid")).toBe("true")
    expect(container.querySelector('[data-testid="wizard-tab-problems-3"]')?.textContent).toBe("1")
    expect(container.querySelector('[data-testid="wizard-problems-3"]')?.textContent).toContain('problemsLeft{"count":1}')
    // and it clears as it is filled
    await type("wizard-var-predmet", "Taxta palet")
    expect(problemUnder("wizard-var-predmet")).toBeNull()
    expect(container.querySelector('[data-testid="wizard-problems-3"]')).toBeNull()
  })

  it("the client's e-mail the card has not got is asked by the name the template page gives it, as an address (2026-12-09)", async () => {
    askedStandard = [{ name: "counterparty_email", type: "string", required: true }]
    await act(async () => root.render(createElement(ContractWizard, { dealId: "deal-1" })))
    await flush()
    await click(button("next"))
    await type("wizard-name", "«Kaspi Logistika» MMC")
    await click(button("next"))
    expect(container.querySelector('label[for="wizard-var-counterparty_email"]')?.textContent).toBe("stdSideCounterparty · stdPart_email *")
    expect(container.querySelector<HTMLInputElement>("#wizard-var-counterparty_email")!.type).toBe("email")
    await click(button("check"))
    expect(problemUnder("wizard-var-counterparty_email")).toBe("problemFill")
    await type("wizard-var-counterparty_email", "office@kaspi.az")
    await type("wizard-var-predmet", "Taxta palet")
    await click(button("check"))
    expect(sent.at(-1)?.body?.typed).toMatchObject({ counterparty_email: "office@kaspi.az" })
  })

  it("step 3 asks the number, the date, the end and the amount, filled with what the CRM already knows", async () => {
    await act(async () => root.render(createElement(ContractWizard, { dealId: "deal-1" })))
    await flush()
    await click(button("next"))
    await type("wizard-name", "«Kaspi Logistika» MMC")
    await click(button("next"))
    const value = (id: string) => container.querySelector<HTMLInputElement | HTMLSelectElement>(`#${id}`)!.value
    expect(value("wizard-number")).toBe("2026-014")
    expect(value("wizard-date")).toBe("2026-11-30")
    // a year from the contract's date, as the template's usual term has it
    expect(value("wizard-end-date")).toBe("2027-11-29")
    expect(value("wizard-amount")).toBe("48000")
    expect(value("wizard-currency")).toBe("AZN")
    // this template's text names the amount: the field says so
    // the amount is what the client pays: the label says VAT is inside it
    expect(container.querySelector('label[for="wizard-amount"]')?.textContent).toBe("termAmounttermAmountVat *")
    expect(container.querySelector('[data-testid="wizard-terms-block"]')?.textContent).toContain("termAmountNeeded")

    // the offered number is not sent: the server picks the next free one again
    const first = sent.find((s) => s.url === "/api/v1/contracts/wizard" && s.body?.preview === true)!
    expect(first.body?.terms).toEqual({ number: null, date: "2026-11-30", endDate: "2027-11-29", amount: 48000, currency: "AZN", autoRenew: null })

    // a person's own number, date and amount are sent as typed; the end date they set no longer follows the date
    await type("wizard-number", "İC-7")
    await type("wizard-end-date", "2027-06-30")
    await type("wizard-date", "2026-12-01")
    await type("wizard-amount", "1250.5")
    await type("wizard-var-predmet", "Taxta palet")
    await click(button("check"))
    const last = sent.filter((s) => s.url === "/api/v1/contracts/wizard" && s.body?.preview === true).at(-1)!
    expect(last.body?.terms).toEqual({ number: "İC-7", date: "2026-12-01", endDate: "2027-06-30", amount: 1250.5, currency: "AZN", autoRenew: null })
    expect(container.querySelector('[data-testid="wizard-terms-summary"]')?.textContent).toBe("№ İC-7 · 01.12.2026 — 30.06.2027 · 1 250,50 AZN")
  })

  it("a contract in two parts: the amount is counted from them as they are typed, and Əlavə №1 is named on the check", async () => {
    await act(async () => root.render(createElement(ContractWizard, { dealId: "deal-1" })))
    await flush()
    await click(button("next"))
    await type("wizard-name", "«Kaspi Logistika» MMC")
    await click(button("next"))
    await type("wizard-date", "2026-12-10")
    await type("wizard-end-date", "2027-12-09")
    await click(container.querySelector('[data-testid="wizard-pay-mode-parts"]')!)
    const q = (testId: string) => container.querySelector(`[data-testid="${testId}"]`)
    // the organization's VAT and the contract's own day: twelve months, twelve invoices
    expect(container.querySelector<HTMLSelectElement>("#parts-vat")!.value).toBe("18")
    expect(container.querySelector<HTMLSelectElement>("#parts-billing-day")!.value).toBe("10")
    // the amount is no longer typed: it is counted below
    expect(container.querySelector<HTMLInputElement>("#wizard-amount")!.readOnly).toBe(true)

    await typeIn("parts-one_time-name-0", "Quraşdırma və tətbiq")
    await typeIn("parts-one_time-price-0", "6000")
    await typeIn("parts-one_time-discount", "10")
    await typeIn("parts-monthly-name-0", "Lisenziya")
    await typeIn("parts-monthly-quantity-0", "3")
    await typeIn("parts-monthly-price-0", "250")
    await click(q("parts-monthly-add")!)
    await typeIn("parts-monthly-name-1", "Dəstək")
    await typeIn("parts-monthly-price-1", "450")
    await typeIn("parts-monthly-discount", "4")
    // 60 % at signing alone is not the whole of it: the check waits, and says why at the share itself
    await typeIn("parts-stage-percent-0", "60")
    await type("wizard-var-predmet", "Proqram təminatı")
    await click(q("wizard-to-check")!)
    expect(q("wizard-step-terms")).not.toBeNull()
    expect(q("parts-stage-problem-0")?.textContent).toBe("probStagesSum")
    expect(q("parts-stage-percent-0")!.getAttribute("aria-invalid")).toBe("true")
    expect(q("wizard-problems-3")?.textContent).toContain('problemsLeft{"count":1}')
    // the next share takes what is left, after the act
    await click(q("parts-stage-add")!)
    expect(container.querySelector<HTMLInputElement>('[data-testid="parts-stage-percent-1"]')!.value).toBe("40")
    expect(container.querySelector<HTMLSelectElement>('[data-testid="parts-stage-when-1"]')!.value).toBe("act")
    expect(q("parts-stage-problem-0")).toBeNull()
    expect(q("wizard-problems-3")).toBeNull()

    // each part after its own discount: 6 000 − 10 % + 18 % = 6 372; a month 1 200 − 4 % + 18 % = 1 359,36
    expect(q("parts-one_time-totals")?.textContent).toContain('rowDiscount 10 %-600,00 AZN')
    expect(q("parts-monthly-totals")?.textContent).toContain('rowTotalMonthly1 359,36 AZN')
    expect(q("parts-stage-amount-0")?.textContent).toBe("3 823,20 AZN")
    expect(q("parts-invoices")?.textContent).toBe('invoicesCount{"count":12,"first":"10.12.2026","last":"10.11.2027"}')
    expect(q("parts-amount")?.textContent).toBe('summaryAmount{"amount":"22 684,32 AZN"}')
    expect(container.querySelector<HTMLInputElement>("#wizard-amount")!.value).toBe("22 684,32")

    await type("wizard-var-predmet", "Proqram təminatı")
    await click(button("check"))
    const last = sent.filter((s) => s.url === "/api/v1/contracts/wizard" && s.body?.preview === true).at(-1)!
    // the amount typed is not sent: the server counts it from the parts
    expect(last.body?.terms).toEqual({
      number: null,
      date: "2026-12-10",
      endDate: "2027-12-09",
      amount: null,
      currency: "AZN",
      autoRenew: null,
      parts: {
        vatRate: 0.18,
        oneTime: {
          lines: [{ name: "Quraşdırma və tətbiq", quantity: 1, unitPrice: 6000 }],
          discountPct: 10,
          stages: [{ percent: 60, trigger: "signed", eventText: null }, { percent: 40, trigger: "act", eventText: null }],
        },
        monthly: {
          lines: [{ name: "Lisenziya", quantity: 3, unitPrice: 250 }, { name: "Dəstək", quantity: 1, unitPrice: 450 }],
          discountPct: 4,
          billingDay: 10,
          paymentDays: 10,
        },
      },
    })
    const plan = q("wizard-parts-plan")!.textContent!
    expect(plan).toContain("planProtocol")
    expect(plan).toContain('planOneTime{"amount":"6 372,00 AZN"}')
    expect(plan).toContain('planMonthly{"amount":"1 359,36 AZN","day":10,"count":12}')
    expect(plan).toContain("planWhenSigned")
    expect(plan).toContain("planWhenAct")
    expect(q("wizard-terms-summary")?.textContent).toContain("22 684,32 AZN")
  })

  it("names the amount as missing while a template that needs it has none, by the person's latest typing", async () => {
    served = { ...context, deal: null }
    await act(async () => root.render(createElement(ContractWizard, { dealId: null })))
    await flush()
    await click(button("next"))
    await type("wizard-name", "«Kaspi Logistika» MMC")
    await click(button("next"))
    expect(container.querySelector<HTMLInputElement>("#wizard-amount")!.value).toBe("")
    // the empty amount came back from the server as a field to ask — it is not drawn as a second input
    expect(container.querySelector("#wizard-var-contract_amount")).toBeNull()
    await click(button("check"))
    expect(problemUnder("wizard-amount")).toBe("problemFill")
    await type("wizard-amount", "900")
    expect(problemUnder("wizard-amount")).toBeNull()
    await type("wizard-end-date", "")
    await type("wizard-var-predmet", "Taxta palet")
    await click(button("check"))
    // an emptied end date is a contract without one
    expect(container.querySelector('[data-testid="wizard-terms-summary"]')?.textContent).toBe("№ 2026-014 · 30.11.2026 · termsNoEnd · 900,00 AZN")
  })

  it("a number another contract already has stops the draft, with the reason", async () => {
    numberTaken = true
    await toStepFour()
    expect(container.querySelector('[data-testid="wizard-number-taken"]')?.textContent).toBe("errNumberTaken")
    expect(container.querySelector<HTMLButtonElement>('[data-testid="wizard-save-draft"]')!.disabled).toBe(true)
    expect(container.querySelector<HTMLButtonElement>('[data-testid="wizard-send-approval"]')!.disabled).toBe(true)
  })

  it("step 4 shows the document and what the company card gains, then saves a draft", async () => {
    await toStepFour()
    expect(container.querySelector('[data-testid="wizard-document"]')?.textContent).toContain("alır: Taxta palet.")
    expect(container.querySelector('[data-testid="wizard-company-plan"]')?.textContent).toContain("planUpdate")

    const save = container.querySelector('[data-testid="wizard-save-draft"]')!
    expect(await readHint(save.closest("span") ?? save)).toBe("saveDraftHint")
    await click(save)
    const create = sent.find((s) => s.url === "/api/v1/contracts/wizard" && s.body?.preview === false)!
    expect(create.body).toMatchObject({
      templateId: "tpl-1",
      starter: null,
      terms: { number: null, date: "2026-11-30", endDate: "2027-11-29", amount: 48000, currency: "AZN" },
      dealId: "deal-1",
      companyId: "co-kaspi",
      counterparty: { voen: "1307137771", name: "«Kaspi Logistika» MMC", bank: { bankAccount: "AZ77IBAZ3801", bankName: "ABB" }, saveBank: true },
      ourBank: "settings",
      typed: { predmet: "Taxta palet" },
      lang: "az",
    })
    expect(push).toHaveBeenCalledWith("/contracts/ctr-1")
  })

  it("«send for approval» opens the contract with its approval window", async () => {
    await toStepFour()
    await click(container.querySelector('[data-testid="wizard-send-approval"]')!)
    expect(push).toHaveBeenCalledWith("/contracts/ctr-1?approve=1")
  })
})

// Audit 2026-12-05: what a person typed is not lost to a stray click, and the server's own English is not shown.
describe("leaving the wizard, and a failure the server has no code for", () => {
  const dialogSays = (text: string) => [...document.body.querySelectorAll("[role='dialog']")].some((el) => el.textContent?.includes(text))
  const inDialog = (text: string) => [...document.body.querySelectorAll("button")].find((b) => b.textContent?.trim() === text)!

  it("a link away asks first once something was typed; an untouched wizard lets it go", async () => {
    const passed: boolean[] = []
    const recordLink = (e: Event) => {
      if (!(e.target as Element | null)?.closest?.("a[href]")) return
      passed.push(!e.defaultPrevented)
      e.preventDefault()
    }
    window.addEventListener("click", recordLink)
    try {
      // the link stands where the page has it — outside the wizard itself
      await act(async () => root.render(createElement(Fragment, null, createElement("a", { href: "/contracts", id: "away" }, "back"), createElement(ContractWizard, { dealId: "deal-1" }))))
      await flush()
      const away = () => container.querySelector("#away")!
      // choosing a template is not typing: nothing to lose yet
      await click(container.querySelector('[data-testid="wizard-template-tpl-1"]')!)
      await click(away())
      expect(passed).toEqual([true])
      expect(dialogSays("leaveTitle")).toBe(false)

      await click(button("next"))
      await type("wizard-voen", "1307137771")
      await click(away())
      expect(passed).toEqual([true])
      expect(dialogSays("leaveTitle")).toBe(true)
      expect(push).not.toHaveBeenCalled()
      await click(inDialog("cancel"))
      expect(container.querySelector<HTMLInputElement>("#wizard-voen")!.value).toBe("1307137771")

      await click(away())
      await click(inDialog("leaveConfirm"))
      expect(push).toHaveBeenCalledWith("/contracts")
    } finally {
      window.removeEventListener("click", recordLink)
    }
  })

  it("the contract made, the wizard leaves by itself without asking", async () => {
    await toStepFour()
    await click(container.querySelector('[data-testid="wizard-save-draft"]')!)
    expect(push).toHaveBeenCalledWith("/contracts/ctr-1")
    expect(dialogSays("leaveTitle")).toBe(false)
  })

  it("a preview the server failed with its own words reads in ours", async () => {
    serverBreaks = "preview"
    await act(async () => root.render(createElement(ContractWizard, { dealId: "deal-1" })))
    await flush()
    await click(container.querySelector('[data-testid="wizard-template-tpl-1"]')!)
    await click(button("next"))
    await type("wizard-voen", "1307137771")
    await click(container.querySelector('[data-testid="wizard-lookup"]')!)
    // step 3 asks the server what the template still needs
    await click(button("next"))
    expect(sent.some((s) => s.url === "/api/v1/contracts/wizard" && s.body?.preview === true)).toBe(true)
    expect(container.textContent).toContain("errPreview")
    expect(container.textContent).not.toContain("Internal server error")
  })

  it("a save the server failed with its own words reads in ours, and the wizard stays", async () => {
    await toStepFour()
    serverBreaks = "create"
    await click(container.querySelector('[data-testid="wizard-save-draft"]')!)
    expect(container.textContent).toContain("errCreate")
    expect(container.textContent).not.toContain("Internal server error")
    expect(push).not.toHaveBeenCalled()
  })
})

describe("the wizard's «renews by itself»", () => {
  const previews = () => sent.filter((s) => s.url === "/api/v1/contracts/wizard" && s.body?.preview === true)
  const box = () => container.querySelector<HTMLInputElement>("#wizard-auto-renew")!
  const block = () => container.querySelector('[data-testid="wizard-auto-renew"]')!
  /** An organization with no templates of its own: the wizard starts on the ready-made service contract, whose text has the clause. */
  async function toTerms(starter?: string) {
    served = { ...context, templates: [], deal: null, starters: starters.map((s) => (s.key === "service" ? { ...s, autoRenewClause: true } : s)) }
    await act(async () => root.render(createElement(ContractWizard, { dealId: null })))
    await flush()
    if (starter) await click(container.querySelector(`[data-testid="wizard-starter-${starter}"]`)!)
    await click(button("next"))
    await type("wizard-name", "«Kaspi Logistika» MMC")
    await click(button("next"))
  }

  it("is off until ticked; ticked, it asks for how long and until when a party may object, and sends both", async () => {
    await toTerms()
    expect(box().checked).toBe(false)
    expect(block().textContent).toContain("autoRenewHint")
    expect(container.querySelector("#wizard-auto-months")).toBeNull()
    expect((previews().at(-1)!.body?.terms as SentTerms).autoRenew).toBeNull()

    await click(box())
    expect(box().checked).toBe(true)
    // the contract's own term is offered first: a year, 30.11.2026 – 29.11.2027
    const months = container.querySelector<HTMLSelectElement>("#wizard-auto-months")!
    expect(months.value).toBe("12")
    expect(months.options[0].textContent).toBe('autoRenewSameTerm{"months":12}')
    expect([...months.options].map((o) => o.value)).toEqual(["12", "1", "3", "6", "24", "36"])
    expect(container.querySelector<HTMLSelectElement>("#wizard-auto-notice")!.value).toBe("30")
    // this ready-made text has the clause: the wizard says the text will carry it
    expect(container.querySelector('[data-testid="wizard-auto-renew-note"]')?.textContent).toBe("autoRenewClauseAdded")

    await choose("wizard-auto-months", "6")
    await choose("wizard-auto-notice", "14")
    await type("wizard-var-predmet", "Daşıma xidməti")
    await type("wizard-amount", "1200")
    await click(button("check"))
    expect((previews().at(-1)!.body?.terms as SentTerms).autoRenew).toEqual({ months: 6, noticeDays: 14 })
    expect(container.querySelector('[data-testid="wizard-terms-summary"]')?.textContent).toContain('autoRenewSummary{"months":6}')

    // the draft is made with the same terms the preview showed
    await click(container.querySelector('[data-testid="wizard-save-draft"]')!)
    const create = sent.find((s) => s.url === "/api/v1/contracts/wizard" && s.body?.preview === false)!
    expect((create.body?.terms as SentTerms).autoRenew).toEqual({ months: 6, noticeDays: 14 })
  })

  it("a text without the clause says so — the tick alone does not put the condition into the contract", async () => {
    await toTerms("nda")
    await click(box())
    expect(container.querySelector('[data-testid="wizard-auto-renew-note"]')?.textContent).toBe("autoRenewNoClause")
  })

  it("a contract with no end date cannot renew: the tick goes off, and nothing is sent", async () => {
    await toTerms()
    await click(box())
    expect(box().checked).toBe(true)
    await type("wizard-end-date", "")
    expect(box().checked).toBe(false)
    expect(box().disabled).toBe(true)
    expect(block().textContent).toContain("autoRenewNoEnd")
    expect(container.querySelector("#wizard-auto-months")).toBeNull()
    await click(button("check"))
    expect((previews().at(-1)!.body?.terms as SentTerms).autoRenew).toBeNull()
  })
})

describe("our details inside the wizard (owner 2026-12-03)", () => {
  const ourMissing = { ...context, our: { ...context.our, voen: null }, ourBanks: [] }
  const inDoc = (testId: string) => document.querySelector(`[data-testid="${testId}"]`)
  async function typeInDoc(id: string, value: string) {
    const input = document.querySelector<HTMLInputElement>(`#${id}`)!
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!
    await act(async () => {
      setter.call(input, value)
      input.dispatchEvent(new Event("input", { bubbles: true }))
    })
  }

  it("«Doldur» opens our details over the wizard, saves only what it shows, and step 2 reads them again", async () => {
    served = { ...ourMissing, ourEditable: true }
    await act(async () => root.render(createElement(ContractWizard, { dealId: "deal-1" })))
    await flush()
    await click(container.querySelector('[data-testid="wizard-template-tpl-1"]')!)
    await click(button("next"))
    await type("wizard-voen", "1307137771")
    expect(container.textContent).toContain("ourIncomplete")
    // no way out to Finance: the old link to the invoice settings is gone
    expect(container.querySelector('a[href="/settings/invoice-settings"]')).toBeNull()

    await click(container.querySelector('[data-testid="wizard-our-fill"]')!)
    expect(inDoc("wizard-our-sheet")).not.toBeNull()
    expect(inDoc("requisites-sheet")).not.toBeNull()
    expect(inDoc("requisites-sheet-page-link")?.getAttribute("href")).toBe("/contracts/requisites")
    // what is empty is named: the VÖEN, the bank, the stamp
    expect([...document.querySelectorAll('[data-testid^="requisites-gap-"]')].map((el) => el.getAttribute("data-testid"))).toEqual([
      "requisites-gap-companyVoen",
      "requisites-gap-bank",
      "requisites-gap-stamp",
    ])
    await typeInDoc("req-companyVoen", "1402578361")
    await typeInDoc("req-bankName", "Kapital Bank ASC")
    await typeInDoc("req-bankAccount", "AZ21AIIB38060019441106513201")
    await click(inDoc("requisites-save")!)

    const put = sent.find((x) => x.url === "/api/v1/settings/invoice" && x.body)!
    // the sheet sends the six fields it shows and no pictures: the server keeps the rest of the invoice settings
    expect(Object.keys(put.body!).sort()).toEqual(["bankAccount", "bankName", "companyAddress", "companyName", "companyVoen", "signerName"])
    expect(put.body).toMatchObject({ companyVoen: "1402578361", companyName: "«Nümunə» MMC", signerName: "Rəşad Rəhimov" })

    // the sheet closes, the wizard reads our side again, and what was typed on step 2 is still there
    expect(inDoc("wizard-our-sheet")).toBeNull()
    expect(sent.filter((x) => x.url.startsWith("/api/v1/contracts/wizard?")).length).toBe(2)
    expect(container.textContent).not.toContain("ourIncomplete")
    expect(container.querySelector<HTMLSelectElement>("#wizard-our-bank")!.value).toBe("settings")
    expect(container.querySelector<HTMLInputElement>("#wizard-voen")!.value).toBe("1307137771")
  })

  it("someone the server does not let save them is told whom to ask, with no button", async () => {
    served = { ...ourMissing, ourEditable: false }
    await act(async () => root.render(createElement(ContractWizard, { dealId: "deal-1" })))
    await flush()
    await click(container.querySelector('[data-testid="wizard-template-tpl-1"]')!)
    await click(button("next"))
    expect(container.querySelector('[data-testid="wizard-our-fill"]')).toBeNull()
    expect(container.textContent).toContain("ourAskAdmin")
  })

  it("our side complete but no bank: the fill button stands by «no bank account»", async () => {
    served = { ...context, ourBanks: [], ourEditable: true }
    await act(async () => root.render(createElement(ContractWizard, { dealId: "deal-1" })))
    await flush()
    await click(container.querySelector('[data-testid="wizard-template-tpl-1"]')!)
    await click(button("next"))
    expect(container.textContent).toContain("noOurBanks")
    expect(container.querySelector('[data-testid="wizard-our-fill"]')).toBeNull()
    expect(container.querySelector('[data-testid="wizard-our-bank-fill"]')).not.toBeNull()
  })
})

describe("the company form", () => {
  it("edits and sends the bank requisites with the rest of the card", async () => {
    await act(async () =>
      root.render(
        createElement(CompanyForm, {
          open: true,
          onOpenChange: () => {},
          onSaved: () => {},
          initialData: { id: "co-kaspi", name: "Kaspi", bankName: "ABB", bankAccount: "AZ77IBAZ3801" } as never,
        }),
      ),
    )
    await flush()
    const fieldset = document.querySelector('[data-testid="company-bank-requisites"]')!
    expect(fieldset.querySelectorAll("input")).toHaveLength(6)
    expect(document.querySelector<HTMLInputElement>("#bankAccount")!.value).toBe("AZ77IBAZ3801")
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!
    const swift = document.querySelector<HTMLInputElement>("#bankSwift")!
    await act(async () => {
      setter.call(swift, "IBAZAZ2X")
      swift.dispatchEvent(new Event("input", { bubbles: true }))
    })
    const form = document.querySelector("form")!
    await act(async () => form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })))
    await flush()
    const put = sent.find((s) => s.url === "/api/v1/companies/co-kaspi")!
    expect(put.body).toMatchObject({ bankName: "ABB", bankAccount: "AZ77IBAZ3801", bankSwift: "IBAZAZ2X", bankCode: "" })
  })
})

describe("editing a contract is the same steps (owner 2026-12-09)", () => {
  const kaspi = {
    id: "co-kaspi", name: "Kaspi", voen: "1307137771", address: null, director: null, externalSource: null,
    bank: { bankName: "ABB", bankAccount: "AZ77IBAZ3801", bankCode: null, bankSwift: null, bankVoen: null, bankCorrAccount: null },
  }
  const editing = {
    id: "ctr-7", number: "FS/111/26", title: "Alğı-satqı — Kaspi", notes: null, status: "pending_approval", refusal: null, returnsToDraft: true,
    updatedAt: "2026-12-01T10:00:00.000Z", date: "2026-12-01", endDate: "2027-11-30", amount: 12400, currency: "AZN", autoRenew: null,
    source: { kind: "template", id: "tpl-1" }, answersKnown: true, typed: { predmet: "Taxta palet", we_sell: true }, ourBank: "settings",
    counterparty: { voen: "1307137771", name: "«Kaspi Logistika» MMC", address: "Bakı, Xətai r.", director: "Fərid Qəhrəmanov", bank: { bankName: "ABB", bankAccount: "AZ77IBAZ3801" } },
    parts: null, handEdited: true,
  }
  const open = async (edit: Record<string, unknown> = {}) => {
    served = { ...context, deal: null, company: kaspi, edit: { ...editing, ...edit } }
    await act(async () => root.render(createElement(ContractWizard, { dealId: null, contractId: "ctr-7" })))
    await flush()
  }
  const el = (testId: string) => container.querySelector(`[data-testid="${testId}"]`)
  const value = (id: string) => container.querySelector<HTMLInputElement>(`#${id}`)!.value

  it("the pencil opens the four steps with everything the contract has, and step 4 says what a save changes", async () => {
    await open()
    expect(sent[0].url).toBe("/api/v1/contracts/wizard?contract=ctr-7&lang=az")
    expect(el("wizard-edit-heading")!.textContent).toContain('editHeading{"number":"FS/111/26"}')
    expect(el("wizard-edit-heading")!.textContent).toContain("editStatus_pending_approval")
    // its template chosen; a blank contract is not offered over its text — «Hazırkı mətn» is
    expect(el("wizard-template-tpl-1")!.getAttribute("aria-pressed")).toBe("true")
    expect(el("wizard-template-keep")).not.toBeNull()
    expect(el("wizard-template-blank")).toBeNull()
    expect(el("wizard-edit-template-note")!.textContent).toBe("editRebuildNote")

    // every step is open: the parties as the text names them, the terms and answers as the contract has them
    await click(el("wizard-tab-2")!)
    expect(value("wizard-name")).toBe("«Kaspi Logistika» MMC")
    expect(value("wizard-director")).toBe("Fərid Qəhrəmanov")
    await click(el("wizard-tab-3")!)
    expect(value("wizard-number")).toBe("FS/111/26")
    expect(value("wizard-date")).toBe("2026-12-01")
    expect(value("wizard-end-date")).toBe("2027-11-30")
    expect(value("wizard-amount")).toBe("12400")
    expect(value("wizard-title")).toBe("Alğı-satqı — Kaspi")
    expect(value("wizard-var-predmet")).toBe("Taxta palet")

    await type("wizard-amount", "13000")
    editPreview = { changes: [{ field: "amount", was: 12400, now: 13000, currency: "AZN" }], textChanged: true, handEdited: true, returnsToDraft: true, partsLocked: null }
    await click(button("check"))
    const preview = sent.filter((x) => x.url === "/api/v1/contracts/wizard" && x.body?.preview === true).at(-1)!
    expect(preview.body).toMatchObject({ contractId: "ctr-7", expectedUpdatedAt: "2026-12-01T10:00:00.000Z", keepText: false, templateId: "tpl-1", companyId: "co-kaspi", title: "Alğı-satqı — Kaspi" })
    expect((preview.body!.terms as SentTerms).number).toBe("FS/111/26")
    const plan = el("wizard-edit-plan")!
    expect(el("wizard-edit-change-amount")!.textContent).toBe("termAmount12 400,00 AZN → 13 000,00 AZN")
    expect(el("wizard-edit-change-text")!.textContent).toBe("editTexteditTextRebuilt")
    expect(plan.textContent).toContain("editHandEdited")
    expect(el("wizard-edit-back-to-draft")!.textContent).toBe("editBackToDraftPending")
    // saving is one button; a new draft or approval is not offered here
    expect(el("wizard-save-draft")).toBeNull()
    expect(el("wizard-send-approval")).toBeNull()
    await click(el("wizard-save-edit")!)
    const save = sent.filter((x) => x.url === "/api/v1/contracts/wizard" && x.body?.preview === false).at(-1)!
    expect(save.body).toMatchObject({ contractId: "ctr-7", expectedUpdatedAt: "2026-12-01T10:00:00.000Z" })
    expect(push).toHaveBeenCalledWith("/contracts/ctr-7")
  })

  it("«Hazırkı mətn» keeps the text: no template is sent, and its questions are not asked", async () => {
    await open({ source: { kind: "keep" }, handEdited: false })
    expect(el("wizard-template-keep")!.getAttribute("aria-pressed")).toBe("true")
    expect(el("wizard-edit-template-note")!.textContent).toBe("editKeepNote")
    editPreview = { changes: [], textChanged: false, handEdited: false, returnsToDraft: false, partsLocked: null }
    await click(el("wizard-tab-4")!)
    const preview = sent.filter((x) => x.url === "/api/v1/contracts/wizard" && x.body?.preview === true).at(-1)!
    expect(preview.body).toMatchObject({ templateId: null, starter: null, keepText: true })
    // nothing changes: the save waits
    expect(el("wizard-edit-nothing")!.textContent).toBe("editNothing")
    expect(container.querySelector<HTMLButtonElement>('[data-testid="wizard-save-edit"]')!.disabled).toBe(true)
    await click(el("wizard-tab-3")!)
    expect(el("wizard-step-terms")!.textContent).toContain("editKeepTerms")
  })

  it("Əlavə №1's two parts come back into step 3; out for signature, they are not changed here", async () => {
    const input = {
      vatRate: 0.18,
      oneTime: { lines: [{ name: "Quraşdırma", quantity: 1, unitPrice: 6000 }], discountPct: 10, stages: [{ percent: 100, trigger: "signed", eventText: null }] },
      monthly: { lines: [{ name: "Lisenziya", quantity: 3, unitPrice: 250 }], discountPct: 0, billingDay: 5, paymentDays: 10 },
    }
    await open({ parts: { input, locked: null } })
    await click(el("wizard-tab-3")!)
    expect(el("wizard-pay-mode-parts")!.getAttribute("aria-checked")).toBe("true")
    expect(container.querySelector<HTMLInputElement>('[data-testid="parts-one_time-name-0"]')!.value).toBe("Quraşdırma")
    expect(container.querySelector<HTMLInputElement>('[data-testid="parts-one_time-discount"]')!.value).toBe("10")
    expect(container.querySelector<HTMLSelectElement>('[data-testid="parts-billing-day"]')!.value).toBe("5")
    expect(el("wizard-parts-from-protocol")!.textContent).toBe("editPartsFrom")

    await act(async () => root.unmount())
    root = createRoot(container)
    await open({ parts: { input, locked: "SIGNING" } })
    await click(el("wizard-tab-3")!)
    expect(el("wizard-parts-locked")!.textContent).toBe("editPartsLockedSigning")
    expect(el("wizard-pay-mode")).toBeNull()
  })

  it("a signed contract opens no steps: its terms change by a supplementary agreement", async () => {
    await open({ refusal: "SIGNED_USE_AMENDMENT", status: "active" })
    expect(el("wizard-edit-refused")!.textContent).toContain("editSignedTitle")
    expect(el("wizard-edit-amendment")!.getAttribute("href")).toBe("/contracts/ctr-7?amend=1")
    expect(el("wizard-tab-1")).toBeNull()
  })
})
