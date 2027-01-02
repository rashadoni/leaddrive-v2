import ExcelJS from "exceljs"
import { describe, expect, it } from "vitest"
import { emasCardName, emasName, emasOutcome, emasQuestionsOf, planEmas, sameEmasName, type EmasCompany, type EmasPerson, type EmasRow } from "@/lib/mtm/emas-check"
import { emasPay, readEmasFile } from "@/lib/mtm/emas-check-file"
import { emasTodoLine } from "@/lib/mtm/emas-check-words"
import { EMAS_HEAD, emasBook } from "./fixtures/emas-file"

const has = { legalName: true, ssn: true, docNumber: true, contractNumber: true, signedOn: true, term: true, regime: true, workplace: true }
const person = (id: string, over: Partial<EmasPerson> = {}): EmasPerson => ({ id, name: "Rauf Nümunəli", active: true, own: false, fin: "1AAAA11", birthDate: "1990-01-02", hiredOn: "2024-03-01", leftOn: null, position: "Kassir", unit: "Satış", payCents: 100_000, payWaiting: false, leaveDays: 21, has, ...over })
const row = (at: number, over: Partial<EmasRow> = {}): EmasRow => ({ row: at, fin: "1AAAA11", name: "NÜMUNƏLİ RAUF KAMİL OĞLU", birthDate: "1990-01-02", position: "Kassir", unit: "Satış", payCents: 100_000, startedOn: "2024-03-01", leaveDays: 21, extraDays: 0, workplace: "main", ...over })
const company = (people: EmasPerson[], over: Partial<EmasCompany> = {}): EmasCompany => ({ people, seesPay: true, outside: new Set(), logins: [], today: "2027-01-02", ...over })
const only = (rows: EmasRow[], people: EmasPerson[], over: Partial<EmasCompany> = {}, links = {}) => planEmas(rows, company(people, over), links).cases

