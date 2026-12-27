import { describe, it, expect, vi, beforeEach } from "vitest"

/* ------------------------------------------------------------------ */
/*  Mocks                                                              */
/* ------------------------------------------------------------------ */
vi.mock("@/lib/prisma", () => ({
  logAudit: vi.fn(),
  prisma: {
    fund: { create: vi.fn(), findFirst: vi.fn(), findMany: vi.fn(), update: vi.fn(), updateMany: vi.fn(), delete: vi.fn() },
    fundRule: { findMany: vi.fn(), findFirst: vi.fn(), create: vi.fn(), update: vi.fn(), delete: vi.fn(), deleteMany: vi.fn() },
    fundTransaction: { findMany: vi.fn(), create: vi.fn(), count: vi.fn() },
    fundBalanceProjection: { create: vi.fn(), updateMany: vi.fn() },
    eventCommandReceipt: { findUnique: vi.fn(), create: vi.fn() },
    domainEvent: { create: vi.fn() },
    eventOutbox: { create: vi.fn() },
    bill: { findFirst: vi.fn(), findMany: vi.fn(), findUnique: vi.fn(), update: vi.fn(), delete: vi.fn() },
    billPayment: { findMany: vi.fn(), create: vi.fn() },
    paymentRegistryEntry: { findMany: vi.fn(), create: vi.fn(), count: vi.fn(), groupBy: vi.fn(), updateMany: vi.fn(), deleteMany: vi.fn() },
    organization: { findUnique: vi.fn(async () => ({ settings: {} })) },
    paymentOrder: { count: vi.fn(), findMany: vi.fn(async () => []) },
    billFile: { findMany: vi.fn(async () => []) },
    $executeRaw: vi.fn(async () => 1),
    $queryRaw: vi.fn(async () => []),
    $executeRawUnsafe: vi.fn(),
    $queryRawUnsafe: vi.fn(),
    $transaction: vi.fn(),
  },
}))
// The routes are built with withRlsAuth, which asks `requireAuth` who is calling.
// These tests are about what a handler does once someone is let in, so
// `requireAuth` answers from one switch (`getOrgId`): an organization id means
// "signed in, allowed", null means 401. Who is refused, and on what grounds,
// is finance-api-authorization.test.ts — that one runs the real `requireAuth`.
vi.mock("@/lib/api-auth", () => {
  const getOrgId = vi.fn()
  return {
    getOrgId,
    requireAuth: vi.fn(async (req: unknown) => {
      const orgId = await getOrgId(req)
      return orgId
        ? { orgId, userId: "u-1", role: "admin", email: "", name: "", principalType: "session" }
        : new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401 })
    }),
    isAuthError: vi.fn((value: unknown) => value instanceof Response),
  }
})
vi.mock("@/lib/finance/telegram-notify", () => ({
  notifyBillPaymentRecorded: vi.fn(),
}))
vi.mock("@/lib/constants", () => ({
  DEFAULT_CURRENCY: "AZN",
  PAGE_SIZE: { DEFAULT: 50 },
  getCurrencySymbol: vi.fn((code?: string) => code ?? "₼"),
}))

// The organisation's currency is read from its settings (org-default-currency.test.ts
// covers how); here it is simply AZN.
vi.mock("@/lib/org-default-currency", () => ({ resolveOrgDefaultCurrency: vi.fn(async () => "AZN") }))

import { prisma } from "@/lib/prisma"
import { getOrgId } from "@/lib/api-auth"
import { NextRequest } from "next/server"

/* ------------------------------------------------------------------ */
/*  Helpers                                                            */
/* ------------------------------------------------------------------ */
function makeReq(url = "http://localhost/x", method = "GET", body?: unknown): NextRequest {
  const opts: ConstructorParameters<typeof NextRequest>[1] = { method }
  if (body !== undefined) {
    opts.headers = {
      "Content-Type": "application/json",
      ...(method === "POST" ? { "Idempotency-Key": "test-key-1234" } : {}),
    }
    opts.body = JSON.stringify(body)
  }
  return new NextRequest(url, opts)
}

