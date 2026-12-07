/**
 * The intake submissions queue — GET /api/v1/contract-intake-submissions: who sent each request is named by name.
 * `submittedBy` is a user id, and «Sorğular növbəsi» printed it as is (found filming the help video, 2026-12-07).
 */
import { beforeEach, describe, expect, it, vi } from "vitest"
import { NextRequest, NextResponse } from "next/server"

vi.mock("@/lib/prisma", () => ({
  prisma: {
    contractIntakeSubmission: { findMany: vi.fn(), count: vi.fn() },
    user: { findMany: vi.fn() },
  },
}))

vi.mock("@/lib/api-auth", () => ({
  getOrgId: vi.fn(),
  getSession: vi.fn(),
  orgHasModule: vi.fn(),
  moduleDisabledResponse: vi.fn(() => new NextResponse(JSON.stringify({ error: "Module disabled" }), { status: 403 })),
  requireAuth: vi.fn(),
  isAuthError: vi.fn((v: unknown) => v instanceof NextResponse),
}))

import { GET } from "@/app/api/v1/contract-intake-submissions/route"
import { prisma } from "@/lib/prisma"
import { getOrgId, getSession, orgHasModule } from "@/lib/api-auth"

const submission = (id: string, submittedBy: string | null) => ({
  id,
  organizationId: "org-1",
  status: "contract_created",
  submittedBy,
  submittedAt: new Date("2026-12-07T17:31:00Z"),
  form: { id: "form-1", name: "Xidmət müqaviləsi sorğusu", contractType: "service_agreement" },
  contract: { id: "c-1", contractNumber: "INT-00009", title: "Texniki xidmət", status: "pending_approval", valueAmount: "6000", currency: "AZN" },
})

const get = () => GET(new NextRequest(new URL("http://localhost:3000/api/v1/contract-intake-submissions?limit=50")), undefined as never)

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(getOrgId).mockResolvedValue("org-1")
  vi.mocked(getSession).mockResolvedValue({ userId: "user-1", orgId: "org-1", role: "admin" } as never)
  vi.mocked(orgHasModule).mockResolvedValue(true)
})

describe("GET /api/v1/contract-intake-submissions", () => {
  it("names who sent each request — a person of this organization, by name, or by e-mail without one", async () => {
    vi.mocked(prisma.contractIntakeSubmission.findMany).mockResolvedValue([
      submission("s-1", "user-nargiz"),
      submission("s-2", "user-noname"),
      submission("s-3", "user-gone"),
      submission("s-4", null),
    ] as never)
    vi.mocked(prisma.contractIntakeSubmission.count).mockResolvedValue(4 as never)
    vi.mocked(prisma.user.findMany).mockResolvedValue([
      { id: "user-nargiz", name: "Nərgiz Məmmədova", email: "nargiz@example.com" },
      { id: "user-noname", name: "  ", email: "kassa@example.com" },
    ] as never)

    const res = await get()
    expect(res.status).toBe(200)
    const rows = (await res.json()).data.submissions
    expect(rows.map((row: { submittedByName: string | null }) => row.submittedByName)).toEqual(["Nərgiz Məmmədova", "kassa@example.com", null, null])
    expect(rows[0].contract.valueAmount).toBe(6000)
    // only this organization's people are read, once for all the senders
    expect(prisma.user.findMany).toHaveBeenCalledTimes(1)
    expect(vi.mocked(prisma.user.findMany).mock.calls[0][0]).toMatchObject({ where: { organizationId: "org-1", id: { in: ["user-nargiz", "user-noname", "user-gone"] } } })
  })

  it("an empty queue reads no people", async () => {
    vi.mocked(prisma.contractIntakeSubmission.findMany).mockResolvedValue([] as never)
    vi.mocked(prisma.contractIntakeSubmission.count).mockResolvedValue(0 as never)
    expect((await get()).status).toBe(200)
    expect(prisma.user.findMany).not.toHaveBeenCalled()
  })
})
