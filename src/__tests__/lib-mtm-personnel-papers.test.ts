/**
 * Personnel → papers, property and deadlines (step 4 of docs/module-plans/hr-pay-and-orders.md): what each form accepts and
 * says, and which days HR are told of. Pure rules; people and sums are invented.
 */
import { describe, expect, it } from "vitest"
import { certificateState, certificateText, nextCertificateNumber, readCertificateAsk, readCertificateIssue, type CertificateDetails } from "@/lib/mtm/certificates"
import { propertyActText, propertyLine, readPropertyInput } from "@/lib/mtm/employee-property"
import { readTemplateFields, templatePaperText, templateStart, templateSum, type ContractFields } from "@/lib/mtm/employee-templates"
import { contractGaps, labourContractText, payFromOfContract, type ContractCompany, type ContractPerson } from "@/lib/mtm/labour-contract"
import { deadlineNear, deadlineNotice, deadlinesOf } from "@/lib/mtm/personnel-deadlines"
import { officeAttendanceMobilePath } from "@/lib/mtm/attendance-employee-contract"

const TODAY = "2026-12-24"
const company: ContractCompany = { name: "Nümunə Ticarət MMC", director: "Rauf Səfərov", directorTitle: "Direktor", voen: "1234567890", address: "Bakı, Nümunə küç. 1", phone: null, email: null }
const person: ContractPerson = { name: "Babayev Elçin", fin: "7DEMO01", docKind: "id_card", docNumber: "AA 0000001", docIssuedOn: "2020-02-10", docIssuedBy: "Asan 1", address: "Bakı, Nümunə küç. 12", phone: null }
const contract: ContractFields = { number: "1-ƏM", issuedOn: TODAY, startDate: "2027-01-05", term: "indefinite", endsOn: null, probationMonths: 3, position: "Mühasib", department: "Mühasibatlıq", pay: "1 400", weeklyHours: 40, leaveDays: 21, workplace: "", extra: "" }
const whole = (text: ReturnType<typeof labourContractText>) => [text.title, text.subject, text.intro, ...text.sections.flatMap((one) => [one.heading, ...one.points])].join("\n")

describe("the labour contract", () => {
  it("is written whole from the card, and names what it would leave blank", () => {
    const text = whole(labourContractText(contract, company, person, "AZN"))
    for (const words of ["№ 1-ƏM", "24.12.2026", "Babayev Elçin", "«Mühasib»", "05.01.2027", "1 400,00 AZN", "həftədə 40 saatdır", "21 təqvim günü", "3 aydır", "müddətsiz", "1234567890", "7DEMO01"]) expect(text, words).toContain(words)
    expect(text).not.toContain("______"); expect(contractGaps(company, person)).toEqual([])
    const bare = { ...person, fin: null, docNumber: null, address: null }
    expect(contractGaps({ ...company, voen: null }, bare)).toEqual(["voen", "fin", "docNumber", "address"])
    expect(whole(labourContractText(contract, company, bare, "AZN"))).toContain("FİN ______")
    // A foreigner's passport has no FİN, and that is not a gap.
    expect(contractGaps(company, { ...person, docKind: "passport", fin: null })).toEqual([])
  })

  it("a new employee's salary counts from their first day; a contract written again years later — from the day it is written", () => {
    expect([payFromOfContract("2026-12-10", TODAY), payFromOfContract("2027-01-05", TODAY), payFromOfContract("2020-03-02", TODAY)]).toEqual(["2026-12-10", "2027-01-05", TODAY])
  })

  it("a fixed term needs its last day; every line of one's own terms is a point", () => {
    expect(readTemplateFields("contract", { ...contract, term: "fixed" }, TODAY)).toEqual({ ok: false, problem: "endsOn:required" })
    expect(readTemplateFields("contract", { ...contract, term: "fixed", endsOn: "2027-01-01" }, TODAY)).toEqual({ ok: false, problem: "endsOn:order" })
    const read = readTemplateFields("contract", { ...contract, term: "fixed", endsOn: "2027-12-31", extra: "Bir gün evdən işləyir\n\n Avtomobil verilir. " }, TODAY)
    if (!read.ok) throw new Error(read.problem)
    const text = labourContractText(read.fields, company, person, "AZN")
    expect(whole(text)).toContain("31.12.2027 tarixinədək"); expect(text.sections.find((one) => one.heading === "Əlavə şərtlər")!.points).toEqual(["Bir gün evdən işləyir.", "Avtomobil verilir."])
    expect(readTemplateFields("contract", { ...contract, pay: "1,400" }, TODAY)).toEqual({ ok: false, problem: "pay:number" })
    expect(readTemplateFields("contract", { ...contract, weeklyHours: "" }, TODAY)).toEqual({ ok: false, problem: "weeklyHours:required" })
  })
})

