/**
 * «Elanlar və ad günləri» — the rules the HR page, the server and the kabinet share (src/lib/mtm/announcements.ts):
 * what an announcement may be, which ones are shown today, and when a birthday falls — the 29th of February too.
 */
import { describe, expect, it } from "vitest"
import { announcementInput, announcementOrder, announcementProblem, announcementShownOn, birthdayOf, nextBirthday, upcomingBirthdays } from "@/lib/mtm/announcements"

describe("an announcement", () => {
  const parse = (raw: unknown) => announcementInput.parse(raw)
  it("is tidied as the form sent it: spaces in the title, blank lines in the text", () => {
    expect(parse({ title: "  Yeni   il  tətili ", body: "Bir\r\n\r\n\r\n\r\nİki  " })).toMatchObject({ title: "Yeni il tətili", body: "Bir\n\nİki", pinned: false, departmentId: null, showUntil: null, notify: false })
  })
  it("names the field it cannot keep", () => {
    expect(announcementProblem(parse({ title: "" }), "2026-12-21")).toEqual({ field: "title", problem: "EMPTY" })
    expect(announcementProblem(parse({ title: "x".repeat(121) }), "2026-12-21")).toEqual({ field: "title", problem: "TOO_LONG" })
    expect(announcementProblem(parse({ title: "Elan", body: "x".repeat(2001) }), "2026-12-21")).toEqual({ field: "body", problem: "TOO_LONG" })
    expect(announcementProblem(parse({ title: "Elan", showUntil: "2026-12-20" }), "2026-12-21")).toEqual({ field: "showUntil", problem: "PAST" })
    expect(announcementProblem(parse({ title: "Elan", showUntil: "2026-02-30" }), "2026-01-01")).toEqual({ field: "showUntil", problem: "INVALID" })
    expect(announcementProblem(parse({ title: "Elan", showUntil: "2026-12-21" }), "2026-12-21")).toBeNull()
  })
  it("refuses what the form never sends", () => {
    expect(announcementInput.safeParse({ title: "Elan", audience: "all" }).success).toBe(false)
  })
  it("is shown up to its last day, and pinned ones come first, then the newest", () => {
    expect(announcementShownOn({ showUntil: null }, "2026-12-21")).toBe(true)
    expect(announcementShownOn({ showUntil: "2026-12-21" }, "2026-12-21")).toBe(true)
    expect(announcementShownOn({ showUntil: "2026-12-20" }, "2026-12-21")).toBe(false)
    const rows = [
      { id: "a", pinned: false, publishedAt: "2026-12-20T10:00:00Z" },
      { id: "b", pinned: true, publishedAt: "2026-12-01T10:00:00Z" },
      { id: "c", pinned: false, publishedAt: "2026-12-21T10:00:00Z" },
    ]
    expect(announcementOrder(rows).map((row) => row.id)).toEqual(["b", "c", "a"])
  })
})

describe("a birthday", () => {
  it("keeps the day and the month of a real date only", () => {
    expect(birthdayOf("1994-06-14")).toBe("06-14")
    expect(birthdayOf("1992-02-29")).toBe("02-29")
    expect(birthdayOf("1993-02-29")).toBeNull()
    expect(birthdayOf("14.06.1994")).toBeNull()
    expect(birthdayOf(null)).toBeNull()
  })
  it("falls this year or next, and the 29th of February on the 28th in a year without it", () => {
    expect(nextBirthday("12-24", "2026-12-21")).toEqual({ date: "2026-12-24", inDays: 3 })
    expect(nextBirthday("12-21", "2026-12-21")).toEqual({ date: "2026-12-21", inDays: 0 })
    expect(nextBirthday("01-02", "2026-12-21")).toEqual({ date: "2027-01-02", inDays: 12 })
    expect(nextBirthday("02-29", "2027-02-20")).toEqual({ date: "2027-02-28", inDays: 8 })
    expect(nextBirthday("02-29", "2028-02-20")).toEqual({ date: "2028-02-29", inDays: 9 })
    expect(nextBirthday("02-29", "2027-03-01")).toEqual({ date: "2028-02-29", inDays: 365 })
  })
  it("lists the next two weeks, the nearest first, the person's own marked", () => {
    const people = [
      { agentId: "p1", name: "Vüsal Əliyev", position: null, department: "Satış", birthday: "12-24" },
      { agentId: "p2", name: "Günel Rzayeva", position: "Mühasib", department: null, birthday: "12-21" },
      { agentId: "p3", name: "Leyla Həsənova", position: null, department: null, birthday: "01-10" },
      { agentId: "p4", name: "Orxan Qasımov", position: null, department: null, birthday: "01-03" },
    ]
    expect(upcomingBirthdays(people, "2026-12-21", "p1")).toEqual([
      { agentId: "p2", name: "Günel Rzayeva", position: "Mühasib", department: null, date: "2026-12-21", inDays: 0, me: false },
      { agentId: "p1", name: "Vüsal Əliyev", position: null, department: "Satış", date: "2026-12-24", inDays: 3, me: true },
      { agentId: "p4", name: "Orxan Qasımov", position: null, department: null, date: "2027-01-03", inDays: 13, me: false },
    ])
    expect(upcomingBirthdays(people, "2026-12-21", null, 31).map((one) => one.agentId)).toEqual(["p2", "p1", "p4", "p3"])
  })
})
