import { readFileSync } from "node:fs"
import { createTranslator } from "next-intl"
import { describe, expect, it } from "vitest"
import { buildMtmAttendanceReport } from "@/lib/mtm/attendance-report"
import { attendanceDayKindPresetCodes, defaultAttendanceDayKinds } from "@/lib/mtm/attendance-day-kinds"
import { buildAttendanceTable } from "@/lib/mtm/attendance-table"
import { AttendanceViewConfigSchema, type AttendanceViewConfig } from "@/lib/mtm/attendance-view-contract"
import { ATTENDANCE_REPORTS, ATTENDANCE_REPORT_GROUPS } from "@/lib/mtm/attendance-reports-catalog"
import type { AttendanceApprovedPeriod } from "@/lib/mtm/attendance-request-projection"

// Owner, 2026-10-15: "all the reports HR may need" — the ZKBioTime-style list
// plus the Azerbaijani «Forma N-1t», built on the one report engine.
const ru = JSON.parse(readFileSync("messages/ru.json", "utf8"))
const t = createTranslator({ locale: "ru", messages: ru, namespace: "mtmAttendance" })
const kinds = attendanceDayKindPresetCodes(defaultAttendanceDayKinds(key => ({ ru: ru.mtmAttendance[`dayKindName${key}`], az: "x", en: "x" })), "RU")
const at = (date: string, time: string) => `${date}T${time}:00+04:00`
const day = (agentId: string, date: string, start: string, finish: string) => ({ id: `${agentId}-${date}`, agentId, workDate: date, status: "COMPLETED", startedAt: at(date, start),
  completedAt: at(date, finish), totalPausedSeconds: 0, events: [{ type: "START", occurredAt: at(date, start) }, { type: "FINISH", occurredAt: at(date, finish) }] })
const leave: AttendanceApprovedPeriod = { id: "leave", agentId: "rashad", startDate: "2026-10-07", endDate: "2026-10-08", decidedAt: "2026-10-01T08:00:00Z",
  details: { kind: "ANNUAL_LEAVE", unit: "DAYS", startTime: null, endTime: null, timezone: "Asia/Baku", dayKind: kinds.find(kind => kind.key === "ANNUAL_LEAVE")! } }
// Mon 5 – Fri 9 October 2026. Nigar: four days, late on Tuesday; Rashad: Monday, Tuesday absent, two days of leave, Friday.
const report = buildMtmAttendanceReport({ from: "2026-10-05", to: "2026-10-09", now: "2026-10-12T08:00:00Z", rules: [], calendar: [], dayKinds: kinds, approvedRequests: [leave],
  employees: [{ id: "nigar", name: "Нигяр", position: "Бухгалтер", teamId: "centre", teamName: "Центр" }, { id: "rashad", name: "Рашад", teamId: "north", teamName: "Север" }],
  workdays: [day("nigar", "2026-10-05", "09:00", "18:00"), day("nigar", "2026-10-06", "09:40", "18:00"), day("nigar", "2026-10-07", "09:00", "18:00"), day("nigar", "2026-10-08", "09:00", "18:00"),
    day("rashad", "2026-10-05", "09:00", "18:00"), day("rashad", "2026-10-09", "09:00", "17:00")] })
const config = (mode: AttendanceViewConfig["mode"], columns: string[], filters: Partial<AttendanceViewConfig["filters"]> = {}) =>
  AttendanceViewConfigSchema.parse({ version: 1, mode, columns, showTotals: true, filters: { from: "2026-10-05", to: "2026-10-09", form: "ALL", ...filters } })
// A row by the person's name (or a team's name), wherever the form puts that column.
const rowOf = (table: ReturnType<typeof buildAttendanceTable>, name: string) => {
  const at = ["employee", "team"].map(key => table.columns.findIndex(column => column.key === key)).filter(index => index >= 0)
  const row = table.rows.find(item => at.some(index => item.cells[index] === name))!
  return Object.fromEntries(table.columns.map((column, index) => [column.key, row.cells[index]]))
}

