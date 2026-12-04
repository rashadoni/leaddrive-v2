import { describe, expect, it } from "vitest"
import { commented, control, deleted, docx, inserted, para, picture, run, table } from "./fixtures/docx-builder"
import { readWordDocument } from "@/lib/clm/word-template-read"
import { wordTemplateDraft, type OurValue, type WordTemplateDraft } from "@/lib/clm/word-template-draft"
import { resolveWordImport, type WordImport } from "@/lib/clm/word-template-import"
import { splitHeader, variablesToSave } from "@/lib/clm/template-model"
import { templateProblems } from "@/lib/contract-lifecycle/template-check"

/**
 * A template from the company's own Word contract (owner 2026-12-03, mock «Шаблон из Word» — «Давай»).
 *
 * Every document here is a real .docx archive (fixtures/docx-builder.ts) read by the real mammoth: Word lists,
 * highlighted runs, tracked insertions and deletions, comments, a header, pictures and tables are the parts Word
 * writes, not a parsed shape the test made up. What is checked is what the person gets on the template page and
 * what the template stores once saved: clauses as on paper, the blanks as fields, and a template the save
 * check (`templateProblems`) accepts.
 */

const WORDS = { city: "Город", field: (n: number) => `Поле ${n}` }

async function draftOf(body: string[], extra: { header?: string; comments?: string[]; ours?: OurValue[]; fileName?: string } = {}) {
  const doc = await readWordDocument(await docx({ body, header: extra.header, comments: extra.comments }))
  return wordTemplateDraft(doc, { fileName: extra.fileName ?? "Договор.docx", ours: extra.ours ?? [] })
}

function importOf(draft: WordTemplateDraft, role?: "a" | "b"): WordImport {
  return { fileName: "Договор.docx", places: draft.places, role: role ?? draft.role, roles: draft.roles, dropped: draft.dropped, skipped: draft.skipped }
}

/** What «Сохранить шаблон» sends: the places resolved, the variables the text uses. */
function saved(draft: WordTemplateDraft, role?: "a" | "b") {
  const { clauses, questions } = resolveWordImport(
    draft.clauses.map((c, i) => ({ id: `c${i}`, ...c })),
    [],
    importOf(draft, role),
    WORDS,
  )
  const variables = variablesToSave(clauses, questions)
  return { clauses, variables, problems: templateProblems(clauses, variables) }
}

const choiceOf = (draft: WordTemplateDraft, text: string) => draft.places.find((p) => p.text === text)?.choice

const SUPPLY = [
  para([picture()]),
  para([run("ДОГОВОР ПОСТАВКИ № ______", { bold: true })], { align: "center" }),
  para("г. Баку\t\t\t\t«___» __________ 2026 г."),
  para([
    run("ООО «Ромашка», именуемое в дальнейшем «Поставщик», в лице директора ______________, действующего на основании Устава, с одной стороны, и "),
    run("ООО «Василёк»", { highlight: "yellow" }),
    run(", именуемое в дальнейшем «Покупатель», в лице ______________, с другой стороны, заключили настоящий договор о нижеследующем:"),
  ]),
  para([run("Предмет договора", { bold: true })], { list: { numId: 1, level: 0 } }),
  para("Поставщик обязуется поставить товар, а Покупатель принять и оплатить его.", { list: { numId: 1, level: 1 } }),
  para([run("Наименование товара: "), run("[наименование товара]")], { list: { numId: 1, level: 1 } }),
  para([run("Цена и порядок расчётов", { bold: true })], { list: { numId: 1, level: 0 } }),
  para("Общая сумма договора составляет ________ (__________) манат.", { list: { numId: 1, level: 1 } }),
  para([run("Покупатель оплачивает товар в течение ____ банковских дней "), commented("после поставки"), run(".")], { list: { numId: 1, level: 1 } }),
  para([run("Срок действия", { bold: true })], { list: { numId: 1, level: 0 } }),
  para([run("Договор действует до «___» ________ 20__ г."), inserted(" включительно"), deleted(" и далее без срока")], { list: { numId: 1, level: 1 } }),
  para([run("Адреса и реквизиты сторон", { bold: true })], { list: { numId: 1, level: 0 } }),
  table([
    ["Поставщик: ООО «Ромашка», VÖEN ______", "Покупатель: ______"],
    ["Подпись ______", "Подпись ______"],
  ]),
]