const params = (id = "fund-1") => Promise.resolve({ id })

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(prisma.$transaction).mockImplementation(async (callback) => callback(prisma))
  // Signed in unless a test says otherwise
  vi.mocked(getOrgId).mockResolvedValue("org-1")
  vi.mocked(prisma.$transaction).mockImplementation(async (callback: any) => callback(prisma))
  vi.mocked(prisma.eventCommandReceipt.findUnique).mockResolvedValue(null as any)
  vi.mocked(prisma.eventCommandReceipt.create).mockImplementation(async (args: any) => ({
    id: "receipt-1",
    requestHash: args.data.requestHash,
    responseStatus: args.data.responseStatus,
    responseBody: args.data.responseBody,
    eventIds: args.data.eventIds,
  }) as any)
  vi.mocked(prisma.domainEvent.create).mockResolvedValue({ payloadHash: "a".repeat(64) } as any)
  vi.mocked(prisma.eventOutbox.create).mockResolvedValue({ payloadHash: "b".repeat(64) } as any)
  vi.mocked(prisma.fundBalanceProjection.updateMany).mockResolvedValue({ count: 1 } as any)
})

/* ================================================================== */
/*  funds — GET / POST                                                 */
/* ================================================================== */
import { GET as fundsGet, POST as fundsPost } from "@/app/api/finance/funds/route"

describe("GET /api/finance/funds", () => {
  it("returns exact and compatibility money fields", async () => {
    vi.mocked(prisma.fund.findMany).mockResolvedValue([{
      id: "fund-1",
      targetAmount: "1000.2500",
      currentBalance: "10.1250",
      rules: [],
    }] as any)

    const res = await fundsGet(makeReq("http://localhost/api/finance/funds"))
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({
      data: [{
        id: "fund-1",
        targetAmount: 1000.25,
        targetAmountExact: "1000.2500",
        currentBalance: 10.125,
        currentBalanceExact: "10.1250",
      }],
    })
  })
})

describe("POST /api/finance/funds", () => {
  it("requires an idempotency key before starting a transaction", async () => {
    const req = new NextRequest("http://localhost/api/finance/funds", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "Reserve" }),
    })

    const res = await fundsPost(req)
    expect(res.status).toBe(400)
    expect(prisma.$transaction).not.toHaveBeenCalled()
  })

  it("opens a fund, event, outbox, projection and receipt atomically", async () => {
    const createdAt = new Date("2026-09-01T12:00:00.000Z")
    vi.mocked(prisma.fund.create).mockResolvedValue({
      id: "fund-created",
      organizationId: "org-1",
      name: "Reserve",
      description: null,
      targetAmount: "1000.2500",
      currentBalance: "0.0000",
      currency: "AZN",
      color: null,
      isActive: true,
      createdBy: "u-1",
      createdAt,
      updatedAt: createdAt,
    } as any)
    vi.mocked(prisma.fundBalanceProjection.create).mockResolvedValue({ id: "projection-1" } as any)
    vi.mocked(prisma.$queryRawUnsafe).mockResolvedValue([{ currentVersion: 1n }] as any)

    const res = await fundsPost(makeReq(
      "http://localhost/api/finance/funds",
      "POST",
      { name: "Reserve", targetAmount: "1000.2500" },
    ))

    expect(res.status).toBe(201)
    expect(await res.json()).toMatchObject({
      data: {
        id: "fund-created",
        targetAmountExact: "1000.2500",
        currentBalanceExact: "0.0000",
      },
      aggregateVersion: 1,
    })
    expect(prisma.fund.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ createdBy: "u-1" }),
    }))
    expect(prisma.domainEvent.create).toHaveBeenCalledOnce()
    expect(prisma.eventOutbox.create).toHaveBeenCalledOnce()
    expect(prisma.fundBalanceProjection.create).toHaveBeenCalledOnce()
    expect(prisma.eventCommandReceipt.create).toHaveBeenCalledOnce()
  })

  it("replays an existing open-fund receipt without creating another fund", async () => {
    const { hashCanonicalJson } = await import("@/lib/event-platform")
    vi.mocked(prisma.eventCommandReceipt.findUnique).mockResolvedValue({
      id: "receipt-open",
      requestHash: hashCanonicalJson({
        name: "Reserve",
        description: null,
        targetAmount: null,
        currency: "AZN",
        color: null,
      }),
      responseStatus: 201,
      responseBody: { data: { id: "fund-existing", name: "Reserve" } },
      eventIds: ["018f7b34-9bb9-7b32-8de8-1fbb4feeb331"],
    } as any)

    const res = await fundsPost(makeReq(
      "http://localhost/api/finance/funds",
      "POST",
      { name: "Reserve" },
    ))

    expect(res.status).toBe(201)
    expect((await res.json()).data.id).toBe("fund-existing")
    expect(prisma.fund.create).not.toHaveBeenCalled()
    expect(prisma.domainEvent.create).not.toHaveBeenCalled()
  })
})

