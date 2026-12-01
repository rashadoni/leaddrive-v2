import { describe, it, expect, vi, beforeEach } from "vitest"

/**
 * A6 — granular AI limits. Contracts: defaults merge over junk, counters checked
 * BEFORE generation, fail-open on counter errors (the USD budget remains the backstop).
 *
 * Owner, 2026-12-01: «там нужно не дневной а ежемесячный» — both the dollar limit and
 * the cap on replies to one customer are for a month, and a number stored while they
 * were per day keeps meaning what it meant (thirty of those days).
 */
vi.mock("@/lib/prisma", () => ({
  prisma: {
    $queryRaw: vi.fn(),
    organization: { findUnique: vi.fn() },
    channelMessage: { count: vi.fn() },
    webChatMessage: { count: vi.fn() },
    aiUsage: { aggregate: vi.fn() },
  },
}))
const { noteExhausted } = vi.hoisted(() => ({ noteExhausted: vi.fn() }))
vi.mock("@/lib/ai/budget-exhausted-notify", () => ({ noteAiBudgetExhausted: noteExhausted }))

import {
  AI_LIMIT_DAYS,
  aiBudgetMonth,
  checkAiBudget,
  readMonthlyAiLimit,
  readAiLimits,
  getAiLimits,
  checkConversationAiLimits,
  DEFAULT_AI_LIMITS,
} from "@/lib/ai/budget"
import { prisma } from "@/lib/prisma"

/** A moment in the middle of a month, and the month it is in. */
const NOW = new Date("2026-12-12T09:30:00.000Z")
const MONTH_START = "2026-12-01T00:00:00.000Z"
const NEXT_MONTH = "2027-01-01T00:00:00.000Z"

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(prisma.organization.findUnique).mockResolvedValue({ settings: {} } as never)
  vi.mocked(prisma.channelMessage.count).mockResolvedValue(0 as never)
  vi.mocked(prisma.webChatMessage.count).mockResolvedValue(0 as never)
  vi.mocked(prisma.aiUsage.aggregate).mockResolvedValue({
    _sum: { costUsd: 0 },
  } as never)
  vi.mocked(prisma.$queryRaw).mockResolvedValue([] as never)
})

/** Lets the notice the budget check fires without waiting get called. */
const settled = () => new Promise((resolve) => setTimeout(resolve, 0))

describe("aiBudgetMonth", () => {
  it("is the UTC calendar month, whatever its length and whatever the year", () => {
    expect(aiBudgetMonth(NOW)).toEqual({ start: new Date(MONTH_START), end: new Date(NEXT_MONTH) })
    expect(aiBudgetMonth(new Date("2028-02-29T23:59:59.999Z"))).toEqual({
      start: new Date("2028-02-01T00:00:00.000Z"), end: new Date("2028-03-01T00:00:00.000Z"),
    })
    // The first instant of a month belongs to that month, not to the one before.
    expect(aiBudgetMonth(new Date(NEXT_MONTH)).start.toISOString()).toBe(NEXT_MONTH)
  })
})

