/**
 * An employee's personal file (src/lib/mtm/employee-dossier.ts; owner 2026-12-20, mock «Панель, карточка сотрудника,
 * SİMA» — «Давай»): what the form and the server both ask — what a file is, what is wrong with it, what a reader
 * sees of it. People and numbers are invented.
 */
import { describe, expect, it } from "vitest"
import {
  DOSSIER_ESSENTIALS, changedSections, childrenUnder, dossierBody, dossierCompleteness, dossierParseProblem, dossierProblem, dossierToKeep, dossierView,
  emptyDossier, employeeDossierInput, maskedSecret, readEmployeeDossier, type EmployeeDossier, type EmployeeDossierInput,
} from "@/lib/mtm/employee-dossier"

const TODAY = "2026-12-20"
const filled = (): EmployeeDossier => ({
  person: {
    legalName: "Məmmədova Aynur Rauf qızı", birthDate: "1992-04-11", gender: "female", citizenship: "Azərbaycan", docKind: "id_card", fin: "5JK2P7Q",
    docNumber: "AA 1234567", docIssuedOn: "2021-06-02", docIssuedBy: "ASAN xidmət", docExpiresOn: "2031-06-01", registeredAddress: "Bakı şəh., Nümunə küç. 12, m. 45", livingAddress: null,
    emergencyName: "Rauf Məmmədov", emergencyRelation: "ata", emergencyPhone: "+994 50 123 45 67",
  },
  family: { maritalStatus: "married", members: [{ relation: "spouse", name: "Elçin Quliyev", birthDate: "1990-01-30" }, { relation: "child", name: "Leyla Quliyeva", birthDate: "2019-09-01" }] },
  education: [{ level: "bachelor", institution: "Nümunə Universiteti", speciality: "Mühasibat uçotu", graduatedYear: 2014 }],
  military: { status: "not_liable", ticketNumber: null, rank: null },
  contract: { number: "ƏM-2023/014", signedOn: "2023-02-01", term: "indefinite", endsOn: null, probationMonths: 3, regime: "full", workplace: "main", ssn: "1234567890123" },
})
const sent = (dossier: EmployeeDossier, typed: Parameters<typeof dossierBody>[1] = {}, version = 0): EmployeeDossierInput => dossierBody(dossier, typed, version)
const parse = (body: unknown) => { const parsed = employeeDossierInput.safeParse(body); if (!parsed.success) throw new Error(JSON.stringify(parsed.error.issues)); return parsed.data }
const withoutSecrets = (dossier: EmployeeDossier): EmployeeDossier => ({ ...dossier, person: { ...dossier.person, fin: null, docNumber: null }, contract: { ...dossier.contract, ssn: null } })

