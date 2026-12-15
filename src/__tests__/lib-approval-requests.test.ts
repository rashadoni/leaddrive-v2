import { describe, expect, it } from "vitest"
import { periodLabel, requestHeading, workingDaysLabel, amountLabel } from "@/lib/requests/text"
import { inputProblems, NEW_TYPE, READY_TYPES, readSteps, stepsFor, typeProblems, workingDays, type RequestType } from "@/lib/requests/types"
import { fileKind } from "@/lib/requests/files"

const expense = READY_TYPES.expense
const withSteps = (steps: RequestType["steps"], fields = expense.fields) => ({ ...expense, steps, fields })

describe("what a kind of request asks", () => {
  it("leave needs its days and no heading; an end before the start is said", () => {
    expect(inputProblems(READY_TYPES.leave.fields, {}, 0)).toEqual([{ field: "period", code: "required" }])
    expect(inputProblems(READY_TYPES.leave.fields, { periodStart: "2026-12-25", periodEnd: "2026-12-22" }, 0)).toEqual([{ field: "period", code: "bad_period" }])
    expect(inputProblems(READY_TYPES.leave.fields, { periodStart: "2026-02-30", periodEnd: "2026-03-01" }, 0)).toEqual([{ field: "period", code: "bad_date" }])
  })
  it("hours are for one day, the end after the start", () => {
    const day = { periodStart: "2026-12-22", periodEnd: "2026-12-22" }
    expect(inputProblems(READY_TYPES.leave.fields, { ...day, startTime: "14:00", endTime: "16:30" }, 0)).toEqual([])
    expect(inputProblems(READY_TYPES.leave.fields, { ...day, startTime: "16:00", endTime: "14:00" }, 0)).toEqual([{ field: "period", code: "bad_time" }])
    expect(inputProblems(READY_TYPES.leave.fields, { ...day, periodEnd: "2026-12-23", startTime: "14:00", endTime: "16:00" }, 0)).toEqual([{ field: "period", code: "bad_time" }])
  })
  it("an expense names its purpose and a sum that is a number", () => {
    expect(inputProblems(expense.fields, {}, 0).map((p) => p.field)).toEqual(["title", "amount"])
    expect(inputProblems(expense.fields, { title: "Nahar", amount: Number.NaN }, 0)).toEqual([{ field: "amount", code: "bad_amount" }])
    expect(inputProblems(expense.fields, { title: "Nahar", amount: -5 }, 0)).toEqual([{ field: "amount", code: "bad_amount" }])
    expect(inputProblems({ ...expense.fields, file: "required" }, { title: "Nahar", amount: 5 }, 0)).toEqual([{ field: "file", code: "required" }])
    expect(inputProblems({ ...expense.fields, file: "required" }, { title: "Nahar", amount: 5 }, 1)).toEqual([])
  })
  it("a purchase says what and how many", () => {
    expect(inputProblems(READY_TYPES.purchase.fields, { title: "Ofis" }, 0)).toEqual([{ field: "items", code: "required" }])
    expect(inputProblems(READY_TYPES.purchase.fields, { title: "Ofis", items: [{ name: "Kreslo", quantity: 0 }] }, 0)).toEqual([{ field: "items", code: "bad_items" }])
  })
})

describe("who decides a kind", () => {
  it("a step above a sum joins only when the sum passes it", () => {
    const steps = [{ who: "manager" as const }, { who: "user" as const, userIds: ["a"], above: 500 }]
    expect(stepsFor(steps, 500)).toHaveLength(1)
    expect(stepsFor(steps, 500.01)).toHaveLength(2)
    expect(stepsFor(steps, null)).toHaveLength(1)
  })
  it("a kind nobody would decide, or that waits for a sum it never asks, is not taken", () => {
    expect(typeProblems(withSteps([{ who: "manager", above: 500 }]))).toEqual([{ code: "NO_STEP_ALWAYS" }])
    expect(typeProblems(withSteps([{ who: "manager" }, { who: "manager", above: 500 }], READY_TYPES.leave.fields))).toEqual([{ code: "ABOVE_WITHOUT_AMOUNT", step: 1 }])
    expect(typeProblems({ ...NEW_TYPE, key: "own-1", name: " " })).toEqual([{ code: "NAME_REQUIRED" }])
    for (const ready of Object.values(READY_TYPES)) expect(typeProblems(ready)).toEqual([])
  })
  it("reads only steps it knows", () => {
    expect(readSteps([{ who: "user", userIds: [] }])).toBeNull()
    expect(readSteps([{ who: "role", role: "reviewer" }])).toBeNull()
    expect(readSteps([{ who: "everyone" }])).toBeNull()
    expect(readSteps([{ who: "manager", above: "12" }])).toEqual([{ who: "manager", above: 12 }])
  })
})

describe("a request in words", () => {
  const now = new Date("2026-12-13T10:00:00Z")
  const base = { typeKey: "leave", typeName: null, title: null, periodStart: null, periodEnd: null, startTime: null, endTime: null }
  it("days, hours, two months, another year", () => {
    expect(requestHeading("az", { ...base, periodStart: "2026-12-22", periodEnd: "2026-12-26" }, now)).toBe("Məzuniyyət və icazə: 22–26 dekabr")
    expect(periodLabel("ru", "2026-12-28", "2027-01-05", 2026)).toBe("28 декабря — 5 января 2027")
    expect(periodLabel("en", "2026-12-22", "2026-12-22", 2026, { start: "14:00", end: "16:00" })).toBe("22 December, 14:00–16:00")
  })
  it("an own kind keeps its name", () => {
    expect(requestHeading("ru", { ...base, typeKey: "own-1", typeName: "Ezamiyyət", title: "Gəncə" }, now)).toBe("Ezamiyyət: Gəncə")
  })
  it("working days leave out the weekend, and Russian counts them properly", () => {
    expect(workingDays("2026-12-21", "2026-12-27")).toBe(5)
    expect(workingDaysLabel("ru", "2026-12-21", "2026-12-21")).toBe("1 рабочий день")
    expect(workingDaysLabel("ru", "2026-12-21", "2026-12-22")).toBe("2 рабочих дня")
    expect(workingDaysLabel("ru", "2026-12-21", "2026-12-25")).toBe("5 рабочих дней")
    expect(amountLabel("az", 12640, "AZN").replace(/\s/g, " ")).toBe("12 640,00 ₼")
  })
})

describe("the file of a request", () => {
  it("is known by its bytes, not its name", () => {
    expect(fileKind(Buffer.from("%PDF-1.7"))?.ext).toBe("pdf")
    expect(fileKind(Buffer.from([0xff, 0xd8, 0xff, 0xe0]))?.ext).toBe("jpg")
    expect(fileKind(Buffer.from("<html><script>"))).toBeNull()
  })
})
