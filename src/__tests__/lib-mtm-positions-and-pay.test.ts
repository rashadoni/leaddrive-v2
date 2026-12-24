/**
 * Personnel → positions, salaries and changes: the rules on their own (src/lib/mtm/positions.ts, employment-changes.ts;
 * owner 2026-12-23, step 1 of docs/module-plans/hr-pay-and-orders.md). Routes, documents and the database are
 * mtm-positions-postgres.test.ts's.
 */
import { describe, expect, it } from "vitest"
import { changeAgreementText, changeOrderText, changeState, monthLater, nextChangeNumber, noticeTooShort, payOn, readChangeInput, type ChangeDetails, type TermsRow } from "@/lib/mtm/employment-changes"
import { instructionPoints, payField, payText, positionOf, readInstructionBody, readPay, readPositionFields, unlistedPositions } from "@/lib/mtm/positions"

const azn = (sum: number) => ({ cents: Math.round(sum * 100), currency: "AZN" }), nbsp = / | /g
const TODAY = "2026-12-23"

describe("a sum as people write it", () => {
  it("reads spaces, a comma and a dot, keeps whole kopecks, and refuses what is not a sum", () => {
    for (const [typed, cents] of [["1200", 120_000], ["1 200,50", 120_050], ["1200.5", 120_050], ["1.200,50", 120_050], ["1,200.50", 120_050], ["0", 0], ["", null], [null, null], [900, 90_000]] as const) expect(readPay(typed), String(typed)).toEqual({ ok: true, cents })
    for (const typed of ["min", "12,345", "1,200", "1.200", "-5", "1200 AZN?"]) expect(readPay(typed), typed).toEqual({ ok: false, problem: "number" })
    expect(readPay("99999999")).toEqual({ ok: false, problem: "range" })
    expect(payText(1_234_550).replace(nbsp, " ")).toBe("12 345,50"); expect(payText(1_234_550, "en")).toBe("12,345.50"); expect(payField(120_050)).toBe("1200,50"); expect(payField(90_000)).toBe("900"); expect(payField(null)).toBe("")
  })
})

describe("a card and its place", () => {
  const places = [{ id: "sales", name: "Menecer", departmentId: "s", teamId: null }, { id: "shop", name: "Menecer", departmentId: "s", teamId: "t" }, { id: "any", name: "Kuryer", departmentId: null, teamId: null }]
  it("finds the position by its word in the card's own section, then department, then one for the whole company", () => {
    expect(positionOf({ position: " menecer ", departmentId: "s", teamId: "t" }, places)?.id).toBe("shop")
    expect(positionOf({ position: "Menecer", departmentId: "s", teamId: "other" }, places)?.id).toBe("sales")
    expect(positionOf({ position: "KURYER", departmentId: "s", teamId: null }, places)?.id).toBe("any")
    expect(positionOf({ position: "Menecer", departmentId: "other", teamId: null }, places)).toBeNull(); expect(positionOf({ position: null, departmentId: "s", teamId: null }, places)).toBeNull()
  })
  it("gathers what the cards name and the list does not have, the most held first", () => {
    const cards = [{ position: "Anbardar", departmentId: "a", teamId: null }, { position: "Mühasib", departmentId: null, teamId: null }, { position: "anbardar", departmentId: "a", teamId: null }, { position: "Kuryer", departmentId: "x", teamId: null }, { position: "  ", departmentId: null, teamId: null }]
    expect(unlistedPositions(cards, places)).toEqual([{ name: "Anbardar", departmentId: "a", teamId: null, people: 2 }, { name: "Mühasib", departmentId: null, teamId: null, people: 1 }])
  })
  it("reads a position's fields and names the wrong one", () => {
    expect(readPositionFields({ name: " Satış  meneceri ", headcount: "3", pay: "900" })).toMatchObject({ ok: true, fields: { name: "Satış meneceri", headcount: 3, payCents: 90_000 }, paySent: true })
    // HR who may not see salaries sends none, and the kept one is not wiped.
    expect(readPositionFields({ name: "Kuryer", headcount: 1 })).toMatchObject({ ok: true, paySent: false })
    expect(readPositionFields({ name: " ", headcount: 1 })).toEqual({ ok: false, problem: "name:required" }); expect(readPositionFields({ name: "Kuryer", headcount: "1,5" })).toEqual({ ok: false, problem: "headcount:range" }); expect(readPositionFields({ name: "Kuryer", headcount: 1, pay: "çox" })).toEqual({ ok: false, problem: "pay:number" })
  })
  it("takes a job description's points without the marks people type before them", () => {
    expect(instructionPoints("- Bir\n 2) İki\n\n• Üç")).toEqual(["Bir", "İki", "Üç"]); expect(readInstructionBody({ duties: " " })).toEqual({ ok: false, problem: "duties:required" })
  })
})

