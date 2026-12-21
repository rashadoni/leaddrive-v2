/**
 * What «Как идёт программа» counts (owner 2026-12-06, mockup «Панель лояльности» — «Давай»): a visit is a day the
 * staff credited the card, a return is a visit after an earlier day, sales are what the till recorded per currency,
 * a reward is counted on the day it was handed over, and a card at the daily credit limit deserves a look.
 */
import { describe, expect, it } from "vitest"
import { buildProgramSummary, bucketsFor, readSummaryPeriod, type AccountSummaryRow, type SummaryInput, type VisitRow } from "@/lib/loyalty/program-summary"

const NOW = new Date("2026-12-06T15:00:00Z")
const daysAgo = (days: number, hour = 10) => new Date(Date.UTC(2026, 11, 6 - days, hour, 0, 0))

function account(id: string, over: Partial<AccountSummaryRow> = {}): AccountSummaryRow {
  return { id, contactId: `ct-${id}`, name: `Üzv ${id}`, tier: null, points: 0, createdAt: daysAgo(200), selfJoinedAt: null, firstVisitAt: null, lastVisitAt: null, ...over }
}
const visit = (accountId: string, at: Date, amount: number | null = null, currency: string | null = amount === null ? null : "AZN", createdBy = "u-leyla"): VisitRow => ({ accountId, at, amount, currency, createdBy })

function input(over: Partial<SummaryInput>): SummaryInput {
  return { now: NOW, days: 30, timeZone: "Asia/Baku", primaryCurrency: "AZN", accounts: [], visits: [], rewardsGiven: [], cheapestReward: null, waitingClaims: 0, ...over }
}

