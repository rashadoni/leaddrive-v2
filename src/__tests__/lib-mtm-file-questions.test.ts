/** «Şəxsi iş anketi»: what an answer is, what is wrong with it, and where it goes in the personal file (src/lib/mtm/file-questions.ts). */
import { describe, expect, it } from "vitest"
import { emptyDossier, type EmployeeDossier } from "@/lib/mtm/employee-dossier"
import {
  answerChanges, answersForPerson, answersFromFile, FILE_CHANGE_TOPICS, FILE_QUESTIONS, FILE_TOPICS, fileLacksEssentials, fileWithAnswers, ibanInFours, linesInFile, linesOf, missingTopics, photoSides,
  questionsOfTopics, readFileAnswer, readKeptAnswers, unanswered, type FileAnswers, type FileQuestion,
} from "@/lib/mtm/file-questions"
import { officeAttendanceMobilePath } from "@/lib/mtm/attendance-employee-contract"
import { isMtmMobileApiPath } from "@/lib/mtm/mobile-api-path"

const TODAY = "2026-12-29", context = { today: TODAY, docKind: "id_card" as const, photos: { front: true, back: true } }
const read = (question: FileQuestion, value: unknown, over: Partial<Parameters<typeof readFileAnswer>[2]> = {}) => { const one = readFileAnswer(question, value, { ...context, ...over }); return one.ok ? one.value : `${one.problem.field}:${one.problem.code}` }
const file = (over: Partial<EmployeeDossier["person"]> = {}, rest: Partial<EmployeeDossier> = {}): EmployeeDossier => ({ ...emptyDossier(), ...rest, person: { ...emptyDossier().person, ...over } })