describe("a Word contract with blanks becomes the template page's text and fields", () => {
  it("the title, the head and the parties as on paper; Word's numbering stays the clauses' own", async () => {
    const draft = await draftOf(SUPPLY, { header: "ООО «Ромашка» — конфиденциально", comments: ["Проверить срок"], fileName: "Договор поставки.docx" })

    expect(draft.name).toBe("Договор поставки")
    expect(draft.contractType).toBe("supply")
    expect(draft.clauses.map((c) => c.title)).toEqual(["ДОГОВОР ПОСТАВКИ", "1. Предмет договора", "2. Цена и порядок расчётов", "3. Срок действия"])
    // The head is the sheet's head: the number on the left, place and date on the right.
    const head = splitHeader(draft.clauses[0].body)
    expect(head?.number).toMatch(/^№ \{\{__w\d+\}\}$/u)
    expect(head?.place).toMatch(/^г\. Баку, \{\{__w\d+\}\}$/u)
    expect(head?.rest).toContain("именуемое в дальнейшем «Поставщик»")
    expect(draft.clauses[1].body).toMatch(/^1\.1\. Поставщик обязуется поставить товар, а Покупатель принять и оплатить его\.\n1\.2\. Наименование товара: \{\{__w\d+\}\}$/u)
    expect(draft.roles).toEqual(["Поставщик", "Покупатель"])
  })

  it("names each blank by what stands beside it", async () => {
    const draft = await draftOf(SUPPLY)
    const at = (before: RegExp) => draft.places.find((p) => before.test(p.before))!
    expect(at(/^№ $/u).choice).toEqual({ kind: "field", field: "contract_number" })
    expect(at(/^г\. Баку, $/u).choice).toEqual({ kind: "field", field: "contract_date" })
    expect(at(/в лице директора $/u).choice).toEqual({ kind: "side", side: "a", part: "director" })
    expect(choiceOf(draft, "ООО «Василёк»")).toEqual({ kind: "side", side: "b", part: "name" })
    expect(draft.places.find((p) => p.text === "ООО «Василёк»")?.found).toBe("marked")
    expect(at(/«Покупатель», в лице $/u).choice).toEqual({ kind: "side", side: "b", part: "director" })
    expect(choiceOf(draft, "[наименование товара]")).toEqual({ kind: "ask", label: "Наименование товара", type: "string" })
    expect(at(/составляет $/u).choice).toEqual({ kind: "field", field: "contract_amount" })
    // the amount in words beside it is not written by the CRM
    const inWords = draft.places.find((p) => p.text === "(__________)")!
    expect(inWords).toMatchObject({ choice: { kind: "keep" }, note: "in_words" })
    expect(at(/в течение $/u).choice).toMatchObject({ kind: "ask", type: "number" })
    expect(at(/действует до $/u).choice).toEqual({ kind: "field", field: "contract_end_date" })
  })

  it("accepts the tracked changes and says what was not carried; the requisites table waits for «Вернуть»", async () => {
    const draft = await draftOf(SUPPLY, { header: "ООО «Ромашка» — конфиденциально", comments: ["Проверить срок"] })
    const term = draft.clauses[3].body
    expect(term).toContain("включительно")
    expect(term).not.toContain("без срока")
    expect(draft.dropped).toEqual({
      title: "4. Адреса и реквизиты сторон",
      body: "Поставщик: ООО «Ромашка», VÖEN ______ — Покупатель: ______\nПодпись ______ — Подпись ______",
    })
    expect(draft.clauses.some((c) => c.body.includes("Подпись"))).toBe(false)
    expect(draft.skipped).toEqual({ images: 1, comments: 1, notes: 0, tables: 1, headersFooters: true, trackedChanges: true })
  })

  it("saved, the template has only declared fields: the save check finds nothing", async () => {
    const draft = await draftOf(SUPPLY)
    const { clauses, variables, problems } = saved(draft)
    expect(problems).toEqual([])
    const text = clauses.map((c) => c.body).join("\n")
    expect(text).not.toMatch(/__w\d/u)
    expect(text).toContain("{{our_director}}")
    expect(text).toContain("{{counterparty_name}}")
    expect(text).toContain("{{contract_amount}} (__________) манат")
    expect(clauses[0].body.startsWith("№ {{contract_number}}\n\nг. Баку, {{contract_date}}\n\n")).toBe(true)
    expect(variables.find((v) => v.label === "Наименование товара")).toMatchObject({ type: "string", required: true })
    expect(variables.some((v) => v.name === "contract_end_date")).toBe(true)
  })

  it("«Кто вы в этом договоре?» — the buyer's side fills the buyer's places from «Наши реквизиты»", async () => {
    const draft = await draftOf(SUPPLY)
    const text = saved(draft, "b").clauses[0].body
    expect(text).toContain("в лице директора {{counterparty_director}}")
    expect(text).toContain("и {{our_name}}, именуемое в дальнейшем «Покупатель», в лице {{our_director}}")
    expect(saved(draft, "b").problems).toEqual([])
  })
})

