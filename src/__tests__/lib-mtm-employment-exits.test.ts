/**
 * Personnel → «İşdən çıxma»: the rules (src/lib/mtm/employment-exits.ts) and the three papers drawn from them. Step 2 of
 * docs/module-plans/hr-pay-and-orders.md (owner 2026-12-24). The routes and the database are
 * mtm-exits-postgres.test.ts's. People and sums are invented.
 */
import { mkdirSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { PDFDocument } from "pdf-lib"
import { describe, expect, it } from "vitest"
import {
  EXIT_LIST_DEFAULT, EXIT_REASONS, exitDocumentTitle, exitOrderText, exitWarnings, handoverText, nextExitNumber, paySpans, readExitDetails, readExitInput, readExitItems, readExitList, serviceLength, settlementText,
  type ExitDetails, type ExitPaperFacts, type SettlementFacts,
} from "@/lib/mtm/employment-exits"
import { drawExitOrder, drawHandover, drawSettlement } from "@/lib/mtm/exit-paper-pdf"

const TODAY = "2026-12-24", HIRED = "2023-11-20"
const form = { reason: "own", lastDay: "2026-12-30", noticeOn: "2026-12-01", ground: "", article: "", number: "3-X", issuedOn: TODAY, items: [...EXIT_LIST_DEFAULT] }
const details: ExitDetails = { employee: "Elçin Babayev", company: { company: "Nümunə Ticarət MMC", director: "Rauf Səfərov", directorTitle: "Direktor" }, contract: { number: "ƏM-014", signedOn: "2023-11-18" }, position: "Mühasib", unit: "Mühasibatlıq", hiredOn: HIRED, ground: "", article: "" }
const exit: ExitPaperFacts = { reason: "own", lastDay: "2026-12-30", noticeOn: "2026-12-01", number: "3-X", issuedOn: TODAY, details }
const azn = (sum: number) => ({ cents: sum * 100, currency: "AZN" })
const problemOf = (raw: unknown, hired = HIRED) => { const read = readExitInput(raw, TODAY, hired); return read.ok ? null : read.problem }
/** `PERSONNEL_PAPERS=<folder>` keeps the drawn papers to look at. */
const keep = (name: string, bytes: Buffer) => { const folder = process.env.PERSONNEL_PAPERS; if (folder) { mkdirSync(folder, { recursive: true }); writeFileSync(join(folder, name), bytes) } }

describe("what the form may keep", () => {
  it("reads a whole form and says the first place that is wrong", () => {
    expect(readExitInput({ ...form, ground: "  ərizə \n", items: [" Noutbuk ", "", "noutbuk", "Açar"] }, TODAY, HIRED)).toEqual({ ok: true, input: { ...form, ground: "ərizə", items: ["Noutbuk", "Açar"] } })
    expect(problemOf({})).toBe("reason:required")
    expect(problemOf({ ...form, lastDay: "" })).toBe("lastDay:required")
    expect(problemOf({ ...form, lastDay: "2026-02-30" })).toBe("lastDay:date")
    expect(problemOf({ ...form, lastDay: "2023-11-19" })).toBe("lastDay:order")
    expect(problemOf({ ...form, lastDay: "2028-01-01" })).toBe("lastDay:range")
    expect(problemOf({ ...form, items: Array.from({ length: 31 }, (_, index) => `Əşya ${index}`) })).toBe("items:many")
    expect(problemOf({ ...form, number: " " })).toBe("number:required")
    expect(problemOf({ ...form, issuedOn: "24.12.2026" })).toBe("issuedOn:date")
  })

  it("asks for the paper that comes first, and for the ground where nothing else says it", () => {
    expect(problemOf({ ...form, noticeOn: "" })).toBe("noticeOn:required")
    expect(problemOf({ ...form, noticeOn: "2026-12-25" })).toBe("noticeOn:order")
    expect(problemOf({ ...form, reason: "cut", noticeOn: "" })).toBe("noticeOn:required")
    // The other reasons have no such paper: a day left in the form is not kept.
    expect(readExitInput({ ...form, reason: "agreed" }, TODAY, HIRED)).toMatchObject({ ok: true, input: { noticeOn: null } })
    expect(problemOf({ ...form, reason: "breach" })).toBe("ground:required")
    expect(problemOf({ ...form, reason: "other" })).toBe("ground:required")
    expect(problemOf({ ...form, reason: "breach", ground: "22.12.2026 tarixli izahat" })).toBeNull()
  })

  it("counts the order's number on, and reads a kept list whatever wrote it", () => {
    expect([nextExitNumber(null), nextExitNumber("2-X"), nextExitNumber("X/009")]).toEqual(["1-X", "3-X", "X/010"])
    expect(readExitList("nothing")).toEqual({ ok: true, items: [] })
    expect(readExitItems([{ id: "a", text: "Açar", doneOn: "2026-12-30", doneBy: "Aytən" }, { id: 1 }, null])).toEqual([{ id: "a", text: "Açar", doneOn: "2026-12-30", doneBy: "Aytən" }])
    expect(readExitDetails({ employee: "x" })).toBeNull(); expect(readExitDetails(details)).toEqual(details)
  })
})

describe("the facts around the last day", () => {
  it("counts the length of service, both ends worked", () => {
    expect(serviceLength(HIRED, "2026-12-30")).toEqual({ years: 3, months: 1, days: 11 })
    expect(serviceLength("2026-01-01", "2026-12-31")).toEqual({ years: 1, months: 0, days: 0 })
    expect(serviceLength("2026-12-24", "2026-12-24")).toEqual({ years: 0, months: 0, days: 1 })
    // Hired on the last day of a month: February has no thirty-first.
    expect(serviceLength("2026-01-31", "2026-03-01")).toEqual({ years: 0, months: 1, days: 2 })
    expect(serviceLength("2026-12-24", "2026-12-01")).toEqual({ years: 0, months: 0, days: 0 })
  })

  it("warns when the company dismisses who is ill or on leave, and about leave after the last day", () => {
    const sick = { from: "2026-12-23", to: "2026-12-25", tone: "sick" as const }, leave = { from: "2026-12-29", to: "2027-01-11", tone: "leave" as const }
    expect(exitWarnings("cut", "2026-12-30", TODAY, [sick, leave])).toEqual(["ill", "leaveAfter"])
    expect(exitWarnings("breach", "2026-12-30", TODAY, [leave])).toEqual(["away", "leaveAfter"])
    // The person's own wish is not the company's: only the leave that will not be taken is left to say.
    expect(exitWarnings("own", "2026-12-30", TODAY, [sick, leave])).toEqual(["leaveAfter"])
    expect(exitWarnings("probation", "2026-12-28", TODAY, [])).toEqual([])
  })

  it("lays the salaries of twelve months out as spans", () => {
    const rows = [{ from: "2023-11-20", pay: azn(1100) }, { from: "2026-07-01", pay: azn(1300) }, { from: "2027-02-01", pay: azn(1500) }]
    expect(paySpans(rows, "2026-12-30")).toEqual([{ from: "2025-12-31", to: "2026-06-30", pay: azn(1100) }, { from: "2026-07-01", to: "2026-12-30", pay: azn(1300) }])
    expect(paySpans([], "2026-12-30")).toEqual([])
  })
})

describe("the papers", () => {
  const settlement: SettlementFacts = {
    exit, asOf: TODAY, month: { from: "2026-12-01", to: TODAY, workedDays: 17, workedMinutes: 8172, leaveDays: 0, sickDays: 1, absentDays: 0, complete: true },
    pay: [{ from: "2025-12-31", to: "2026-06-30", pay: azn(1100) }, { from: "2026-07-01", to: "2026-12-30", pay: azn(1300) }], additions: [{ from: "2026-11-02", to: "2026-11-20", pay: azn(150) }],
    leave: { state: "READY", workYear: { from: "2026-11-20", to: "2027-11-19" }, baseDays: 21, extraDays: 4, carryDays: 1, usedDays: 0 }, leaveDue: 3.08,
  }

  it("writes every reason in its own words and names no article nobody gave", async () => {
    for (const reason of EXIT_REASONS) {
      const text = exitOrderText({ ...exit, reason, noticeOn: reason === "own" || reason === "cut" ? "2026-12-01" : null }), said = JSON.stringify(text)
      expect(said).not.toMatch(/undefined|null|maddə/i)
      expect(text.rows.find(([name]) => name === "Son iş günü")?.[1]).toBe("30.12.2026")
      expect(text.rows.some(([name]) => name === "Əsas"), reason).toBe(reason === "breach" || reason === "other")
      const { bytes, signLines } = drawExitOrder(text)
      expect((await PDFDocument.load(bytes)).getPageCount()).toBe(1); expect(signLines[0].y).toBeLessThan(270)
    }
    expect(new Set(EXIT_REASONS.map((reason) => exitOrderText({ ...exit, reason }).basis)).size).toBe(EXIT_REASONS.length)
    const own = exitOrderText({ ...exit, details: { ...details, article: "69" } })
    expect(own.rows).toContainEqual(["Ərizənin tarixi", "01.12.2026"]); expect(own.rows).toContainEqual(["Qanunun maddəsi", "69"])
    expect(exitOrderText({ ...exit, reason: "cut" }).rows).toContainEqual(["Xəbərdarlıq edilib", "01.12.2026"])
    keep("order.pdf", drawExitOrder(own).bytes)
    // The longest ground still leaves both lines to sign on the page.
    expect(drawExitOrder(exitOrderText({ ...exit, reason: "other", details: { ...details, ground: "Uzun əsas ".repeat(50), article: "Əmək Məcəlləsinin müvafiq maddəsi" } })).signLines[0].y).toBeLessThan(275)
    expect(exitDocumentTitle("3-X", "ru")).toBe("Увольнение, приказ № 3-X"); expect(exitDocumentTitle("3-X", "de")).toBe("İşdən azad etmə, əmr № 3-X")
  })

  it("gives the accountant the facts and no sum of its own", async () => {
    const text = settlementText(settlement), row = (name: string) => text.sections.flatMap((section) => section.rows).find(([label]) => label === name)?.[1]
    expect([row("Şirkətdə işləyib"), row("İşlədiyi gün"), row("İşlədiyi saat"), row("Əsas + əlavə gün"), row("Son iş gününə qalıq"), row("Bu il işləyib")]).toEqual(["3 il 1 ay 11 gün", "17", "136 saat 12 dəq", "21 + 4", "3,08 gün", "1 ay 11 gün"])
    expect(row("01.07.2026 – 30.12.2026")).toBe("1 300,00 AZN")
    expect(settlementText({ ...settlement, leaveDue: -0.5 }).sections.flatMap((section) => section.rows)).toContainEqual(["Son iş gününə qalıq", "0,5 gün qabaqcadan istifadə edib"])
    // The last day is ahead: the sheet says till when the marks were read.
    expect(text.sections[1].note).toContain("24.12.2026")
    expect(text.sums.every(([, how]) => !/\d/.test(how))).toBe(true)
    const bytes = drawSettlement(text); keep("settlement.pdf", bytes)
    expect((await PDFDocument.load(bytes)).getPageCount()).toBe(1)
  })

  it("leaves a line, not a zero, where something is not known or not to be seen", async () => {
    const text = settlementText({ ...settlement, month: null, pay: null, additions: [], leave: { state: "OPENING_MISSING", workYear: null, baseDays: null, extraDays: null, carryDays: null, usedDays: null }, leaveDue: null })
    expect(text.sections.slice(1).map((section) => section.rows)).toEqual([[["Tabel", "______"]], [["Əmək haqqı", "______"]], [["Qalıq", "______"]]])
    expect((await PDFDocument.load(drawSettlement(text))).getPageCount()).toBe(1)
    // Thirty changes in a year, a line each, go on to the next page, and the sums stay whole on it.
    const many = settlementText({ ...settlement, pay: Array.from({ length: 30 }, (_, index) => ({ from: "2026-01-01", to: "2026-01-15", pay: azn(1000 + index) })) })
    expect((await PDFDocument.load(drawSettlement(many))).getPageCount()).toBe(2)
  })

  it("prints the handover list with what is taken over already", async () => {
    const items = EXIT_LIST_DEFAULT.map((text, index) => ({ id: String(index), text, doneOn: index < 2 ? "2026-12-29" : null, doneBy: index < 2 ? "Aytən Quliyeva" : null }))
    const text = handoverText(exit, items)
    expect(text.items.map((one) => one.doneOn)).toEqual(["29.12.2026", "29.12.2026", "", "", ""]); expect(text.signs[0]).toBe("Təhvil verdi: Elçin Babayev")
    const bytes = drawHandover(text); keep("handover.pdf", bytes)
    expect((await PDFDocument.load(bytes)).getPageCount()).toBe(1)
    const long = drawHandover(handoverText(exit, Array.from({ length: 30 }, (_, index) => ({ id: String(index), text: `Anbardakı əşya və onun bütün ehtiyat hissələri, nömrə ${index}`, doneOn: null, doneBy: null }))))
    expect((await PDFDocument.load(long)).getPageCount()).toBe(2)
  })
})