describe("what may be written as a change", () => {
  const base = { effectiveFrom: TODAY, initiative: "agreed", number: "12-D", issuedOn: TODAY, reason: "" }, now = { pay: azn(900) }
  const read = (over: Record<string, unknown>) => { const answer = readChangeInput({ ...base, ...over }, TODAY, now); return answer.ok ? answer.input : answer.problem }
  it("names the field a transfer, a raise and standing in for somebody each lack", () => {
    expect(read({ kind: "transfer", pay: "1000" })).toBe("positionId:required"); expect(read({ kind: "transfer", positionId: "p", pay: "" })).toBe("pay:required"); expect(read({ kind: "salary", pay: "900" })).toBe("pay:same"); expect(read({ kind: "salary", pay: "0" })).toBe("pay:required")
    expect(read({ kind: "acting", allowance: "0", actingFor: "" })).toBe("actingFor:required"); expect(read({ kind: "acting", allowance: "", actingFor: "agent:orxan" })).toBe("allowance:required"); expect(read({ kind: "acting", allowance: "0", actingFor: "agent:orxan" })).toBe("effectiveTo:required")
    expect(read({ kind: "acting", allowance: "0", actingFor: "agent:orxan", effectiveTo: "2026-12-20" })).toBe("effectiveTo:order"); expect(read({ kind: "acting", allowance: "0", actingFor: "agent:orxan", effectiveTo: "2028-01-01" })).toBe("effectiveTo:range")
    expect(read({ kind: "salary", pay: "950", effectiveFrom: "2028-01-01" })).toBe("effectiveFrom:range"); expect(read({ kind: "salary", pay: "950", initiative: "" })).toBe("initiative:required"); expect(read({ kind: "salary", pay: "950", initiative: "company" })).toBe("reason:required"); expect(read({ kind: "salary", pay: "950", number: " " })).toBe("number:required")
    // Another position at the same salary is a change all the same.
    expect(read({ kind: "transfer", positionId: "p", pay: "900" })).toMatchObject({ kind: "transfer", positionId: "p", payCents: 90_000 }); expect(read({ kind: "bonus" })).toBe("kind:required")
  })
  it("counts the month the company gives before terms it changes by itself, over a short month too", () => {
    expect(monthLater("2027-01-31")).toBe("2027-02-28"); expect(monthLater("2026-12-23")).toBe("2027-01-23")
    expect(noticeTooShort("company", "2027-01-22", TODAY)).toBe(true); expect(noticeTooShort("company", "2027-01-23", TODAY)).toBe(false); expect(noticeTooShort("agreed", TODAY, TODAY)).toBe(false)
  })
  it("numbers orders on, and knows where a change stands", () => {
    expect([nextChangeNumber(null), nextChangeNumber("12-D"), nextChangeNumber("007/K"), nextChangeNumber("D")]).toEqual(["1-D", "13-D", expect.stringMatching(/8/), "1-D"])
    const change = { kind: "salary" as const, effectiveFrom: TODAY, effectiveTo: null, signed: false, cancelled: false }
    expect(changeState(change, TODAY)).toBe("unsigned"); expect(changeState(change, "2026-12-24")).toBe("late"); expect(changeState({ ...change, signed: true }, "2026-12-22")).toBe("scheduled"); expect(changeState({ ...change, signed: true }, TODAY)).toBe("active")
    expect(changeState({ ...change, kind: "acting", signed: true, effectiveTo: "2026-12-31" }, "2027-01-01")).toBe("ended"); expect(changeState({ ...change, cancelled: true }, TODAY)).toBe("cancelled")
  })
})