describe("a filled contract: our own requisites and its number become fields, the rest stays text", () => {
  const OURS: OurValue[] = [
    { part: "name", value: "«Nümunə Texnologiya» MMC" },
    { part: "voen", value: "1234567891" },
    { part: "iban", value: "AZ21NABZ00000000137010001944" },
  ]
  const FILLED = [
    para([run("XİDMƏT MÜQAVİLƏSİ № 15/2026", { bold: true })], { align: "center" }),
    para("Bakı şəhəri\t\t\t\t1 dekabr 2026-cı il"),
    para(
      "«Bərk Tikinti» MMC (VÖEN 9876543210), direktor Əli Məmmədov şəxsində, bundan sonra — «Sifarişçi», bir tərəfdən, və «Nümunə Texnologiya» MMC (VÖEN 1234567891), bundan sonra — «İcraçı», digər tərəfdən, bu müqaviləni bağladılar.",
    ),
    para([run("1. Müqavilənin predmeti", { bold: true })]),
    para("1.1. İcraçı aylıq texniki xidmət göstərir, Sifarişçi 30 gün ərzində ödəyir."),
    para([run("2. Ödəniş", { bold: true })]),
    para("2.1. Ödəniş İcraçının AZ21 NABZ 0000 0000 1370 1000 1944 hesabına köçürülür."),
  ]

  it("our name and VÖEN in the opening say which party we are", async () => {
    const draft = await draftOf(FILLED, { ours: OURS })
    expect(draft.roles).toEqual(["Sifarişçi", "İcraçı"])
    expect(draft.role).toBe("b")
    expect(draft.contractType).toBe("service_agreement")
    expect(draft.name).toBe("Xidmət müqaviləsi")
    const { clauses, problems } = saved(draft)
    expect(problems).toEqual([])
    const head = splitHeader(clauses[0].body)
    expect(head).toMatchObject({ number: "№ {{contract_number}}", place: "Bakı şəhəri, {{contract_date}}" })
    expect(head?.rest).toContain("«Bərk Tikinti» MMC (VÖEN {{counterparty_voen}})")
    expect(head?.rest).toContain("{{our_name}} (VÖEN {{our_voen}}), bundan sonra — «İcraçı»")
    // Our IBAN written with spaces is still ours; «30 gün» stays text — the CRM does not guess at figures.
    expect(clauses[2].body).toBe("2.1. Ödəniş İcraçının {{our_iban}} hesabına köçürülür.")
    expect(clauses[1].body).toContain("30 gün ərzində")
  })
})

