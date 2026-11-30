/**
 * /api/v1/contract-templates/starters — the ready-made templates on the
 * templates page (owner 2026-11-30). What is checked: a copy lands in the
 * caller's own organization as an ordinary template with the real text and
 * the questions' labels; a second copy does not collide with the first; a
 * person who may only read contracts cannot copy. Prisma and the session are
 * stand-ins; the ready-made texts are the real ones.
 */
import { describe, it, expect, vi, beforeEach } from "vitest"
import { NextRequest, NextResponse } from "next/server"

vi.mock("@/lib/prisma", () => ({
  prisma: { contractTemplate: { findMany: vi.fn(), create: vi.fn() } },
  logAudit: vi.fn(),
}))
vi.mock("@/lib/api-auth", () => ({
  requireAuth: vi.fn(),
  isAuthError: vi.fn((v: unknown) => v instanceof NextResponse),
}))

import { GET, POST } from "@/app/api/v1/contract-templates/starters/route"
import { prisma, logAudit } from "@/lib/prisma"
import { requireAuth } from "@/lib/api-auth"
import { STARTER_TEMPLATES } from "@/lib/clm/starter-templates"

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = prisma as any
const ORG = "org-1"

const post = (body: unknown) =>
  new NextRequest("http://localhost:3000/api/v1/contract-templates/starters", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(requireAuth).mockResolvedValue({ orgId: ORG, userId: "user-1", role: "manager", email: "m@x.az", name: "M" } as never)
  db.contractTemplate.findMany.mockResolvedValue([])
  db.contractTemplate.create.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({ id: "tpl-new", ...data }))
})

describe("GET /api/v1/contract-templates/starters", () => {
  it("lists the ready-made templates in the person's language, to anyone who may read contracts", async () => {
    const res = await GET(new NextRequest("http://localhost:3000/api/v1/contract-templates/starters?lang=ru"))
    expect(res.status).toBe(200)
    expect(vi.mocked(requireAuth).mock.calls[0].slice(1)).toEqual(["contracts", "read"])
    const { data } = await res.json()
    expect(data.starters).toHaveLength(STARTER_TEMPLATES.length)
    expect(data.starters[0]).toMatchObject({ key: "service", name: "Договор оказания услуг", clauseCount: 10 })
  })
})

describe("POST /api/v1/contract-templates/starters", () => {
  it("copies the ready-made text into the caller's organization as an ordinary template", async () => {
    const res = await POST(post({ key: "lease" }))
    expect(res.status).toBe(201)
    expect(vi.mocked(requireAuth).mock.calls[0].slice(1)).toEqual(["contracts", "write"])
    const lease = STARTER_TEMPLATES.find((s) => s.key === "lease")!
    const data = db.contractTemplate.create.mock.calls[0][0].data
    expect(data).toMatchObject({
      organizationId: ORG,
      slug: "lease",
      name: "İcarə müqaviləsi",
      defaultContractType: "lease",
      defaultDurationMonths: 12,
      version: 1,
      createdBy: "user-1",
    })
    expect(data.clauses).toEqual(lease.clauses)
    // the library keeps one label per question — the text's own language — and nothing of the three-language form
    const rent = (data.variables as Array<Record<string, unknown>>).find((v) => v.name === "monthly_rent")!
    expect(rent).toEqual({ name: "monthly_rent", type: "number", required: true, label: "Aylıq icarə haqqı" })
    expect(db.contractTemplate.findMany.mock.calls[0][0].where).toEqual({ organizationId: ORG, slug: { startsWith: "lease" } })
    expect(vi.mocked(logAudit).mock.calls[0].slice(0, 4)).toEqual([ORG, "create", "contract_template", "tpl-new"])
  })

  it("a second copy takes the next slug and says so in its name", async () => {
    db.contractTemplate.findMany.mockResolvedValue([{ slug: "lease" }, { slug: "lease-2" }, { slug: "lease-office" }])
    const res = await POST(post({ key: "lease" }))
    expect(res.status).toBe(201)
    expect(db.contractTemplate.create.mock.calls[0][0].data).toMatchObject({ slug: "lease-3", name: "İcarə müqaviləsi (3)" })
  })

  it("does not copy what is not a ready-made template, and writes nothing", async () => {
    let res = await POST(post({ key: "employment" }))
    expect(res.status).toBe(404)
    res = await POST(post({}))
    expect(res.status).toBe(400)
    expect(db.contractTemplate.create).not.toHaveBeenCalled()
  })

  it("someone who may not change contracts gets the refusal of the gate, and nothing is written", async () => {
    vi.mocked(requireAuth).mockResolvedValue(NextResponse.json({ error: "Forbidden" }, { status: 403 }) as never)
    const res = await POST(post({ key: "lease" }))
    expect(res.status).toBe(403)
    expect(db.contractTemplate.create).not.toHaveBeenCalled()
  })

  it("two people copying in the same second: the index refuses one, and it is told to try again", async () => {
    db.contractTemplate.create.mockRejectedValue(Object.assign(new Error("unique"), { code: "P2002" }))
    const res = await POST(post({ key: "lease" }))
    expect(res.status).toBe(409)
    expect(await res.json()).toMatchObject({ code: "SLUG_TAKEN" })
  })
})
