/**
 * The rules of «Vakansiyalar» (src/lib/mtm/hiring.ts), read by the screen and the server alike: what a vacancy and a candidate
 * must say, which step may follow which, who waits today, and when a closed vacancy forgets its people.
 */
import { describe, expect, it, vi } from "vitest"
import { candidateStep, candidateTodo, eraseOn, meetingSlots, readCandidate, readVacancy, vacancyPicture, waitingToday, type CandidateState, type CandidateStep, type HiringStage } from "@/lib/mtm/hiring"
import { resumeType } from "@/lib/mtm/hiring-files"
import { HIRING_PAGE_OPEN, readVacancyToken, vacancyToken } from "@/lib/mtm/hiring-link"

const NOW = new Date("2026-12-28T10:00:00Z"), clock = { now: NOW, tomorrow: new Date("2026-12-29T06:00:00Z"), later: new Date("2026-12-30T06:00:00Z") }
const at = (over: Partial<CandidateState> = {}): CandidateState => ({ stage: "new", meetAt: null, nextAt: null, agreedAt: null, rejectedAt: null, ...over })
const go = (state: Partial<CandidateState>, step: CandidateStep) => candidateStep(at(state), step, clock)

describe("a vacancy as it is written", () => {
  const base = { title: "  Satış   meneceri ", headcount: 2, pay: { from: "1 000", to: "" }, wants: ["ready:russian", " Şənbə  iş günüdür ", "ready:russian"], about: " Bir\r\n\r\n\r\n\r\niki ", place: "" }
  it("keeps clean words, one of each condition, and a pay of one side", () => {
    expect(readVacancy(base)).toEqual({ ok: true, fields: { title: "Satış meneceri", positionId: null, headcount: 2, pay: { fromCents: 100_000, toCents: null }, wants: ["ready:russian", "Şənbə iş günüdür"], about: "Bir\n\niki", place: null, leadUserId: null } })
  })
  it.each([[{ pay: { from: "0", to: "" } }, null], [{ pay: { from: "", to: "" } }, null], [{ pay: null }, null]])("takes a zero or an empty sum for «by agreement»", (over, pay) => {
    expect(readVacancy({ ...base, ...over })).toMatchObject({ ok: true, fields: { pay } })
  })
  it.each([[{ headcount: "2" }, "headcount:range"], [{ headcount: 1000 }, "headcount:range"], [{ pay: { from: "1,200", to: "" } }, "pay:number"], [{ wants: Array.from({ length: 13 }, (_, n) => `şərt ${n}`) }, "wants:many"], [{ about: "a".repeat(2001) }, "about:long"]])("refuses %j", (over, problem) => {
    expect(readVacancy({ ...base, ...over })).toEqual({ ok: false, problem })
  })
  it("draws the position by its word and a clock for the rest", () => {
    expect(["Satış meneceri", "Sürücü-ekspeditor", "Baş mühasib", "Kassir", "ANBARDAR", "Müəllim"].map(vacancyPicture)).toEqual(["sale", "drive", "books", "till", "store", "work"])
  })
})

describe("a candidate as they are written in", () => {
  it("reads a number however it is spaced and keeps a recommendation only where there was one", () => {
    expect(readCandidate({ name: "Rəna Demo", phone: "+994 (50) 000-01-01", source: "wa", referredBy: "someone", email: " Rena@Example.test " })).toEqual({ ok: true, fields: { name: "Rəna Demo", phone: "+994500000101", email: "rena@example.test", source: "wa", referredBy: null, note: "" } })
  })
  it.each([[{ name: "12" }, "name:required"], [{ phone: "+994" }, "phone:required"], [{ phone: "+9945000001" }, "phone:number"], [{ email: "a@b" }, "email:format"], [{ source: "tv" }, "source:required"]])("refuses %j", (over, problem) => {
    expect(readCandidate({ name: "Rəna Demo", phone: "+994500000101", source: "hand", ...over })).toEqual({ ok: false, problem })
  })
})

describe("a step on the board", () => {
  it("allows from each stage what can be done there, and nothing after a decision", () => {
    const steps: CandidateStep[] = [{ action: "missed" }, { action: "meet", at: new Date("2026-12-29T07:00:00Z") }, { action: "offer" }, { action: "thinking" }, { action: "agreed" }, { action: "reject", reason: "pay" }, { action: "restore" }]
    const may = (state: Partial<CandidateState>) => steps.filter((step) => go(state, step).ok).map((step) => step.action)
    expect(may({ stage: "new" })).toEqual(["missed", "meet", "offer", "reject"])
    expect(may({ stage: "call" })).toEqual(["missed", "meet", "offer", "reject"])
    expect(may({ stage: "meet", meetAt: NOW })).toEqual(["meet", "offer", "reject"])
    expect(may({ stage: "offer" })).toEqual(["thinking", "agreed", "reject"])
    expect(may({ stage: "offer", agreedAt: NOW })).toEqual(["thinking", "reject"])
    expect(may({ stage: "hired" })).toEqual([])
    expect(may({ stage: "meet", meetAt: NOW, rejectedAt: NOW })).toEqual(["restore"])
  })
  it("asks for the hour before a card is dropped on «meeting», and never lets one be dropped on «hired»", () => {
    expect(go({}, { action: "move", stage: "meet" })).toEqual({ ok: false, why: "at:required" })
    expect(go({ meetAt: NOW }, { action: "move", stage: "meet" })).toMatchObject({ ok: true, patch: { stage: "meet" }, event: "moved", about: "meet" })
    expect(go({ stage: "offer" }, { action: "move", stage: "hired" })).toEqual({ ok: false, why: "stage" })
    expect(go({}, { action: "move", stage: "new" })).toEqual({ ok: false, why: "stage" })
  })
  it("comes back to somebody tomorrow after a call and in two days after an offer", () => {
    expect(go({}, { action: "missed" })).toMatchObject({ patch: { stage: "call", nextAt: clock.tomorrow, nextToldAt: null } })
    expect(go({ stage: "meet", meetAt: NOW }, { action: "offer" })).toMatchObject({ patch: { stage: "offer", nextAt: clock.later } })
    expect(go({ stage: "offer", nextAt: NOW }, { action: "agreed" })).toMatchObject({ patch: { agreedAt: NOW, nextAt: null } })
  })
})