describe("text highlighted in Word, an English contract, a document's own braces", () => {
  it("a highlighted value is a question whose answer starts as the document's", async () => {
    const draft = await draftOf([
      para([run("SERVICE AGREEMENT", { bold: true })]),
      para([
        run("Acme Trading LLC, hereinafter referred to as the “Client”, and "),
        run("________", {}),
        run(", hereinafter referred to as the “Contractor”, agree as follows:"),
      ]),
      para([run("1. Payment", { bold: true })]),
      para([run("1.1. The Client pays within "), run("10", { highlight: "yellow" }), run(" working days {{at once}}.")]),
    ])
    expect(draft.roles).toEqual(["Client", "Contractor"])
    expect(choiceOf(draft, "________")).toEqual({ kind: "side", side: "b", part: "name" })
    expect(choiceOf(draft, "10")).toEqual({ kind: "ask", label: "Client pays within … working days", type: "number", default: "10" })
    const { clauses, variables, problems } = saved(draft)
    expect(problems).toEqual([])
    // «{{» in the document's own words cannot read as a field
    expect(clauses[1].body).toContain("{at once}")
    expect(variables.find((v) => v.label === "Client pays within … working days")).toMatchObject({ type: "number", default: "10" })
  })

  it("two blanks asked alike are one question; a place left «as in the document» keeps its words", async () => {
    const draft = await draftOf([
      para([run("ДОГОВОР АРЕНДЫ", { bold: true })]),
      para([run("1. Объект", { bold: true })]),
      para("1.1. Арендатор получает помещение по адресу: [адрес помещения]."),
      para("1.2. Ключи от помещения по адресу: [адрес помещения] передаются в день подписания."),
    ])
    const imp = importOf(draft)
    imp.places = imp.places.map((p, i) => (i === 1 ? { ...p, choice: { kind: "keep" } } : p))
    const { clauses, questions } = resolveWordImport(draft.clauses, [], imp, WORDS)
    expect(questions.filter((q) => q.label === "Адрес помещения")).toHaveLength(1)
    expect(clauses[1].body).toBe("1.1. Арендатор получает помещение по адресу: {{adres_pomescheniya}}.\n1.2. Ключи от помещения по адресу: [адрес помещения] передаются в день подписания.")
    expect(draft.contractType).toBe("lease")
  })
})

describe("blanks Word writes without «______» (2026-12-03, the gaps after the first release)", () => {
  it("underlined spaces and tabs, a shaded blank and shaded words, a content control still showing its prompt", async () => {
    const draft = await draftOf([
      para([run("ДОГОВОР ОКАЗАНИЯ УСЛУГ", { bold: true })]),
      para([run("1. Услуги", { bold: true })]),
      para([run("1.1. Исполнитель оказывает услуги по адресу: "), run("\t\t\t", { underline: true }), run(".")]),
      para([run("1.2. Срок оказания — "), run("        ", { underline: true }), run(" рабочих дней.")]),
      para([run("1.3. Ответственное лицо: "), run("      ", { shade: "D9D9D9" }), run(".")]),
      para([run("1.4. Услуги оказываются в "), run("городе Баку", { shade: "FFF2CC" }), run(".")]),
      para([run("1.5. Предмет услуг: "), control("Место для ввода текста.", "Предмет услуг"), run(".")]),
      para([run("1.6. Примечание: "), control("Click or tap here to enter text."), run(".")]),
      // underlined words are emphasis, not a blank; white shading is no colour at all
      para([run("1.7. Исполнитель "), run("обязан", { underline: true }), run(" соблюдать "), run("сроки", { shade: "FFFFFF" }), run(".")]),
    ])
    const body = draft.clauses[1].body
    const at = (before: RegExp) => draft.places.find((p) => before.test(p.before))
    expect(at(/по адресу: $/u)?.choice).toMatchObject({ kind: "ask", label: "Услуги по адресу …" })
    expect(at(/Срок оказания — $/u)?.choice).toMatchObject({ kind: "ask", type: "number" })
    expect(at(/Ответственное лицо: $/u)?.text).toMatch(/^_{6,}$/u)
    expect(draft.places.find((p) => p.text === "городе Баку")).toMatchObject({ found: "marked", choice: { kind: "ask", default: "городе Баку" } })
    expect(draft.places.find((p) => p.text === "[Предмет услуг]")?.choice).toEqual({ kind: "ask", label: "Предмет услуг", type: "string" })
    expect(body).not.toContain("Место для ввода текста")
    expect(body).not.toContain("Click or tap here")
    expect(at(/Примечание: $/u)?.text).toBe("______")
    expect(body).toContain("1.7. Исполнитель обязан соблюдать сроки.")
    expect(saved(draft).problems).toEqual([])
  })
})
