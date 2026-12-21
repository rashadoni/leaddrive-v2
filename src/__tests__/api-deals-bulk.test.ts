import { describe, it, expect, vi, beforeEach } from "vitest"
import { NextResponse } from "next/server"

// Pattern mirrors api-tasks-bulk.test.ts — deals bulk endpoint exposes the
// same shape (`{ ids, action, value }`) so the front-end's EntityBulkBar
// can stay consistent across entities. See Roadmap #19 Phase B.
vi.mock("@/lib/prisma", () => ({
  prisma: {
    // Deal events read rows by raw SQL (src/lib/deals/deal-events.ts); none here, so no events.
    $queryRawUnsafe: vi.fn().mockResolvedValue([]),
    $executeRawUnsafe: vi.fn().mockResolvedValue(0),
    teamMessageFile: { findMany: vi.fn().mockResolvedValue([]) },
    deal: {
      findMany: vi.fn().mockResolvedValue([]),
      updateMany: vi.fn().mockResolvedValue({ count: 0 }),
      deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
    },
  },
  logAudit: vi.fn(),
}))

// A12 — update_stage records pipeline_stage_transitions (fire-and-forget).
// Mock the helper so the bulk test stays focused on routing + the args
// handed to the recorder; the recorder itself is unit-tested separately.
vi.mock("@/lib/revenue-intelligence/transition-recorder", () => ({
  recordStageTransitionsForDeals: vi.fn().mockResolvedValue(0),
  recordStageTransition: vi.fn().mockResolvedValue(0),
}))

// Delete branch fires clearTaskRelationsMany (fire-and-forget task back-ref cleanup,
// queries prisma.task — absent from this entity-only prisma mock). Pre-existing gap,
// not the codemod; mock it so the delete happy-path validates auth + org-scoped delete.
vi.mock("@/lib/tasks/clear-task-relations", () => ({
  clearTaskRelationsMany: vi.fn().mockResolvedValue(undefined),
}))

vi.mock("@/lib/api-auth", () => ({
  requireAuth: vi.fn(),
  isAuthError: vi.fn().mockImplementation((r: any) => r instanceof NextResponse),
}))

vi.mock("@/lib/webhooks", () => ({
  fireWebhooks: vi.fn().mockResolvedValue(undefined),
}))

// Roadmap C1.13: the two write actions run the shared command once per deal,
// so the route's contract is what it asks the command to do. The command's own
// behaviour — stage transitions, cashback, surveys, loyalty, notifications —
// is covered where the command is tested.
const commandMock = vi.hoisted(() => ({ updateDeal: vi.fn(async () => ({ entity: { id: "d1" } })) }))
vi.mock("@/lib/crm-commands/deal/update-deal", async (importOriginal) => {
  // The real error classes stay real: the route branches on them.
  const actual = await importOriginal<typeof import("@/lib/crm-commands/deal/update-deal")>()
  return { ...actual, updateDealCommand: commandMock.updateDeal }
})

import { POST } from "@/app/api/v1/deals/bulk/route"
import { prisma, logAudit } from "@/lib/prisma"
import { CrmCommandError } from "@/lib/crm-commands/errors"
import { DealStageValidationError } from "@/lib/crm-commands/deal/update-deal"
import { requireAuth, isAuthError } from "@/lib/api-auth"

function makeRequest(body: any) {
  return new Request("http://localhost/api/v1/deals/bulk", {
    method: "POST",
    body: JSON.stringify(body),
  }) as any
}

beforeEach(() => {
  commandMock.updateDeal.mockReset()
  commandMock.updateDeal.mockResolvedValue({ entity: { id: "d1" } })
  vi.clearAllMocks()
  vi.mocked(requireAuth).mockResolvedValue({ orgId: "org-1", userId: "u-1", role: "admin" } as any)
  vi.mocked(isAuthError).mockReturnValue(false)
})

describe("POST /api/v1/deals/bulk → action: delete", () => {
  it("re-checks deals:delete permission separately", async () => {
    // Route does ONE requireAuth (via withRlsAuth "deals","write") + an inline
    // checkPermission(auth.role,"deals","delete"). NOTE: "sales" now HAS deals:delete
    // in the permission matrix, so use "support" (deals:read, no delete) to exercise
    // the delete-gate. Real checkPermission runs (permissions lib not mocked) → 403.
    // requireAuth is mocked (returns the role) → the OUTER write-gate is mocked-through;
    // this test exercises only the inline delete-gate.
    vi.mocked(requireAuth).mockResolvedValue({ orgId: "org-1", userId: "u-1", role: "support" } as any)
    vi.mocked(isAuthError).mockReturnValue(false)

    const res = await POST(makeRequest({ ids: ["d1", "d2"], action: "delete" }))
    expect(res.status).toBe(403)
    expect(prisma.deal.deleteMany).not.toHaveBeenCalled()
  })

  it("deletes scoped by organizationId", async () => {
    const res = await POST(makeRequest({ ids: ["d1", "d2"], action: "delete" }))
    expect(res.status).toBe(200)
    expect(prisma.deal.deleteMany).toHaveBeenCalledOnce()
    const call = vi.mocked(prisma.deal.deleteMany).mock.calls[0][0] as any
    expect(call.where).toEqual({ id: { in: ["d1", "d2"] }, organizationId: "org-1" })
  })
})