describe("checkAiBudget", () => {
  it("sums this calendar month on the platform's key, and nothing outside it", async () => {
    vi.mocked(prisma.organization.findUnique).mockResolvedValue({ settings: { aiMonthlyBudgetUsd: 100 } } as never)
    vi.mocked(prisma.aiUsage.aggregate).mockResolvedValue({ _sum: { costUsd: 40 } } as never)
    expect(await checkAiBudget("o1", NOW)).toEqual({ allowed: true, spent: 40, limit: 100, remaining: 60, resetsAt: NEXT_MONTH })
    const where = vi.mocked(prisma.aiUsage.aggregate).mock.calls[0][0]!.where as { createdAt: { gte: Date; lt: Date }; keySource: string }
    expect(where.createdAt.gte.toISOString()).toBe(MONTH_START)
    expect(where.createdAt.lt.toISOString()).toBe(NEXT_MONTH)
    expect(where.keySource).toBe("platform")
  })

  // What a daily limit could not do: yesterday's spend counts, so a month's limit is a month's.
  it("a limit reached on the 12th stays reached on the 13th, and is fresh on the 1st", async () => {
    vi.mocked(prisma.organization.findUnique).mockResolvedValue({ settings: { aiMonthlyBudgetUsd: 50 } } as never)
    // The journal as the database would sum it for whatever month it is asked about.
    vi.mocked(prisma.aiUsage.aggregate).mockImplementation((async (args: { where: { createdAt: { gte: Date } } }) =>
      ({ _sum: { costUsd: args.where.createdAt.gte.toISOString() === MONTH_START ? 50 : 0 } })) as never)
    expect((await checkAiBudget("o1", NOW)).allowed).toBe(false)
    expect((await checkAiBudget("o1", new Date("2026-12-13T00:00:01.000Z"))).allowed).toBe(false)
    expect((await checkAiBudget("o1", new Date("2026-12-31T23:59:59.000Z"))).allowed).toBe(false)
    expect(await checkAiBudget("o1", new Date("2027-01-01T00:00:00.000Z")))
      .toEqual({ allowed: true, spent: 0, limit: 50, remaining: 50, resetsAt: "2027-02-01T00:00:00.000Z" })
  })

  it("keeps the month's social-monitoring AI spend enforced after a clean-slate reset", async () => {
    vi.mocked(prisma.aiUsage.aggregate).mockResolvedValue({
      _sum: { costUsd: 1.25 },
    } as never)
    vi.mocked(prisma.$queryRaw).mockResolvedValue([{
      resetCreatedAt: NOW,
      resetNewValue: {
        budgetCarryForward: {
          schemaVersion: "social-monitoring-budget-carry-v1",
          capturedAt: NOW.toISOString(),
          utcDayStart: "2026-12-12T00:00:00.000Z",
          utcMonthStart: MONTH_START,
          provider: { dayChargeUsd: 0, monthChargeUsd: 0, runsToday: 0 },
          paidRunAuthorization: { dayReservedUsd: 0, monthReservedUsd: 0, runsToday: 0 },
          media: { dayCostUsd: 0, monthCostUsd: 0 },
          // What the reset wiped from the journal: a little today, more earlier in the month.
          ai: { dayCostUsd: 0.5, monthCostUsd: 2.5 },
        },
      },
    }] as never)

    vi.mocked(prisma.organization.findUnique).mockResolvedValue({ settings: { aiMonthlyBudgetUsd: 5 } } as never)
    expect(await checkAiBudget("o1", NOW)).toEqual({
      allowed: true,
      spent: 3.75,
      limit: 5,
      remaining: 1.25,
      resetsAt: NEXT_MONTH,
    })
  })

  // Owner, 2026-11-11: «зачем ты ставишь лимит?… если клиент захочет, то пусть ставит лимит».
  it("imposes no limit on an organization that set none, however much it spent", async () => {
    vi.mocked(prisma.aiUsage.aggregate).mockResolvedValue({ _sum: { costUsd: 250 } } as never)
    for (const settings of [{}, { aiMonthlyBudgetUsd: null }, { aiMonthlyBudgetUsd: 0 }, { aiMonthlyBudgetUsd: "10" }, { aiDailyBudgetUsd: 0 }]) {
      vi.mocked(prisma.organization.findUnique).mockResolvedValue({ settings } as never)
      expect(await checkAiBudget("o1", NOW)).toEqual({ allowed: true, spent: 250, limit: null, remaining: null, resetsAt: NEXT_MONTH })
    }
    await settled()
    expect(noteExhausted).not.toHaveBeenCalled()
  })

  it("stops at the limit the organization set, and has its administrators told", async () => {
    vi.mocked(prisma.aiUsage.aggregate).mockResolvedValue({ _sum: { costUsd: 12 } } as never)
    vi.mocked(prisma.organization.findUnique).mockResolvedValue({ settings: { aiMonthlyBudgetUsd: 12 } } as never)
    expect(await checkAiBudget("o1", NOW)).toEqual({ allowed: false, spent: 12, limit: 12, remaining: 0, resetsAt: NEXT_MONTH })
    await settled()
    expect(noteExhausted).toHaveBeenCalledWith("o1", { limit: 12, resetsAt: NEXT_MONTH })
  })

  it("says nothing while there is money left", async () => {
    vi.mocked(prisma.aiUsage.aggregate).mockResolvedValue({ _sum: { costUsd: 11.99 } } as never)
    vi.mocked(prisma.organization.findUnique).mockResolvedValue({ settings: { aiMonthlyBudgetUsd: 12 } } as never)
    expect((await checkAiBudget("o1", NOW)).allowed).toBe(true)
    await settled()
    expect(noteExhausted).not.toHaveBeenCalled()
  })

  // LeadDrive Inc. had $64 a day stored on the day of the change.
  it("a limit stored per day is thirty of those days until a monthly one is saved", async () => {
    vi.mocked(prisma.organization.findUnique).mockResolvedValue({ settings: { aiDailyBudgetUsd: 64 } } as never)
    vi.mocked(prisma.aiUsage.aggregate).mockResolvedValue({ _sum: { costUsd: 100 } } as never)
    // $100 by the 12th would have been two days over a daily $64; it is well inside the month.
    expect(await checkAiBudget("o1", NOW)).toEqual({ allowed: true, spent: 100, limit: 1920, remaining: 1820, resetsAt: NEXT_MONTH })
  })
})