describe("a contract of ƏMAS beside a card", () => {
  it("knows a person by the FİN and says nothing when everything agrees", () => {
    expect(only([row(5)], [person("p")])).toMatchObject([{ id: "r5", group: "same", agentId: "p", fills: [], questions: [], fin: "••••A11" }])
    expect(only([row(5, { position: "  KASSİR " })], [person("p")])[0].questions).toEqual([])
  })
  it("fills what the card lacks and asks about what differs", () => {
    const [one] = only([row(5, { payCents: 120_000, position: "Baş kassir", leaveDays: 30, startedOn: "2024-04-01", ssn: "123", unit: "Kassa" })], [person("p", { has: { ...has, ssn: false }, birthDate: null, unit: null })])
    expect(one).toMatchObject({ group: "ask", fills: ["birthDate", "ssn", "unit"] })
    expect(one.questions).toEqual([{ kind: "pay", emas: 120_000, ours: 100_000 }, { kind: "position", emas: "Baş kassir", ours: "Kassir" }, { kind: "leave", emas: 30, ours: 21 }, { kind: "hired", emas: "2024-04-01", ours: "2024-03-01" }])
    // Another name of the department is no question.
    expect(only([row(5, { unit: "Kassa" })], [person("p")])[0].questions).toEqual([])
  })
  it("says no salary to whoever may not see it, and leaves HR's own card alone", () => {
    expect(only([row(5, { payCents: 120_000 })], [person("p", { payCents: null })], { seesPay: false })[0]).toMatchObject({ group: "same", payCents: null, fills: [] })
    expect(only([row(5, { payCents: 120_000, position: "X" })], [person("p", { own: true, unit: null })])[0]).toMatchObject({ group: "same", payCents: null, fills: [], questions: [] })
    expect(planEmas([row(5, { payCents: 120_000 })], company([person("p", { payWaiting: true })])).notes.payWaiting).toBe(1)
  })
  it("knows a card without a FİN by its name only when something else agrees", () => {
    const bare = person("p", { fin: null })
    expect(only([row(5)], [bare])[0]).toMatchObject({ group: "same", agentId: "p", fills: ["fin"] })
    const stranger = person("p", { fin: null, birthDate: null, hiredOn: "2020-01-01", position: "Sürücü" })
    expect(only([row(5)], [stranger])).toMatchObject([{ group: "ask", agentId: null, questions: [{ kind: "who", candidates: [{ id: "p" }] }] }])
    // While it is not known who this is, the card is not «without a contract» either.
    expect(only([row(5)], [stranger], {}, { 5: "p" })[0]).toMatchObject({ agentId: "p", linked: true, fills: ["fin", "birthDate"], questions: [{ kind: "position" }, { kind: "hired" }] })
    expect(only([row(5)], [stranger], {}, { 5: "new" }).map((one) => [one.id, one.group])).toEqual([["r5", "new"], ["ap", "ask"]])
    // Two cards of one name: nobody is guessed, whatever agrees.
    expect(only([row(5)], [bare, { ...bare, id: "q" }])[0].questions[0]).toMatchObject({ kind: "who", candidates: [{ id: "p" }, { id: "q" }] })
    // A card whose FİN is another one is another person.
    expect(only([row(5)], [person("p", { fin: "9ZZZZ99" })])[0]).toMatchObject({ group: "new" })
  })
  it("asks about a contract left open and about work without one, those first", () => {
    const cases = only([row(5), row(6, { fin: "2BBBB22", name: "SINAQLI LALƏ", payCents: 1 })], [person("p", { active: false, leftOn: "2026-12-28" }), person("l", { name: "Lalə Sınaqlı", fin: "2BBBB22" }), person("m", { name: "Murad Örnəkli", fin: null })])
    expect(emasQuestionsOf(cases).map((one) => one.key)).toEqual(["r5:left", "am:missing", "r6:pay"])
    expect(only([row(5)], [person("p"), person("m", { name: "Murad Örnəkli", fin: null })], { outside: new Set(["m"]) })).toHaveLength(1)
  })
  it("takes the main place of work of somebody with two, and suspects half a register", () => {
    const plan = planEmas([row(5, { workplace: "additional", startedOn: "2026-01-01", payCents: 5 }), row(6)], company([person("p")]))
    expect(plan.cases.map((one) => one.id)).toEqual(["r6"]); expect(plan.notes.doubled).toBe(1)
    const many = Array.from({ length: 12 }, (_, i) => person(`x${i}`, { name: `Ad${i} Soyad${i}`, fin: null }))
    expect(planEmas([row(5)], company([person("p"), ...many])).notes.partial).toBe(true)
    expect(planEmas([row(5)], company([person("p"), ...many.slice(0, 3)])).notes.partial).toBe(false)
  })
  it("marks somebody new who already signs in to the program", () => {
    expect(only([row(5)], [], { logins: ["Nümunəli Rauf"] })[0]).toMatchObject({ group: "new", namesake: true, name: "Rauf Nümunəli" })
    expect(only([row(5)], [], { logins: ["Rauf Sınaqlı"] })[0].namesake).toBe(false)
  })
})

