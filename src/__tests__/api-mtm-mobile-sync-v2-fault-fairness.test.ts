import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { NextRequest } from "next/server"

vi.mock("@/lib/prisma", async () => {
  const { makeMtmPrismaMock } = await import("./mocks/mtm-prisma")
  return { prisma: makeMtmPrismaMock() }
})
vi.mock("@/lib/mobile-auth", async () => {
  const { makeMobileAuthMock } = await import("./mocks/mobile-auth")
  return makeMobileAuthMock()
})
vi.mock("@/lib/mtm/mobile-sync-v2-rate-guard", () => ({ consumeMtmMobileSyncV2RateLimit: vi.fn() }))

import { GET as routes } from "@/app/api/v2/mtm/mobile/sync/routes/route"
import { prisma } from "@/lib/prisma"
import { resolveMobileAuth } from "@/lib/mobile-auth"
import { consumeMtmMobileSyncV2RateLimit } from "@/lib/mtm/mobile-sync-v2-rate-guard"
import { mobileSyncV2RouteHorizon, mobileSyncV2WorkdayHorizon, nextMobileSyncV2DeltaCursor, readMobileSyncV2Cursor } from "@/lib/mtm/mobile-sync-v2"

type Stream = "routes" | "workforce"
const allowed = { allowed: true, retryAfterSeconds: 0, unavailable: false }
const denied = { allowed: false, retryAfterSeconds: 17, unavailable: false }
const unavailable = { allowed: false, retryAfterSeconds: 1, unavailable: true }
const context = (stream: Stream) => ({ organizationId: "org-fault", agentId: "agent-fault", deviceId: "device-fault", stream })
const auth = (routeField = true, workforceHrm = true) => ({ orgId: "org-fault", agentId: "agent-fault", userId: "user-fault", role: "AGENT", tenantCapabilities: { routeField, workforceHrm } })
function cursor(stream: Stream, revision = 0) {
  return nextMobileSyncV2DeltaCursor({ context: context(stream), revision: BigInt(revision), scopeRevision: BigInt(0),
    horizonKey: stream === "routes" ? mobileSyncV2RouteHorizon("Asia/Baku").key : mobileSyncV2WorkdayHorizon().key })
}
function request(stream: Stream, token = cursor(stream), limit = 1) {
  return new NextRequest(`http://localhost/api/v2/mtm/mobile/sync/${stream}?cursor=${encodeURIComponent(token)}&limit=${limit}`, {
    headers: { Authorization: "Bearer synthetic-token", "x-field-device-id": "device-fault" },
  })
}
beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(resolveMobileAuth).mockResolvedValue(auth() as never)
  vi.mocked(prisma.organization.findFirst).mockResolvedValue({ id: "org-fault", plan: "enterprise", addons: [], features: [], modules: { mtm: true, "workforce-hrm": true } } as never)
  vi.mocked(prisma.mtmMobileSyncCohort.findFirst).mockResolvedValue({ id: "cohort" } as never)
  vi.mocked(prisma.mtmMobileSyncStream.findUnique).mockImplementation(async (args: { where: { organizationId_stream: { stream: string } } }) => ({ revision: BigInt(args.where.organizationId_stream.stream === "routes" ? 7 : 13), retentionFloorRevision: BigInt(0) }) as never)
  vi.mocked(prisma.mtmMobileSyncChange.findMany).mockResolvedValue([])
  vi.mocked(prisma.mtmRoute.findMany).mockResolvedValue([])
  vi.mocked(prisma.mtmAgentWorkday.findMany).mockResolvedValue([])
  vi.mocked(prisma.mtmSetting.findMany).mockResolvedValue([])
  vi.mocked(prisma.$queryRaw).mockResolvedValue([{ scopeRevision: BigInt(0), leaseToken: "claimed" }] as never)
  vi.mocked(consumeMtmMobileSyncV2RateLimit).mockResolvedValue(allowed)
})
afterEach(() => vi.restoreAllMocks())

// The HRM stream itself left the program with the withdrawn HRM (2026-12-25); a phone may still hold its cursor.
describe("the routes stream under faults, with actual cursor sealing", () => {
  it("does not advance the cursor through 503/429 bursts before a successful retry", async () => {
    const original = cursor("routes", 2)
    for (const failure of [unavailable, unavailable, denied, denied]) {
      vi.mocked(consumeMtmMobileSyncV2RateLimit).mockResolvedValue(failure)
      vi.mocked(prisma.mtmMobileSyncChange.findMany).mockClear()
      const response = await routes(request("routes", original))
      expect(response.status).toBe(failure.unavailable ? 503 : 429)
      expect(Number(response.headers.get("Retry-After"))).toBe(failure.unavailable ? 5 : 17)
      expect(await response.json()).not.toHaveProperty("nextCursor")
      expect(prisma.mtmMobileSyncChange.findMany).not.toHaveBeenCalled()
      expect(readMobileSyncV2Cursor(original, context("routes"))).toMatchObject({ revision: "2" })
    }
    vi.mocked(consumeMtmMobileSyncV2RateLimit).mockResolvedValue(allowed)
    const recovered = await routes(request("routes", original))
    expect(recovered.status).toBe(200)
    expect(readMobileSyncV2Cursor((await recovered.json()).nextCursor, context("routes"))).toMatchObject({ revision: "7" })
  })

  it("rejects another stream's genuine cursor before reading stream state", async () => {
    const response = await routes(request("routes", cursor("workforce")))
    expect(response.status).toBe(400)
    expect(await response.json()).toMatchObject({ code: "MOBILE_SYNC_V2_CURSOR_INVALID" })
    expect(prisma.mtmMobileSyncStream.findUnique).not.toHaveBeenCalled()
    expect(prisma.mtmMobileSyncChange.findMany).not.toHaveBeenCalled()
    expect(prisma.mtmMobileSyncSnapshotItem.findMany).not.toHaveBeenCalled()
  })

  it.each([[false, false], [false, true], [true, false], [true, true]])("Routes=%s HRM=%s denies an absent capability before the guard", async (routeField, workforceHrm) => {
    vi.mocked(resolveMobileAuth).mockResolvedValue(auth(routeField, workforceHrm) as never)
    vi.mocked(consumeMtmMobileSyncV2RateLimit).mockResolvedValue(unavailable)
    const response = await routes(request("routes"))
    expect(response.status).toBe(routeField ? 503 : 403)
    expect(consumeMtmMobileSyncV2RateLimit).toHaveBeenCalledTimes(routeField ? 1 : 0)
    expect(prisma.mtmMobileSyncChange.findMany).not.toHaveBeenCalled()
  })
})