describe("«Как идёт программа»", () => {
  it("reads the period, and buckets a week by days and longer periods by weeks", () => {
    expect(readSummaryPeriod("7")).toBe(7)
    expect(readSummaryPeriod("90")).toBe(90)
    expect(readSummaryPeriod("365")).toBe(30)
    expect(readSummaryPeriod(null)).toBe(30)
    expect(bucketsFor(7)).toEqual({ size: 1, count: 7 })
    expect(bucketsFor(30)).toEqual({ size: 7, count: 5 })
    expect(bucketsFor(90)).toEqual({ size: 7, count: 13 })
  })

  it("counts a day as one visit, a later day as a return, and compares with the previous period", () => {
    const summary = buildProgramSummary(input({
      accounts: [
        // First ever visit three days ago, two purchases that day: one visit, first time.
        account("a", { firstVisitAt: daysAgo(3), lastVisitAt: daysAgo(3, 12) }),
        // Came before the period and again in it: a return.
        account("b", { firstVisitAt: daysAgo(45), lastVisitAt: daysAgo(2) }),
        // First visit in the period, back a week later: came once, came again.
        account("c", { firstVisitAt: daysAgo(20), lastVisitAt: daysAgo(13) }),
        // Only in the previous period.
        account("d", { firstVisitAt: daysAgo(40), lastVisitAt: daysAgo(40) }),
      ],
      visits: [
        visit("a", daysAgo(3), 12),
        visit("a", daysAgo(3, 12), 8),
        visit("b", daysAgo(45), 5),
        visit("b", daysAgo(2), 20),
        visit("c", daysAgo(20)),
        visit("c", daysAgo(13), 7.5, "USD"),
        visit("d", daysAgo(40), 30),
      ],
    }))
    expect(summary.came).toEqual({ now: 3, returning: 2, before: 2 })
    // Currencies are never added together; the average is per purchase.
    expect(summary.sales.now).toEqual([
      { currency: "AZN", amount: 40, purchases: 3 },
      { currency: "USD", amount: 7.5, purchases: 1 },
    ])
    expect(summary.sales.before).toEqual([{ currency: "AZN", amount: 35, purchases: 2 }])
    // The chart: five weekly buckets; «c» came first in one week and returned in another.
    expect(summary.chart).toHaveLength(5)
    expect(summary.chart.reduce((sum, bucket) => sum + bucket.firstTime, 0)).toBe(2)
    expect(summary.chart.reduce((sum, bucket) => sum + bucket.returning, 0)).toBe(2)
    // Best: most visit days first, then money in the company's currency.
    expect(summary.best.map((row) => [row.name, row.visits, row.spent?.amount ?? null])).toEqual([
      ["Üzv c", 2, null],
      ["Üzv a", 1, 20],
      ["Üzv b", 1, 20],
    ])
  })

  it("an earn that is not the staff's is not a visit, and the day follows the company's clock", () => {
    // 21:30 UTC is already the next day in Baku: two credits on two UTC days, one Baku day.
    const late = new Date("2026-12-04T21:30:00Z")
    const early = new Date("2026-12-05T03:00:00Z")
    const summary = buildProgramSummary(input({
      days: 7,
      accounts: [account("a", { firstVisitAt: late, lastVisitAt: early })],
      visits: [visit("a", late, 10), visit("a", early, 10)],
    }))
    expect(summary.best[0].visits).toBe(1)
    expect(summary.came.returning).toBe(0)
  })

  it("members, rewards, what to do now and what deserves a look", () => {
    const summary = buildProgramSummary(input({
      accounts: [
        account("new", { createdAt: daysAgo(2), selfJoinedAt: daysAgo(2), points: 150 }),
        account("old", { points: 40, firstVisitAt: daysAgo(80), lastVisitAt: daysAgo(31) }),
        account("busy", { points: 100, firstVisitAt: daysAgo(100), lastVisitAt: daysAgo(0) }),
      ],
      visits: Array.from({ length: 5 }, (_, index) => visit("busy", new Date(NOW.getTime() - (index + 1) * 3_600_000), 3, "AZN", index < 3 ? "u-kamran" : "u-leyla")),
      rewardsGiven: [
        { at: daysAgo(1), pointsSpent: 100, confirmation: "code" },
        { at: daysAgo(4), pointsSpent: 100, confirmation: "admin" },
        { at: daysAgo(35), pointsSpent: 100, confirmation: "code" },
      ],
      cheapestReward: { name: "Pulsuz kofe", cost: 100 },
      waitingClaims: 2,
    }))
    expect(summary.members).toEqual({ total: 3, joined: 1, joinedThemselves: 1 })
    expect(summary.rewards).toEqual({ now: 2, pointsSpent: 200, before: 1, withoutCode: 1 })
    expect(summary.todo).toEqual({ canClaim: { count: 2, reward: { name: "Pulsuz kofe", cost: 100 } }, away: 1, waiting: 2, notInWallet: null })
    expect(summary.busyCards).toEqual([{ contactId: "ct-busy", accountId: "busy", name: "Üzv busy", credits: 5, by: ["u-kamran", "u-leyla"] }])
  })

  it("cards in no phone wallet are counted only while a wallet is connected", () => {
    const accounts = [account("in", { inWallet: true }), account("out"), account("also-out", { inWallet: false })]
    expect(buildProgramSummary(input({ accounts })).todo.notInWallet).toBeNull()
    expect(buildProgramSummary(input({ accounts, walletOffered: true })).todo.notInWallet).toBe(2)
  })

  it("an empty program says nothing it does not know", () => {
    const summary = buildProgramSummary(input({ accounts: [account("a")] }))
    expect(summary.came).toEqual({ now: 0, returning: 0, before: 0 })
    expect(summary.sales).toEqual({ now: [], before: [], since: null })
    expect(summary.todo).toEqual({ canClaim: null, away: 0, waiting: 0, notInWallet: null })
    expect(summary.best).toEqual([])
    expect(summary.busyCards).toEqual([])
    expect(summary.chart.every((bucket) => bucket.firstTime === 0 && bucket.returning === 0)).toBe(true)
  })
})
