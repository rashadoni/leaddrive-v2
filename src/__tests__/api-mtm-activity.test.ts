/**
 * Activity route (F-31 + F-32 + F-33) — regression net.
 *
 * Before: action filter mapped CHECK_IN → "VISIT_CHECK_IN" but writers
 * emit "CHECK_IN", so the type filter returned 0 rows. KPI counted by
 * mtmVisit.status — once a visit checked out, the CHECK_IN count
 * dropped to zero. Agent column showed "—" because findMany skipped
 * the now-existing agent relation.
 *
 * This file locks the contract:
 *   • KPI counts come from mtm_audit_logs by action (not mtmVisit.status)
 *   • Action filter maps to writer-emitted names (CHECK_IN, not VISIT_CHECK_IN)
 *   • findMany includes the agent relation so name resolves UI-side
 *   • type=TASK fans out into the full action set
 */

import { describe, it, expect, vi, beforeEach } from "vitest"
import { NextRequest } from "next/server"

vi.mock("@/lib/prisma", async () => {
  const { makeMtmPrismaMock } = await import("./mocks/mtm-prisma")
  return { prisma: makeMtmPrismaMock() }
})

vi.mock("@/lib/api-auth", () => ({
  requireAuth: vi.fn(),
  isAuthError: (value: unknown) => value instanceof Response,
}))

import { GET } from "@/app/api/v1/mtm/activity/route"
import { activityPeriodStart, MAX_PAGE_LIMIT, VIEWER_READ_ACTION_SUFFIXES } from "@/app/api/v1/mtm/activity/_constants"
import { prisma } from "@/lib/prisma"
import { resetMtmFieldScopeMemo } from "@/lib/mtm/field-access"
import { requireAuth } from "@/lib/api-auth"

const ORG = "org-1"
// The contract tests below run as a web admin (organization-wide scope); the
// "field scope" block at the end pins what a manager and others see.
const AUTH = { orgId: ORG, userId: "admin-user", role: "admin", email: "admin@example.com", name: "Admin" }
const MANAGER_AUTH = { orgId: ORG, userId: "manager-user", role: "manager", email: "manager@example.com", name: "Manager" }

/** A web manager whose MTM card is a MANAGER with one direct report, agent-1. */
function linkManagerCard() {
  vi.mocked(requireAuth).mockResolvedValue(MANAGER_AUTH as never)
  vi.mocked(prisma.mtmAgent.findFirst).mockResolvedValue({
    id: "mgr-1", role: "MANAGER", canPlanOwnRoutes: true, canSelfPublishRoutes: false,
  } as never)
  vi.mocked(prisma.mtmAgent.findUnique).mockResolvedValue({ id: "mgr-1", teamId: null } as never)
  vi.mocked(prisma.mtmAgent.findMany).mockResolvedValueOnce([{ id: "agent-1" }] as never)
}
const BOTH_PRODUCTS = {
  plan: "starter",
  addons: [],
  features: ["mtm", "workforce-hrm"],
  modules: { mtm: true, "workforce-hrm": true },
}

function makeReq(url: string): NextRequest {
  return new NextRequest(new URL(url, "http://localhost:3000"))
}

beforeEach(() => {
  vi.clearAllMocks()
  // Route tests reuse user ids with different cards; never serve a memoized actor.
  resetMtmFieldScopeMemo()
  vi.mocked(requireAuth).mockResolvedValue(AUTH as never)
  // Default count to 0 unless a test overrides
  vi.mocked(prisma.mtmAuditLog.count).mockResolvedValue(0)
  vi.mocked(prisma.mtmAuditLog.findMany).mockResolvedValue([])
  vi.mocked(prisma.organization.findUnique).mockResolvedValue(BOTH_PRODUCTS as never)
  vi.mocked(prisma.mtmAgent.findFirst).mockResolvedValue(null as never)
  vi.mocked(prisma.mtmAgent.findUnique).mockResolvedValue(null as never)
  vi.mocked(prisma.mtmAgent.findMany).mockResolvedValue([] as never)
})