describe("readMonthlyAiLimit", () => {
  it("is a positive finite number of dollars a month, or none", () => {
    expect(readMonthlyAiLimit({ aiMonthlyBudgetUsd: 7.5 })).toBe(7.5)
    for (const settings of [null, undefined, {}, { aiMonthlyBudgetUsd: 0 }, { aiMonthlyBudgetUsd: -1 },
      { aiMonthlyBudgetUsd: Infinity }, { aiMonthlyBudgetUsd: "5" }, "x"]) {
      expect(readMonthlyAiLimit(settings)).toBeNull()
    }
  })

  it("the monthly number decides; the per-day one speaks only when there is no monthly", () => {
    expect(readMonthlyAiLimit({ aiMonthlyBudgetUsd: 300, aiDailyBudgetUsd: 64 })).toBe(300)
    expect(readMonthlyAiLimit({ aiDailyBudgetUsd: 64 })).toBe(64 * AI_LIMIT_DAYS)
    expect(readMonthlyAiLimit({ aiDailyBudgetUsd: 0.5 })).toBe(15)
    // Junk in the monthly field does not hide a real per-day limit.
    expect(readMonthlyAiLimit({ aiMonthlyBudgetUsd: "300", aiDailyBudgetUsd: 2 })).toBe(60)
  })
})

describe("getAiLimits", () => {
  it("returns defaults with no settings: what a customer could get before, 30 a day for 30 days", async () => {
    expect(await getAiLimits("o1")).toEqual(DEFAULT_AI_LIMITS)
    expect(DEFAULT_AI_LIMITS.maxRepliesPerContactPerMonth).toBe(900)
  })
  it("merges valid overrides, ignores junk per-field", async () => {
    vi.mocked(prisma.organization.findUnique).mockResolvedValue({
      settings: { aiLimits: { maxOutputTokens: "lots", maxRepliesPerContactPerMonth: 7 } },
    } as never)
    expect(await getAiLimits("o1")).toEqual({
      maxRepliesPerContactPerMonth: 7,
      maxOutputTokens: DEFAULT_AI_LIMITS.maxOutputTokens,
    })
  })
  it("a cap stored per day is thirty of those days; a monthly one, once saved, decides", () => {
    expect(readAiLimits({ aiLimits: { maxRepliesPerContactPerDay: 7 } }).maxRepliesPerContactPerMonth).toBe(210)
    expect(readAiLimits({ aiLimits: { maxRepliesPerContactPerDay: 7, maxRepliesPerContactPerMonth: 40 } }).maxRepliesPerContactPerMonth).toBe(40)
    // Junk in either field falls through to the next, and at last to the default.
    expect(readAiLimits({ aiLimits: { maxRepliesPerContactPerDay: 7, maxRepliesPerContactPerMonth: 0 } }).maxRepliesPerContactPerMonth).toBe(210)
    expect(readAiLimits({ aiLimits: { maxRepliesPerContactPerDay: 5000 } }).maxRepliesPerContactPerMonth).toBe(900)
    expect(readAiLimits(null).maxRepliesPerContactPerMonth).toBe(900)
  })
})