/* ================================================================== */
/*  funds/[id] — GET / PUT / DELETE                                    */
/* ================================================================== */
import { GET as fundGet, PUT as fundPut, DELETE as fundDelete } from "@/app/api/finance/funds/[id]/route"

describe("GET /api/finance/funds/[id]", () => {
  it("returns 401 when unauthenticated", async () => {
    vi.mocked(getOrgId).mockResolvedValue(null as any)
    const res = await fundGet(makeReq(), { params: params() })
    expect(res.status).toBe(401)
  })

  it("returns 404 when fund does not exist", async () => {
    vi.mocked(getOrgId).mockResolvedValue("org-1")
    vi.mocked(prisma.fund.findFirst).mockResolvedValue(null)
    const res = await fundGet(makeReq(), { params: params() })
    expect(res.status).toBe(404)
  })

  it("returns the fund with rules included", async () => {
    vi.mocked(getOrgId).mockResolvedValue("org-1")
    const fund = {
      id: "fund-1",
      name: "Emergency Fund",
      targetAmount: null,
      currentBalance: 0,
      rules: [],
    }
    vi.mocked(prisma.fund.findFirst).mockResolvedValue(fund as any)
    const res = await fundGet(makeReq(), { params: params() })
    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json.data.name).toBe("Emergency Fund")
  })
})

describe("PUT /api/finance/funds/[id]", () => {
  it("returns 404 when fund does not belong to org", async () => {
    vi.mocked(getOrgId).mockResolvedValue("org-1")
    vi.mocked(prisma.fund.findFirst).mockResolvedValue(null)
    const res = await fundPut(makeReq("http://localhost/x", "PUT", { name: "New" }), { params: params() })
    expect(res.status).toBe(404)
  })

  it("updates fund name", async () => {
    vi.mocked(getOrgId).mockResolvedValue("org-1")
    vi.mocked(prisma.fund.findFirst).mockResolvedValue({
      id: "fund-1",
      name: "Old name",
      description: null,
      targetAmount: null,
      currentBalance: 0,
      currency: "AZN",
      color: null,
      isActive: true,
    } as any)
    vi.mocked(prisma.fund.update).mockResolvedValue({
      id: "fund-1",
      name: "Renamed",
      description: null,
      targetAmount: null,
      currentBalance: 0,
      currency: "AZN",
      color: null,
      isActive: true,
    } as any)
    vi.mocked(prisma.$queryRawUnsafe).mockResolvedValue([{ currentVersion: 2n }] as any)
    const res = await fundPut(makeReq("http://localhost/x", "PUT", { name: "Renamed" }), { params: params() })
    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json.data.name).toBe("Renamed")
  })
})

