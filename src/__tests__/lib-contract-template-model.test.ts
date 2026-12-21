/**
 * The template page's model (owner 2026-12-02, mock «Шаблон договора»): the fields are gathered from
 * the text, standard fields are declared by themselves, and the preview is the contract the
 * manager would get. src/lib/clm/template-model.ts.
 */
import { describe, expect, it } from "vitest"
import {
  bodyFromPieces,
  bodyPieces,
  clauseBlocks,
  clauseNumber,
  clausePlaces,
  clauseShow,
  conditionalOf,
  joinHeader,
  openingIndices,
  previewClauses,
  questionName,
  splitHeader,
  templateOutline,
  upgradeOpenings,
  variablesToSave,
} from "@/lib/clm/template-model"
import { substituteClauses } from "@/lib/contract-lifecycle/clause-substituter"
import { templateProblems } from "@/lib/contract-lifecycle/template-check"
import { starterAsLibraryTemplate, starterAsWizardTemplate, starterByKey } from "@/lib/clm/starter-templates"
import { wizardText } from "@/lib/clm/contract-wizard"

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
        { value: "[counterparty_name]", kind: "auto", field: "counterparty_name" },
        { text: " üçün " },
        { value: "kreslo", kind: "answer", field: "mal_adi" },
        { text: ", " },
        { value: "________", kind: "blank", field: "say" },
        { text: " ədəd." },
      ],
    })
    expect(preview[2]).toEqual({ title: "Çatdırılma", shown: false, because: "catdirilma", value: true })
    expect(previewClauses(clauses, { catdirilma: true }, String)[2].shown).toBe(true)
  })
})

describe("the text as a sheet (owner 2026-12-03, mock «Шаблон договора, вид 2»)", () => {
  const service = starterAsLibraryTemplate(starterByKey("service")!)
  const asked = (field: string) => templateOutline(service.clauses, service.variables).asked.find((a) => a.question.name === field)!

  it("the two wordings of one place are one block; the document's head is its number, place and date", () => {
    const blocks = clauseBlocks(service.clauses)
    expect(blocks[0]).toEqual({ kind: "variants", indices: [0, 1], name: "we_provide" })
    expect(blocks.filter((b) => b.kind === "variants").map((b) => b.kind === "variants" && b.name)).toEqual(["we_provide", "contract_auto_renew"])
    // twelve clauses, ten places of the contract
    expect(blocks).toHaveLength(service.clauses.length - 2)
    expect(openingIndices(service.clauses)).toEqual([0, 1])
    const head = splitHeader(service.clauses[0].body)!
    expect(head.number).toBe("№ {{contract_number}}")
    expect(head.place).toBe("{{city}} şəhəri, {{contract_date}}")
    expect(head.rest).toContain("{{our_intro}} (bundan sonra — «İcraçı»), bir tərəfdən")
    expect(joinHeader(head)).toBe(service.clauses[0].body)
    expect(splitHeader("1.1. Bir.\n\n1.2. İki.\n\n1.3. Üç.")).toBeNull()
    expect(clauseNumber("8. Müqavilənin müddəti")).toBe("8")
    expect(clauseNumber("12.3 Əlavə")).toBe("12.3")
    expect(clauseNumber("XİDMƏT GÖSTƏRİLMƏSİ HAQQINDA MÜQAVİLƏ")).toBeNull()
  })

  it("two neighbours are one block only when they answer one question both ways under one title", () => {
    const yes = { title: "A", body: "", conditional: { var: "x", equals: true } }
    const no = { title: "A", conditional: { var: "x", equals: "false" } }
    expect(clauseBlocks([yes, no])).toEqual([{ kind: "variants", indices: [0, 1], name: "x" }])
    expect(clauseBlocks([yes, { ...no, title: "B" }]).map((b) => b.kind)).toEqual(["single", "single"])
    expect(clauseBlocks([yes, yes]).map((b) => b.kind)).toEqual(["single", "single"])
    expect(clauseBlocks([yes, { ...no, conditional: { var: "y", equals: false } }]).map((b) => b.kind)).toEqual(["single", "single"])
    expect(clauseBlocks([{ title: "A" }, yes, no]).map((b) => b.kind)).toEqual(["single", "variants"])
    // a first block with a clause number is no head, nor is one in a text that numbers nothing
    expect(openingIndices([{ title: "1. Predmet", body: "" }])).toEqual([])
    expect(openingIndices([{ title: "Predmet", body: "" }, { title: "Çatdırılma", body: "" }])).toEqual([])
    expect(openingIndices([{ title: "MÜQAVİLƏ", body: "Tərəflər…" }, { title: "1. Predmet", body: "" }])).toEqual([0])
    expect(openingIndices([{ title: "MÜQAVİLƏ", body: "№ 1\n\nBakı\n\nTərəflər…" }])).toEqual([0])
  })

  it("says where a field stands as the contract reads it: the head, the opening, clause 2", () => {
    expect(clausePlaces(service.clauses, asked("city").inClauses, "city")).toEqual([{ kind: "head" }])
    expect(clausePlaces(service.clauses, asked("service_subject").inClauses, "service_subject")).toEqual([{ kind: "clause", number: "1" }])
    expect(clausePlaces(service.clauses, asked("payment_days").inClauses, "payment_days")).toEqual([{ kind: "clause", number: "2" }])
    // the role question picks the opening's wording — one place, though it is two clauses
    expect(clausePlaces(service.clauses, asked("we_provide").decides)).toEqual([{ kind: "opening" }])
    expect(clausePlaces([{ title: "Çatdırılma", body: "" }], [0])).toEqual([{ kind: "titled", title: "Çatdırılma" }])
  })
})