describe("the salary on a day, and the papers", () => {
  const terms = (position: string, pay: number | null) => ({ position, department: "Satış", team: null, departmentId: "s", teamId: null, pay: pay === null ? null : azn(pay) })
  const row = (id: string, over: Partial<TermsRow>): TermsRow => ({ id, kind: "salary", effectiveFrom: TODAY, effectiveTo: null, signed: true, cancelled: false, createdAt: `2026-12-01T00:00:0${id.length % 10}Z`, details: { after: terms("Menecer", 900), allowance: null, actingFor: null }, ...over })
  it("is the last signed one whose day has come; an unsigned and a cancelled one change nothing", () => {
    const rows = [row("start", { kind: "start", signed: false, effectiveFrom: "2026-01-01" }), row("raise", { effectiveFrom: "2026-07-01", details: { after: terms("Menecer", 1050), allowance: null, actingFor: null } }), row("not signed", { effectiveFrom: "2026-08-01", signed: false, details: { after: terms("Menecer", 5000), allowance: null, actingFor: null } }), row("cancelled", { effectiveFrom: "2026-09-01", cancelled: true, details: { after: terms("Menecer", 7000), allowance: null, actingFor: null } }),
      row("stands in", { kind: "acting", effectiveFrom: "2026-10-01", effectiveTo: "2026-10-31", details: { after: terms("Menecer", 1050), allowance: azn(200), actingFor: { name: "Orxan", position: "Rəhbər" } } })]
    expect(payOn(rows, "2025-12-31").pay).toBeNull(); expect(payOn(rows, "2026-06-30")).toMatchObject({ pay: azn(900), since: "2026-01-01", additions: [] })
    expect(payOn(rows, "2026-10-15")).toMatchObject({ pay: azn(1050), since: "2026-07-01", additions: [{ pay: azn(200), until: "2026-10-31" }] }); expect(payOn(rows, "2026-11-01").additions).toEqual([])
  })
  it("writes the order and the agreement in the same words and sums, with an empty line for a contract nobody wrote", () => {
    const details: ChangeDetails = { employee: "Günel Həsənova", company: { company: "Nümunə MMC", director: "Elçin Quliyev", directorTitle: null }, contract: { number: null, signedOn: null }, before: terms("Satış meneceri", 900), after: terms("Satış rəhbəri", 1400), allowance: null, actingFor: null, positionId: "boss" } as unknown as ChangeDetails
    const change = { kind: "transfer" as const, effectiveFrom: TODAY, effectiveTo: null, initiative: "agreed" as const, number: "12-D", issuedOn: TODAY, details }
    const order = JSON.stringify(changeOrderText(change)).replace(nbsp, " "), agreement = JSON.stringify(changeAgreementText(change)).replace(nbsp, " ")
    for (const words of ["Satış rəhbəri", "1 400,00 AZN", "23.12.2026", "Direktor Elçin Quliyev", "Günel Həsənova"]) { expect(order).toContain(words); expect(agreement).toContain(words) }
    expect(order).toContain("______"); expect(order).not.toMatch(/undefined|null,null|NaN/); expect(agreement).toContain("vergi və icbari ödənişlər tutulmadan əvvəl")
  })
})
