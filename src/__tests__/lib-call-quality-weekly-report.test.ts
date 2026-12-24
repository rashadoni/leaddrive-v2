/**
 * The weekly report on calls, without a database: when the letter leaves, whose week it is, what a manager may
 * change, and that the letter says what was counted — and names no customer.
 */
import { describe, expect, it } from "vitest"
import { PERSON_MIN_CALLS, type PersonRow } from "@/lib/call-quality/people"
import {
  mergeWeeklyReportInput, nextReportDay, readWeeklyReportSettings, reportIsDue, reportRecipients, reportWeek, type WeeklyReport,
} from "@/lib/call-quality/weekly-report"
import { reportWords, weekText, weeklyReportLetter } from "@/lib/call-quality/weekly-report-letter"

const BAKU = "Asia/Baku"
const at = (moment: string) => new Date(moment)
const ON = { enabled: true, enabledAt: "2026-12-16T10:00:00.000Z", people: [] }

describe("when the letter leaves", () => {
  it("counts the organization's own week, Monday to Sunday", () => {
    // 22.12.2026 is a Tuesday; Baku is four hours ahead.
    expect(reportWeek(at("2026-12-22T08:00:00Z"), BAKU, 1)).toEqual({
      first: "2026-12-14", last: "2026-12-20", from: at("2026-12-13T20:00:00Z"), to: at("2026-12-20T20:00:00Z"),
    })
    // Sunday 21:00 UTC is already Monday in Baku: another week.
    expect(reportWeek(at("2026-12-20T21:00:00Z"), BAKU, 1).first).toBe("2026-12-14")
    expect(reportWeek(at("2026-12-20T19:00:00Z"), BAKU, 1).first).toBe("2026-12-07")
    expect(reportWeek(at("2026-12-22T08:00:00Z"), BAKU, 0).first).toBe("2026-12-21")
  })

  it("leaves on Monday morning by the organization's clock, and never on another day", () => {
    const due = (moment: string, settings = ON) => reportIsDue(settings, at(moment), BAKU)
    expect(due("2026-12-21T04:59:00Z")).toBe(false)
    expect(due("2026-12-21T05:05:00Z")).toBe(true)
    expect(due("2026-12-21T08:55:00Z")).toBe(true)
    expect(due("2026-12-21T09:05:00Z")).toBe(false)
    expect(due("2026-12-22T05:05:00Z")).toBe(false)
    expect(due("2026-12-21T05:05:00Z", { ...ON, enabled: false })).toBe(false)
    // Switched on at ten that Monday: the screen promised the next one.
    expect(due("2026-12-21T06:05:00Z", { ...ON, enabledAt: "2026-12-21T06:00:00.000Z" })).toBe(false)
    expect(nextReportDay(at("2026-12-21T04:00:00Z"), BAKU)).toBe("2026-12-21")
    expect(nextReportDay(at("2026-12-21T06:00:00Z"), BAKU)).toBe("2026-12-28")
    expect(nextReportDay(at("2026-12-22T06:00:00Z"), BAKU)).toBe("2026-12-28")
  })
})

describe("the setting", () => {
  const now = at("2026-12-22T10:00:00Z")
  it("is off until somebody switches it on, and remembers when", () => {
    const off = readWeeklyReportSettings({ callQuality: { checklist: {} } })
    expect(off).toEqual({ enabled: false, enabledAt: null, people: [] })
    const on = mergeWeeklyReportInput(off, { enabled: true }, now)!
    expect(on).toEqual({ enabled: true, enabledAt: now.toISOString(), people: [] })
    // Choosing people later does not move the moment it was switched on.
    expect(mergeWeeklyReportInput(on, { people: ["a", "a", "b"] }, at("2026-12-23T10:00:00Z"))).toEqual({ ...on, people: ["a", "b"] })
  })
  it("refuses what it does not know", () => {
    const off = readWeeklyReportSettings(null)
    for (const body of [null, [], { enabled: "yes" }, { people: "a" }, { people: [""] }, { day: 3 }, { people: Array.from({ length: 21 }, (_, index) => `u${index}`) }]) {
      expect(mergeWeeklyReportInput(off, body, now)).toBeNull()
    }
  })
  it("goes to the chosen, and to everybody who may when none of the chosen is left", () => {
    const people = [{ id: "a" }, { id: "b" }]
    expect(reportRecipients({ ...ON, people: ["b", "gone"] }, people)).toEqual([{ id: "b" }])
    expect(reportRecipients(ON, people)).toEqual(people)
    expect(reportRecipients({ ...ON, people: ["gone"] }, people)).toEqual(people)
  })
})