describe("orders of a bonus, of thanks, of a reprimand", () => {
  const start = templateStart({ today: TODAY, nextNumbers: { contract: "1-ƏM", hire: "1-K", trip: "1-E", bonus: "4-P", thanks: "2-Ş", reprimand: "3-T" }, position: "Mühasib", department: null, hireDate: null, contract: { number: null, signedOn: null, probationMonths: null }, seesPay: true })
  const say = (key: "bonus" | "thanks" | "reprimand", over: Record<string, unknown>) => { const read = readTemplateFields(key, { ...start[key], ...over }, TODAY); if (!read.ok) throw new Error(read.problem); return JSON.stringify(templatePaperText(key, read.fields, { company: "Nümunə", director: "Rauf Səfərov", directorTitle: null }, "Elçin Babayev", "AZN")) }

  it("ask for what nothing fills in, and say it in the order", () => {
    expect(readTemplateFields("bonus", start.bonus, TODAY)).toEqual({ ok: false, problem: "amount:required" })
    expect(say("bonus", { amount: "250", reason: "İllik plan" })).toMatch(/№ 4-P.*250,00 AZN.*İllik plan.*dekabr 2026/)
    expect(say("thanks", { reason: "Yeni əməkdaşları öyrədib" })).toMatch(/№ 2-Ş.*Yeni əməkdaşları öyrədib/)
    expect(say("reprimand", { reason: "Gecikib", happenedOn: "2026-12-20" })).toMatch(/№ 3-T.*Gecikib.*20\.12\.2026.*Alınmayıb/)
    expect(say("reprimand", { reason: "Gecikib", happenedOn: "2026-12-20", explainedOn: "2026-12-21" })).toContain("21.12.2026 tarixində alınıb")
    expect(readTemplateFields("reprimand", { ...start.reprimand, reason: "x", happenedOn: "2026-12-20", explainedOn: "2026-12-19" }, TODAY)).toEqual({ ok: false, problem: "explainedOn:order" })
    expect(templateSum("1 250,50", "AZN")).toEqual({ cents: 125_050, currency: "AZN" })
  })

  it("a contract and a bonus are not offered to whoever does not see salaries", () => {
    const blind = templateStart({ today: TODAY, nextNumbers: { contract: "1-ƏM", hire: "1-K", trip: "1-E", bonus: "1-P", thanks: "1-Ş", reprimand: "1-T" }, position: null, department: null, hireDate: null, contract: { number: null, signedOn: null, probationMonths: null }, seesPay: false, pay: "1 400" })
    expect([blind.contract, blind.bonus]).toEqual([null, null]); expect(JSON.stringify(blind)).not.toContain("1 400")
  })
})

describe("a certificate", () => {
  const details: CertificateDetails = { employee: "Babayev Elçin", company: { company: "Nümunə MMC", director: "Rauf Səfərov", directorTitle: "Direktor" }, position: "Mühasib", unit: "Mühasibatlıq", hiredOn: "2023-11-20", pay: { cents: 140_000, currency: "AZN" } }

  it("says where and since when; the salary only in the one about the salary", () => {
    const text = (kind: "work" | "pay", addressee = "") => certificateText({ kind, number: "5-A", issuedOn: TODAY, addressee, details }).paragraphs.join(" ")
    expect(text("work", "Nümunə Bank")).toMatch(/Babayev Elçin 20\.11\.2023 tarixindən.*Mühasib, Mühasibatlıq.*Nümunə Bank/); expect(text("work")).not.toContain("1 400")
    expect(text("pay")).toMatch(/1 400,00 AZN.*tutulmadan əvvəl/); expect(text("pay")).toContain("tələb olunan yerə")
  })

  it("is asked for, issued and numbered by rules both sides read", () => {
    expect(readCertificateAsk({ kind: "gift" })).toEqual({ ok: false, problem: "kind:required" })
    expect(readCertificateAsk({ kind: "work", addressee: " Bank \n", note: "" })).toEqual({ ok: true, input: { kind: "work", addressee: "Bank", note: null } })
    const issue = { addressee: "", number: "5-A", issuedOn: TODAY, delivery: "paper" }
    expect(readCertificateIssue(issue, TODAY).ok).toBe(true)
    expect(readCertificateIssue({ ...issue, issuedOn: "2026-12-25" }, TODAY)).toEqual({ ok: false, problem: "issuedOn:range" })
    expect(readCertificateIssue({ ...issue, delivery: "pigeon" }, TODAY)).toEqual({ ok: false, problem: "delivery:required" })
    expect([nextCertificateNumber(null), nextCertificateNumber("9-A"), nextCertificateNumber("AR/009")]).toEqual(["1-A", "10-A", "AR/010"])
    expect([certificateState({ issuedAt: null, declinedAt: null, withdrawnAt: null }), certificateState({ issuedAt: new Date(), declinedAt: null, withdrawnAt: null })]).toEqual(["asked", "ready"])
  })

  it("Time reaches its own certificates and nothing beside them", () => {
    const at = (method: string, tail = "") => officeAttendanceMobilePath(method, `/api/v2/mtm/mobile/route-field/attendance/certificates${tail}`), id = "/cmy21eiat002p7dymkxoaimyx"
    expect([at("GET"), at("POST"), at("DELETE", id), at("GET", `${id}/file`)]).toEqual([true, true, true, true])
    expect([at("DELETE"), at("GET", id), at("POST", id), at("GET", "/../documents/file")]).toEqual([false, false, false, false])
  })
})