describe("DELETE /api/finance/funds/[id]", () => {
  it("returns 404 for nonexistent fund", async () => {
    vi.mocked(getOrgId).mockResolvedValue("org-1")
    vi.mocked(prisma.fund.findFirst).mockResolvedValue(null)
    const res = await fundDelete(makeReq("http://localhost/x", "DELETE"), { params: params() })
    expect(res.status).toBe(404)
  })

  it("deletes the fund", async () => {
    vi.mocked(getOrgId).mockResolvedValue("org-1")
    vi.mocked(prisma.fund.findFirst).mockResolvedValue({ id: "fund-1", isActive: true } as any)
    vi.mocked(prisma.fund.updateMany).mockResolvedValue({ count: 1 } as any)
    vi.mocked(prisma.$queryRawUnsafe).mockResolvedValue([{ currentVersion: 2n }] as any)
    const res = await fundDelete(makeReq("http://localhost/x", "DELETE"), { params: params() })
    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json.data.success).toBe(true)
    expect(prisma.fund.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      data: { isActive: false },
    }))
    expect(prisma.domainEvent.create).toHaveBeenCalledOnce()
  })
})

/* ================================================================== */
/*  funds/[id]/rules — GET / POST                                     */
/* ================================================================== */
import { GET as rulesGet, POST as rulesPost, PUT as rulesPut, DELETE as rulesDelete } from "@/app/api/finance/funds/[id]/rules/route"

describe("GET /api/finance/funds/[id]/rules", () => {
  it("returns rules for the fund", async () => {
    vi.mocked(getOrgId).mockResolvedValue("org-1")
    vi.mocked(prisma.fund.findFirst).mockResolvedValue({ id: "fund-1" } as any)
    const rules = [
      { id: "r1", name: "Tax", triggerType: "revenue_percentage", percentage: 0.1, fixedAmount: null, activeSince: new Date("2026-12-15T09:00:00Z") },
      { id: "r2", name: "Old", triggerType: "invoice_paid", percentage: null, fixedAmount: null, activeSince: new Date("2026-01-01T09:00:00Z") },
    ]
    vi.mocked(prisma.fundRule.findMany).mockResolvedValue(rules as any)
    vi.mocked(prisma.fundTransaction.findMany).mockResolvedValue([
      { relatedId: "r1:pay-2", amount: 30, createdAt: new Date("2026-12-15T11:00:00Z") },
      { relatedId: "r1:pay-1", amount: 12.5, createdAt: new Date("2026-12-15T10:00:00Z") },
    ] as any)
    const res = await rulesGet(makeReq(), { params: params() })
    expect(res.status).toBe(200)
    const json = await res.json()
    // A rule says what it has put in; the old «when paid» says it never ran.
    expect(json.data.map((rule: any) => [rule.id, rule.runs, rule.legacy, rule.deposits?.count ?? 0, rule.deposits?.total ?? 0, rule.deposits?.lastAmount ?? null])).toEqual([
      ["r1", true, false, 2, 42.5, 30],
      ["r2", false, true, 0, 0, null],
    ])
  })
})