describe("HR reports on the report engine", () => {
  it("sums one row per employee: planned and worked days, absences, leave and attendance rate", () => {
    const table = buildAttendanceTable(report, config("SUMMARY", [...ATTENDANCE_REPORTS.summary.columns]), "ru", t)
    expect(table.title).toBe(ru.mtmAttendance.reportSummaryTitle)
    expect(table.rows.map(row => row.cells[0])).toEqual(["Нигяр", "Рашад"])
    expect(rowOf(table, "Нигяр")).toMatchObject({ plannedDays: 5, workedDays: 4, lateCount: 1, absent: 1, leaveDays: 0, attendanceRate: "80%" })
    // Leave days are not planned work and not an unexcused absence.
    expect(rowOf(table, "Рашад")).toMatchObject({ workedDays: 2, absent: 1, leaveDays: 2 })
  })

  // Owner, 2026-10-17 («начинай»): the threshold lives only on shift plans, so
  // a company on plain rules always read 0:00 here, even three hours over.
  it("counts every hour over the schedule as overtime when the company set no threshold", () => {
    const long = buildMtmAttendanceReport({ from: "2026-10-05", to: "2026-10-05", now: "2026-10-12T08:00:00Z", rules: [], calendar: [], dayKinds: kinds,
      employees: [{ id: "aysel", name: "Айсель", teamId: null, teamName: null }], workdays: [day("aysel", "2026-10-05", "09:00", "20:00")] })
    const table = buildAttendanceTable(long, config("SUMMARY", [...ATTENDANCE_REPORTS.summary.columns], { from: "2026-10-05", to: "2026-10-05" }), "ru", t)
    // 09:00–20:00 less the 13:00–14:00 lunch = 10 h against a schedule of 8 h.
    expect(rowOf(table, "Айсель").overtimeHours).toBe("2:00")
  })

  it("shows the hours balance with its sign", () => {
    const table = buildAttendanceTable(report, config("BALANCE", [...ATTENDANCE_REPORTS.balance.columns]), "ru", t)
    const nigar = rowOf(table, "Нигяр"), rashad = rowOf(table, "Рашад")
    expect(String(nigar.balance)).toMatch(/^−/)   // one day absent
    expect(String(rashad.balance)).toMatch(/^−/)
    expect(nigar.expected).not.toBe("—")
  })

  // Owner, 2026-12-23 («Да, считать»): a trip read as eight hours not worked.
  it("counts a business trip day as worked by the schedule, and shows those hours beside the difference", () => {
    const trip = (agentId: string, startDate: string, endDate: string, details: Partial<AttendanceApprovedPeriod["details"]> = {}): AttendanceApprovedPeriod => ({ ...leave, id: `trip-${agentId}-${startDate}`, agentId, startDate, endDate,
      details: { ...leave.details, kind: "BUSINESS_TRIP", dayKind: kinds.find(kind => kind.key === "BUSINESS_TRIP")!, ...details } })
    const build = (approvedRequests: AttendanceApprovedPeriod[], workdays: ReturnType<typeof day>[], to = "2026-10-07") => buildMtmAttendanceReport({ from: "2026-10-05", to, now: "2026-10-12T08:00:00Z", rules: [], calendar: [], dayKinds: kinds,
      approvedRequests, employees: [{ id: "a", name: "Айсель", teamId: null, teamName: null }, { id: "b", name: "Бахар", teamId: null, teamName: null }], workdays })
    const read = (built: ReturnType<typeof build>, to = "2026-10-07") => buildAttendanceTable(built, config("BALANCE", [...ATTENDANCE_REPORTS.balance.columns], { to }), "ru", t)
    const full = ["2026-10-05", "2026-10-06", "2026-10-07"].map(date => day("b", date, "09:00", "18:00"))
    // Away on Tuesday and Wednesday, at work on Monday: nothing is owed; the timesheet still says eight hours.
    const away = read(build([trip("a", "2026-10-06", "2026-10-07")], [day("a", "2026-10-05", "09:00", "18:00"), ...full]))
    expect(away.columns.map(column => column.key)).toEqual(["employee", "team", "expected", "worked", "trips", "balance"])
    expect(rowOf(away, "Айсель")).toMatchObject({ expected: "24:00", worked: "8:00", trips: "16:00", balance: "0:00" })
    expect(rowOf(away, "Бахар")).toMatchObject({ worked: "24:00", trips: "—", balance: "0:00" })
    // HR wrote the trip in; hours marked on it are not counted twice, and hours over the norm stay over it.
    const record = { kind: "HR_RECORD" } as const
    expect(rowOf(read(build([trip("a", "2026-10-05", "2026-10-07", record)], [day("a", "2026-10-05", "09:00", "12:00"), day("a", "2026-10-06", "09:00", "20:00"), ...full])), "Айсель")).toMatchObject({ balance: "+2:00" })
    // A weekend inside the trip owes nothing and gives nothing; a day missed outside it is still short.
    const weekend = read(build([trip("a", "2026-10-09", "2026-10-11")], [...["2026-10-05", "2026-10-06", "2026-10-07"].map(date => day("a", date, "09:00", "18:00")), ...full], "2026-10-11"), "2026-10-11")
    expect(rowOf(weekend, "Айсель")).toMatchObject({ trips: "8:00", balance: "−8:00" })
    // No trip in the period: the report looks as it always did.
    expect(read(build([], full)).columns.map(column => column.key)).toEqual(["employee", "team", "expected", "worked", "balance"])
  })

  // Owner, 2026-12-23 («Засчитывать удалёнку»): a remote day nobody marked read as eight hours not worked.
  it("counts a remote day without marks as worked by the schedule, and a marked one by its marks", () => {
    const away = (kind: "REMOTE_WORK" | "BUSINESS_TRIP", startDate: string, endDate: string, details: Partial<AttendanceApprovedPeriod["details"]> = {}): AttendanceApprovedPeriod => ({ ...leave, id: `${kind}-${startDate}`, agentId: "a", startDate, endDate,
      details: { ...leave.details, kind, dayKind: kinds.find(item => item.key === kind)!, ...details } })
    const read = (approvedRequests: AttendanceApprovedPeriod[], workdays: ReturnType<typeof day>[]) => buildAttendanceTable(buildMtmAttendanceReport({ from: "2026-10-05", to: "2026-10-07", now: "2026-10-12T08:00:00Z", rules: [], calendar: [], dayKinds: kinds,
      approvedRequests, employees: [{ id: "a", name: "Айсель", teamId: null, teamName: null }], workdays }), config("BALANCE", [...ATTENDANCE_REPORTS.balance.columns], { to: "2026-10-07" }), "ru", t)
    const monday = day("a", "2026-10-05", "09:00", "18:00")
    // Remote on Tuesday and Wednesday, nothing marked: nothing is owed, and the hours worked stay Monday's.
    const unmarked = read([away("REMOTE_WORK", "2026-10-06", "2026-10-07")], [monday])
    expect(unmarked.columns.map(column => column.key)).toEqual(["employee", "team", "expected", "worked", "remote", "balance"])
    expect(unmarked.columns.find(column => column.key === "remote")!.label).toBe(ru.mtmAttendance.reportRemoteHours)
    expect(rowOf(unmarked, "Айсель")).toMatchObject({ expected: "24:00", worked: "8:00", remote: "16:00", balance: "0:00" })
    // HR wrote it in; Tuesday was marked in Time for three hours — that day is what was marked, like a day in the office.
    const marked = read([away("REMOTE_WORK", "2026-10-06", "2026-10-07", { kind: "HR_RECORD" })], [monday, day("a", "2026-10-06", "09:00", "12:00")])
    expect(rowOf(marked, "Айсель")).toMatchObject({ worked: "11:00", remote: "8:00", balance: "−5:00" })
    // A trip and a remote day in one period stand in two columns; two approvals of one day credit it once.
    const both = read([away("BUSINESS_TRIP", "2026-10-06", "2026-10-06"), away("REMOTE_WORK", "2026-10-06", "2026-10-07")], [monday])
    expect(both.columns.map(column => column.key)).toEqual(["employee", "team", "expected", "worked", "trips", "remote", "balance"])
    expect(rowOf(both, "Айсель")).toMatchObject({ trips: "8:00", remote: "8:00", balance: "0:00" })
    // Remote for part of a day is not a remote day: it is still counted by its marks.
    const hours = read([away("REMOTE_WORK", "2026-10-06", "2026-10-06", { unit: "HOURS", startTime: "09:00", endTime: "12:00" })], [monday, day("a", "2026-10-07", "09:00", "18:00")])
    expect(rowOf(hours, "Айсель")).toMatchObject({ balance: "−8:00" })
    expect(hours.columns.some(column => column.key === "remote")).toBe(false)
  })

  it("puts one column per absence kind found in the period", () => {
    const table = buildAttendanceTable(report, config("ABSENCE_KINDS", [...ATTENDANCE_REPORTS.absenceKinds.columns]), "ru", t)
    const leaveColumn = table.columns.find(column => column.key === "kind:ANNUAL_LEAVE")!
    expect(leaveColumn.label).toContain(ru.mtmAttendance.dayKindNameANNUAL_LEAVE)
    expect(rowOf(table, "Рашад")["kind:ANNUAL_LEAVE"]).toBe(2)
    expect(rowOf(table, "Нигяр")["kind:ANNUAL_LEAVE"]).toBe("—")
  })

  it("groups by team", () => {
    const table = buildAttendanceTable(report, config("TEAM", [...ATTENDANCE_REPORTS.teams.columns]), "ru", t)
    expect(table.rows.map(row => row.cells[0])).toEqual(["Север", "Центр"])
    expect(rowOf(table, "Центр")).toMatchObject({ employees: 1, workedDays: 4, lateCount: 1 })
  })

  it("lays out «Forma N-1t»: number, personnel number, name, position, unit, day codes, days and hours worked", () => {
    const table = buildAttendanceTable(report, config("MONTH", [...ATTENDANCE_REPORTS.n1t.columns], { from: "2026-10-01", to: "2026-10-31" }), "ru", t)
    expect(table.title).toBe(ru.mtmAttendance.reportN1tTitle)
    expect(table.columns.slice(0, 5).map(column => column.key)).toEqual(["index", "personnelNumber", "employee", "position", "team"])
    expect(table.columns[1].label).toBe(ru.mtmAttendance.reportPersonnelNumber)
    expect(table.columns[3].label).toBe(ru.mtmAttendance.reportPosition)
    expect(rowOf(table, "Нигяр").position).toBe("Бухгалтер"); expect(rowOf(table, "Рашад").position).toBe("—")
    // No number on the card: a dash, never another person's or an empty cell.
    expect(rowOf(table, "Рашад").personnelNumber).toBe("—")
    expect(table.columns.filter(column => /^\d{4}-\d{2}-\d{2}$/.test(column.key))).toHaveLength(31)
    expect(table.rows.map(row => row.cells[0])).toEqual([1, 2])
    expect(rowOf(table, "Нигяр").workedDays).toBe(4)
  })

  it("dates in Azerbaijani never fall back to the root locale", () => {
    const az = JSON.parse(readFileSync("messages/az.json", "utf8"))
    const table = buildAttendanceTable(report, config("DAY", [...ATTENDANCE_REPORTS.day.columns]), "az", createTranslator({ locale: "az", messages: az, namespace: "mtmAttendance" }))
    expect(JSON.stringify(table)).not.toMatch(/M\d{2}\b/)
  })

  it("every catalogue table report is a valid saved-form config, and every card is in one group", () => {
    for (const [key, definition] of Object.entries(ATTENDANCE_REPORTS)) {
      if (definition.kind !== "table") continue
      const filters = definition.period === "month" ? { from: "2026-10-01", to: "2026-10-31" } : {}
      expect(() => config(definition.mode, [...definition.columns], { ...filters, form: definition.form }), key).not.toThrow()
    }
    expect(ATTENDANCE_REPORT_GROUPS.flatMap(group => group.reports).sort()).toEqual(Object.keys(ATTENDANCE_REPORTS).sort())
  })
})
