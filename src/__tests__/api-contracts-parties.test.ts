/**
 * GET /api/v1/contracts/parties — the companies, people and deals for the contract form and «Создать из шаблона»
 * (audit 2026-12-03, «договоры без других модулей»): the pickers asked the CRM's and Sales' lists, and an organization
 * with Contracts alone got 403 on all three. Prisma, the session and the organization's modules are stand-ins; the
 * role matrix and the module mask are the real ones.
 */
import { beforeEach, describe, expect, it, vi } from "vitest"
import { NextRequest, NextResponse } from "next/server"

vi.mock("@/lib/prisma", () => ({
  prisma: { company: { findMany: vi.fn() }, contact: { findMany: vi.fn() }, deal: { findMany: vi.fn() } },
}))
vi.mock("@/lib/api-auth", () => ({ requireAuth: vi.fn(), isAuthError: vi.fn((v: unknown) => v instanceof NextResponse) }))
vi.mock("@/lib/org-module-check", () => ({ organizationHasModule: vi.fn() }))
vi.mock("@/lib/sharing-rules", () => ({
  // the deals list's owner filter, as it reads for a salesperson
  applyRecordFilter: vi.fn(async (_o: string, userId: string, role: string, _t: string, where: object) => (role === "sales" ? { ...where, assignedTo: userId } : where)),
}))

import { GET } from "@/app/api/v1/contracts/parties/route"
import { prisma } from "@/lib/prisma"
import { requireAuth } from "@/lib/api-auth"
import { organizationHasModule } from "@/lib/org-module-check"

const db = prisma as unknown as Record<"company" | "contact" | "deal", { findMany: ReturnType<typeof vi.fn> }>
const get = async () => (await GET(new NextRequest("http://localhost:3000/api/v1/contracts/parties"))).json()
const signIn = (role: string, hiddenModules?: string[]) =>
  vi.mocked(requireAuth).mockResolvedValue({ orgId: "org-1", userId: "u-1", role, email: "x@x.az", name: "X", hiddenModules } as never)

beforeEach(() => {
  vi.clearAllMocks()
  signIn("manager")
  vi.mocked(organizationHasModule).mockResolvedValue(true)
  db.company.findMany.mockResolvedValue([{ id: "co-1", name: "Kaspi" }])
  db.contact.findMany.mockResolvedValue([{ id: "ct-1", fullName: "Leyla", companyId: "co-1" }])
  db.deal.findMany.mockResolvedValue([{ id: "d-1", name: "400 palet", companyId: "co-1" }])
})

describe("the contract pickers' own list", () => {
  it("asks for contracts:read — not the CRM's companies or Sales' deals", async () => {
    await get()
    expect(vi.mocked(requireAuth).mock.calls[0].slice(1, 3)).toEqual(["contracts", "read"])
  })

  it("companies, people and deals of this organization, only what a picker shows", async () => {
    const json = await get()
    expect(json.data).toEqual({
      companies: [{ id: "co-1", name: "Kaspi" }],
      contacts: [{ id: "ct-1", fullName: "Leyla", companyId: "co-1" }],
      deals: [{ id: "d-1", name: "400 palet", companyId: "co-1" }],
    })
    expect(db.company.findMany.mock.calls[0][0]).toMatchObject({ where: { organizationId: "org-1" }, select: { id: true, name: true } })
    expect(db.deal.findMany.mock.calls[0][0].where).toEqual({ organizationId: "org-1" })
  })

  it("no Sales for the organization: no deals at all, and the picker is told so with null", async () => {
    vi.mocked(organizationHasModule).mockResolvedValue(false)
    const json = await get()
    expect(json.data.deals).toBeNull()
    expect(db.deal.findMany).not.toHaveBeenCalled()
    expect(json.data.companies).toHaveLength(1)
  })

  it("Sales hidden from this person: no deals either", async () => {
    signIn("manager", ["sales"])
    expect((await get()).data.deals).toBeNull()
  })

  it("a salesperson's deals go through the same owner filter as the deals list", async () => {
    signIn("sales")
    await get()
    expect(db.deal.findMany.mock.calls[0][0].where).toEqual({ organizationId: "org-1", assignedTo: "u-1" })
  })
})