describe("who waits today", () => {
  const one = (name: string, stage: HiringStage, over: Partial<CandidateState> = {}, createdAt = NOW) => ({ name, ...at({ stage, ...over }), createdAt })
  it("puts those who agreed first, then today's meetings, calls and answers, the longest waiting in front", () => {
    const list = [one("B", "new"), one("A", "new", {}, new Date("2026-12-20T10:00:00Z")), one("later", "call", { nextAt: new Date("2026-12-30T06:00:00Z") }), one("today", "call", { nextAt: new Date("2026-12-28T12:00:00Z") }), one("met", "meet", { meetAt: new Date("2026-12-27T07:00:00Z") }), one("soon", "meet", { meetAt: new Date("2026-12-28T15:00:00Z") }), one("friday", "meet", { meetAt: new Date("2027-01-01T07:00:00Z") }), one("offer", "offer", { nextAt: NOW }), one("yes", "offer", { agreedAt: NOW }), one("no", "new", { rejectedAt: NOW }), one("in", "hired")]
    expect(waitingToday(list, { now: NOW, endOfToday: new Date("2026-12-28T19:59:00Z") }).map((row) => [row.kind, row.count, row.first.name])).toEqual([["agreed", 1, "yes"], ["meeting", 2, "met"], ["call", 3, "A"], ["answer", 1, "offer"]])
  })
  it("says a meeting that has passed is to be written down", () => {
    expect([candidateTodo(at({ stage: "meet", meetAt: new Date("2026-12-28T09:59:00Z") }), NOW), candidateTodo(at({ stage: "meet", meetAt: new Date("2026-12-28T10:01:00Z") }), NOW)]).toEqual(["met", "meeting"])
  })
})

it("offers working days for a meeting", () => {
  // Monday; Friday; Saturday.
  expect(meetingSlots("2026-12-28")).toEqual(["2026-12-29T11:00", "2026-12-29T16:00", "2026-12-30T15:00", "2027-01-04T10:00"])
  expect(meetingSlots("2027-01-08")).toEqual(["2027-01-11T11:00", "2027-01-11T16:00", "2027-01-12T15:00", "2027-01-18T10:00"])
  expect(meetingSlots("2027-01-09")).toEqual(["2027-01-11T11:00", "2027-01-11T16:00", "2027-01-12T15:00", "2027-01-18T10:00"])
})

it("forgets the candidates of a closed vacancy six months later, on the last day of a shorter month", () => {
  expect([["2026-08-31", "2027-02-28"], ["2026-12-28", "2027-06-28"], ["2027-08-31", "2028-02-29"]].map(([closed]) => eraseOn(new Date(`${closed}T09:00:00Z`)).toISOString())).toEqual(["2027-02-28T09:00:00.000Z", "2027-06-28T09:00:00.000Z", "2028-02-29T09:00:00.000Z"])
})

it("takes a resume for what its bytes say", () => {
  const zip = (inside: string) => Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.from(inside)])
  expect([Buffer.from("%PDF-1.7 resume"), Buffer.from([0xff, 0xd8, 0xff, ...Array(12).fill(0)]), zip("word/document.xml ..."), zip("xl/workbook.xml ....."), Buffer.from("<html>not a resume</html>"), Buffer.from("%PDF")].map((bytes) => resumeType(bytes)?.ext ?? null)).toEqual(["pdf", "jpg", "docx", null, null, null])
})

it("signs a vacancy's link and keeps the page shut until a lawyer has answered about the consent", () => {
  const env = { NEXTAUTH_SECRET: "a-synthetic-secret-for-this-test" }, token = vacancyToken("org-1", "vac-1", env)!
  expect(readVacancyToken(token, env)).toEqual({ organizationId: "org-1", vacancyId: "vac-1" })
  for (const other of [token.replace("vac-1", "vac-2"), `${token}.x`, token.slice(0, -1), null, 7]) expect(readVacancyToken(other, env)).toBeNull()
  expect(readVacancyToken(token, { NEXTAUTH_SECRET: "another-synthetic-secret-here" })).toBeNull(); expect(vacancyToken("org-1", "vac-1", {})).toBeNull()
  // Opened by the owner's word after the lawyer's answer (2026-12-28), together with this line.
  expect(HIRING_PAGE_OPEN).toBe(false)
})

vi.mock("server-only", () => ({}))