describe("checkConversationAiLimits", () => {
  // Prod 2026-12-01: the owner's own booking conversation had 53 AI replies since August, and the
  // old lifetime cap of 50 made the booking agent skip his voice notes in silence.
  it("a long conversation is never cut off: a stored per-conversation cap means nothing", async () => {
    vi.mocked(prisma.organization.findUnique).mockResolvedValue({
      settings: { aiLimits: { maxRepliesPerConversation: 50 } },
    } as never)
    vi.mocked(prisma.channelMessage.count).mockResolvedValue(0 as never)
    const v = await checkConversationAiLimits({ orgId: "o1", conversationId: "cv1", contactId: "ct1", now: NOW })
    expect(v.allowed).toBe(true)
    expect(v.limits).not.toHaveProperty("maxRepliesPerConversation")
    // Only the last thirty days are counted, and only once — for the customer.
    expect(prisma.channelMessage.count).toHaveBeenCalledTimes(1)
    const where = vi.mocked(prisma.channelMessage.count).mock.calls[0][0]!.where as Record<string, unknown>
    expect(where.contactId).toBe("ct1")
    expect((where.createdAt as { gte: Date }).gte.toISOString()).toBe("2026-11-12T09:30:00.000Z")
  })

  it("blocks a flooding contact at the cap for thirty days", async () => {
    vi.mocked(prisma.organization.findUnique).mockResolvedValue({
      settings: { aiLimits: { maxRepliesPerContactPerMonth: 2 } },
    } as never)
    vi.mocked(prisma.channelMessage.count).mockResolvedValue(2 as never)
    const v = await checkConversationAiLimits({ orgId: "o1", conversationId: "cv1", contactId: "ct1" })
    expect(v.allowed).toBe(false)
    if (!v.allowed) expect(v.reason).toBe("contact_monthly_cap")
  })

  // The day before the change a customer with 31 replies today was stopped at 30 a day.
  it("a customer who would have been stopped by the old per-day default is answered", async () => {
    vi.mocked(prisma.channelMessage.count).mockResolvedValue(31 as never)
    expect((await checkConversationAiLimits({ orgId: "o1", conversationId: "cv1", contactId: "ct1" })).allowed).toBe(true)
    vi.mocked(prisma.channelMessage.count).mockResolvedValue(900 as never)
    expect((await checkConversationAiLimits({ orgId: "o1", conversationId: "cv1", contactId: "ct1" })).allowed).toBe(false)
  })

  it("a sender with no contact is capped in their conversation", async () => {
    vi.mocked(prisma.organization.findUnique).mockResolvedValue({
      settings: { aiLimits: { maxRepliesPerContactPerMonth: 2 } },
    } as never)
    vi.mocked(prisma.channelMessage.count).mockResolvedValue(2 as never)
    const v = await checkConversationAiLimits({ orgId: "o1", conversationId: "cv1" })
    expect(v.allowed).toBe(false)
    const where = vi.mocked(prisma.channelMessage.count).mock.calls[0][0]!.where as Record<string, unknown>
    expect(where.conversationId).toBe("cv1")
    expect(where.createdAt).toBeDefined()
  })

  it("web-chat sessions count the window's bot replies against the cap", async () => {
    vi.mocked(prisma.organization.findUnique).mockResolvedValue({
      settings: { aiLimits: { maxRepliesPerContactPerMonth: 1 } },
    } as never)
    vi.mocked(prisma.webChatMessage.count).mockResolvedValue(1 as never)
    const v = await checkConversationAiLimits({ orgId: "o1", webChatSessionId: "ws1", now: NOW })
    expect(v.allowed).toBe(false)
    const where = vi.mocked(prisma.webChatMessage.count).mock.calls[0][0]!.where as Record<string, unknown>
    expect((where.createdAt as { gte: Date }).gte.toISOString()).toBe("2026-11-12T09:30:00.000Z")
  })

  it("fails OPEN when a counter query throws (USD budget is the backstop)", async () => {
    vi.mocked(prisma.channelMessage.count).mockRejectedValue(new Error("db down") as never)
    const v = await checkConversationAiLimits({ orgId: "o1", conversationId: "cv1", contactId: "ct1" })
    expect(v.allowed).toBe(true)
  })

  it("allows under all caps and returns the limits for the token clamp", async () => {
    const v = await checkConversationAiLimits({ orgId: "o1", conversationId: "cv1", contactId: "ct1" })
    expect(v.allowed).toBe(true)
    expect(v.limits.maxOutputTokens).toBe(DEFAULT_AI_LIMITS.maxOutputTokens)
  })
})
