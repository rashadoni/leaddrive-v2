import { describe, expect, it } from "vitest"
import { promiseStatus } from "@/lib/mtm/promise-status"
import { exportCutSummary, REPORT_EXPORT_LIMIT } from "@/lib/mtm/report-config"

const NOW = new Date("2026-11-30T12:00:00Z")
const made = new Date("2026-11-10T09:00:00Z")
const due = new Date("2026-11-15T09:00:00Z")
const later = (byContact: Record<string, string>, byCustomer: Record<string, string> = {}) => ({
  byContact: new Map(Object.entries(byContact).map(([key, at]) => [key, new Date(at)])),
  byCustomer: new Map(Object.entries(byCustomer).map(([key, at]) => [key, new Date(at)])),
})

describe("a promise is kept by a later visit to the same client", () => {
  it("reads the doctor's own visits, not the clinic's", () => {
    const toDoctor = { customerId: "clinic", contactId: "aysel", checkInAt: made, nextActionDueAt: due }
    expect(promiseStatus(toDoctor, later({ aysel: "2026-11-12T09:00:00Z" }), NOW)).toBe("DONE")
    expect(promiseStatus(toDoctor, later({ rauf: "2026-11-12T09:00:00Z" }, { clinic: "2026-11-12T09:00:00Z" }), NOW)).toBe("OVERDUE")
    expect(promiseStatus(toDoctor, later({ aysel: "2026-11-09T09:00:00Z" }), NOW)).toBe("OVERDUE")
    expect(promiseStatus({ ...toDoctor, nextActionDueAt: new Date("2026-12-05T09:00:00Z") }, later({}), NOW)).toBe("OPEN")
  })

  it("reads the institution's own visits when there was no doctor", () => {
    const toPharmacy = { customerId: "pharmacy", contactId: null, checkInAt: made, nextActionDueAt: due }
    expect(promiseStatus(toPharmacy, later({}, { pharmacy: "2026-11-11T09:00:00Z" }), NOW)).toBe("DONE")
  })
})

describe("a cut Excel file says so", () => {
  it("adds one summary line only when rows were left out", () => {
    expect(exportCutSummary(10, 10)).toEqual([])
    expect(exportCutSummary(REPORT_EXPORT_LIMIT, REPORT_EXPORT_LIMIT + 7)).toEqual([{ labelKey: "exportCut", value: `${REPORT_EXPORT_LIMIT} / ${REPORT_EXPORT_LIMIT + 7}`, kind: "text" }])
  })
})