describe("GET /api/v1/mtm/activity", () => {
  it("returns 401 when unauthenticated", async () => {
    vi.mocked(requireAuth).mockResolvedValue(Response.json({ error: "Unauthorized" }, { status: 401 }) as never)
    const res = await GET(makeReq("/api/v1/mtm/activity"))
    expect(res.status).toBe(401)
  })

  it("excludes Workforce audit facts from a Routes-only tenant", async () => {
    vi.mocked(prisma.organization.findUnique).mockResolvedValue({
      ...BOTH_PRODUCTS,
      features: ["mtm"],
      modules: { mtm: true, "workforce-hrm": false },
    } as never)

    const response = await GET(makeReq("/api/v1/mtm/activity?period=all"))

    expect(response.status).toBe(200)
    const countWhere = (vi.mocked(prisma.mtmAuditLog.count).mock.calls[3][0] as any).where
    const listWhere = (vi.mocked(prisma.mtmAuditLog.findMany).mock.calls[0][0] as any).where
    expect(countWhere.NOT.OR).toEqual(expect.arrayContaining([
      { entity: { in: ["workday", "hrm_request"] } },
      { metadataKind: { in: ["workday_transition", "hrm_request_decision"] } },
    ]))
    expect(listWhere.NOT).toEqual(countWhere.NOT)
  })

  it("rejects the Route activity surface when Route & Field is disabled", async () => {
    vi.mocked(prisma.organization.findUnique).mockResolvedValue({
      ...BOTH_PRODUCTS,
      features: ["workforce-hrm"],
      modules: { mtm: false, "workforce-hrm": true },
    } as never)

    const response = await GET(makeReq("/api/v1/mtm/activity"))

    expect(response.status).toBe(403)
    expect(await response.json()).toMatchObject({ code: "TENANT_CAPABILITY_DISABLED", capabilityId: "route-field" })
    expect(prisma.mtmAuditLog.findMany).not.toHaveBeenCalled()
  })

  // ─── F-32: KPI from audit log, not from mtmVisit.status ────────────────
  describe("F-32 KPI counter — audit-log based", () => {
    it("counts CHECK_IN + CHECK_IN_FORCED under totalCheckIns", async () => {
      // 4 audit counts in order: check-ins, check-outs, all-activities, violations. Photos are counted from the
      // photos themselves (audit 2026-12-28: an app photo writes no audit line, and the header said 0).
      vi.mocked(prisma.mtmPhoto.count).mockResolvedValueOnce(2) // totalPhotos
      vi.mocked(prisma.mtmAuditLog.count)
        .mockResolvedValueOnce(7) // totalCheckIns
        .mockResolvedValueOnce(5) // totalCheckOuts
        .mockResolvedValueOnce(20) // totalActivities
        .mockResolvedValueOnce(3) // totalViolations (forced check-ins + failed logins)

      const res = await GET(makeReq("/api/v1/mtm/activity"))
      const json = await res.json()
      expect(res.status).toBe(200)
      expect(json.data.kpi).toEqual({
        totalActivities: 20,
        totalCheckIns: 7,
        totalCheckOuts: 5,
        totalPhotos: 2,
        totalViolations: 3,
      })

      // Inspect: the FIRST count call must target CHECK_IN + CHECK_IN_FORCED
      const firstCall = vi.mocked(prisma.mtmAuditLog.count).mock.calls[0][0] as any
      expect(firstCall.where.action.in).toEqual(
        expect.arrayContaining(["CHECK_IN", "CHECK_IN_FORCED"])
      )
      // The forced variant must be present — that's the compliance signal.
      expect(firstCall.where.action.in).toContain("CHECK_IN_FORCED")
    })

    it("scopes all KPI counts to the period + organizationId", async () => {
      await GET(makeReq("/api/v1/mtm/activity"))
      const calls = vi.mocked(prisma.mtmAuditLog.count).mock.calls
      // 4 audit KPI counts (check-ins, check-outs, all, violations), all scoped; photos from their own table
      expect(calls).toHaveLength(4 + 1) // 4 KPI + 1 list-count
      const photos = vi.mocked(prisma.mtmPhoto.count).mock.calls[0]?.[0] as any
      expect(photos.where.organizationId).toBe(ORG)
      expect(photos.where.createdAt.gte).toBeInstanceOf(Date)
      for (const [arg] of calls.slice(0, 4)) {
        const where = (arg as any).where
        expect(where.organizationId).toBe(ORG)
        expect(where.createdAt.gte).toBeInstanceOf(Date)
      }
    })
  })

  // ─── F-31: action filter maps to writer-emitted names ──────────────────
  describe("F-31 type filter — writer-action mapping", () => {
    it("type=CHECK_IN → action in [CHECK_IN, CHECK_IN_FORCED] (not VISIT_CHECK_IN)", async () => {
      await GET(makeReq("/api/v1/mtm/activity?type=CHECK_IN"))
      const findArgs = vi.mocked(prisma.mtmAuditLog.findMany).mock.calls[0][0] as any
      expect(findArgs.where.action.in).toEqual(["CHECK_IN", "CHECK_IN_FORCED"])
      // Regression guard: the OLD wrong key must NOT be present anywhere.
      expect(JSON.stringify(findArgs.where)).not.toContain("VISIT_CHECK_IN")
    })

    it("type=CHECK_OUT → action=CHECK_OUT (writer-aligned)", async () => {
      await GET(makeReq("/api/v1/mtm/activity?type=CHECK_OUT"))
      const findArgs = vi.mocked(prisma.mtmAuditLog.findMany).mock.calls[0][0] as any
      expect(findArgs.where.action).toBe("CHECK_OUT")
      expect(JSON.stringify(findArgs.where)).not.toContain("VISIT_CHECK_OUT")
    })

    it("type=PHOTO → action=PHOTO_UPLOAD", async () => {
      await GET(makeReq("/api/v1/mtm/activity?type=PHOTO"))
      const findArgs = vi.mocked(prisma.mtmAuditLog.findMany).mock.calls[0][0] as any
      expect(findArgs.where.action).toBe("PHOTO_UPLOAD")
    })

    it("type=TASK → all 4 lifecycle actions", async () => {
      await GET(makeReq("/api/v1/mtm/activity?type=TASK"))
      const findArgs = vi.mocked(prisma.mtmAuditLog.findMany).mock.calls[0][0] as any
      expect(findArgs.where.action.in).toEqual(
        expect.arrayContaining(["TASK_CREATE", "TASK_UPDATE", "TASK_COMPLETE", "TASK_DELETE"])
      )
    })

    it("type=CHECK_IN_FORCED → action=CHECK_IN_FORCED only (compliance lens)", async () => {
      await GET(makeReq("/api/v1/mtm/activity?type=CHECK_IN_FORCED"))
      const findArgs = vi.mocked(prisma.mtmAuditLog.findMany).mock.calls[0][0] as any
      // The forced-only filter must NOT include regular CHECK_IN — the
      // whole point is to isolate bypass events.
      expect(findArgs.where.action).toBe("CHECK_IN_FORCED")
    })

    it("no type → no action filter (returns everything in org)", async () => {
      await GET(makeReq("/api/v1/mtm/activity"))
      const findArgs = vi.mocked(prisma.mtmAuditLog.findMany).mock.calls[0][0] as any
      expect(findArgs.where.action).toBeUndefined()
      expect(findArgs.where.organizationId).toBe(ORG)
    })

    it("unknown type → no action filter (defensive: not silent error)", async () => {
      await GET(makeReq("/api/v1/mtm/activity?type=BOGUS"))
      const findArgs = vi.mocked(prisma.mtmAuditLog.findMany).mock.calls[0][0] as any
      expect(findArgs.where.action).toBeUndefined()
    })
  })

  // ─── F-33: agent relation included so UI shows the name ────────────────
  describe("F-33 agent JOIN — name resolves UI-side", () => {
    it("findMany includes the agent relation with id+name+avatar select", async () => {
      await GET(makeReq("/api/v1/mtm/activity"))
      const findArgs = vi.mocked(prisma.mtmAuditLog.findMany).mock.calls[0][0] as any
      expect(findArgs.include).toEqual({
        agent: { select: { id: true, name: true, avatar: true } },
      })
    })

    it("returned logs carry agent.name when present (not '—')", async () => {
      vi.mocked(prisma.mtmAuditLog.findMany).mockResolvedValue([
        {
          id: "log-1",
          action: "CHECK_IN",
          entity: "visit",
          agentId: "agent-1",
          agent: { id: "agent-1", name: "Farid Aliyev" },
          createdAt: new Date(),
        } as any,
      ])
      vi.mocked(prisma.mtmAuditLog.count).mockResolvedValue(1)

      const res = await GET(makeReq("/api/v1/mtm/activity"))
      const json = await res.json()
      expect(json.data.logs[0].agent.name).toBe("Farid Aliyev")
    })
  })

  describe("pagination", () => {
    it("respects page + limit (50 default)", async () => {
      await GET(makeReq("/api/v1/mtm/activity?page=2&limit=25"))
      const findArgs = vi.mocked(prisma.mtmAuditLog.findMany).mock.calls[0][0] as any
      expect(findArgs.skip).toBe(25)
      expect(findArgs.take).toBe(25)
    })

    it("caps limit at MAX_PAGE_LIMIT (no DOS via ?limit=10000)", async () => {
      // Pin to the exported constant so bumping the cap in route.ts also
      // updates the test in one place.
      expect(MAX_PAGE_LIMIT).toBeGreaterThan(0)
      await GET(makeReq("/api/v1/mtm/activity?limit=10000"))
      const findArgs = vi.mocked(prisma.mtmAuditLog.findMany).mock.calls[0][0] as any
      expect(findArgs.take).toBe(MAX_PAGE_LIMIT)
    })

    it("orderBy createdAt desc — newest first in feed", async () => {
      await GET(makeReq("/api/v1/mtm/activity"))
      const findArgs = vi.mocked(prisma.mtmAuditLog.findMany).mock.calls[0][0] as any
      expect(findArgs.orderBy).toEqual({ createdAt: "desc" })
    })
  })

  describe("field scope (audit 2026-09-14)", () => {
    it("limits a manager's feed and every counter to their agents", async () => {
      linkManagerCard()
      const res = await GET(makeReq("/api/v1/mtm/activity?period=all"))
      expect(res.status).toBe(200)
      const scoped = { in: ["agent-1", "mgr-1"] }
      for (const [arg] of vi.mocked(prisma.mtmAuditLog.count).mock.calls) {
        expect((arg as any).where.agentId).toEqual(scoped)
      }
      expect((vi.mocked(prisma.mtmAuditLog.findMany).mock.calls[0][0] as any).where.agentId).toEqual(scoped)
    })

    it("accepts an agent filter inside the scope", async () => {
      linkManagerCard()
      const res = await GET(makeReq("/api/v1/mtm/activity?agentId=agent-1"))
      expect(res.status).toBe(200)
      expect((vi.mocked(prisma.mtmAuditLog.findMany).mock.calls[0][0] as any).where.agentId).toBe("agent-1")
    })

    it("rejects an agent of another team", async () => {
      linkManagerCard()
      const res = await GET(makeReq("/api/v1/mtm/activity?agentId=agent-other-team"))
      expect(res.status).toBe(403)
      expect(await res.json()).toMatchObject({ code: "MTM_AGENT_OUT_OF_SCOPE" })
      expect(prisma.mtmAuditLog.findMany).not.toHaveBeenCalled()
    })

    it("refuses a web manager without an MTM card instead of showing the company", async () => {
      vi.mocked(requireAuth).mockResolvedValue(MANAGER_AUTH as never)
      const res = await GET(makeReq("/api/v1/mtm/activity"))
      expect(res.status).toBe(403)
      expect(await res.json()).toMatchObject({ code: "MTM_FIELD_SCOPE_REQUIRED" })
      expect(prisma.mtmAuditLog.count).not.toHaveBeenCalled()
    })

    it("keeps the admin feed organization-wide", async () => {
      await GET(makeReq("/api/v1/mtm/activity"))
      expect((vi.mocked(prisma.mtmAuditLog.findMany).mock.calls[0][0] as any).where.agentId).toBeUndefined()
      expect(prisma.mtmAgent.findFirst).not.toHaveBeenCalled()
    })
  })
})