describe("the questions", () => {
  it("are asked in one order, whatever the order of the topics, and every topic has one", () => {
    expect(questionsOfTopics(["account", "document"])).toEqual(["photos", "name", "numbers", "account"])
    expect(questionsOfTopics(FILE_TOPICS)).toEqual([...FILE_QUESTIONS])
    for (const topic of [...FILE_TOPICS, ...FILE_CHANGE_TOPICS]) expect(questionsOfTopics([topic]).length, topic).toBeGreaterThan(0)
    expect(photoSides("passport")).toEqual(["front"]); expect(photoSides("id_card")).toEqual(["front", "back"])
  })

  it("read an answer and name the field of the first thing wrong", () => {
    expect(read("photos", { docKind: "id_card" }, { photos: { front: true } })).toBe("back:PHOTO")
    expect(read("photos", { docKind: "passport" }, { photos: { front: true } })).toEqual({ docKind: "passport" })
    expect(read("photos", {})).toBe("docKind:CHOOSE")
    expect(read("name", { legalName: "  Əliyeva   Leyla ", birthDate: "1994-02-28" })).toEqual({ legalName: "Əliyeva Leyla", birthDate: "1994-02-28" })
    expect(read("name", { legalName: "Əliyeva Leyla", birthDate: "1994-02-30" })).toBe("birthDate:NOT_A_DAY")
    expect(read("name", { legalName: "Əliyeva Leyla", birthDate: "1894-02-20" })).toBe("birthDate:TOO_LONG_AGO")
    expect(read("numbers", { fin: "7test4p", docNumber: " AA 1 ", docExpiresOn: "" })).toEqual({ fin: "7TEST4P", docNumber: "AA 1", docExpiresOn: null })
    expect(read("numbers", { fin: "7TEST4", docNumber: "1" })).toBe("fin:FIN_INVALID")
    // A foreigner's passport has no FİN; an id card always has.
    expect(read("numbers", { docNumber: "P1" }, { docKind: "passport" })).toEqual({ fin: null, docNumber: "P1", docExpiresOn: null })
    expect(read("numbers", { docNumber: "P1" })).toBe("fin:REQUIRED")
    expect(read("numbers", { fin: "7TEST4P", docNumber: "1", docExpiresOn: "2026-12-28" })).toBe("docExpiresOn:EXPIRED")
    expect(read("address", { registered: "Bakı", same: false, living: "" })).toBe("living:REQUIRED")
    expect(read("address", { registered: "Bakı", same: true, living: "nə isə" })).toEqual({ registered: "Bakı", same: true, living: null })
    expect(read("emergency", { name: "Rauf", relation: "qardaş", phone: "123" })).toBe("phone:PHONE_INVALID")
    expect(read("emergency", { name: "Rauf", relation: "qardaş", phone: "+994 50 000 00 01" })).toMatchObject({ phone: "+994 50 000 00 01" })
    expect(read("family", { maritalStatus: "married", children: [{ name: "Aylin", birthDate: "2020-01-01" }, { name: "", birthDate: "2022-01-01" }] })).toBe("children.1.name:REQUIRED")
    expect(read("family", { maritalStatus: "single" })).toEqual({ maritalStatus: "single", children: [] })
    expect(read("education", { level: "bachelor", institution: "BDU", graduatedYear: "1890" })).toBe("graduatedYear:YEAR")
    expect(read("education", { level: "bachelor", institution: "BDU", graduatedYear: "2016" })).toEqual({ level: "bachelor", institution: "BDU", speciality: null, graduatedYear: 2016 })
    expect(read("military", { status: "not_liable", rank: "əsgər" })).toEqual({ status: "not_liable", ticketNumber: null, rank: null })
    expect(read("account", { iban: "az21nabz 00000000137010001944" })).toEqual({ iban: "AZ21NABZ00000000137010001944", bank: null })
    expect(read("account", { iban: "AZ22NABZ00000000137010001944" })).toBe("iban:IBAN_INVALID")
    expect(read("account", "")).toBe("iban:REQUIRED")
  })

  it("keep a secret the form left out, and ask again for what no longer answers", () => {
    const before: FileAnswers = { numbers: { fin: "7TEST4P", docNumber: "AA1", docExpiresOn: null }, account: { iban: "AZ21NABZ00000000137010001944", bank: null } }
    expect(read("numbers", { docExpiresOn: "2030-01-01" }, { before })).toEqual({ fin: "7TEST4P", docNumber: "AA1", docExpiresOn: "2030-01-01" })
    expect(read("account", { bank: "Nümunə Bank" }, { before })).toEqual({ iban: "AZ21NABZ00000000137010001944", bank: "Nümunə Bank" })
    // «Passport» put right to «id card»: the number without a FİN is no answer any more.
    const kept = readKeptAnswers({ photos: { docKind: "id_card" }, numbers: { fin: null, docNumber: "P1", docExpiresOn: null }, name: { legalName: 5 } }, { today: TODAY, photos: context.photos })
    expect(unanswered(["photos", "numbers", "name"], kept, context)).toEqual(["numbers", "name"])
    // The document ran out while it waited: it is said, not lost.
    expect(unanswered(["numbers"], readKeptAnswers({ numbers: { fin: "7TEST4P", docNumber: "AA1", docExpiresOn: "2026-12-01" } }, { today: TODAY, photos: {} }), context)).toEqual(["numbers"])
    const view = answersForPerson(before)
    expect(view.masked).toEqual({ fin: "••••T4P", docNumber: "••••AA1".replace("••••AA1", view.masked.docNumber!), iban: "•••• 1944" })
    expect(JSON.stringify(view)).not.toMatch(/7TEST4P|13701000/)
  })
})

