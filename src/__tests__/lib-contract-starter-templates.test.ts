/**
 * The ready-made contract templates (src/lib/clm/starter-templates.ts) and the
 * number the wizard offers (src/lib/clm/contract-number.ts) — owner 2026-11-30.
 *
 * A ready-made text that does not render is a wizard that makes no contract
 * for every organization at once, so each one is rendered here by the real
 * text builder with real parties, in both answers to its role tick, and read
 * as a person would: no field left in braces, no blank, the parties in their
 * roles, the clause numbers in order.
 */
import { describe, expect, it } from "vitest"
import { BLANK, wizardText, parseDay } from "@/lib/clm/contract-wizard"
import { formatContractNumber, nextContractNumber, suggestContractNumber } from "@/lib/clm/contract-number"
import { STANDARD_FIELD_NAMES, TERM_FIELD_NAMES, isStandardField, isTermField, standardValues, type ContractParty } from "@/lib/clm/standard-fields"
import {
  STARTER_TEMPLATES,
  hasAutoRenewClause,
  requiredTermFields,
  starterAsLibraryTemplate,
  starterAsWizardTemplate,
  starterByKey,
  starterCard,
  type StarterTemplate,
} from "@/lib/clm/starter-templates"

const noBank = { bankName: null, bankCode: null, bankSwift: null, bankAccount: null, bankVoen: null, bankCorrAccount: null }
const our: ContractParty = { name: "«Nümunə» MMC", voen: "1402578361", address: "Bakı, Nəsimi r.", director: "Rəşad Rəhimov", bank: { ...noBank, bankName: "Kapital Bank", bankAccount: "AZ21AIIB38000000001944" } }
const kaspi: ContractParty = { name: "«Kaspi Logistika» MMC", voen: "1307137771", address: "Bakı, Xətai r.", director: "Fərid Qəhrəmanov", bank: noBank }

const DATE = new Date("2026-12-01T00:00:00.000Z")
const END = new Date("2027-11-30T00:00:00.000Z")

/** An answer to every question a ready-made template asks that has no answer of its own. */
function answers(starter: StarterTemplate): Record<string, string | number | boolean> {
  const typed: Record<string, string | number | boolean> = {}
  for (const variable of starter.variables) {
    if (isStandardField(variable.name) || variable.default !== undefined || !variable.required) continue
    typed[variable.name] = variable.type === "number" ? 1200 : `«${variable.name}» cavabı`
  }
  return typed
}

function render(starter: StarterTemplate, typed: Record<string, string | number | boolean>, amount: number | null = 48000) {
  return wizardText({
    template: starterAsWizardTemplate(starter, "az"),
    our,
    counterparty: kaspi,
    date: DATE,
    endDate: END,
    number: "2026-014",
    amount,
    currency: "AZN",
    typed,
    lang: starter.lang,
    preview: false,
  })
}