describe("an employee's personal file", () => {
  it("keeps what the form sent and, of the three secrets, only what a person typed over", () => {
    const kept = filled()
    // The screen never holds the secrets: it sends the file without them and only what was typed.
    const body = sent({ ...withoutSecrets(kept), person: { ...withoutSecrets(kept).person, citizenship: "  Azərbaycan   Respublikası " } }, { docNumber: " AB 7654321 " }, 3)
    expect(body.person).not.toHaveProperty("fin", expect.anything())
    expect(JSON.parse(JSON.stringify(body)).person).not.toHaveProperty("fin")
    const next = dossierToKeep(parse(JSON.parse(JSON.stringify(body))), kept)
    expect(next.person).toMatchObject({ fin: "5JK2P7Q", docNumber: "AB 7654321", citizenship: "Azərbaycan Respublikası" })
    expect(next.contract.ssn).toBe("1234567890123")
    // Typed empty — cleared; a FİN is kept as seven capital signs however it was typed.
    const cleared = dossierToKeep(parse(JSON.parse(JSON.stringify(sent(withoutSecrets(kept), { ssn: "  ", fin: "5jk 2p7r" })))), kept)
    expect(cleared.contract.ssn).toBeNull()
    expect(cleared.person.fin).toBe("5JK2P7R")
  })

  it("names the field and the reason, one at a time, and asks for nothing that is simply not filled yet", () => {
    const problem = (change: (dossier: EmployeeDossier) => void, typed: Parameters<typeof dossierBody>[1] = {}) => {
      const dossier = withoutSecrets(filled()); change(dossier)
      const parsed = employeeDossierInput.safeParse(JSON.parse(JSON.stringify(sent(dossier, typed))))
      return parsed.success ? dossierProblem(parsed.data, TODAY) : dossierParseProblem(parsed.error)
    }
    expect(problem(() => undefined)).toBeNull()
    expect(dossierProblem(parse(JSON.parse(JSON.stringify(sent(emptyDossier())))), TODAY)).toBeNull()
    expect(problem(() => undefined, { fin: "12345" })).toEqual({ field: "person.fin", code: "FIN_INVALID" })
    expect(problem((d) => { d.person.birthDate = "2026-12-21" })).toEqual({ field: "person.birthDate", code: "IN_FUTURE" })
    expect(problem((d) => { d.person.birthDate = "1992-02-30" })).toEqual({ field: "person.birthDate", code: "NOT_A_DAY" })
    expect(problem((d) => { d.person.birthDate = "0992-04-11" })).toEqual({ field: "person.birthDate", code: "TOO_LONG_AGO" })
    expect(problem((d) => { d.person.docIssuedOn = "2027-01-01" })).toEqual({ field: "person.docIssuedOn", code: "IN_FUTURE" })
    expect(problem((d) => { d.family.members[1].birthDate = "2027-01-01" })).toEqual({ field: "family.members.1.birthDate", code: "IN_FUTURE" })
    expect(problem((d) => { d.family.members[1].name = "  " })).toEqual({ field: "family.members.1.name", code: "INVALID" })
    expect(problem((d) => { d.person.emergencyPhone = "evdə" })).toEqual({ field: "person.emergencyPhone", code: "PHONE_INVALID" })
    expect(problem((d) => { d.education[0].graduatedYear = 2040 })).toEqual({ field: "education.0.graduatedYear", code: "YEAR_AHEAD" })
    expect(problem((d) => { d.education[0].institution = "" })).toEqual({ field: "education.0.institution", code: "INVALID" })
    // A contract may be dated ahead; a fixed one may not end before it begins.
    expect(problem((d) => { d.contract.signedOn = "2027-01-15" })).toBeNull()
    expect(problem((d) => { d.contract.term = "fixed"; d.contract.endsOn = "2023-01-31" })).toEqual({ field: "contract.endsOn", code: "ENDS_BEFORE_START" })
    expect(problem((d) => { d.contract.probationMonths = 13 })).toEqual({ field: "contract.probationMonths", code: "INVALID" })
  })

  it("drops the last day of a contract that has no term", () => {
    const dossier = withoutSecrets(filled()); dossier.contract.term = "indefinite"; dossier.contract.endsOn = "2020-01-01"
    const parsed = parse(JSON.parse(JSON.stringify(sent(dossier))))
    expect(dossierProblem(parsed, TODAY)).toBeNull()
    expect(dossierToKeep(parsed, null).contract.endsOn).toBeNull()
    dossier.contract.term = "fixed"; dossier.contract.endsOn = "2027-01-31"
    expect(dossierToKeep(parse(JSON.parse(JSON.stringify(sent(dossier)))), null).contract.endsOn).toBe("2027-01-31")
  })

  it("shows a reader the file without its three numbers, and dots in their place", () => {
    const view = dossierView(filled(), { version: 4, updatedAt: new Date("2026-12-19T08:00:00Z"), editable: true }, TODAY)
    expect(view.dossier.person.fin).toBeNull(); expect(view.dossier.person.docNumber).toBeNull(); expect(view.dossier.contract.ssn).toBeNull()
    expect(view.masked).toEqual({ fin: "••••P7Q", docNumber: "••••567", ssn: "••••123" })
    expect(JSON.stringify(view)).not.toMatch(/5JK2P7Q|1234567890123|AA 1234567/)
    expect(view).toMatchObject({ version: 4, childrenUnder14: 1, completeness: { percent: 100, missing: [] }, updatedAt: "2026-12-19T08:00:00.000Z" })
    expect(maskedSecret("AB1")).toBe("••••"); expect(maskedSecret("ABCD")).toBe("••••"); expect(maskedSecret(null)).toBeNull()
    expect(dossierView(emptyDossier(), { version: 0, updatedAt: null, editable: true }, TODAY).masked).toEqual({ fin: null, docNumber: null, ssn: null })
  })

  it("says how much of the file is there and what is not", () => {
    expect(dossierCompleteness(emptyDossier())).toEqual({ percent: 0, missing: [...DOSSIER_ESSENTIALS] })
    const dossier = filled(); dossier.person.fin = null; dossier.education = []
    expect(dossierCompleteness(dossier)).toEqual({ percent: 78, missing: ["fin", "education"] })
    // A foreigner's passport has no FİN to ask for.
    dossier.person.docKind = "passport"
    expect(dossierCompleteness(dossier).missing).toEqual(["education"])
  })

  it("counts the children who have not turned fourteen by the organization's day", () => {
    const dossier = filled()
    dossier.family.members = [
      { relation: "child", name: "A", birthDate: "2012-12-20" }, // fourteen today
      { relation: "child", name: "B", birthDate: "2012-12-21" }, // fourteen tomorrow
      { relation: "child", name: "C", birthDate: null },
      { relation: "child", name: "D", birthDate: "2026-12-20" },
      { relation: "spouse", name: "E", birthDate: "2020-01-01" },
    ]
    expect(childrenUnder(dossier, TODAY)).toBe(2)
  })

  it("reads back a kept file section by section: one damaged section is empty, the rest stand", () => {
    const kept = JSON.parse(JSON.stringify(filled()))
    expect(readEmployeeDossier(kept)).toEqual(filled())
    // A file kept before the document's last day was asked for (2026-12-24) reads as one that does not say it.
    const older = JSON.parse(JSON.stringify(filled())); delete older.person.docExpiresOn
    expect(readEmployeeDossier(older)).toEqual({ ...filled(), person: { ...filled().person, docExpiresOn: null } })
    kept.family = { maritalStatus: "engaged", members: "nobody" }
    const read = readEmployeeDossier(kept)
    expect(read.family).toEqual(emptyDossier().family)
    expect(read.person.fin).toBe("5JK2P7Q"); expect(read.contract.number).toBe("ƏM-2023/014")
    expect(readEmployeeDossier(null)).toEqual(emptyDossier()); expect(readEmployeeDossier("text")).toEqual(emptyDossier())
  })

  it("tells the journal which sections changed, never what they hold", () => {
    const before = filled(), after = filled()
    after.person.livingAddress = "Sumqayıt şəh., Nümunə küç. 3"; after.education.push({ level: "master", institution: "Nümunə Universiteti", speciality: null, graduatedYear: 2016 })
    expect(changedSections(before, after)).toEqual(["person", "education"])
    expect(changedSections(before, filled())).toEqual([])
  })
})