describe("POST /api/finance/funds/[id]/rules", () => {
  it("returns 400 when validation fails (missing name)", async () => {
    vi.mocked(getOrgId).mockResolvedValue("org-1")
    vi.mocked(prisma.fund.findFirst).mockResolvedValue({ id: "fund-1" } as any)
    const res = await rulesPost(makeReq("http://localhost/x", "POST", { triggerType: "invoice_paid" }), { params: params() })
    expect(res.status).toBe(400)
  })

  it("creates a new fund rule", async () => {
    vi.mocked(getOrgId).mockResolvedValue("org-1")
    vi.mocked(prisma.fund.findFirst).mockResolvedValue({ id: "fund-1" } as any)
    const rule = { id: "r2", name: "Tax reserve", triggerType: "revenue_percentage", percentage: 0.1 }
    vi.mocked(prisma.fundRule.create).mockResolvedValue(rule as any)
    const res = await rulesPost(
      makeReq("http://localhost/x", "POST", { name: "Tax reserve", triggerType: "revenue_percentage", percentage: 0.1 }),
      { params: params() },
    )
    expect(res.status).toBe(201)
    const json = await res.json()
    expect(json.data.name).toBe("Tax reserve")
  })

  it("refuses a rule that could never run, by name", async () => {
    vi.mocked(getOrgId).mockResolvedValue("org-1")
    vi.mocked(prisma.fund.findFirst).mockResolvedValue({ id: "fund-1" } as any)
    const post = (body: object) => rulesPost(makeReq("http://localhost/x", "POST", body), { params: params() })
    // The old «when an invoice is paid» never ran in any version: it is not written again.
    expect(await (await post({ name: "Old", triggerType: "invoice_paid" })).json()).toEqual({ error: "KIND_UNKNOWN", code: "KIND_UNKNOWN" })
    // 10 means 1000%: the share is a fraction, 0.1 is 10%.
    expect((await (await post({ name: "Tax", triggerType: "revenue_percentage", percentage: 10 })).json()).code).toBe("PERCENT_INVALID")
    expect((await (await post({ name: "Rent", triggerType: "fixed_monthly", fixedAmount: 0 })).json()).code).toBe("AMOUNT_INVALID")
    expect(prisma.fundRule.create).not.toHaveBeenCalled()
  })

  it("rejects a fund from another organization", async () => {
    vi.mocked(getOrgId).mockResolvedValue("org-1")
    vi.mocked(prisma.fund.findFirst).mockResolvedValue(null)
    const res = await rulesPost(
      makeReq("http://localhost/x", "POST", { name: "Cross-tenant", triggerType: "invoice_paid" }),
      { params: params("foreign-fund") },
    )
    expect(res.status).toBe(404)
    expect(prisma.fundRule.create).not.toHaveBeenCalled()
  })
})

describe("PUT /api/finance/funds/[id]/rules", () => {
  it("rejects a rule outside the requested fund and organization", async () => {
    vi.mocked(getOrgId).mockResolvedValue("org-1")
    vi.mocked(prisma.fund.findFirst).mockResolvedValue({ id: "fund-1" } as any)
    vi.mocked(prisma.fundRule.findFirst).mockResolvedValue(null)
    const res = await rulesPut(
      makeReq("http://localhost/x", "PUT", { id: "foreign-rule", name: "Nope" }),
      { params: params("fund-1") },
    )
    expect(res.status).toBe(404)
    expect(prisma.fundRule.update).not.toHaveBeenCalled()
  })
})

describe("DELETE /api/finance/funds/[id]/rules", () => {
  it("deletes only a rule scoped to the fund and organization", async () => {
    vi.mocked(getOrgId).mockResolvedValue("org-1")
    vi.mocked(prisma.fundRule.deleteMany).mockResolvedValue({ count: 0 } as any)
    const res = await rulesDelete(
      makeReq("http://localhost/x", "DELETE", { id: "foreign-rule" }),
      { params: params("fund-1") },
    )
    expect(res.status).toBe(404)
    expect(prisma.fundRule.deleteMany).toHaveBeenCalledWith({ where: { id: "foreign-rule", fundId: "fund-1", organizationId: "org-1" } })
  })
})

/* ================================================================== */
/*  funds/[id]/transactions — GET / POST                               */
/* ================================================================== */
import { GET as txGet, POST as txPost } from "@/app/api/finance/funds/[id]/transactions/route"

describe("GET /api/finance/funds/[id]/transactions", () => {
  it("returns transactions for fund", async () => {
    vi.mocked(getOrgId).mockResolvedValue("org-1")
    vi.mocked(prisma.fundTransaction.findMany).mockResolvedValue([{ id: "tx-1", type: "deposit", amount: 100 }] as any)
    const res = await txGet(makeReq(), { params: params() })
    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json.data).toHaveLength(1)
  })
})