describe("ready-made contract templates", () => {
  it("are the seven a small company signs, each under its own kind of contract", () => {
    expect(STARTER_TEMPLATES.map((s) => [s.key, s.contractType])).toEqual([
      ["service", "service_agreement"],
      ["sale", "sale"],
      ["supply", "supply"],
      ["lease", "lease"],
      ["works", "works"],
      ["loan", "loan"],
      ["nda", "nda"],
    ])
    expect(new Set(STARTER_TEMPLATES.map((s) => s.key)).size).toBe(STARTER_TEMPLATES.length)
    expect(starterByKey("lease")?.name).toBe("İcarə müqaviləsi")
    expect(starterByKey("employment")).toBeNull()
    expect(starterByKey(null)).toBeNull()
  })

  for (const starter of STARTER_TEMPLATES) {
    describe(starter.name, () => {
      const flag = starter.variables.find((v) => v.type === "boolean")

      it("becomes a whole contract: every field filled, the parties named, the terms in the text", () => {
        const out = render(starter, answers(starter))
        if ("error" in out) throw new Error(JSON.stringify(out.details))
        expect(out.missing).toEqual([])
        const body = out.renderedBody
        expect(body).not.toMatch(/\{\{|\}\}/)
        expect(body).not.toContain(BLANK)
        expect(body).not.toContain("undefined")
        expect(body).toContain("№ 2026-014")
        expect(body).toContain("Bakı şəhəri, 01.12.2026")
        expect(body).toContain("«Nümunə» MMC")
        expect(body).toContain("Rəşad Rəhimov")
        expect(body).toContain("«Kaspi Logistika» MMC")
        expect(body).toContain("Fərid Qəhrəmanov")
        // it closes with both parties' requisites, written once by the wizard
        expect(body).toContain("TƏRƏFLƏRİN REKVİZİTLƏRİ")
        expect(body).toContain("VÖEN: 1307137771")
        // the opening is there once, whichever answer the role tick has
        expect(body.split(starter.clauses[0].title).length - 1).toBe(1)
      })

      it("numbers its clauses in order, and each clause numbers its own points", () => {
        const out = render(starter, answers(starter))
        if ("error" in out) throw new Error("did not render")
        // a clause written twice for a yes/no answer (the term with and without auto-renewal) is one clause to a reader
        const numbered = starter.clauses.filter((c) => /^\d+\. /.test(c.title) && c.conditional?.equals !== false)
        expect(numbered.map((c) => Number(c.title.split(".")[0]))).toEqual(numbered.map((_, i) => i + 1))
        for (const clause of numbered) {
          const n = clause.title.split(".")[0]
          const points = clause.body.split("\n").filter(Boolean)
          expect(points.map((p) => p.split(" ")[0])).toEqual(points.map((_, i) => `${n}.${i + 1}.`))
        }
      })

      it("declares every field its text uses, uses every field it declares, and asks each question in three languages", () => {
        const declared = new Set(starter.variables.map((v) => v.name))
        const used = new Set<string>()
        for (const clause of starter.clauses) {
          for (const match of clause.body.matchAll(/\{\{\s*([A-Za-z_][A-Za-z0-9_]*)\s*\}\}/g)) used.add(match[1])
          if (clause.conditional) used.add(clause.conditional.var)
        }
        expect([...used].filter((name) => !declared.has(name))).toEqual([])
        // who signs for a company is declared without standing in the text: the wizard asks it and writes it into
        // `*_intro` (src/lib/clm/contract-wizard.ts) — and only beside a text that names that side's `*_intro`
        const signers = [...declared].filter((name) => /^(our|counterparty)_represented$/.test(name))
        expect(signers.sort()).toEqual(["counterparty_represented", "our_represented"])
        expect(signers.every((name) => used.has(name.replace("_represented", "_intro")))).toBe(true)
        expect([...declared].filter((name) => !used.has(name) && !signers.includes(name))).toEqual([])
        // one field per side in the opening — the template page shows one chip per side
        expect(starter.clauses.some((c) => /_(named|represented)\}\}/.test(c.body))).toBe(false)
        expect(declared.size).toBe(starter.variables.length)
        for (const variable of starter.variables) {
          for (const lang of ["az", "ru", "en"] as const) {
            expect(variable.labels[lang].trim().length, `${starter.key}.${variable.name}.${lang}`).toBeGreaterThan(2)
            expect(starter.titles[lang].trim().length).toBeGreaterThan(2)
            expect(starter.descriptions[lang].trim().length).toBeGreaterThan(10)
          }
        }
      })

      if (flag) {
        it("turns the parties around when the role tick is cleared", () => {
          const ours = render(starter, answers(starter))
          const theirs = render(starter, { ...answers(starter), [flag.name]: false })
          if ("error" in ours || "error" in theirs) throw new Error("did not render")
          const role = /bundan sonra — «([^»]+)»/.exec(ours.renderedBody)![1]
          // the side whole, who signs for it included, then its role (owner 2026-12-03: one field per side)
          expect(ours.renderedBody).toContain(`«Nümunə» MMC, səlahiyyətli nümayəndəsi Rəşad Rəhimov şəxsində (bundan sonra — «${role}»)`)
          expect(theirs.renderedBody).toContain(`«Kaspi Logistika» MMC, səlahiyyətli nümayəndəsi Fərid Qəhrəmanov şəxsində (bundan sonra — «${role}»)`)
          // only the opening differs: the rest of the text names roles, never «we»
          const tail = (body: string) => body.slice(body.indexOf("\n1. "))
          expect(tail(theirs.renderedBody)).toBe(tail(ours.renderedBody))
        })
      }

      it("says which of the contract's terms its text cannot do without", () => {
        const card = starterCard(starter, "ru")
        const namesAmount = starter.clauses.some((c) => c.body.includes("{{contract_amount}}"))
        expect(card.termFields.includes("contract_amount")).toBe(namesAmount)
        const out = render(starter, answers(starter), null)
        if ("error" in out) throw new Error("did not render")
        expect(out.missing).toEqual(namesAmount ? ["contract_amount"] : [])
        // the two openings are one clause to a reader, and so are the two wordings of the term
        const autoRenew = hasAutoRenewClause(starter.variables)
        expect(card.clauseCount).toBe(starter.clauses.length - (flag ? 1 : 0) - (autoRenew ? 1 : 0))
        expect(card.autoRenewClause).toBe(autoRenew)
        expect(card.ownFieldCount).toBe(starter.variables.filter((v) => !STANDARD_FIELD_NAMES.includes(v.name)).length)
        expect(card).toMatchObject({ key: starter.key, name: starter.titles.ru, textLang: "az" })
      })

      it("copies into a library as a template the template editor accepts", () => {
        const row = starterAsLibraryTemplate(starter)
        expect(row).toMatchObject({ name: starter.name, defaultContractType: starter.contractType, defaultDurationMonths: starter.durationMonths })
        expect(row.clauses).toEqual(starter.clauses)
        for (const variable of row.variables) {
          // the limits of POST /api/v1/contract-templates
          expect(variable.label.length).toBeLessThanOrEqual(120)
          expect((variable.placeholder ?? "").length).toBeLessThanOrEqual(200)
          expect(variable).not.toHaveProperty("labels")
          expect(variable).not.toHaveProperty("placeholders")
        }
      })
    })
  }

  it("a person's questions come in their language; the contract's terms are never among them", () => {
    const service = starterAsWizardTemplate(starterByKey("service")!, "ru")
    const out = wizardText({ template: service, our, counterparty: kaspi, date: DATE, endDate: END, number: "2026-014", amount: 5000, currency: "AZN", typed: {}, lang: "az", preview: true })
    if ("error" in out) throw new Error("did not render")
    expect(out.asked.map((v) => v.name)).toEqual(["we_provide", "service_subject", "payment_days", "city"])
    expect(out.asked.some((v) => isTermField(v.name))).toBe(false)
    expect((out.asked[1] as { label?: string }).label).toBe("Какие услуги оказываются?")
    expect(out.renderedBody).toContain("5 000,00 AZN")
    expect(requiredTermFields(service.variables)).toEqual(["contract_number", "contract_date", "contract_end_date", "contract_amount", "contract_currency"])
  })
})