describe("POST /api/v1/deals/bulk → action: update_stage", () => {
  it("requires value (returns 400 when missing)", async () => {
    const res = await POST(makeRequest({ ids: ["d1"], action: "update_stage" }))
    expect(res.status).toBe(400)
    const body = await res.json()
    expect(body.error).toContain("stage")
    expect(prisma.deal.updateMany).not.toHaveBeenCalled()
  })

  // Moving twenty deals into the won stage used to pay no cashback, send no
  // survey, award no loyalty and notify nobody — none of which is true of one
  // deal moved by hand. The command is what makes the two the same feature.
  it("runs the shared command once per deal, never a bare updateMany", async () => {
    const res = await POST(makeRequest({ ids: ["d1", "d2", "d3"], action: "update_stage", value: "NEGOTIATION" }))
    expect(res.status).toBe(200)
    expect(commandMock.updateDeal).toHaveBeenCalledTimes(3)
    expect(commandMock.updateDeal).toHaveBeenCalledWith(
      expect.objectContaining({ organizationId: "org-1", source: "rest" }),
      "d1",
      { stage: "NEGOTIATION" },
    )
    expect(prisma.deal.updateMany).not.toHaveBeenCalled()
    expect(await res.json()).toMatchObject({ affected: 3, failed: [] })
  })

  it("reports what actually moved, and what did not", async () => {
    commandMock.updateDeal
      .mockResolvedValueOnce({ entity: { id: "d1" } })
      .mockRejectedValueOnce(new CrmCommandError("NOT_FOUND", "Deal not found", 404))

    const res = await POST(makeRequest({ ids: ["d1", "d2"], action: "update_stage", value: "WON" }))
    expect(await res.json()).toMatchObject({ affected: 1, failed: [{ id: "d2", code: "NOT_FOUND" }] })
    expect(logAudit).toHaveBeenCalledWith(
      "org-1", "bulk_update", "deal", "d1,d2",
      expect.stringContaining("Moved 1 deals"),
      expect.objectContaining({ userId: "u-1" }),
    )
  })

  // A stage transition blocked by that stage's validation rules is a refusal,
  // not a silent skip: it comes back named.
  it("surfaces a stage the pipeline rules refuse", async () => {
    commandMock.updateDeal.mockRejectedValue(new DealStageValidationError([{ field: "valueAmount", message: "required" }]))
    const res = await POST(makeRequest({ ids: ["d1"], action: "update_stage", value: "WON" }))
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ affected: 0, failed: [{ id: "d1", code: "INTERNAL" }] })
  })
})

describe("POST /api/v1/deals/bulk → action: reassign", () => {
  it("assigns to specified user", async () => {
    const res = await POST(makeRequest({ ids: ["d1"], action: "reassign", value: "u-42" }))
    expect(res.status).toBe(200)
    expect(commandMock.updateDeal).toHaveBeenCalledWith(expect.anything(), "d1", { assignedTo: "u-42" })
  })

  it("unassigns when value is empty string (clear ownership)", async () => {
    const res = await POST(makeRequest({ ids: ["d1"], action: "reassign", value: "" }))
    expect(res.status).toBe(200)
    // `value: ""` → null on the DB (architect-cleared FK semantics)
    expect(commandMock.updateDeal).toHaveBeenCalledWith(expect.anything(), "d1", { assignedTo: null })
  })
})

describe("POST /api/v1/deals/bulk → validation", () => {
  it("rejects ids array > 100 (bulk-flood guard)", async () => {
    const ids = Array.from({ length: 101 }, (_, i) => `d${i}`)
    const res = await POST(makeRequest({ ids, action: "delete" }))
    expect(res.status).toBe(400)
  })

  it("rejects unknown action", async () => {
    const res = await POST(makeRequest({ ids: ["d1"], action: "nuke_everything" }))
    expect(res.status).toBe(400)
  })

  it("rejects empty ids array", async () => {
    const res = await POST(makeRequest({ ids: [], action: "delete" }))
    expect(res.status).toBe(400)
  })
})