// ─── Prod 2026-09-14: a feed an office manager can read ──────────────────────
describe("GET /api/v1/mtm/activity — manager feed (2026-09-14)", () => {
  it("excludes viewer read events (*_READ, *_VIEW) from the feed and every counter", async () => {
    await GET(makeReq("/api/v1/mtm/activity?period=7d"))
    const wheres = [
      ...vi.mocked(prisma.mtmAuditLog.count).mock.calls.map(([arg]) => (arg as any).where),
      (vi.mocked(prisma.mtmAuditLog.findMany).mock.calls[0][0] as any).where,
    ]
    for (const where of wheres) {
      expect(where.AND).toEqual(expect.arrayContaining([
        // The underscore is escaped: bare, LIKE takes it for any character and PHOTO_REVIEW goes too — which only a
        // database shows (mtm-joint-visit-postgres.test.ts).
        { NOT: { action: { endsWith: "\\_READ" } } },
        { NOT: { action: { endsWith: "\\_VIEW" } } },
        { action: { notIn: ["ROUTE_TRAVEL_PREVIEW"] } },
      ]))
    }
    // GPS_HISTORY_VIEW and WEEK_GPS_LATEST_READ — the two names seen on prod.
    const excluded = (action: string) => VIEWER_READ_ACTION_SUFFIXES.some((suffix) => action.endsWith(suffix))
    expect(excluded("GPS_HISTORY_VIEW")).toBe(true)
    expect(excluded("WEEK_GPS_LATEST_READ")).toBe(true)
    expect(excluded("CHECK_IN")).toBe(false)
    expect(excluded("PHOTO_REVIEW")).toBe(false)
  })

  it("starts 'today' at the organization's midnight, not the server's", async () => {
    vi.useFakeTimers({ toFake: ["Date"] })
    try {
      // 00:30 on 15 September in Baku (UTC+4) is still 14 September in UTC.
      vi.setSystemTime(new Date("2026-09-14T20:30:00.000Z"))
      vi.mocked(prisma.mtmSetting.findMany).mockResolvedValue([{ key: "timezone", value: "Asia/Baku" }] as never)
      await GET(makeReq("/api/v1/mtm/activity?period=today"))
      const where = (vi.mocked(prisma.mtmAuditLog.count).mock.calls[0][0] as any).where
      expect(where.createdAt.gte.toISOString()).toBe("2026-09-14T20:00:00.000Z")
    } finally {
      vi.useRealTimers()
      vi.mocked(prisma.mtmSetting.findMany).mockResolvedValue([] as never)
    }
  })

  it("activityPeriodStart covers 7 and 30 local days and 'all'", () => {
    const now = new Date("2026-09-14T10:00:00.000Z")
    expect(activityPeriodStart("7d", now, "Asia/Baku")?.toISOString()).toBe("2026-09-07T20:00:00.000Z")
    expect(activityPeriodStart("30d", now, "Asia/Baku")?.toISOString()).toBe("2026-08-15T20:00:00.000Z")
    expect(activityPeriodStart("all", now, "Asia/Baku")).toBeNull()
  })

  it("names the customer and links the visit/route on each row", async () => {
    vi.mocked(prisma.mtmAuditLog.findMany).mockResolvedValue([
      { id: "l1", action: "CHECK_IN", entity: "visit", entityId: "v-1", newData: { customerName: "Aptek 24", routeId: "r-1" }, createdAt: new Date() },
      { id: "l2", action: "CHECK_OUT", entity: "visit", entityId: "v-2", newData: { duration: 12 }, createdAt: new Date() },
      { id: "l3", action: "CHECK_IN", entity: "visit", entityId: "v-3", newData: { customerId: "c-3" }, createdAt: new Date() },
      { id: "l4", action: "ROUTE_COMPLETE", entity: "route", entityId: "r-9", newData: {}, createdAt: new Date() },
    ] as never)
    vi.mocked(prisma.mtmCustomer.findMany).mockResolvedValue([{ id: "c-3", name: "Klinika" }] as never)
    vi.mocked(prisma.mtmVisit.findMany).mockResolvedValue([{ id: "v-2", customer: { name: "Zeytun" } }] as never)

    const json = await (await GET(makeReq("/api/v1/mtm/activity"))).json()

    expect(json.data.logs.map((log: any) => log.subject)).toEqual([
      { customerName: "Aptek 24", visitId: "v-1", routeId: "r-1" },
      { customerName: "Zeytun", visitId: "v-2", routeId: null },
      { customerName: "Klinika", visitId: "v-3", routeId: null },
      { customerName: null, visitId: null, routeId: "r-9" },
    ])
    expect((vi.mocked(prisma.mtmCustomer.findMany).mock.calls[0][0] as any).where.organizationId).toBe(ORG)
    expect((vi.mocked(prisma.mtmVisit.findMany).mock.calls[0][0] as any).where.organizationId).toBe(ORG)
    expect(json.data.timezone).toBe("Asia/Baku")
  })

  // The live map's card shows one employee's own events of today. Asked for as
  // «the newest fifty rows of any kind» and filtered in the browser, a morning
  // of visits was pushed off the page by the afternoon's photos and visit
  // steps — and the card called what was left «события сегодня» (review of the
  // card, 2026-10-09). The filter is the server's, so the page counts his events.
  describe("type=FIELD_DAY — one employee's own day for the live map's card", () => {
    /** The journal query as far as these cases read it. */
    type FieldDayWhere = {
      action?: string | { in?: string[] }
      agentId?: string
      organizationId?: string
      createdAt?: { gte?: unknown }
      NOT?: unknown
    }
    const at = (minute: number) => new Date(Date.UTC(2026, 9, 9, 6, minute))
    const OWN = [
      { id: "own-1", action: "WORKDAY_START", createdAt: at(0) },
      { id: "own-2", action: "CHECK_IN", createdAt: at(5) },
      { id: "own-3", action: "CHECK_OUT", createdAt: at(30) },
      { id: "own-4", action: "ROUTE_ADDITION_REQUEST", createdAt: at(40) },
    ]
    // Seventy newer rows that are his too, but not «what he did»: photos, visit steps, an office edit.
    const NOISE = Array.from({ length: 70 }, (_unused, index) => ({
      id: `noise-${index}`,
      action: ["PHOTO_UPLOAD", "VISIT_ACTION_COMPLETE", "ROUTE_UPDATE", "MOBILE_LOGIN"][index % 4],
      createdAt: at(60 + index),
    }))
    const JOURNAL = [...OWN, ...NOISE].map((row) => ({ ...row, organizationId: ORG, agentId: "agent-1", entity: null, entityId: null, newData: null, oldData: null }))

    /** The journal as the database would answer the route's own query: its action filter, newest first, its page. */
    type JournalQuery = { where?: FieldDayWhere; skip?: number; take?: number }
    function answerFromJournal() {
      const allowed = (where: FieldDayWhere | undefined, row: { action: string }) => {
        const filter = where?.action
        if (!filter) return true
        if (typeof filter === "string") return row.action === filter
        return Array.isArray(filter.in) ? filter.in.includes(row.action) : true
      }
      vi.mocked(prisma.mtmAuditLog.findMany).mockImplementation((async (args: JournalQuery) =>
        JOURNAL.filter((row) => allowed(args.where, row))
          .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
          .slice(args.skip ?? 0, (args.skip ?? 0) + (args.take ?? JOURNAL.length))) as never)
      vi.mocked(prisma.mtmAuditLog.count).mockImplementation((async (args: JournalQuery) =>
        JOURNAL.filter((row) => allowed(args.where, row)).length) as never)
    }
    const queriedWhere = () => vi.mocked(prisma.mtmAuditLog.findMany).mock.calls[0]?.[0]?.where as unknown as FieldDayWhere

    it("returns the morning's own events although seventy newer rows of other kinds are in the journal", async () => {
      answerFromJournal()
      const json = await (await GET(makeReq("/api/v1/mtm/activity?agentId=agent-1&period=today&type=FIELD_DAY&limit=50"))).json()
      expect(json.data.logs.map((log: { id: string }) => log.id)).toEqual(["own-4", "own-3", "own-2", "own-1"])
      expect(json.data.total).toBe(4)

      // The same page without the filter is what the card used to be given: none of his own events.
      const unfiltered = await (await GET(makeReq("/api/v1/mtm/activity?agentId=agent-1&period=today&limit=50"))).json()
      expect(unfiltered.data.logs.filter((log: { id: string }) => log.id.startsWith("own-"))).toEqual([])
    })

    it("picks exactly the card's own list of actions, and keeps the agent, the period and the scope in the query", async () => {
      const { LIVE_MAP_AGENT_EVENT_ACTIONS } = await import("@/lib/mtm/live-map-agent-events")
      await GET(makeReq("/api/v1/mtm/activity?agentId=agent-1&period=today&type=FIELD_DAY"))
      const where = queriedWhere()
      expect(where.action).toEqual({ in: [...LIVE_MAP_AGENT_EVENT_ACTIONS] })
      expect(where.agentId).toBe("agent-1")
      expect(where.organizationId).toBe(ORG)
      expect(where.createdAt?.gte).toBeInstanceOf(Date)
      // Office actions about him are not in the list.
      expect(LIVE_MAP_AGENT_EVENT_ACTIONS).not.toContain("ROUTE_UPDATE")
      expect(LIVE_MAP_AGENT_EVENT_ACTIONS).not.toContain("WORKDAY_REOPEN")
    })

    it("draws no cards, so it runs no card counts — one page and its total", async () => {
      const json = await (await GET(makeReq("/api/v1/mtm/activity?agentId=agent-1&period=today&type=FIELD_DAY"))).json()
      expect(vi.mocked(prisma.mtmAuditLog.count)).toHaveBeenCalledTimes(1)
      expect(json.data.kpi).toEqual({ totalActivities: 0, totalCheckIns: 0, totalCheckOuts: 0, totalPhotos: 0, totalViolations: 0 })
      // The journal page itself is charged as before.
      vi.mocked(prisma.mtmAuditLog.count).mockClear()
      await GET(makeReq("/api/v1/mtm/activity?agentId=agent-1&period=today"))
      expect(vi.mocked(prisma.mtmAuditLog.count)).toHaveBeenCalledTimes(5)
    })

    it("still withholds shift events from a tenant without Workforce, and still refuses an agent of another team", async () => {
      vi.mocked(prisma.organization.findUnique).mockResolvedValue({
        plan: "starter", addons: [], features: ["mtm"], modules: { mtm: true, "workforce-hrm": false },
      } as never)
      await GET(makeReq("/api/v1/mtm/activity?agentId=agent-1&period=today&type=FIELD_DAY"))
      expect(JSON.stringify(queriedWhere().NOT)).toContain("WORKDAY_START")

      vi.mocked(prisma.organization.findUnique).mockResolvedValue(BOTH_PRODUCTS as never)
      linkManagerCard()
      const refused = await GET(makeReq("/api/v1/mtm/activity?agentId=agent-9&period=today&type=FIELD_DAY"))
      expect(refused.status).toBe(403)
    })
  })

  it("type=ROUTE filters route start/completion", async () => {
    await GET(makeReq("/api/v1/mtm/activity?type=ROUTE"))
    expect((vi.mocked(prisma.mtmAuditLog.findMany).mock.calls[0][0] as any).where.action).toEqual({ in: ["ROUTE_START", "ROUTE_COMPLETE"] })
  })
})