describe("POST /api/finance/funds/[id]/transactions", () => {
  it("requires a stable Idempotency-Key", async () => {
    const req = new NextRequest("http://localhost/x", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ type: "deposit", amount: "10.0000" }),
    })
    const res = await txPost(req, { params: params() })
    expect(res.status).toBe(400)
    expect(prisma.$transaction).not.toHaveBeenCalled()
  })

  it("replays the stored response without touching the fund", async () => {
    // Use the helper's real canonical hash for this exact request.
    const { hashCanonicalJson } = await import("@/lib/event-platform")
    const requestHash = hashCanonicalJson({
      fundId: "fund-1",
      type: "deposit",
      amount: "10.0000",
      description: null,
    })
    vi.mocked(prisma.eventCommandReceipt.findUnique).mockResolvedValue({
      id: "receipt-1",
      requestHash,
      responseStatus: 201,
      responseBody: { data: { id: "tx-existing", amount: 10 } },
      eventIds: ["018f7b34-9bb9-7b32-8de8-1fbb4feeb331"],
    } as any)

    const res = await txPost(
      makeReq("http://localhost/x", "POST", { type: "deposit", amount: "10" }),
      { params: params() },
    )
    expect(res.status).toBe(201)
    expect((await res.json()).data.id).toBe("tx-existing")
    expect(prisma.fund.findFirst).not.toHaveBeenCalled()
    expect(prisma.domainEvent.create).not.toHaveBeenCalled()
  })

  it("rejects reuse of a key for a different command", async () => {
    vi.mocked(prisma.eventCommandReceipt.findUnique).mockResolvedValue({
      id: "receipt-1",
      requestHash: "a".repeat(64),
      responseStatus: 201,
      responseBody: {},
      eventIds: [],
    } as any)
    const res = await txPost(
      makeReq("http://localhost/x", "POST", { type: "deposit", amount: "10" }),
      { params: params() },
    )
    expect(res.status).toBe(409)
    expect(prisma.fundTransaction.create).not.toHaveBeenCalled()
  })

  it.each([
    -100,
    0,
    "-1",
    "0",
    "not-money",
    "1.00001",
    "1000000000",
    "Infinity",
  ])("rejects an unsafe exact-money amount (%s)", async (amount) => {
    const res = await txPost(
      makeReq("http://localhost/x", "POST", { type: "withdrawal", amount }),
      { params: params() },
    )

    expect(res.status).toBe(400)
    expect(prisma.$transaction).not.toHaveBeenCalled()
    expect(prisma.fundTransaction.create).not.toHaveBeenCalled()
  })

  it("returns 400 for withdrawal exceeding balance", async () => {
    vi.mocked(getOrgId).mockResolvedValue("org-1")
    vi.mocked(prisma.fund.findFirst).mockResolvedValue({
      id: "fund-1", currentBalance: 50, currency: "AZN", isActive: true,
    } as any)
    vi.mocked(prisma.$queryRawUnsafe).mockResolvedValue([] as any)
    const res = await txPost(
      makeReq("http://localhost/x", "POST", { type: "withdrawal", amount: 100 }),
      { params: params() },
    )
    expect(res.status).toBe(400)
  })

  it("creates a deposit transaction and updates balance", async () => {
    vi.mocked(getOrgId).mockResolvedValue("org-1")
    vi.mocked(prisma.fund.findMany).mockResolvedValue([{ currentBalance: 200 }] as any)
    vi.mocked(prisma.fund.findFirst).mockResolvedValue({
      id: "fund-1", currentBalance: 200, currency: "AZN", isActive: true,
    } as any)
    vi.mocked(prisma.fundTransaction.create).mockResolvedValue({
      id: "tx-2",
      fundId: "fund-1",
      type: "deposit",
      amount: 500,
      createdAt: new Date("2026-09-01T12:00:00.000Z"),
    } as any)
    vi.mocked(prisma.$queryRawUnsafe)
      .mockResolvedValueOnce([{ id: "fund-1", currentBalance: 700, currency: "AZN" }] as any)
      .mockResolvedValueOnce([{ currentVersion: 2n }] as any)

    const res = await txPost(
      makeReq("http://localhost/x", "POST", { type: "deposit", amount: 500 }),
      { params: params() },
    )
    expect(res.status).toBe(201)
    expect(prisma.fundTransaction.create).toHaveBeenCalledOnce()
    expect(prisma.domainEvent.create).toHaveBeenCalledOnce()
    expect(prisma.eventOutbox.create).toHaveBeenCalledOnce()
    expect(prisma.eventCommandReceipt.create).toHaveBeenCalledOnce()
  })
})

