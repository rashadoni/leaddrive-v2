/**
 * «Сроки и обязательства» (owner 2026-12-02, mock «Договор после подписи», «Давай»): the rules of a
 * contract deadline — src/lib/clm/contract-deadlines.ts.
 */
import { describe, expect, it } from "vitest"
import {
  addDays,
  alreadyAdded,
  daysLeft,
  deadlineColumns,
  deadlineGroup,
  deadlineInputProblem,
  deadlineState,
  doneChange,
  draftFromObligation,
  dueForReminder,
  eventChange,
  monthlyDay,
  nextMonthly,
  sortDeadlines,
  type DeadlineRow,
} from "@/lib/clm/contract-deadlines"

const NOW = new Date("2026-12-02T09:30:00Z") // a Wednesday
const row = (over: Partial<DeadlineRow> = {}): DeadlineRow => ({
  status: "pending",
  dueAt: null,
  repeat: null,
  eventText: null,
  eventAt: null,
  afterEventDays: null,
  afterEventWorkingDays: false,
  remindDaysBefore: null,
  ...over,
})

describe("a deadline's day", () => {
  it("working days skip the weekend; calendar days do not", () => {
    // Wednesday + 10 working days = Wednesday two weeks later
    expect(addDays(NOW, 10, true).toISOString().slice(0, 10)).toBe("2026-12-16")
    expect(addDays(NOW, 10, false).toISOString().slice(0, 10)).toBe("2026-12-12")
    // Friday + 1 working day = Monday
    expect(addDays(new Date("2026-12-04T15:00:00Z"), 1, true).toISOString().slice(0, 10)).toBe("2026-12-07")
    expect(addDays(NOW, 0, true).toISOString().slice(0, 10)).toBe("2026-12-02")
  })

  it("next month keeps the day, or takes the month's last", () => {
    expect(nextMonthly(new Date("2026-12-05T00:00:00Z")).toISOString().slice(0, 10)).toBe("2027-01-05")
    expect(nextMonthly(new Date("2027-01-31T00:00:00Z")).toISOString().slice(0, 10)).toBe("2027-02-28")
    expect(nextMonthly(new Date("2028-01-31T00:00:00Z")).toISOString().slice(0, 10)).toBe("2028-02-29")
  })
})

describe("where a deadline stands today", () => {
  it("overdue, soon inside its own reminder window, later, waiting for its event, done", () => {
    expect(deadlineState(row({ dueAt: "2026-12-01T00:00:00Z" }), NOW)).toBe("overdue")
    expect(deadlineState(row({ dueAt: "2026-12-02T00:00:00Z" }), NOW)).toBe("soon") // today is not overdue
    expect(deadlineState(row({ dueAt: "2026-12-09T00:00:00Z" }), NOW)).toBe("soon") // default 7 days
    expect(deadlineState(row({ dueAt: "2026-12-10T00:00:00Z" }), NOW)).toBe("later")
    expect(deadlineState(row({ dueAt: "2026-12-10T00:00:00Z", remindDaysBefore: 30 }), NOW)).toBe("soon")
    expect(deadlineState(row({ dueAt: "2026-12-03T00:00:00Z", remindDaysBefore: 0 }), NOW)).toBe("later")
    expect(deadlineState(row({ eventText: "İnteqrasiya bitdi" }), NOW)).toBe("waiting")
    expect(deadlineState(row({ status: "completed", dueAt: "2026-11-01T00:00:00Z" }), NOW)).toBe("done")
    expect(daysLeft(row({ dueAt: "2026-11-28T00:00:00Z" }), NOW)).toBe(-4)
    expect(daysLeft(row({ eventText: "x" }), NOW)).toBeNull()
  })

  it("the job reminds an open deadline inside its window or past it — never one waiting for its event or closed", () => {
    expect(dueForReminder(row({ dueAt: "2026-12-05T00:00:00Z" }), NOW)).toBe(true)
    expect(dueForReminder(row({ dueAt: "2026-11-05T00:00:00Z" }), NOW)).toBe(true)
    expect(dueForReminder(row({ dueAt: "2027-01-05T00:00:00Z" }), NOW)).toBe(false)
    expect(dueForReminder(row({ eventText: "x" }), NOW)).toBe(false)
    expect(dueForReminder(row({ dueAt: "2026-12-05T00:00:00Z", status: "completed" }), NOW)).toBe(false)
  })
})

