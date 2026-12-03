/**
 * «Договоры → Контрагенты» (owner 2026-12-03, mock «Контрагенты в договорах», «Давай»): one line per company or
 * private person the organization has a contract with — src/lib/clm/counterparties.ts.
 */
import { describe, expect, it } from "vitest"
import { counterpartyMatches, counterpartyOf, counterpartySummaries, type CounterpartyContract } from "@/lib/clm/counterparties"

const NOW = new Date("2026-12-03T10:00:00Z")

const contract = (over: Partial<CounterpartyContract> & { id: string }): CounterpartyContract => ({
  contractNumber: over.id.toUpperCase(),
  status: "active",
  valueAmount: 12000,
  currency: "AZN",
  startDate: "2026-01-01T00:00:00.000Z",
  endDate: "2026-12-31T00:00:00.000Z",
  autoRenew: false,
  companyId: null,
  contactId: null,
  ...over,
})

describe("whose contract it is", () => {
  it("the company; a contact on a company's contract is that company's person, not a counterparty", () => {
    expect(counterpartyOf({ companyId: "co-1", contactId: "ct-1" })).toEqual({ kind: "company", id: "co-1" })
    expect(counterpartyOf({ companyId: null, contactId: "ct-1" })).toEqual({ kind: "person", id: "ct-1" })
    expect(counterpartyOf({ companyId: null, contactId: null })).toBeNull()
  })
})

describe("one line per counterparty", () => {
  const contracts = [
    contract({ id: "c1", companyId: "co-1", contactId: "ct-9", valueAmount: 14400, startDate: "2026-02-01T00:00:00.000Z", endDate: "2027-01-31T00:00:00.000Z", autoRenew: true }),
    contract({ id: "c2", companyId: "co-1", currency: "USD", valueAmount: 3600, startDate: "2026-06-10T00:00:00.000Z", endDate: "2027-06-09T00:00:00.000Z" }),
    contract({ id: "c3", companyId: "co-1", status: "expired", endDate: "2025-12-31T00:00:00.000Z" }),
    contract({ id: "c4", contactId: "ct-1", valueAmount: 7800, startDate: "2026-12-02T00:00:00.000Z", endDate: "2027-12-01T00:00:00.000Z" }),
    contract({ id: "c5", companyId: "co-2", status: "draft" }),
    contract({ id: "c6", contactId: "ct-2", status: "expired", endDate: "2026-11-30T00:00:00.000Z" }),
    contract({ id: "c7" }),
  ]
  const milestones = [
    { contractId: "c1", label: "Оплата счёта за октябрь", dueAt: "2026-11-21T00:00:00.000Z", party: "counterparty" },
    { contractId: "c2", label: "Отчёт о поставке", dueAt: "2027-01-10T00:00:00.000Z", party: "ours" },
    { contractId: "c4", label: "Без даты", dueAt: null, party: "ours" },
  ]
  const invoices = [
    { contractId: "c1", status: "overdue", balanceDue: 450, currency: "AZN" },
    { contractId: "c2", status: "draft", balanceDue: 900, currency: "USD" },
    { contractId: "c4", status: "paid", balanceDue: 0, currency: "AZN" },
  ]
  const lines = counterpartySummaries(contracts, milestones, invoices, NOW)
  const line = (id: string) => lines.find((l) => l.id === id)!

  it("companies and private persons, never a contract without either", () => {
    expect(lines.map((l) => `${l.kind}:${l.id}`).sort()).toEqual(["company:co-1", "company:co-2", "person:ct-1", "person:ct-2"])
  })

  it("counts what is in force, what is not yet, and every contract", () => {
    expect(line("co-1")).toMatchObject({ live: 2, total: 3, pending: 0 })
    expect(line("co-2")).toMatchObject({ live: 0, total: 1, pending: 1 })
    expect(line("ct-2")).toMatchObject({ live: 0, total: 1, lastEnded: "2026-11-30T00:00:00.000Z" })
  })

  it("«в месяц» per currency, as the company's «Договоры» tab counts it — AZN and USD never added", () => {
    // 14 400 over 364 days = 13 thirty-day months; 3 600 USD likewise — list-stats.ts arithmetic, rounded to cents
    expect(line("co-1").monthly).toEqual([{ currency: "AZN", amount: 1107.69 }, { currency: "USD", amount: 276.92 }])
    expect(line("co-2").monthly).toEqual([])
  })

  it("debt: unpaid invoices only — a draft or a paid one owes nothing", () => {
    expect(line("co-1").debt).toEqual([{ currency: "AZN", debt: 450 }])
    expect(line("ct-1").debt).toEqual([])
  })

  it("no Finance: debt is not counted at all, not shown as zero", () => {
    expect(counterpartySummaries(contracts, milestones, null, NOW).every((l) => l.debt === null)).toBe(true)
  })

  it("next: the earliest open deadline, an overdue one first", () => {
    expect(line("co-1").next).toEqual({ kind: "deadline", date: "2026-11-21T00:00:00.000Z", label: "Оплата счёта за октябрь", contractNumber: "C1", overdue: true, party: "counterparty" })
  })

  it("no dated deadline: the end of a live contract; one that renews by itself does not end", () => {
    expect(line("ct-1").next).toEqual({ kind: "end", date: "2027-12-01T00:00:00.000Z", contractNumber: "C4" })
    const renewing = counterpartySummaries([contract({ id: "r1", companyId: "co-9", autoRenew: true })], [], null, NOW)
    expect(renewing[0].next).toBeNull()
  })

  it("the list's filters", () => {
    const pick = (filter: Parameters<typeof counterpartyMatches>[1]) => lines.filter((l) => counterpartyMatches(l, filter)).map((l) => l.id).sort()
    expect(pick("companies")).toEqual(["co-1", "co-2"])
    expect(pick("people")).toEqual(["ct-1", "ct-2"])
    expect(pick("debt")).toEqual(["co-1"])
    expect(pick("notLive")).toEqual(["co-2", "ct-2"])
    expect(pick("all")).toHaveLength(4)
  })
})