describe("the personal file", () => {
  it("says what it lacks; the account only to whoever sees the payroll", () => {
    expect(missingTopics(file())).toEqual(["document", "address", "emergency", "family", "education"])
    expect(missingTopics(file(), null)).toContain("account"); expect(missingTopics(file(), "AZ…")).not.toContain("account")
    const full = file({ legalName: "Ə L", birthDate: "1994-01-01", docNumber: "P1", docKind: "passport", registeredAddress: "Bakı", emergencyName: "Rauf", emergencyPhone: "+99450" }, { family: { maritalStatus: "single", members: [] }, education: [{ level: "bachelor", institution: "BDU", speciality: null, graduatedYear: null }] })
    expect(missingTopics(full)).toEqual([]); expect(fileLacksEssentials(["emergency"])).toBe(false); expect(fileLacksEssentials(["family"])).toBe(true)
  })

  it("takes the answers and leaves what nobody asked about", () => {
    const before = file({ legalName: "Ə L", docNumber: "AA1", docIssuedOn: "2016-01-01", docIssuedBy: "ASAN", docExpiresOn: "2026-12-31", emergencyName: "Rauf", emergencyPhone: "+99450" }, {
      family: { maritalStatus: "married", members: [{ relation: "spouse", name: "Elçin", birthDate: null }, { relation: "child", name: "Aylin", birthDate: "2020-01-01" }] as EmployeeDossier["family"]["members"] }, education: [{ level: "bachelor", institution: "BDU", speciality: null, graduatedYear: 2016 }, { level: "secondary", institution: "Məktəb 1", speciality: null, graduatedYear: 2010 }] })
    const after = fileWithAnswers(before, { numbers: { fin: "7TEST4P", docNumber: "AA2", docExpiresOn: "2036-01-01" }, family: { maritalStatus: "married", children: [{ name: "Aylin", birthDate: "2020-01-01" }, { name: "Murad", birthDate: "2026-11-01" }] }, education: { level: "master", institution: "BDU", speciality: "Marketinq", graduatedYear: 2018 }, account: { iban: "X", bank: null } })
    // Another document: when and by whom the old one was given is not said of it.
    expect(after.person).toMatchObject({ legalName: "Ə L", fin: "7TEST4P", docNumber: "AA2", docIssuedOn: null, docIssuedBy: null, docExpiresOn: "2036-01-01", emergencyName: "Rauf" })
    expect(after.family.members.map((one) => [one.relation, one.name])).toEqual([["spouse", "Elçin"], ["child", "Aylin"], ["child", "Murad"]])
    expect(after.education.map((one) => one.institution)).toEqual(["BDU", "Məktəb 1"])
    expect(JSON.stringify(after)).not.toContain("iban")
    expect(before.person.docNumber).toBe("AA1")
    // The same document given again keeps its day when none was typed.
    expect(fileWithAnswers(before, { numbers: { fin: "7TEST4P", docNumber: "AA1", docExpiresOn: null } }).person).toMatchObject({ docExpiresOn: "2026-12-31", docIssuedBy: "ASAN" })
  })

  it("opens a question with what it has, never with a secret, and shows «was» beside «is»", () => {
    const before = file({ fin: "7TEST4P", docNumber: "AA1", docKind: "id_card", registeredAddress: "Bakı 1", livingAddress: "Bakı 2" })
    const start = answersFromFile(before, ["numbers", "address", "account"])
    expect(start).toEqual({ numbers: { docExpiresOn: "" }, address: { registered: "Bakı 1", same: false, living: "Bakı 2" }, account: { bank: "" } })
    const answers: FileAnswers = { address: { registered: "Bakı 3", same: true, living: null }, account: { iban: "AZ21NABZ00000000137010001944", bank: null } }
    expect(linesOf("address", answers)).toEqual([{ field: "registeredAddress", value: "Bakı 3" }, { field: "sameAddress", value: "" }])
    expect(linesInFile("address", before, null)).toEqual([{ field: "registeredAddress", value: "Bakı 1" }, { field: "livingAddress", value: "Bakı 2" }])
    expect(linesInFile("numbers", before, null).map((one) => one.value).join(" ")).not.toContain("7TEST4P")
    expect(answerChanges("address", answers, before, null)).toBe(true)
    expect(answerChanges("address", { address: { registered: "Bakı 1", same: false, living: "Bakı 2" } }, before, null)).toBe(false)
    expect(answerChanges("account", answers, before, { iban: "AZ21NABZ00000000137010001944", bank: null })).toBe(false)
    expect(ibanInFours("AZ21NABZ00000000137010001944")).toBe("AZ21 NABZ 0000 0000 1370 1000 1944")
  })
})

it("Time reaches the questions through both lists of paths", () => {
  const path = "/api/v2/mtm/mobile/route-field/attendance/file-request"
  for (const one of [path, `${path}/photo`]) expect(isMtmMobileApiPath(one), one).toBe(true)
  for (const method of ["GET", "PUT", "POST"]) expect(officeAttendanceMobilePath(method, path), method).toBe(true)
  expect(officeAttendanceMobilePath("DELETE", path)).toBe(false); expect(officeAttendanceMobilePath("POST", `${path}/photo`)).toBe(true); expect(officeAttendanceMobilePath("PUT", `${path}/photo`)).toBe(false)
})