/**
 * Audit 2026-09-21: 96 rows, each «? · Действие · Система · Запись». The
 * journal did not say who acted when the actor was in the office.
 */
describe("GET /api/v1/mtm/activity — who acted (2026-09-21)", () => {
  it("names the office user from actorUserId, from a settings payload and from an assignment", async () => {
    vi.mocked(prisma.mtmAuditLog.findMany).mockResolvedValue([
      { id: "log-1", action: "CUSTOMER_UPDATE", entity: "customer", entityId: "cust-1", agentId: null, agent: null, actorUserId: "user-a", newData: { latitude: 1 }, oldData: null, createdAt: new Date() },
      { id: "log-2", action: "SETTINGS_UPDATE", entity: "settings", entityId: null, agentId: null, agent: null, actorUserId: null, newData: { actor: { userId: "user-b", role: "admin" } }, oldData: null, createdAt: new Date() },
      { id: "log-3", action: "FIELD_ASSIGNMENT_UPSERT", entity: "customer_assignment", entityId: "as-1", agentId: null, agent: null, actorUserId: null, newData: { assignedBy: "user-a" }, oldData: null, createdAt: new Date() },
      { id: "log-4", action: "MESSAGE_BROADCAST", entity: "message_thread", entityId: "th-1", agentId: null, agent: null, actorUserId: null, newData: { recipientAgentIds: ["a", "b"] }, oldData: null, createdAt: new Date() },
    ] as never)
    vi.mocked(prisma.mtmCustomer.findMany).mockResolvedValue([{ id: "cust-1", name: "Zeytun Aptek" }] as never)
    vi.mocked(prisma.user.findMany).mockResolvedValue([
      { id: "user-a", name: "Rashad Rahimov", email: "r@example.com" },
      { id: "user-b", name: "", email: "office@example.com" },
    ] as never)

    const body = await (await GET(makeReq("/api/v1/mtm/activity?period=7d"))).json()
    const logs = body.data.logs

    expect(logs[0].actor).toEqual({ userId: "user-a", name: "Rashad Rahimov" })
    // A customer edit is about the customer it names.
    expect(logs[0].subject.customerName).toBe("Zeytun Aptek")
    expect(logs[1].actor).toEqual({ userId: "user-b", name: "office@example.com" })
    expect(logs[2].actor).toEqual({ userId: "user-a", name: "Rashad Rahimov" })
    // Nobody recorded: no invented actor.
    expect(logs[3].actor).toBeNull()
    expect(prisma.user.findMany).toHaveBeenCalledWith({
      where: { organizationId: ORG, id: { in: ["user-a", "user-b"] } },
      select: { id: true, name: true, email: true },
    })
  })
})