describe("«Готово» and «Наступило»", () => {
  it("a monthly deadline moves to its next day past today and stays open — once, however late", () => {
    expect(doneChange(row({ dueAt: "2026-12-05T00:00:00Z", repeat: "monthly" }), NOW)).toEqual({ kind: "next", dueAt: new Date("2027-01-05T00:00:00Z"), monthlyDay: 5 })
    // forgotten since September: the next day after today, not October
    expect(doneChange(row({ dueAt: "2026-09-05T00:00:00Z", repeat: "monthly" }), NOW)).toEqual({ kind: "next", dueAt: new Date("2026-12-05T00:00:00Z"), monthlyDay: 5 })
    expect(doneChange(row({ dueAt: "2026-12-05T00:00:00Z" }), NOW)).toEqual({ kind: "close", completedAt: NOW })
  })

  it("a deadline set on the 31st comes back to the 31st after a shorter month, instead of staying on the 28th", () => {
    // «Готово» pressed month after month, each time carrying on the day the one before kept.
    const press = (dueAt: string, at: string, kept?: unknown) => {
      const change = doneChange(row({ dueAt, repeat: "monthly" }), new Date(at), kept)
      if (change.kind !== "next") throw new Error("a monthly deadline stays open")
      return [change.dueAt.toISOString().slice(0, 10), change.monthlyDay] as const
    }
    const february = press("2027-01-31T00:00:00Z", "2027-01-31T09:00:00Z")
    expect(february).toEqual(["2027-02-28", 31])
    const march = press("2027-02-28T00:00:00Z", "2027-02-28T09:00:00Z", february[1])
    expect(march).toEqual(["2027-03-31", 31])
    expect(press("2027-03-31T00:00:00Z", "2027-03-31T09:00:00Z", march[1])).toEqual(["2027-04-30", 31])
    // forgotten from January to the middle of March: one step, and still the 31st
    expect(press("2027-01-31T00:00:00Z", "2027-03-15T09:00:00Z")).toEqual(["2027-03-31", 31])

    // a person moved the date to the 10th by hand: that is the day now, whatever was kept
    expect(press("2027-03-10T00:00:00Z", "2027-03-10T09:00:00Z", 31)).toEqual(["2027-04-10", 10])
    // a deadline really set on the 28th stays on the 28th, and a kept value that is not a day is not believed
    expect(press("2027-02-28T00:00:00Z", "2027-02-28T09:00:00Z")).toEqual(["2027-03-28", 28])
    expect(press("2027-02-28T00:00:00Z", "2027-02-28T09:00:00Z", "31")).toEqual(["2027-03-28", 28])
    expect(monthlyDay(new Date("2027-02-28T00:00:00Z"), 30)).toBe(30)
    expect(monthlyDay(new Date("2027-04-30T00:00:00Z"), 31)).toBe(31)
    expect(monthlyDay(new Date("2027-04-29T00:00:00Z"), 31)).toBe(29)
  })

  it("the event happened today: the day is today plus its days", () => {
    expect(eventChange(row({ eventText: "Pretenziya gəldi", afterEventDays: 10, afterEventWorkingDays: true }), NOW)).toEqual({
      eventAt: NOW,
      dueAt: new Date("2026-12-16T00:00:00Z"),
    })
    expect(eventChange(row({ eventText: "İnteqrasiya bitdi" }), NOW).dueAt.toISOString().slice(0, 10)).toBe("2026-12-02")
  })
})

