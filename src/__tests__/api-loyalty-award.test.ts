/**
 * POS award — POST /api/v1/loyalty-accounts/award.
 *
 * Owner 2026-12-06 («Касса», «Защита карты»): the till names what the customer
 * PAID and the server works the points out by the company's rules; points
 * typed by hand are an administrator's, with a reason; a card is credited by
 * the staff at most five times in 24 hours. earnPoints and the rule engine run
 * for real; the writes and the limit under two tills at once are proven on a
 * real Postgres in loyalty-till-postgres.test.ts.
 */
import { describe, it, expect, vi, beforeEach } from "vitest"
import { NextResponse } from "next/server"

vi.mock("@/lib/prisma", () => ({
  prisma: {
    contact: { findFirst: vi.fn() },
    loyaltyAccount: { findFirst: vi.fn(), create: vi.fn() },
    loyaltyTier: { findMany: vi.fn() },
    loyaltyEarnRule: { findMany: vi.fn() },
    loyaltyTransaction: { count: vi.fn() },
    organization: { findUnique: vi.fn() },
    currency: { findFirst: vi.fn() },
    $transaction: vi.fn(),
  },
}))
vi.mock("@/lib/api-auth", () => ({
  requireAuth: vi.fn(),
  isAuthError: vi.fn().mockImplementation((r: unknown) => r instanceof NextResponse),
}))
vi.mock("@/lib/notifications", () => ({ createNotification: vi.fn().mockResolvedValue(undefined) }))

import { POST } from "@/app/api/v1/loyalty-accounts/award/route"
import { prisma } from "@/lib/prisma"
import { requireAuth } from "@/lib/api-auth"

const ADMIN = { orgId: "org-1", userId: "user-1", role: "admin", principalType: "session" }
const CASHIER = { orgId: "org-1", userId: "user-2", role: "manager", principalType: "session" }
/** One point per unit paid. */
const RULE = {
  id: "rule-1", name: "Hər alışa görə xal", trigger: "purchase", pointsRate: 1, pointsFlat: null, minOrderAmount: null,
  productCategory: null, priority: 0, applyTierMultiplier: true, isActive: true, validFrom: null, validUntil: null,
  createdAt: new Date("2026-01-01T00:00:00Z"),
}

function mkReq(body?: unknown) {
  return new Request("http://x/api/v1/loyalty-accounts/award", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  }) as never
}

let tx: { loyaltyAccount: { updateMany: ReturnType<typeof vi.fn> }; loyaltyTransaction: { create: ReturnType<typeof vi.fn> } }

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(requireAuth).mockResolvedValue(ADMIN as never)
  vi.mocked(prisma.contact.findFirst).mockResolvedValue({ id: "c-1" } as never)
  vi.mocked(prisma.loyaltyAccount.findFirst).mockResolvedValue({ id: "a-1", points: 100, lifetimePoints: 200, tier: null } as never)
  vi.mocked(prisma.loyaltyTier.findMany).mockResolvedValue([] as never) // no tiers → no tier change
  vi.mocked(prisma.loyaltyEarnRule.findMany).mockResolvedValue([RULE] as never)
  vi.mocked(prisma.loyaltyTransaction.count).mockResolvedValue(0 as never)
  vi.mocked(prisma.organization.findUnique).mockResolvedValue({ settings: { invoice: { defaultCurrency: "AZN" } } } as never)
  tx = {
    loyaltyAccount: { updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
    loyaltyTransaction: { create: vi.fn().mockResolvedValue({ id: "txn-1" }) },
  }
  vi.mocked(prisma.$transaction).mockImplementation(((fn: (t: unknown) => unknown) => fn(tx)) as never)
})

const written = () => tx.loyaltyTransaction.create.mock.calls[0][0].data

