/**
 * The template page's model (owner 2026-12-02, mock «Шаблон договора»): the fields are gathered from
 * the text, standard fields are declared by themselves, and the preview is the contract the
 * manager would get. src/lib/clm/template-model.ts.
 */
import { describe, expect, it } from "vitest"
import {
  bodyFromPieces,
  bodyPieces,
  clauseShow,
  conditionalOf,
  previewClauses,
  questionName,
  templateOutline,
  variablesToSave,
} from "@/lib/clm/template-model"
import { substituteClauses } from "@/lib/contract-lifecycle/clause-substituter"
import { templateProblems } from "@/lib/contract-lifecycle/template-check"

const clauses = [
  { id: "a", title: "Predmet", body: "{{counterparty_name}} üçün {{mal_adi}}, {{ say }} ədəd." },
  { id: "b", title: "Qiymət", body: "Məbləğ {{contract_amount}} {{contract_currency}}, {{srok}} gün ərzində." },
  { id: "c", title: "Çatdırılma", body: "Ünvan: {{unvan}}.", conditional: { var: "catdirilma", equals: "true" } },
]
const questions = [
  { name: "mal_adi", type: "string" as const, required: true, label: "Nə göndəririk?" },
  { name: "say", type: "number" as const, required: true, label: "Say" },
  { name: "catdirilma", type: "boolean" as const, required: false, label: "Çatdırılma bizdəndir", default: false },
  { name: "unvan", type: "string" as const, required: false, label: "Ünvan" },
  { name: "qiymet", type: "number" as const, required: false, label: "Vahidin qiyməti" },
]

describe("a clause body and its fields", () => {
  it("splits into text and fields and back, keeping a `{{…}}` that is no name as text", () => {
    const body = "A {{ mal_adi }} B {{məbləğ}} C"
    expect(bodyPieces(body)).toEqual([{ text: "A " }, { field: "mal_adi" }, { text: " B {{məbləğ}} C" }])
    expect(bodyFromPieces(bodyPieces(body))).toBe("A {{mal_adi}} B {{məbləğ}} C")
  })
})

describe("what the text uses", () => {
  it("auto fields in the CRM's order, questions with where they stand, an unused question and a field nobody asks", () => {
    const outline = templateOutline(clauses, questions)
    expect(outline.auto).toEqual(["counterparty_name", "contract_amount", "contract_currency"])
    expect(outline.asked.map((a) => [a.question.name, a.inClauses, a.decides])).toEqual([
      ["mal_adi", [0], []],
      ["say", [0], []],
      ["catdirilma", [], [2]],
      ["unvan", [2], []],
      ["qiymet", [], []],
    ])
    expect(outline.unused).toEqual(["qiymet"])
    expect(outline.missing).toEqual([{ name: "srok", inClauses: [1] }])
  })

  it("saves the questions and declares each standard field the text names — so the check passes", () => {
    const withSrok = [...questions, { name: "srok", type: "number" as const, required: true, label: "Müddət" }]
    const variables = variablesToSave(clauses, withSrok)
    expect(variables.map((v) => v.name)).toEqual(["mal_adi", "say", "catdirilma", "unvan", "qiymet", "srok", "counterparty_name", "contract_amount", "contract_currency"])
    expect(variables.find((v) => v.name === "contract_amount")).toEqual({ name: "contract_amount", type: "string", required: false })
    expect(templateProblems(clauses, variables)).toEqual([])
    // and the substituter makes a contract from it
    const result = substituteClauses({
      clauses,
      variables,
      values: { counterparty_name: "«Nümunə» MMC", mal_adi: "kreslo", say: 40, contract_amount: "12 000,00", contract_currency: "AZN", srok: 10, catdirilma: true, unvan: "Bakı" },
    })
    expect(result.ok && result.renderedBody).toContain("Ünvan: Bakı.")
  })

  it("a standard field no longer in the text is not declared again; one the template set up keeps its settings", () => {
    const own = [{ name: "contract_amount", type: "number" as const, required: true }]
    expect(variablesToSave([{ body: "{{contract_amount}}" }], own)).toEqual(own)
    expect(variablesToSave([{ body: "nothing" }], own)).toEqual([])
  })
})

describe("a new question's name", () => {
  it("is Latin, lower-case and unique; a standard field's name is never taken", () => {
    expect(questionName("Ödəniş müddəti, gün", new Set())).toBe("odenish_muddeti_gun")
    expect(questionName("Срок оплаты", new Set(["srok_oplaty"]))).toBe("srok_oplaty_2")
    expect(questionName("Contract amount", new Set())).toBe("q_contract_amount")
  })
})

describe("when a clause shows", () => {
  it("reads the old text condition «true» as «yes» and writes a real boolean", () => {
    expect(clauseShow(clauses[2])).toEqual({ kind: "if", name: "catdirilma", value: true })
    expect(clauseShow({ conditional: { var: "x", equals: "false" } })).toEqual({ kind: "if", name: "x", value: false })
    expect(clauseShow({})).toEqual({ kind: "always" })
    expect(conditionalOf({ kind: "if", name: "x", value: false })).toEqual({ var: "x", equals: false })
    expect(conditionalOf({ kind: "always" })).toBeUndefined()
  })
})

describe("the preview", () => {
  it("fills answers, names the auto fields, leaves blanks, and says why a clause is out", () => {
    const preview = previewClauses(clauses, { mal_adi: "kreslo", say: "", catdirilma: false }, (name) => `[${name}]`)
    expect(preview[0]).toEqual({
      title: "Predmet",
      shown: true,
      pieces: [
        { value: "[counterparty_name]", kind: "auto" },
        { text: " üçün " },
        { value: "kreslo", kind: "answer" },
        { text: ", " },
        { value: "________", kind: "blank" },
        { text: " ədəd." },
      ],
    })
    expect(preview[2]).toEqual({ title: "Çatdırılma", shown: false, because: "catdirilma", value: true })
    expect(previewClauses(clauses, { catdirilma: true }, String)[2].shown).toBe(true)
  })
})