describe("the deadlines page and the card", () => {
  it("groups: overdue, the next seven days, the rest of the month, later, waiting", () => {
    expect(deadlineGroup(row({ dueAt: "2026-11-30T00:00:00Z" }), NOW)).toBe("overdue")
    expect(deadlineGroup(row({ dueAt: "2026-12-09T00:00:00Z" }), NOW)).toBe("week")
    expect(deadlineGroup(row({ dueAt: "2026-12-20T00:00:00Z" }), NOW)).toBe("month")
    expect(deadlineGroup(row({ dueAt: "2027-02-01T00:00:00Z" }), NOW)).toBe("later")
    expect(deadlineGroup(row({ eventText: "x" }), NOW)).toBe("waiting")
    expect(deadlineGroup(row({ status: "cancelled", dueAt: "2026-12-09T00:00:00Z" }), NOW)).toBeNull()
  })

  it("open by day, then waiting, then the closed — the latest closed first", () => {
    const rows = [
      { ...row({ status: "completed", dueAt: "2026-10-01T00:00:00Z" }), id: "done-old", completedAt: "2026-10-01T00:00:00Z" },
      { ...row({ eventText: "x" }), id: "waiting", completedAt: null },
      { ...row({ dueAt: "2026-12-20T00:00:00Z" }), id: "later", completedAt: null },
      { ...row({ status: "completed", dueAt: "2026-11-01T00:00:00Z" }), id: "done-new", completedAt: "2026-11-02T00:00:00Z" },
      { ...row({ dueAt: "2026-12-05T00:00:00Z" }), id: "soon", completedAt: null },
    ]
    expect(sortDeadlines(rows).map((r) => r.id)).toEqual(["soon", "later", "waiting", "done-new", "done-old"])
  })
})

describe("the form", () => {
  it("names what is missing: what to do, a day, an event", () => {
    const base = { label: "Akt", when: "date" as const, dueAt: "2026-12-05", eventText: null, remindDaysBefore: 7, afterEventDays: null }
    expect(deadlineInputProblem(base)).toBeNull()
    expect(deadlineInputProblem({ ...base, label: "  " })).toBe("label")
    expect(deadlineInputProblem({ ...base, dueAt: null })).toBe("date")
    expect(deadlineInputProblem({ ...base, when: "monthly", dueAt: null })).toBe("date")
    expect(deadlineInputProblem({ ...base, when: "event", dueAt: null })).toBe("event")
    expect(deadlineInputProblem({ ...base, remindDaysBefore: 120 })).toBe("remind")
  })

  it("writes the columns of each kind — an event has no day, a monthly one has its first", () => {
    const input = { label: " Hesab ", party: "ours" as const, dueAt: "2026-12-05", eventText: "İnteqrasiya", afterEventDays: 3, afterEventWorkingDays: true, remindDaysBefore: 2, clauseRef: " 3.1 " }
    expect(deadlineColumns({ ...input, when: "monthly" })).toMatchObject({ label: "Hesab", repeat: "monthly", dueAt: new Date("2026-12-05"), eventText: null, afterEventDays: null, clauseRef: "3.1" })
    expect(deadlineColumns({ ...input, when: "event" })).toMatchObject({ repeat: null, dueAt: null, eventText: "İnteqrasiya", afterEventDays: 3, afterEventWorkingDays: true })
  })
})

describe("what the AI found in the text", () => {
  it("fills the form: what to do, the clause, «N working days» after the event; whose and the day stay the person's", () => {
    expect(draftFromObligation({ label: "Pretenziyaya cavab vermək", party: "Təchizatçı", dueDateText: "10 (on) iş günü ərzində", condition: "keyfiyyət barədə bildiriş daxil olduqda (5.2.6)" })).toEqual({
      label: "Pretenziyaya cavab vermək",
      when: "event",
      eventText: "keyfiyyət barədə bildiriş daxil olduqda (5.2.6)",
      afterEventDays: 10,
      afterEventWorkingDays: true,
      clauseRef: "5.2.6",
    })
    expect(draftFromObligation({ label: "Send the report", party: "Supplier", dueDateText: "within 30 days", condition: "" })).toMatchObject({
      when: "event",
      afterEventDays: 30,
      afterEventWorkingDays: false,
      eventText: "within 30 days",
    })
    expect(draftFromObligation({ label: "Pay the advance", party: "Customer", dueDateText: "", condition: "" })).toMatchObject({ when: "date", afterEventDays: null })
  })

  it("an obligation already among the deadlines is not offered again", () => {
    expect(alreadyAdded({ label: "Akt  imzalamaq", party: "", dueDateText: "", condition: "" }, ["akt imzalamaq"])).toBe(true)
    expect(alreadyAdded({ label: "Akt imzalamaq", party: "", dueDateText: "", condition: "" }, ["Hesab"])).toBe(false)
  })
})