const row = (key: string, over: Partial<PersonRow> = {}): PersonRow => ({
  key, calls: 40, checkedCalls: 38, yes: 90, no: 10, share: 90, enough: true, difficultShare: 10, leftUpsetShare: 5, saved: 2, abusive: 0,
  interruptionsPerCall: null, disputes: { open: 0, accepted: 0, declined: 0 }, ...over,
})
const REPORT: WeeklyReport = {
  week: reportWeek(at("2026-12-22T08:00:00Z"), BAKU, 1), zone: BAKU,
  tiles: { readable: 90, analysed: 86, attention: 7, urgent: 1, leftUpset: 4, saved: 3, complaintIntent: 2, operatorConduct: 5 },
  before: { readable: 60, analysed: 60, attention: 0, urgent: 0, leftUpset: 9, saved: 1, complaintIntent: 0, operatorConduct: 6 },
  moods: { pleased: 50, neutral: 30, upset: 6 },
  calls: [{ id: "c/1", at: at("2026-12-18T10:05:00Z"), operator: "Aysel <b>", ai: false, kind: "complaint_intent", urgent: true }],
  operators: [row("ai", { name: null } as never), { ...row("u1", { enough: false, share: null, calls: 3 }), name: "Aysel <b>" }].map((one) => ({ name: null, ...one })),
  team: row("team", { calls: 43 }),
  strengths: [{ questionId: "ready:greeting", readyKey: "greeting", text: "", yes: 40, no: 1, share: 98, teamShare: 98 }],
  workOn: [{ questionId: "q_1", readyKey: null, text: "Çatdırılma & tarix", yes: 5, no: 9, share: 36, teamShare: 36 }],
}

describe("the letter", () => {
  it.each(["az", "ru", "en"] as const)("says what was counted, in %s, and leaves no word untranslated", async (locale) => {
    const letter = weeklyReportLetter(REPORT, await reportWords(locale))
    expect(letter.subject).toContain("14.12 – 20.12.2026")
    for (const text of [letter.html, letter.text]) {
      expect(text).toContain("86")
      expect(text).not.toMatch(/slice2|callQuality|undefined|NaN|\{\w+\}/)
      // The time of the call by the organization's clock, and the way to it.
      expect(text).toContain("18.12 14:05")
      expect(text).toContain("/voip/insights/c%2F1")
      expect(text).toContain("98%")
      expect(text).toContain("36%")
    }
    // A name is text, not markup.
    expect(letter.html).toContain("Aysel &lt;b&gt;")
    expect(letter.html).not.toContain("Aysel <b>")
    expect(letter.html).toContain("Çatdırılma &amp; tarix")
  })

  it("does not show a mark for a few calls, nor a comparison with a week that had none", async () => {
    const t = await reportWords("az")
    const full = weeklyReportLetter(REPORT, t)
    expect(full.text).toContain("Müştəri narazı ayrıldı: 4 (əvvəlki həftə: 9)")
    expect(full.text).toContain("Aysel <b>: Zəng 3, Keyfiyyət siyahısı zəng azdır")
    expect(full.html).toContain(t("people.fewCallsHint", { need: PERSON_MIN_CALLS }))
    expect(full.text).toContain("və daha 6 zəng")
    const first = weeklyReportLetter({ ...REPORT, before: null }, t)
    expect(first.text).not.toContain("əvvəlki həftə")
  })

  it("says plainly that a week's calls were not analysed, instead of a letter of zeros", async () => {
    const none = { readable: 40, analysed: 0, attention: 0, urgent: 0, leftUpset: 0, saved: 0, complaintIntent: 0, operatorConduct: 0 }
    const letter = weeklyReportLetter({ ...REPORT, tiles: none, moods: { pleased: 0, neutral: 0, upset: 0 }, calls: [], operators: [], strengths: [], workOn: [] }, await reportWords("az"))
    expect(letter.text).toContain("40 zəng olub, amma heç biri təhlil edilməyib")
    expect(letter.text).not.toContain("Müştəri narazı ayrıldı: 0")
  })

  it("writes the week in digits", () => {
    expect(weekText({ first: "2026-12-28", last: "2027-01-03" })).toBe("28.12 – 03.01.2027")
  })
})
