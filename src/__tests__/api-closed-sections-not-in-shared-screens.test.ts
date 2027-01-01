import { beforeEach, describe, expect, it, vi } from "vitest"
import { NextRequest } from "next/server"

/**
 * Screens that answer out of several modules (the home page, the search, the calendar, the timeline) belong to none of
 * them, so no gate refused them: a support agent found leads, and anybody signed in read the salaries of
 * /api/v1/cost-model (2027-01-01). The role decides here with the real permission matrix.
 */
const calls = vi.hoisted(() => ({ made: [] as Array<{ model: string; method: string; args: Record<string, unknown> }> }))
vi.mock("@/lib/prisma", () => {
  const model = (name: string) => new Proxy({}, {
    get: (_t, method: string) => async (args: Record<string, unknown> = {}) => {
      calls.made.push({ model: name, method, args })
      if (method === "count") return 7
      if (method === "aggregate") return { _sum: { valueAmount: 900 }, _avg: {}, _count: 1 }
      if (method === "findFirst" || method === "findUnique") return null
      if (method === "groupBy") return name === "deal" ? [{ stage: "LEAD", _count: 7, _sum: { valueAmount: 900 } }] : []
      if (name === "lead" && method === "findMany") return [{ id: "l1", contactName: "Secret Lead", companyName: "X", score: 1, createdAt: new Date() }]
      return []
    },
  })
  const prisma: Record<string, unknown> = new Proxy({}, {
    get: (_t, name: string) => name === "then" ? undefined : name.startsWith("$") ? async () => [] : model(name),
  })
  return { prisma, default: prisma }
})
const session = vi.hoisted(() => ({ role: "support", hiddenModules: [] as string[] }))
const person = () => ({ orgId: "org-1", userId: "u1", role: session.role, hiddenModules: session.hiddenModules, email: "", name: "" })
vi.mock("@/lib/api-auth", () => ({
  getSession: vi.fn(async () => person()), getOrgId: vi.fn(async () => "org-1"),
  requireAuth: vi.fn(async () => person()), requireSessionAuth: vi.fn(async () => person()),
  isAuthError: (value: unknown) => value instanceof Response,
}))
vi.mock("@/lib/auth", () => ({ auth: vi.fn() }))
const costModel = vi.hoisted(() => vi.fn(async () => ({ grandTotalG: 555, summary: { totalRevenue: 1, totalMargin: 1, marginPct: 1, profitableClients: 1, lossClients: 0 }, clients: [] })))
vi.mock("@/lib/cost-model/db", () => ({ loadAndCompute: costModel }))
vi.mock("@/lib/ai/predictive", () => ({ generateRevenueForecast: vi.fn(async () => [{ month: "x" }]) }))

import { GET as executive } from "@/app/api/v1/dashboard/executive/route"
import { GET as search } from "@/app/api/v1/search/route"
import { GET as calendar } from "@/app/api/v1/calendar/agent/route"
import { GET as activities } from "@/app/api/v1/activities/route"
import { GET as costs } from "@/app/api/v1/cost-model/route"
import { GET as costClients } from "@/app/api/v1/cost-model/clients/route"

const as = (role: string, hiddenModules: string[] = []) => Object.assign(session, { role, hiddenModules })
const request = (path: string) => new NextRequest(`http://x/api/v1/${path}`)
const asked = (model: string, method = "findMany") => calls.made.filter((call) => call.model === model && call.method === method)
beforeEach(() => { calls.made.length = 0; costModel.mockClear() })

describe("the cost model", () => {
  it.each(["sales", "support", "ticketing"])("refuses %s before a single query", async (role) => {
    as(role)
    expect((await costs(request("cost-model"))).status).toBe(403)
    expect((await costClients(request("cost-model/clients"))).status).toBe(403)
    expect(asked("costEmployee")).toHaveLength(0)
  })
  it("answers a manager", async () => {
    as("manager")
    expect((await costs(request("cost-model"))).status).toBe(200)
  })
})

describe("the home page", () => {
  it("leaves out what a support agent cannot open, and says so", async () => {
    as("support")
    const { data } = await (await executive(request("dashboard/executive"))).json()
    expect(data.closed).toEqual(expect.arrayContaining(["leads", "profitability", "campaigns"]))
    expect(data.closed).not.toContain("tickets")
    expect(data.leads).toMatchObject({ total: 0, activeCount: 0, topScored: [] })
    expect(data.financial.monthlyCost).toBe(0)
    expect(costModel).not.toHaveBeenCalled()
    expect(JSON.stringify(data)).not.toContain("Secret Lead")
    expect(data.operations.openTickets).toBe(7)
  })
  it("shows no deal money to the ticket desk", async () => {
    as("ticketing")
    const { data } = await (await executive(request("dashboard/executive"))).json()
    expect(data.financial).toMatchObject({ monthlyRevenue: 0, pipelineValue: 0 })
    expect(data.pipeline).toMatchObject({ deals: 0, stages: [], recentDeals: [] })
    expect(data.forecast).toEqual([])
  })
  it("lists a salesperson's own deals by name, and everything to an administrator", async () => {
    as("sales")
    await executive(request("dashboard/executive"))
    const named = asked("deal").filter((call) => (call.args.select as Record<string, unknown> | undefined)?.name)
    expect(named.length).toBeGreaterThan(0)
    for (const call of named) expect(JSON.stringify(call.args.where)).toContain('"assignedTo":"u1"')
    as("admin")
    const { data } = await (await executive(request("dashboard/executive"))).json()
    expect(data.closed).toEqual([])
    expect(data.financial.monthlyCost).toBe(555)
  })
})

describe("the search", () => {
  it("does not look among leads for a support agent", async () => {
    as("support")
    const { data } = await (await search(request("search?q=secret"))).json()
    expect(asked("lead")).toHaveLength(0)
    expect(data).toEqual([])
  })
  it("looks only among a salesperson's own deals and leads", async () => {
    as("sales")
    await search(request("search?q=secret"))
    expect(JSON.stringify(asked("deal")[0].args.where)).toContain('"assignedTo":"u1"')
    const leadWhere = JSON.stringify(asked("lead")[0].args.where)
    expect(leadWhere).toContain('"assignedTo":"u1"')
    expect(leadWhere).toContain("contactName")
  })
  it("still respects a module hidden from the person", async () => {
    as("manager", ["sales"])
    await search(request("search?q=secret"))
    expect(asked("deal")).toHaveLength(0)
    expect(asked("company")).toHaveLength(1)
  })
})

it("the calendar asks for a section only when it is open, and for own tickets", async () => {
  as("support")
  await calendar(request("calendar/agent?from=2027-01-01&to=2027-01-07"))
  expect(JSON.stringify(asked("ticket")[0].args.where)).toContain("u1")
  calls.made.length = 0
  as("ticketing")
  await calendar(request("calendar/agent?from=2027-01-01&to=2027-01-07"))
  expect(asked("event")).toHaveLength(0)
})

it("the timeline drops rows about closed records and keeps rows about none", async () => {
  as("support")
  await activities(request("activities?relatedType=lead&relatedId=l1"))
  const { where } = asked("activity")[0].args as { where: { relatedType: string; OR: Array<{ relatedType: null | { notIn: string[] } }> } }
  expect(where.relatedType).toBe("lead")
  expect(where.OR[0]).toEqual({ relatedType: null })
  expect((where.OR[1].relatedType as { notIn: string[] }).notIn).toContain("lead")
  as("admin")
  calls.made.length = 0
  await activities(request("activities"))
  expect(asked("activity")[0].args.where).toEqual({ organizationId: "org-1" })
})