describe("an opening saved before one field per side", () => {
  const head = "№ {{contract_number}}\n\n{{city}} şəhəri, {{contract_date}}\n\n"
  const now = `${head}{{our_intro}} (bundan sonra — «İcraçı»), bir tərəfdən, və {{counterparty_intro}} (bundan sonra — «Sifarişçi»), digər tərəfdən.`
  const dec2 = { id: "o", title: "X", body: `${head}{{our_named}} (bundan sonra — «İcraçı»){{our_represented}}, bir tərəfdən, və {{counterparty_named}} (bundan sonra — «Sifarişçi»){{counterparty_represented}}, digər tərəfdən.` }
  const nov30 = {
    id: "o",
    title: "X",
    body: `${head}{{our_name}} (bundan sonra — «İcraçı»), səlahiyyətli nümayəndəsi {{our_director}} şəxsində, bir tərəfdən, və {{counterparty_name}} (bundan sonra — «Sifarişçi»), səlahiyyətli nümayəndəsi {{counterparty_director}} şəxsində, digər tərəfdən.`,
  }

  it("is written with one field per side, from either earlier shape; any other text stays as it is", () => {
    expect(upgradeOpenings([dec2])[0].body).toBe(now)
    expect(upgradeOpenings([nov30])[0].body).toBe(now)
    expect(upgradeOpenings([{ body: "{{our_named}}{{our_represented}}, bir tərəfdən" }])[0].body).toBe("{{our_intro}}, bir tərəfdən")
    const own = { body: "{{counterparty_name}} üçün, {{counterparty_director}} imzalayır" }
    expect(upgradeOpenings([own])[0]).toBe(own)
  })

  it("keeps who signs declared beside the side's opening — the wizard still asks it and writes it after the name", () => {
    const signer = (side: string, label: string) => ({ name: `${side}_represented`, type: "string" as const, required: true, label })
    const questions = [
      { name: "city", type: "string" as const, required: false, default: "Bakı", label: "Şəhər" },
      { name: "our_named", type: "string" as const, required: true, label: "Bizim şirkətin adı" },
      signer("our", "Кто подписывает с нашей стороны"),
      { name: "counterparty_named", type: "string" as const, required: true, label: "Qarşı tərəfin adı" },
      signer("counterparty", "Кто подписывает со стороны контрагента"),
    ]
    const clausesNow = upgradeOpenings([dec2])
    const variables = variablesToSave(clausesNow, questions)
    expect(variables.map((v) => v.name).sort()).toEqual(["city", "contract_date", "contract_number", "counterparty_intro", "counterparty_represented", "our_intro", "our_represented"])
    expect(templateProblems(clausesNow, variables)).toEqual([])
    // a text with `*_intro` and no one declared to sign gets no signer question made up
    expect(variablesToSave([{ body: "{{our_intro}}" }], []).map((v) => v.name)).toEqual(["our_intro"])

    const noBank = { bankName: null, bankCode: null, bankSwift: null, bankAccount: null, bankVoen: null, bankCorrAccount: null }
    const template = { ...starterAsWizardTemplate(starterByKey("service")!, "ru"), clauses: clausesNow, variables }
    const base = {
      template,
      our: { name: "«Nümunə» MMC", voen: "1402578361", address: "Bakı", director: "Elvin Məmmədov", bank: noBank },
      counterparty: { name: "«Kaspi» MMC", voen: "1307137771", address: "Bakı", director: null, bank: noBank },
      date: new Date("2026-12-03T00:00:00.000Z"),
      number: "2026-001",
      amount: null,
      currency: null,
      lang: "az" as const,
    }
    const preview = wizardText({ ...base, typed: {}, preview: true })
    if ("error" in preview) throw new Error("did not render")
    expect(preview.missing).toEqual(["counterparty_represented"])
    const made = wizardText({ ...base, typed: { counterparty_represented: "Fərid Qəhrəmanov" }, preview: false })
    if ("error" in made) throw new Error("did not render")
    expect(made.renderedBody).toContain("«Nümunə» MMC, səlahiyyətli nümayəndəsi Elvin Məmmədov şəxsində (bundan sonra — «İcraçı»), bir tərəfdən")
    expect(made.renderedBody).toContain("«Kaspi» MMC, səlahiyyətli nümayəndəsi Fərid Qəhrəmanov şəxsində (bundan sonra — «Sifarişçi»), digər tərəfdən")
  })
})
