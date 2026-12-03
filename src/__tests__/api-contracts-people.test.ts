/**
 * GET /api/v1/contracts/people — the contracts module's own list of our people (audit 2026-12-03, «договоры без
 * других модулей»): the deadline and clause pickers asked the boards' list and an organization with Contracts and no
 * boards got 403. contracts:read, no outside reviewer, and `opens` by the user's own module mask. Prisma and the
 * session are stand-ins; the mask is the real one.
 */
import { beforeEach, describe, expect, it, vi } from "vitest"
import { NextRequest, NextResponse } from "next/server"

vi.mock("@/lib/prisma", () => ({ prisma: { user: { findMany: vi.fn() } } }))
vi.mock("@/lib/api-auth", () => ({ requireAuth: vi.fn(), isAuthError: vi.fn((v: unknown) => v instanceof NextResponse) }))

import { GET } from "@/app/api/v1/contracts/people/route"
import { prisma } from "@/lib/prisma"
import { requireAuth } from "@/lib/api-auth"

const db = prisma as unknown as { user: { findMany: ReturnType<typeof vi.fn> } }

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(requireAuth).mockResolvedValue({ orgId: "org-1", userId: "u-1", role: "manager", email: "m@x.az", name: "M" } as never)
  db.user.findMany.mockResolvedValue([
    { id: "u-admin", name: "Admin", email: "a@x.az", role: "admin", hiddenModules: ["contracts"] },
    { id: "u-leyla", name: "Leyla", email: "l@x.az", role: "manager", hiddenModules: [] },
    { id: "u-kamal", name: "Kamal", email: "k@x.az", role: "sales", hiddenModules: ["contracts", "boards"] },
  ])
})

describe("the contracts module's people", () => {
  it("asks for contracts:read, not the boards' tasks", async () => {
    await GET(new NextRequest("http://localhost:3000/api/v1/contracts/people"))
    expect(vi.mocked(requireAuth).mock.calls[0].slice(1, 3)).toEqual(["contracts", "read"])
  })

  it("everyone working here, never an outside reviewer, each marked whether Contracts opens for them", async () => {
    const res = await GET(new NextRequest("http://localhost:3000/api/v1/contracts/people"))
    const json = await res.json()
    expect(db.user.findMany.mock.calls[0][0].where).toEqual({ organizationId: "org-1", isActive: true, role: { not: "reviewer" } })
    expect(json.data).toEqual([
      // an administrator's card never hides a module
      { id: "u-admin", name: "Admin", email: "a@x.az", opens: true },
      { id: "u-leyla", name: "Leyla", email: "l@x.az", opens: true },
      { id: "u-kamal", name: "Kamal", email: "k@x.az", opens: false },
    ])
  })
})