/**
 * Review of 2026-10-10. A saved employee card leaves its labels and its map
 * colour in the journal: «before» of every save — even one that changed only a
 * phone number — and «after» when they were set. They are the managers' notes
 * about a person, so the journal is a second door to them, and it is opened by
 * the same wrapper that lets an integration key in.
 */
describe("GET /api/v1/mtm/activity — the labels and the map colour in a saved card's row", () => {
  type Shown = { entityId: string; oldData: Record<string, unknown> | null; newData: Record<string, unknown> | null }
  const person = (auth: typeof AUTH) => ({ ...auth, principalType: "session" as const })
  const cardSaved = (agentId: string, overrides: Record<string, unknown> = {}) => ({
    id: `log-${agentId}`,
    action: "AGENT_UPDATE",
    entity: "agent",
    entityId: agentId,
    agentId,
    metadataKind: "agent_update",
    actorUserId: null,
    agent: { id: agentId, name: "Field Agent", avatar: null },
    oldData: { name: "Field Agent", phone: "+10000000000", tags: ["стажёр", "ночная смена"], mapColor: "teal" },
    newData: { phone: "+10000000001", tags: ["резерв"], mapColor: "pink" },
    createdAt: new Date("2026-10-10T08:00:00.000Z"),
    ...overrides,
  })
  const shown = async (): Promise<{ logs: Shown[]; text: string }> => {
    const res = await GET(makeReq("/api/v1/mtm/activity?period=all"))
    expect(res.status).toBe(200)
    const body = await res.json()
    return { logs: body.data.logs as Shown[], text: JSON.stringify(body) }
  }
  const NOTES = ["стажёр", "ночная смена", "резерв", "teal", "pink"]

  it("shows an administrator at a browser what they were and what they became", async () => {
    vi.mocked(requireAuth).mockResolvedValue(person(AUTH) as never)
    vi.mocked(prisma.mtmAuditLog.findMany).mockResolvedValue([cardSaved("agent-1")] as never)

    const { logs } = await shown()

    expect(logs[0].oldData).toMatchObject({ tags: ["стажёр", "ночная смена"], mapColor: "teal" })
    expect(logs[0].newData).toMatchObject({ tags: ["резерв"], mapColor: "pink" })
  })

  it.each([
    ["an integration key", { ...AUTH, principalType: "api_key" as const }],
    // requireAuth always says what it authenticated; without the word it is not a person.
    ["a caller the route cannot tell from one", AUTH],
  ])("leaves them out of the row for %s, and keeps the rest of it", async (_who, auth) => {
    vi.mocked(requireAuth).mockResolvedValue(auth as never)
    vi.mocked(prisma.mtmAuditLog.findMany).mockResolvedValue([
      cardSaved("agent-1"),
      cardSaved("agent-2", { action: "AGENT_CREATE", oldData: null, newData: { name: "New Agent", role: "AGENT", tags: ["резерв"], mapColor: "pink" } }),
    ] as never)

    const { logs, text } = await shown()

    // The keys are gone, not emptied: «tags: []» would read as «the labels were taken off».
    expect(logs[0].oldData).toEqual({ name: "Field Agent", phone: "+10000000000" })
    expect(logs[0].newData).toEqual({ phone: "+10000000001" })
    expect(logs[1].oldData).toBeNull()
    expect(logs[1].newData).toEqual({ name: "New Agent", role: "AGENT" })
    for (const note of NOTES) expect(text, note).not.toContain(note)
  })

  it("shows a manager the rows about his people in full, and the rows about himself without them", async () => {
    linkManagerCard()
    vi.mocked(requireAuth).mockResolvedValue(person(MANAGER_AUTH) as never)
    vi.mocked(prisma.mtmAuditLog.findMany).mockResolvedValue([
      cardSaved("agent-1"),
      cardSaved("mgr-1", {
        oldData: { name: "Team Manager", tags: ["на испытательном сроке"], mapColor: "navy" },
        newData: { name: "Team Manager", tags: ["выговор"], mapColor: "black" },
      }),
    ] as never)

    const { logs, text } = await shown()

    expect(logs[0].oldData).toMatchObject({ tags: ["стажёр", "ночная смена"], mapColor: "teal" })
    expect(logs[0].newData).toMatchObject({ tags: ["резерв"], mapColor: "pink" })
    expect(logs[1].oldData).toEqual({ name: "Team Manager" })
    expect(logs[1].newData).toEqual({ name: "Team Manager" })
    for (const note of ["на испытательном сроке", "выговор", "navy", "black"]) expect(text, note).not.toContain(note)
  })

  it("shows a field employee signed in on the web the rows about himself without them", async () => {
    // His phone sign-in linked the card to his web login; his feed is his own rows.
    vi.mocked(requireAuth).mockResolvedValue(person({ ...AUTH, userId: "field-user", role: "sales" }) as never)
    vi.mocked(prisma.mtmAgent.findFirst).mockResolvedValue({
      id: "agent-1", role: "AGENT", canPlanOwnRoutes: true, canSelfPublishRoutes: false,
    } as never)
    vi.mocked(prisma.mtmAuditLog.findMany).mockResolvedValue([cardSaved("agent-1")] as never)

    const { logs, text } = await shown()

    const feedQuery = vi.mocked(prisma.mtmAuditLog.findMany).mock.calls[0][0] as unknown as { where: { agentId: unknown } }
    expect(feedQuery.where.agentId).toEqual({ in: ["agent-1"] })
    expect(logs[0].oldData).toEqual({ name: "Field Agent", phone: "+10000000000" })
    expect(logs[0].newData).toEqual({ phone: "+10000000001" })
    for (const note of NOTES) expect(text, note).not.toContain(note)
  })

  it("touches only the rows of an employee card — another record's own «tags» stay", async () => {
    vi.mocked(requireAuth).mockResolvedValue({ ...AUTH, principalType: "api_key" } as never)
    vi.mocked(prisma.mtmAuditLog.findMany).mockResolvedValue([
      cardSaved("cust-1", { action: "CUSTOMER_UPDATE", entity: "customer", agentId: null, agent: null, oldData: null, newData: { tags: ["аптека"], mapColor: "n/a" } }),
    ] as never)

    const { logs } = await shown()

    expect(logs[0].newData).toEqual({ tags: ["аптека"], mapColor: "n/a" })
  })
})