describe("names and outcomes", () => {
  it("writes a name as the product does and keeps the document's own", () => {
    expect([emasName("QULİYEVA AYTƏN İLHAM QIZI"), emasCardName("QULİYEVA AYTƏN İLHAM QIZI"), emasCardName("AYTƏN QULİYEVA İLHAM QIZI"), emasCardName("Aytən Quliyeva")]).toEqual(["Quliyeva Aytən İlham qızı", "Aytən Quliyeva", "Aytən Quliyeva", "Aytən Quliyeva"])
    expect([sameEmasName("Rauf Nümunəli", "NÜMUNƏLİ RAUF KAMİL OĞLU"), sameEmasName("Rauf", "NÜMUNƏLİ RAUF"), sameEmasName("Rauf Sınaqlı", "NÜMUNƏLİ RAUF")]).toEqual([true, false, false])
  })
  it("sends each answer to its list, in words", () => {
    expect([emasOutcome("pay", "emas"), emasOutcome("pay", "us"), emasOutcome("left", "emas"), emasOutcome("hired", "emas"), emasOutcome("missing", "outside")]).toEqual(["written", "emas", "card", "card", "written"])
    const todo = (kind: "pay" | "hired" | "left", value: string | number | null, where: "emas" | "card" = "emas") => emasTodoLine({ where, kind, agentId: null, name: "", value }, "az")
    expect([todo("pay", 100_050), todo("hired", "2024-03-01", "card"), todo("left", null)]).toEqual(["ƏMAS-da əmək haqqını 1 000,50 ₼ edin", "Kartda işə qəbul tarixini 01.03.2024 edin", "ƏMAS-da xitam əmrini imzalayın"])
  })
})

describe("the file of ƏMAS", () => {
  it("reads the register's own columns wherever they stand", async () => {
    const file = await readEmasFile(await emasBook([{ "FİN": "1aaaa11", "Tam adı": "NÜMUNƏLİ RAUF KAMİL OĞLU", "ssn": "1234567890123", "Doğum tarixi": "02.01.1990", "İşçinin aylıq əmək haqqı": "1200.00", "Vəzifənin adı": "Kassir", "İşçinin işə başlama tarixi": new Date("2024-03-01T00:00:00Z"), "Müqavilənin bağlanma tarixi": "2024-02-28 00:00:00", "Müqavilənin bitmə tarixi": "",
      "İş yeri: əsas və ya əlavə": "Əsas iş yeri", "İş rejimi": "Natamam iş vaxtı", "Məzuniyyət günlərinin sayı (Ümumi)": "25", "Əlavə məzuniyyət günlərinin sayı": 4, "Sənədin nömrəsi": "ƏM-7", "Struktur bölmə": "Satış", "Seriya nömrəsi": "AA1234567" },
      { "FİN": "xx", "Tam adı": "FOREIGN PERSON" }, { "FİN": "2BBBB22", "Tam adı": "SINAQLI LALƏ", "İşçinin aylıq əmək haqqı": "1,200", "Doğum tarixi": "sabah" }], { titles: 2 }))
    expect(file).toMatchObject({ error: null, absent: [], unread: { fin: 1, pay: 1, dates: 1 } })
    expect(file.rows[0]).toMatchObject({ row: 4, fin: "1AAAA11", ssn: "1234567890123", birthDate: "1990-01-02", payCents: 120_000, startedOn: "2024-03-01", signedOn: "2024-02-28", endsOn: null, workplace: "main", regime: "part", leaveDays: 25, extraDays: 4, contractNumber: "ƏM-7", docNumber: "AA1234567" })
    expect(file.rows[1]).toMatchObject({ payCents: null, birthDate: null })
  })
  it("refuses another file and names the columns that are missing", async () => {
    const other = new ExcelJS.Workbook(); other.addWorksheet("x").addRow(["Ad", "Telefon"])
    expect((await readEmasFile(Buffer.from(await other.xlsx.writeBuffer()))).error).toBe("NOT_EMAS")
    expect((await readEmasFile(Buffer.from("not a workbook"))).error).toBe("NOT_EMAS")
    expect((await readEmasFile(await emasBook([]))).error).toBe("EMPTY")
    expect((await readEmasFile(await emasBook([{ "FİN": "1AAAA11", "Tam adı": "A B" }], { head: EMAS_HEAD.filter((one) => !/haqqı|Vəzifənin/.test(one)) }))).absent).toEqual(["position", "payCents"])
  })
  it("never guesses a sum", () => { expect([emasPay("1 200,50 AZN"), emasPay(1200), emasPay("1,200"), emasPay("-"), emasPay("çox")]).toEqual([120_050, 120_000, "UNREAD", null, "UNREAD"]) })
})