describe("issued things", () => {
  it("are written with a day that has come, and listed in the act as they are", () => {
    expect(readPropertyInput({ name: " Dell  noutbuk ", number: "SN-204", note: "", issuedOn: TODAY }, TODAY)).toEqual({ ok: true, input: { name: "Dell noutbuk", number: "SN-204", note: null, issuedOn: TODAY } })
    expect(readPropertyInput({ name: "", issuedOn: TODAY }, TODAY)).toEqual({ ok: false, problem: "name:required" })
    expect(readPropertyInput({ name: "Telefon", issuedOn: "2026-12-25" }, TODAY)).toEqual({ ok: false, problem: "issuedOn:range" })
    expect([propertyLine({ name: "Noutbuk", number: "SN-1" }), propertyLine({ name: "Açar", number: null })]).toEqual(["Noutbuk, № SN-1", "Açar"])
    const act = propertyActText({ company: { company: "Nümunə", director: "Rauf Səfərov", directorTitle: null }, employee: "Elçin Babayev", position: "Mühasib", unit: "", day: TODAY, items: [{ name: "Açar", number: null, note: "2 ədəd", issuedOn: "2026-12-20" }] })
    expect(act.items).toEqual([{ name: "Açar, 2 ədəd", number: "", issuedOn: "20.12.2026" }]); expect(act.signs[1]).toContain("Elçin Babayev")
  })
})

describe("days HR must not miss", () => {
  it("are counted from the hire date and the file: the trial's last day, a fixed contract's, the document's", () => {
    expect(deadlinesOf({ hiredOn: "2026-10-15", contract: { term: "fixed", endsOn: "2027-10-14", probationMonths: 3 }, docExpiresOn: "2027-01-10" }))
      .toEqual([{ kind: "probation", dueOn: "2027-01-14" }, { kind: "contract", dueOn: "2027-10-14" }, { kind: "document", dueOn: "2027-01-10" }])
    expect(deadlinesOf({ hiredOn: null, contract: { term: "indefinite", endsOn: "2027-10-14", probationMonths: 3 }, docExpiresOn: null })).toEqual([])
    expect(deadlinesOf({ hiredOn: "2026-10-15", contract: { term: null, endsOn: null, probationMonths: 0 }, docExpiresOn: null })).toEqual([])
  })

  it("are shown a month ahead and a month after, and told twice at most", () => {
    expect([deadlineNear("2027-01-23", TODAY), deadlineNear("2027-01-24", TODAY), deadlineNear("2026-11-24", TODAY), deadlineNear("2026-11-23", TODAY)]).toEqual([true, false, true, false])
    const told = (dueOn: string, toldAt: unknown = null, toldAgainAt: unknown = null) => deadlineNotice(dueOn, TODAY, { toldAt, toldAgainAt })
    expect([told("2027-01-23"), told("2027-01-23", 1), told("2026-12-31"), told("2026-12-31", 1), told("2026-12-31", 1, 1), told("2026-12-23")]).toEqual(["first", null, "again", "again", null, null])
  })
})
