/**
 * A template no contract could be made from is refused when it is saved (UX review 2026-12-02):
 * a variable «mal_adı» used to be saved and `{{mal_adı}}` stayed in the contract as written, and a
 * clause «only if VAT applies» never rendered, because the page stored the condition as the text
 * "true" and the substituter compared it with the boolean `true`.
 */
import { describe, expect, it } from "vitest"
import { latinVariableName, templateProblems } from "@/lib/contract-lifecycle/template-check"
import { substituteClauses } from "@/lib/contract-lifecycle/clause-substituter"

describe("what makes a template unusable", () => {
  it("a clean template — standard fields and its own variables declared — has no problems", () => {
    expect(
      templateProblems(
        [
          { title: "1. Predmet", body: "{{counterparty_name}} ilə {{ contract_number }} nömrəli müqavilə: {{product_name}}." },
          { title: "ƏDV", body: "Qiymətə ƏDV daxildir.", conditional: { var: "vat", equals: "true" } },
        ],
        [{ name: "counterparty_name" }, { name: "contract_number" }, { name: "product_name" }, { name: "vat" }],
      ),
    ).toEqual([])
  })

  it("names each problem: a local-letter name, a reference that is no name, an undeclared field, a condition on nothing", () => {
    expect(
      templateProblems(
        [
          { title: "1. Predmet", body: "Mal: {{mal_adı}}. Məbləğ: {{ məbləğ }}. Müddət: {{term}}. Yenə {{term}}." },
          { title: "ƏDV", body: "ƏDV daxildir.", conditional: { var: "vat", equals: true } },
        ],
        [{ name: "mal_adı" }],
      ),
    ).toEqual([
      { code: "variable_name", name: "mal_adı" },
      { code: "bad_reference", clause: "1. Predmet", text: "{{mal_adı}}" },
      { code: "bad_reference", clause: "1. Predmet", text: "{{ məbləğ }}" },
      { code: "undeclared", clause: "1. Predmet", name: "term" },
      { code: "condition_variable", clause: "ƏDV", name: "vat" },
    ])
  })

  it("suggests a Latin name for a name in Azerbaijani or Russian letters", () => {
    expect(latinVariableName("mal_adı")).toBe("mal_adi")
    expect(latinVariableName("Ödəniş şərti")).toBe("Odenish_sherti")
    expect(latinVariableName("название товара")).toBe("nazvanie_tovara")
    expect(latinVariableName("2-ci tərəf")).toBe("_2_ci_teref")
    expect(latinVariableName("«»")).toBe("field")
  })
})

describe("a clause's condition, as the template page stores it", () => {
  const variables = [
    { name: "vat", type: "boolean" as const, required: false },
    { name: "months", type: "number" as const, required: false },
  ]
  const clauses = [
    { id: "a", title: "ƏDV", body: "ƏDV daxildir.", conditional: { var: "vat", equals: "true" } },
    { id: "b", title: "ƏDV-siz", body: "ƏDV daxil deyil.", conditional: { var: "vat", equals: " False " } },
    { id: "c", title: "İllik", body: "Bir il.", conditional: { var: "months", equals: "12" } },
  ]
  const rendered = (values: Record<string, boolean | number>) => {
    const result = substituteClauses({ clauses, variables, values })
    if (!result.ok) throw new Error(JSON.stringify(result))
    return result.clauses.filter((c) => !c.skipped).map((c) => c.id)
  }

  it("the text «true» or «12» matches the yes/no or the number the person chose", () => {
    expect(rendered({ vat: true, months: 12 })).toEqual(["a", "c"])
    expect(rendered({ vat: false, months: 6 })).toEqual(["b"])
  })

  it("a condition stored with its own type stays strict", () => {
    const result = substituteClauses({
      clauses: [{ id: "a", title: "ƏDV", body: "x", conditional: { var: "vat", equals: true } }],
      variables,
      values: { vat: false },
    })
    expect(result.ok && result.clauses[0].skipped).toBe(true)
  })
})