describe("POST /api/v1/loyalty-accounts/award", () => {
  it("401 when auth fails", async () => {
    vi.mocked(requireAuth).mockResolvedValue(NextResponse.json({ error: "no" }, { status: 401 }) as never)
    expect((await POST(mkReq({ contactId: "c-1", purchaseAmount: 50 }), {} as never)).status).toBe(401)
  })

  it("400 on a missing contactId, a bad amount or bad points", async () => {
    expect((await POST(mkReq({ purchaseAmount: 50 }), {} as never)).status).toBe(400)
    for (const purchaseAmount of [0, -5, 12.345, "50", 5_000_000]) {
      const r = await POST(mkReq({ contactId: "c-1", purchaseAmount }), {} as never)
      expect(r.status, String(purchaseAmount)).toBe(400)
      expect((await r.json()).code).toBe("BAD_AMOUNT")
    }
    expect((await POST(mkReq({ contactId: "c-1", points: 0, reason: "x" }), {} as never)).status).toBe(400)
    expect((await POST(mkReq({ contactId: "c-1", points: 1.5, reason: "x" }), {} as never)).status).toBe(400)
    expect(prisma.$transaction).not.toHaveBeenCalled()
  })

  it("404 when the member doesn't exist in this org", async () => {
    vi.mocked(prisma.contact.findFirst).mockResolvedValue(null as never)
    expect((await POST(mkReq({ contactId: "ghost", purchaseAmount: 50 }), {} as never)).status).toBe(404)
  })

  it("the till: the cashier names the amount, the server works the points out and keeps the amount", async () => {
    vi.mocked(requireAuth).mockResolvedValue(CASHIER as never)
    // The cashier's screen cannot raise the award: a `points` sent beside the amount is ignored.
    const r = await POST(mkReq({ contactId: "c-1", purchaseAmount: 120.5, points: 9999 }), {} as never)
    const j = await r.json()
    expect(r.status).toBe(200)
    expect(j).toMatchObject({ success: true, accountId: "a-1", awarded: 120, points: 220, purchaseAmount: 120.5, purchaseCurrency: "AZN" })
    expect(tx.loyaltyAccount.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ points: { increment: 120 }, lifetimePoints: { increment: 120 } }) }),
    )
    expect(written()).toMatchObject({ type: "earn", delta: 120, reason: "POS purchase", createdBy: "user-2", purchaseAmount: 120.5, purchaseCurrency: "AZN" })
    expect(prisma.loyaltyAccount.create).not.toHaveBeenCalled()
  })

  it("the till: no earning rule for the purchase — nothing is written", async () => {
    vi.mocked(prisma.loyaltyEarnRule.findMany).mockResolvedValue([] as never)
    const r = await POST(mkReq({ contactId: "c-1", purchaseAmount: 50 }), {} as never)
    expect(r.status).toBe(422)
    expect((await r.json()).code).toBe("NO_EARN_RULE")
    expect(prisma.$transaction).not.toHaveBeenCalled()
  })

  it("by hand: an administrator, with a reason", async () => {
    const r = await POST(mkReq({ contactId: "c-1", points: 50, reason: "  kassa səhvi  " }), {} as never)
    const j = await r.json()
    expect(r.status).toBe(200)
    expect(j).toMatchObject({ awarded: 50, points: 150 })
    expect(written()).toMatchObject({ type: "earn", delta: 50, reason: "kassa səhvi", createdBy: "user-1" })
    expect(written().purchaseAmount).toBeUndefined()
  })

  it("by hand: no reason — refused; not an administrator — refused", async () => {
    const noReason = await POST(mkReq({ contactId: "c-1", points: 50 }), {} as never)
    expect(noReason.status).toBe(400)
    expect((await noReason.json()).code).toBe("REASON_REQUIRED")

    vi.mocked(requireAuth).mockResolvedValue(CASHIER as never)
    const cashier = await POST(mkReq({ contactId: "c-1", points: 50, reason: "hədiyyə" }), {} as never)
    expect(cashier.status).toBe(403)
    expect((await cashier.json()).code).toBe("ADMIN_ONLY")
    expect(prisma.$transaction).not.toHaveBeenCalled()
  })

  it("by hand: an integration keeps the label it always had", async () => {
    vi.mocked(requireAuth).mockResolvedValue({ ...ADMIN, principalType: "api_key" } as never)
    const r = await POST(mkReq({ contactId: "c-1", points: 50 }), {} as never)
    expect(r.status).toBe(200)
    expect(written()).toMatchObject({ reason: "POS award" })
  })

  it("a card credited five times in 24 hours: the cashier is refused, an administrator is not", async () => {
    vi.mocked(prisma.loyaltyTransaction.count).mockResolvedValue(5 as never)
    vi.mocked(requireAuth).mockResolvedValue(CASHIER as never)
    const refused = await POST(mkReq({ contactId: "c-1", purchaseAmount: 20 }), {} as never)
    expect(refused.status).toBe(403)
    expect(await refused.json()).toMatchObject({ code: "AWARD_LIMIT", awardsToday: 5, awardLimit: 5 })
    expect(prisma.$transaction).not.toHaveBeenCalled()
    // what is counted: the staff's own credits, not automatic earns (those carry a referenceId)
    expect(vi.mocked(prisma.loyaltyTransaction.count).mock.calls[0][0]).toMatchObject({
      where: { loyaltyAccountId: "a-1", type: "earn", referenceId: null, createdBy: { not: null } },
    })

    vi.mocked(requireAuth).mockResolvedValue(ADMIN as never)
    expect((await POST(mkReq({ contactId: "c-1", purchaseAmount: 20 }), {} as never)).status).toBe(200)
  })

  it("enrolls a no-account member on the award (create-on-award), then credits", async () => {
    vi.mocked(prisma.loyaltyAccount.findFirst).mockResolvedValue(null as never)
    vi.mocked(prisma.loyaltyAccount.create).mockResolvedValue({ id: "a-new", points: 0, lifetimePoints: 0, tier: null } as never)
    const r = await POST(mkReq({ contactId: "c-1", purchaseAmount: 75 }), {} as never)
    const j = await r.json()
    expect(r.status).toBe(200)
    expect(prisma.loyaltyAccount.create).toHaveBeenCalled()
    expect(j).toMatchObject({ accountId: "a-new", awarded: 75, points: 75 })
  })

  it("409 after losing the CAS on every retry", async () => {
    tx.loyaltyAccount.updateMany.mockResolvedValue({ count: 0 })
    expect((await POST(mkReq({ contactId: "c-1", purchaseAmount: 50 }), {} as never)).status).toBe(409)
  })
})