describe("the contract's own terms as standard fields", () => {
  it("number and end date fill themselves like the date and the amount", () => {
    const values = standardValues({ our, counterparty: kaspi, date: DATE, endDate: END, number: " 2026-014 ", amount: 48000, currency: "AZN" })
    expect(values).toMatchObject({ contract_number: "2026-014", contract_date: "01.12.2026", contract_end_date: "30.11.2027", contract_amount: "48 000,00", contract_currency: "AZN" })
    // a contract without an end date or a number has no such value — a template that needs one says so
    const open = standardValues({ our, counterparty: kaspi, date: DATE, amount: null, currency: null })
    expect(open).not.toHaveProperty("contract_end_date")
    expect(open).not.toHaveProperty("contract_number")
    expect(TERM_FIELD_NAMES).toEqual([
      "contract_number",
      "contract_date",
      "contract_end_date",
      "contract_amount",
      "contract_currency",
      // the wizard's own tick «renews by itself» — never a question of the template
      "contract_auto_renew",
      "contract_auto_renew_months",
      "contract_auto_renew_notice_days",
    ])
    expect(isTermField("contract_end_date")).toBe(true)
    expect(isTermField("counterparty_voen")).toBe(false)
  })

  it("reads a calendar day and refuses what is not one", () => {
    expect(parseDay("2026-12-01")?.toISOString()).toBe("2026-12-01T00:00:00.000Z")
    expect(parseDay("2026-02-30")).toBeNull()
    expect(parseDay("01.12.2026")).toBeNull()
    expect(parseDay("")).toBeNull()
    expect(parseDay(null)).toBeNull()
  })
})

describe("the number the wizard offers", () => {
  it("continues the year's highest number of its own shape and ignores every other", () => {
    expect(nextContractNumber([], 2026)).toBe("2026-001")
    expect(nextContractNumber(["2026-001", "2026-014", "2026-009"], 2026)).toBe("2026-015")
    expect(nextContractNumber(["2025-040", "CONTRACT-20261130112035-50CC", "2026-7/2027", "2026-abc", "İC-7"], 2026)).toBe("2026-001")
    expect(nextContractNumber(["2026-999"], 2026)).toBe("2026-1000")
    expect(formatContractNumber(2027, 3)).toBe("2027-003")
  })

  it("asks only for the organization's numbers of the contract's year", async () => {
    const calls: unknown[] = []
    const db = {
      contract: {
        findMany: async (args: unknown) => {
          calls.push(args)
          return [{ contractNumber: "2027-002" }]
        },
      },
    }
    expect(await suggestContractNumber(db, "org-1", new Date("2027-01-05T00:00:00.000Z"))).toBe("2027-003")
    expect(calls).toEqual([{ where: { organizationId: "org-1", contractNumber: { startsWith: "2027-" } }, select: { contractNumber: true } }])
  })
})
