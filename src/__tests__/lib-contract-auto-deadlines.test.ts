import { describe, expect, it } from "vitest"
import { AUTO_DEADLINE_HORIZON_DAYS, contractOwnDeadline, invoiceDeadline } from "@/lib/clm/contract-auto-deadlines"

/**
 * The dates a contract has by itself — «из договора» on «Сроки и обязательства» (owner 2026-12-05, mock «Договоры:
 * четыре экрана»). Which date a contract puts on the list, and when it puts none.
 */
const NOW = new Date("2026-12-05T09:00:00Z")
const day = (value: Date | null | undefined) => (value ? value.toISOString().slice(0, 10) : null)
const contract = (over: Record<string, unknown> = {}) => ({
  status: "active",
  endDate: new Date("2026-12-20"),
  terminationDate: null,
  autoRenew: false,
  autoRenewMonths: null,
  autoRenewNoticeDays: null,
  autoRenewCount: 0,
  autoRenewedAt: null,
  autoRenewStoppedAt: null,
  autoRenewKeptFor: null,
  ...over,
})
const renewing = (over: Record<string, unknown> = {}) =>
  contract({ endDate: new Date("2027-01-07"), autoRenew: true, autoRenewMonths: 12, autoRenewNoticeDays: 30, ...over })

describe("a contract's own deadline", () => {
  it("a contract in force that does not renew by itself has its end — also once the day has passed", () => {
    expect(contractOwnDeadline(contract(), NOW)).toMatchObject({ kind: "end" })
    expect(day(contractOwnDeadline(contract(), NOW)!.date)).toBe("2026-12-20")
    expect(contractOwnDeadline(contract({ status: "renewing" }), NOW)).toMatchObject({ kind: "end" })
    // nobody closed it yet: the row stays, overdue, until somebody renews or the job expires it
    expect(day(contractOwnDeadline(contract({ endDate: new Date("2026-12-01") }), NOW)!.date)).toBe("2026-12-01")
  })

  it("an end further than the horizon is not today's business", () => {
    const inDays = (days: number) => new Date(Date.UTC(2026, 11, 5 + days))
    expect(contractOwnDeadline(contract({ endDate: inDays(AUTO_DEADLINE_HORIZON_DAYS) }), NOW)).not.toBeNull()
    expect(contractOwnDeadline(contract({ endDate: inDays(AUTO_DEADLINE_HORIZON_DAYS + 1) }), NOW)).toBeNull()
  })

  it("a contract that is not in force, has no end or is already being terminated has none", () => {
    for (const status of ["draft", "pending_approval", "approved", "rejected", "cancelled", "expired", "terminated", "renewed"]) {
      expect(contractOwnDeadline(contract({ status }), NOW), status).toBeNull()
    }
    expect(contractOwnDeadline(contract({ endDate: null }), NOW)).toBeNull()
    expect(contractOwnDeadline(contract({ terminationDate: new Date("2026-12-10") }), NOW)).toBeNull()
  })

  it("a contract that renews by itself has the last day to object, with the term it would renew for", () => {
    const own = contractOwnDeadline(renewing(), NOW)
    expect(own).toMatchObject({ kind: "notice", months: 12 })
    expect(day(own!.date)).toBe("2026-12-08")
    if (own?.kind !== "notice") throw new Error("expected the notice day")
    expect(day(own.end)).toBe("2027-01-07")
    expect(day(own.nextEnd)).toBe("2028-01-07")
    // on the last day itself it is still a decision to make
    expect(contractOwnDeadline(renewing(), new Date("2026-12-08T20:00:00Z"))).toMatchObject({ kind: "notice" })
  })

  it("once the day to object has passed there is nothing to decide, and no end either: it renews", () => {
    expect(contractOwnDeadline(renewing(), new Date("2026-12-09T09:00:00Z"))).toBeNull()
  })

  it("«Пусть продлевается» for this term removes the day; the next term asks again", () => {
    expect(contractOwnDeadline(renewing({ autoRenewKeptFor: new Date("2027-01-07") }), NOW)).toBeNull()
    // the decision was about the term that ended on 07.01.2027; this one ends a year later
    const next = renewing({ endDate: new Date("2028-01-07"), autoRenewKeptFor: new Date("2027-01-07"), autoRenewCount: 1 })
    expect(day(contractOwnDeadline(next, new Date("2027-12-01T09:00:00Z"))!.date)).toBe("2027-12-08")
  })

  it("«Не продлевать» turns it into a contract with an end", () => {
    const stopped = renewing({ autoRenew: false, autoRenewStoppedAt: new Date("2026-12-05") })
    expect(contractOwnDeadline(stopped, NOW)).toMatchObject({ kind: "end" })
    expect(day(contractOwnDeadline(stopped, NOW)!.date)).toBe("2027-01-07")
  })

  it("the day to object is listed only inside the horizon", () => {
    // ends in a year: its day to object is eleven months away
    expect(contractOwnDeadline(renewing({ endDate: new Date("2027-12-05") }), NOW)).toBeNull()
  })
})

describe("the day an invoice is due", () => {
  const invoice = (over: Record<string, unknown> = {}) => ({ status: "sent", balanceDue: 1180, dueDate: new Date("2026-11-28"), ...over })

  it("is listed while the client owes on it — overdue too, and partly paid", () => {
    expect(day(invoiceDeadline(invoice(), NOW))).toBe("2026-11-28")
    expect(day(invoiceDeadline(invoice({ status: "overdue" }), NOW))).toBe("2026-11-28")
    expect(day(invoiceDeadline(invoice({ status: "partially_paid", balanceDue: "180.00" }), NOW))).toBe("2026-11-28")
  })

  it("is not listed for a draft, a paid, a cancelled or a refunded invoice, or one with nothing left to pay", () => {
    for (const status of ["draft", "paid", "cancelled", "refunded"]) expect(invoiceDeadline(invoice({ status }), NOW), status).toBeNull()
    expect(invoiceDeadline(invoice({ balanceDue: 0 }), NOW)).toBeNull()
    expect(invoiceDeadline(invoice({ balanceDue: null }), NOW)).toBeNull()
  })

  it("needs a due day, inside the horizon", () => {
    expect(invoiceDeadline(invoice({ dueDate: null }), NOW)).toBeNull()
    expect(invoiceDeadline(invoice({ dueDate: new Date("2027-06-01") }), NOW)).toBeNull()
    expect(day(invoiceDeadline(invoice({ dueDate: "2026-12-30" }), NOW))).toBe("2026-12-30")
  })
})