/* ================================================================== */
/*  payables/[id] — GET / PUT / DELETE                                 */
/* ================================================================== */
import { GET as billGet, PUT as billPut, DELETE as billDelete } from "@/app/api/finance/payables/[id]/route"

describe("GET /api/finance/payables/[id]", () => {
  it("returns 401 when unauthenticated", async () => {
    vi.mocked(getOrgId).mockResolvedValue(null as any)
    const res = await billGet(makeReq(), { params: params("bill-1") })
    expect(res.status).toBe(401)
  })

  it("returns 404 for nonexistent bill", async () => {
    vi.mocked(getOrgId).mockResolvedValue("org-1")
    vi.mocked(prisma.bill.findFirst).mockResolvedValue(null)
    const res = await billGet(makeReq(), { params: params("bill-1") })
    expect(res.status).toBe(404)
  })

  it("returns the bill with payments and vendor", async () => {
    vi.mocked(getOrgId).mockResolvedValue("org-1")
    const bill = { id: "bill-1", vendorName: "AWS", payments: [], vendor: { id: "v1", name: "AWS" } }
    vi.mocked(prisma.bill.findFirst).mockResolvedValue(bill as any)
    const res = await billGet(makeReq(), { params: params("bill-1") })
    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json.data.vendorName).toBe("AWS")
  })
})

describe("PUT /api/finance/payables/[id]", () => {
  it("returns 404 when bill not found", async () => {
    vi.mocked(prisma.bill.findFirst).mockResolvedValue(null)
    const res = await billPut(makeReq("http://localhost/x", "PUT", { vendorName: "GCP" }), { params: params("bill-1") })
    expect(res.status).toBe(404)
  })

  // What a correction does to the money is proved on a real Postgres: finance-supplier-bills-postgres.test.ts.
  it("updates bill fields", async () => {
    vi.mocked(prisma.bill.findFirst).mockResolvedValue({
      id: "bill-1", billNumber: "B-1", vendorName: "AWS", vendorId: null, title: "Cloud", status: "pending", currency: "AZN",
      totalAmount: 10, paidAmount: 0, balanceDue: 10, issueDate: new Date("2026-03-01"), dueDate: null, paidAt: null, category: null, notes: null,
    } as any)
    vi.mocked(prisma.bill.update).mockResolvedValue({ id: "bill-1", vendorName: "GCP" } as any)
    const res = await billPut(makeReq("http://localhost/x", "PUT", { vendorName: "GCP" }), { params: params("bill-1") })
    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json.data.vendorName).toBe("GCP")
  })
})

describe("DELETE /api/finance/payables/[id]", () => {
  it("returns 404 for nonexistent bill", async () => {
    vi.mocked(prisma.bill.findFirst).mockResolvedValue(null)
    const res = await billDelete(makeReq("http://localhost/x", "DELETE"), { params: params("bill-1") })
    expect(res.status).toBe(404)
  })

  it("deletes the bill", async () => {
    vi.mocked(prisma.bill.findFirst).mockResolvedValue({ id: "bill-1" } as any)
    vi.mocked(prisma.bill.delete).mockResolvedValue({} as any)
    const res = await billDelete(makeReq("http://localhost/x", "DELETE"), { params: params("bill-1") })
    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json.data.success).toBe(true)
  })
})

/* ================================================================== */
/*  payables/[id]/payments — GET / POST                                */
/* ================================================================== */
import { GET as paymentsGet, POST as paymentsPost } from "@/app/api/finance/payables/[id]/payments/route"

describe("GET /api/finance/payables/[id]/payments", () => {
  it("returns payments for a bill", async () => {
    vi.mocked(getOrgId).mockResolvedValue("org-1")
    vi.mocked(prisma.billPayment.findMany).mockResolvedValue([{ id: "bp-1", amount: 200 }] as any)
    const res = await paymentsGet(makeReq(), { params: params("bill-1") })
    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json.data).toHaveLength(1)
  })
})

