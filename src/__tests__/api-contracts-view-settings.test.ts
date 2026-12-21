/**
 * /api/v1/contracts/view-settings and /api/v1/contracts/debt — «Простой вид
 * договоров» (owner 2026-11-30). What is checked: the switch is on for an
 * organization that never set it; only an administrator turns it; turning it
 * keeps every other setting of the organization; a person who does not see
 * invoices is given no debt at all, not a zero. Prisma and the session are
 * stand-ins.
 */
import { describe, it, expect, vi, beforeEach } from "vitest"
import { NextRequest, NextResponse } from "next/server"

vi.mock("@/lib/prisma", () => ({
  prisma: {
    organization: { findUnique: vi.fn(), update: vi.fn() },
    invoice: { findMany: vi.fn() },
    $transaction: vi.fn(),
    // the row lock the settings write takes first
    $queryRaw: vi.fn(),
  },
  logAudit: vi.fn(),
}))
vi.mock("@/lib/api-auth", () => ({
  requireAuth: vi.fn(),
  isAuthError: vi.fn((v: unknown) => v instanceof NextResponse),
}))

import { GET, PUT } from "@/app/api/v1/contracts/view-settings/route"
import { GET as DEBT } from "@/app/api/v1/contracts/debt/route"
import { prisma, logAudit } from "@/lib/prisma"
import { requireAuth } from "@/lib/api-auth"

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = prisma as any
const ORG = "org-1"
const as = (role: string) => vi.mocked(requireAuth).mockResolvedValue({ orgId: ORG, userId: "user-1", role, email: "u@x.az", name: "U" } as never)
const put = (body: unknown) =>
  new NextRequest("http://localhost:3000/api/v1/contracts/view-settings", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
const get = (path: string) => new NextRequest(`http://localhost:3000${path}`)

let stored: Record<string, unknown> | null
// what the organization has switched on: the debt is shown only with «Финансы»
let modules: Record<string, boolean>

beforeEach(() => {
  vi.clearAllMocks()
  stored = { invoice: { companyName: "«Nümunə» MMC" }, fundBalanceSource: "crm" }
  as("admin")
  modules = { crm: true, contracts: true, finance: true }
  db.organization.findUnique.mockImplementation(async () => ({ settings: stored, modules, features: null, plan: "starter", addons: [] }))
  db.$queryRaw.mockResolvedValue([])
  db.organization.update.mockImplementation(async ({ data }: { data: { settings: Record<string, unknown> } }) => {
    stored = data.settings
    return { id: ORG }
  })
  db.$transaction.mockImplementation(async (cb: (tx: typeof db) => unknown) => cb(db))
})

describe("GET /api/v1/contracts/view-settings", () => {
  it("is on for an organization that never set it, for anyone who reads contracts", async () => {
    as("sales")
    const res = await GET(get("/api/v1/contracts/view-settings"))
    expect(res.status).toBe(200)
    expect(vi.mocked(requireAuth).mock.calls[0].slice(1)).toEqual(["contracts", "read"])
    expect((await res.json()).data).toEqual({ simpleView: true, canEdit: false })
  })

  it("says what the administrator set, and that they may change it", async () => {
    stored = { contracts: { simpleView: false } }
    expect((await (await GET(get("/api/v1/contracts/view-settings"))).json()).data).toEqual({ simpleView: false, canEdit: true })
  })
})

describe("PUT /api/v1/contracts/view-settings", () => {
  it("the administrator turns the simple view off, and nothing else in the organization's settings moves", async () => {
    const res = await PUT(put({ simpleView: false }))
    expect(res.status).toBe(200)
    expect(db.organization.update.mock.calls[0][0]).toEqual({
      where: { id: ORG },
      data: { settings: { invoice: { companyName: "«Nümunə» MMC" }, fundBalanceSource: "crm", contracts: { simpleView: false } } },
    })
    expect(vi.mocked(logAudit).mock.calls[0].slice(0, 4)).toEqual([ORG, "update", "organization", ORG])
    expect(vi.mocked(logAudit).mock.calls[0][5]).toMatchObject({ oldValue: { simpleView: true }, newValue: { simpleView: false } })
    // and it reads back as set
    expect((await (await GET(get("/api/v1/contracts/view-settings"))).json()).data.simpleView).toBe(false)
  })

  it("saving the value it already has is written but not logged as a change", async () => {
    await PUT(put({ simpleView: true }))
    expect(logAudit).not.toHaveBeenCalled()
  })

  it("a manager who may change contracts may not change the organization's view", async () => {
    as("manager")
    const res = await PUT(put({ simpleView: false }))
    expect(res.status).toBe(403)
    expect(await res.json()).toMatchObject({ code: "ADMIN_ONLY" })
    expect(db.organization.update).not.toHaveBeenCalled()
  })

  it("refuses what is not a yes or a no", async () => {
    const res = await PUT(put({ simpleView: "off" }))
    expect(res.status).toBe(400)
    expect(db.organization.update).not.toHaveBeenCalled()
  })
})

describe("GET /api/v1/contracts/debt", () => {
  it("adds up what is owed on the invoices of this organization's contracts, per currency", async () => {
    db.invoice.findMany.mockResolvedValue([
      { status: "sent", balanceDue: { toString: () => "1200" }, currency: "AZN" },
      { status: "overdue", balanceDue: 7250, currency: "AZN" },
      { status: "sent", balanceDue: 600, currency: "USD" },
    ])
    const res = await DEBT(get("/api/v1/contracts/debt"))
    expect((await res.json()).data.debt).toEqual([{ currency: "AZN", debt: 8450 }, { currency: "USD", debt: 600 }])
    const where = db.invoice.findMany.mock.calls[0][0].where
    // this organization's, tied to a contract, and still owing
    expect(where).toMatchObject({ organizationId: ORG, contractId: { not: null } })
    expect(where.status.notIn).toEqual(expect.arrayContaining(["cancelled", "refunded", "draft", "paid"]))
  })

  it("?companyId= — one client's debt only, through contracts of this organization", async () => {
    db.invoice.findMany.mockResolvedValue([{ status: "overdue", balanceDue: 300, currency: "AZN" }])
    const res = await DEBT(get("/api/v1/contracts/debt?companyId=co-7"))
    expect((await res.json()).data.debt).toEqual([{ currency: "AZN", debt: 300 }])
    expect(db.invoice.findMany.mock.calls[0][0].where).toMatchObject({
      organizationId: ORG,
      contract: { companyId: "co-7", organizationId: ORG },
    })
  })

  it("an organization without «Финансы», or a person it is hidden from, gets no debt — and no invoice is read", async () => {
    // the right to invoices is in every manager's matrix; the module is what the organization bought
    as("manager")
    modules = { crm: true, contracts: true }
    expect((await (await DEBT(get("/api/v1/contracts/debt"))).json()).data).toEqual({ debt: null })
    modules = { crm: true, contracts: true, finance: true }
    vi.mocked(requireAuth).mockResolvedValue({ orgId: ORG, userId: "user-1", role: "manager", email: "u@x.az", name: "U", hiddenModules: ["finance"] } as never)
    expect((await (await DEBT(get("/api/v1/contracts/debt"))).json()).data).toEqual({ debt: null })
    expect(db.invoice.findMany).not.toHaveBeenCalled()
    // the same person, not hidden from it, is shown the debt
    as("manager")
    db.invoice.findMany.mockResolvedValue([{ status: "sent", balanceDue: 10, currency: "AZN" }])
    expect((await (await DEBT(get("/api/v1/contracts/debt"))).json()).data.debt).toEqual([{ currency: "AZN", debt: 10 }])
  })

  it("a person who does not see invoices gets no debt at all — and no invoice is read for them", async () => {
    // procurement reads contracts and has no right to invoices
    as("procurement")
    const res = await DEBT(get("/api/v1/contracts/debt"))
    expect((await res.json()).data).toEqual({ debt: null })
    expect(db.invoice.findMany).not.toHaveBeenCalled()
  })
})