describe("POST /api/finance/payables/[id]/payments", () => {
  it("returns 400 for missing amount", async () => {
    vi.mocked(getOrgId).mockResolvedValue("org-1")
    const res = await paymentsPost(makeReq("http://localhost/x", "POST", {}), { params: params("bill-1") })
    expect(res.status).toBe(400)
  })

  // Recording a payment — the row, the bill's totals and the registry entry
  // moving together, exact sums, and what a failure half-way leaves behind — is
  // checked on rows in finance-api-authorization.test.ts ("paying a vendor
  // bill"). The test that stood here stubbed each Prisma call and asserted the
  // stubs had been called.
})

/* ================================================================== */
/*  payables/stats                                                     */
/* ================================================================== */
import { GET as payablesStatsGet } from "@/app/api/finance/payables/stats/route"

describe("GET /api/finance/payables/stats", () => {
  it("returns 401 when unauthenticated", async () => {
    vi.mocked(getOrgId).mockResolvedValue(null as any)
    const res = await payablesStatsGet(makeReq("http://localhost/api/finance/payables/stats"))
    expect(res.status).toBe(401)
  })

  it("returns aging buckets and totals", async () => {
    vi.mocked(getOrgId).mockResolvedValue("org-1")
    vi.mocked(prisma.bill.findMany).mockResolvedValue([
      { id: "b1", vendorName: "V1", vendorId: null, balanceDue: 500, dueDate: new Date(Date.now() - 10 * 86400000), status: "overdue" },
    ] as any)

    const res = await payablesStatsGet(makeReq("http://localhost/api/finance/payables/stats"))
    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json.data).toHaveProperty("total")
    expect(json.data).toHaveProperty("aging")
    expect(json.data).toHaveProperty("topVendors")
    // «not yet due» has a bucket of its own, as in receivables
    expect(json.data.aging.map((b: any) => b.amount)).toEqual([0, 500, 0, 0, 0])
  })
})

/* ================================================================== */
/*  registry                                                           */
/* ================================================================== */
import { GET as registryGet } from "@/app/api/finance/registry/route"

describe("GET /api/finance/registry", () => {
  it("returns 401 when unauthenticated", async () => {
    vi.mocked(getOrgId).mockResolvedValue(null as any)
    const res = await registryGet(makeReq("http://localhost/api/finance/registry"))
    expect(res.status).toBe(401)
  })

  it("returns entries with stats and pagination", async () => {
    vi.mocked(getOrgId).mockResolvedValue("org-1")
    const entries = [{ id: "re-1", direction: "outgoing", amount: 100 }]
    vi.mocked(prisma.paymentRegistryEntry.findMany).mockResolvedValue(entries as any)
    vi.mocked(prisma.paymentRegistryEntry.count).mockResolvedValue(1 as any)
    vi.mocked(prisma.paymentRegistryEntry.groupBy as any).mockResolvedValue([
      { direction: "incoming", currency: "USD", _sum: { amount: 700 } },
      { direction: "incoming", currency: "AZN", _sum: { amount: 5000 } },
      { direction: "outgoing", currency: "AZN", _sum: { amount: 3000 } },
    ])
    vi.mocked(prisma.paymentOrder.count).mockResolvedValue(2 as any)

    const res = await registryGet(makeReq("http://localhost/api/finance/registry?direction=outgoing"))
    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json.data).toHaveLength(1)
    // the organization's own currency first, and never one total of two
    expect(json.stats.byCurrency).toEqual([
      { currency: "AZN", incoming: 5000, outgoing: 3000, net: 2000 },
      { currency: "USD", incoming: 700, outgoing: 0, net: 700 },
    ])
    expect(json.stats.pendingOrdersCount).toBe(2)
    expect(json.total).toBe(1)
    expect(json.page).toBe(1)
  })
})
