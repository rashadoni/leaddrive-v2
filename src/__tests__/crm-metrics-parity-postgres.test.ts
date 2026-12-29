/**
 * One figure, one rule (lib/crm-metrics.ts): the dashboard and Da Vinci, on the same rows of a real Postgres under the
 * tenant policy, give the same open pipeline, overdue tasks, overdue invoices, open tickets and deals won this month
 * (owner 2026-12-15, «Да, по рекомендациям» to the audit that found them counted differently).
 *
 * The rows are the ones that told the rules apart: a won deal under an alias of the won stage, a finished, a done and a
 * cancelled task past their dates, a draft and a «paid» invoice that keep a balance, tickets «open» and «escalated».
 *
 * Set CRM_METRICS_TEST_DATABASE_URL to an admin connection, e.g.
 *   docker run --rm -e POSTGRES_PASSWORD=postgres -p 127.0.0.1:55499:5432 postgres:16
 * Without it the suite is skipped. CI runs it in `static-checks` and in the deploy («Record discussion database gate»).
 */
import { spawnSync } from "node:child_process"
import { createRequire } from "node:module"
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { NextRequest } from "next/server"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"

const adminUrl = process.env.CRM_METRICS_TEST_DATABASE_URL
if (!adminUrl && process.env.CRM_METRICS_DB_GATE === "required") {
  throw new Error("CRM_METRICS_TEST_DATABASE_URL is required by the CRM metrics database gate")
}

const scratch = vi.hoisted(() => {
  const admin = process.env.CRM_METRICS_TEST_DATABASE_URL
  if (!admin) return null
  const name = `crm_metrics_${process.pid}_${Date.now()}`
  const role = `${name}_app`
  const db = new URL(admin)
  db.pathname = `/${name}`
  const app = new URL(db)
  app.username = role
  app.password = "crm-metrics-fixture-only"
  process.env.DATABASE_URL = app.toString()
  process.env.TENANT_PII_MASTER_KEY = "0123456789abcdef".repeat(4) // gitleaks:allow — synthetic test key
  process.env.NEXTAUTH_SECRET = "crm-metrics-fixture-only"
  return { name, role, adminDb: db.toString() }
})

const session = vi.hoisted(() => ({ current: null as Record<string, unknown> | null }))
vi.mock("@/lib/auth", () => ({ auth: async () => session.current }))
vi.mock("@/lib/mobile-auth", async () => {
  const { makeMobileAuthMock } = await import("./mocks/mobile-auth")
  return makeMobileAuthMock()
})

const PRISMA_CLI = createRequire(import.meta.url).resolve("prisma/build/index.js")
const ORG = "org-metrics"
const OTHER = "org-metrics-other"
const ADMIN = "user-metrics-admin"
const SALES = "user-metrics-sales"
const DAY = 86_400_000

function cli(args: string[], env: NodeJS.ProcessEnv, input?: string) {
  const result = spawnSync(process.execPath, [PRISMA_CLI, ...args], { input, encoding: "utf8", env, timeout: 240_000, maxBuffer: 16 * 1024 * 1024 })
  if (result.status !== 0) {
    throw new Error(`prisma ${args[0]} failed: ${String(result.stderr || result.stdout || result.error).replace(/postgres(?:ql)?:\/\/[^\s]+/g, "[test database]")}`)
  }
}
const sql = (url: string, statement: string) => cli(["db", "execute", "--url", url, "--stdin"], process.env, statement)
function schemaWithoutVectors(): string {
  const schema = readFileSync(path.join(process.cwd(), "prisma/schema.prisma"), "utf8")
    .split("\n").filter((line) => !/Unsupported\("vector/.test(line)).join("\n")
  const file = path.join(mkdtempSync(path.join(tmpdir(), "crm-metrics-schema-")), "schema.prisma")
  writeFileSync(file, schema)
  return file
}

;(scratch ? describe : describe.skip)("the dashboard and Da Vinci count alike, on a real Postgres", () => {
  let prisma!: typeof import("@/lib/prisma").prisma
  let rls!: typeof import("@/lib/rls-context")
  let createdDb = false
  let createdRole = false
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const bypass = (fn: () => Promise<unknown>): Promise<any> => rls.runWithRlsBypass(fn) as Promise<any>
  // Everything below is dated from this moment, and the screens read the clock themselves a minute or two later:
  // «won this month» was 0 whenever the month turned in Baku in between. The clock they read is held at this moment
  // for the file — the JS clock only; the database keeps its own, and nothing here compares the two.
  const now = new Date()

  beforeAll(async () => {
    vi.useFakeTimers({ toFake: ["Date"], now })
    sql(adminUrl!, `CREATE ROLE "${scratch!.role}" LOGIN PASSWORD 'crm-metrics-fixture-only' NOSUPERUSER NOBYPASSRLS`)
    createdRole = true
    sql(adminUrl!, `CREATE DATABASE "${scratch!.name}"`)
    createdDb = true
    cli(["db", "push", "--schema", schemaWithoutVectors(), "--skip-generate", "--accept-data-loss"], { ...process.env, DATABASE_URL: scratch!.adminDb })
    sql(scratch!.adminDb, `GRANT USAGE ON SCHEMA public TO "${scratch!.role}"; GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO "${scratch!.role}"`)
    prisma = (await import("@/lib/prisma")).prisma
    rls = await import("@/lib/rls-context")
    await bypass(async () => {
      for (const id of [ORG, OTHER]) {
        await prisma.organization.create({ data: { id, name: id, slug: id, modules: { crm: true, sales: true, finance: true, support: true, ai: true } } })
      }
      await prisma.user.create({ data: { id: ADMIN, organizationId: ORG, email: "admin@example.test", name: "Admin", passwordHash: "x", role: "admin" } })
      await prisma.pipelineStage.createMany({ data: [["NEW", false, false], ["WON", true, false], ["LOST", false, true]].map(([name, isWon, isLost], sortOrder) => ({ organizationId: ORG, name: String(name), displayName: String(name), isWon: Boolean(isWon), isLost: Boolean(isLost), sortOrder })) })
      const deal = (id: string, stage: string, valueAmount: number, organizationId = ORG) => prisma.deal.create({ data: { id, organizationId, name: id, stage, valueAmount, currency: "AZN", expectedClose: new Date(now.getTime() - 3 * DAY) } })
      await deal("d-open-1", "NEW", 1000)
      await deal("d-open-2", "NEW", 500)
      await deal("d-won", "WON", 2000)
      await deal("d-won-alias", "CLOSED_WON", 3000)
      await deal("d-lost", "LOST", 700)
      await deal("d-foreign", "NEW", 9000, OTHER)
      await prisma.pipelineStageTransition.create({ data: { organizationId: ORG, dealId: "d-won", fromStage: "NEW", toStage: "WON", transitionType: "won", toAmount: 2000, currency: "AZN", transitionedAt: now } as never })
      const task = (id: string, status: string, days: number) => prisma.task.create({ data: { id, organizationId: ORG, title: id, status, dueDate: new Date(now.getTime() + days * DAY), createdBy: ADMIN } })
      await task("t-late", "todo", -2)
      await task("t-late-progress", "in_progress", -2)
      await task("t-done", "done", -2)
      await task("t-completed", "completed", -2)
      await task("t-cancelled", "cancelled", -2)
      await task("t-later", "todo", 3)
      const ticket = (id: string, status: string) => prisma.ticket.create({ data: { id, organizationId: ORG, ticketNumber: id, subject: id, status } })
      for (const status of ["new", "open", "escalated", "waiting", "resolved", "closed"]) await ticket(`k-${status}`, status)
      const invoice = (id: string, status: string, balanceDue: number) => prisma.invoice.create({ data: { id, organizationId: ORG, invoiceNumber: id, title: id, status, balanceDue, totalAmount: balanceDue, currency: "AZN", dueDate: new Date(now.getTime() - 9 * DAY) } as never })
      await invoice("i-sent", "sent", 1200)
      await invoice("i-partial", "partially_paid", 300)
      await invoice("i-draft", "draft", 800)
      await invoice("i-paid-by-status", "paid", 400)
    })
    session.current = { user: { id: ADMIN, organizationId: ORG, role: "admin", email: "admin@example.test", name: "Admin" } }
  }, 300_000)

  afterAll(async () => {
    vi.useRealTimers()
    await prisma?.$disconnect()
    if (createdDb) sql(adminUrl!, `DROP DATABASE IF EXISTS "${scratch!.name}" WITH (FORCE)`)
    if (createdRole) sql(adminUrl!, `DROP ROLE IF EXISTS "${scratch!.role}"`)
  }, 60_000)

  it("gives one number for each figure, whoever asks", async () => {
    const executive = await (await import("@/app/api/v1/dashboard/executive/route")).GET(new NextRequest("http://localhost/api/v1/dashboard/executive"), { params: Promise.resolve({}) } as never)
    const screen = (await executive.json()).data
    const plain = (await (await (await import("@/app/api/v1/dashboard/route")).GET(new NextRequest("http://localhost/api/v1/dashboard"), { params: Promise.resolve({}) } as never)).json()).data.stats

    const summaries = await import("@/lib/ai/voice/summaries")
    const { readSection } = await import("@/lib/ai/voice/section-reader")
    const context = { userId: ADMIN, role: "admin" as const }
    const [pipeline, overdue, tickets, sold] = await rls.runWithTenant(ORG, async () => [
      await summaries.buildPipelineSummary(ORG),
      await summaries.buildOverdueSummary(ORG, now, context),
      await readSection(ORG, "tickets", now, "all", undefined, context),
      await summaries.buildSalesPeriodSummary(ORG, new Date(now.getTime() - DAY), new Date(now.getTime() + DAY), "test"),
    ] as const)

    // Open pipeline: two deals, 1500 — the alias of the won stage is not open, nor is the other organization's deal.
    expect([pipeline.openDeals, pipeline.openAmount]).toEqual([2, 1500])
    expect([screen.pipeline.deals, screen.financial.pipelineValue, plain.activeDeals, plain.pipelineValue]).toEqual([2, 1500, 2, 1500])
    // Overdue tasks: the two that are not finished — done, completed and cancelled are not late.
    expect(overdue.overdueTasks).toBe(2)
    expect([screen.tasks.overdue, plain.overdueTasks]).toEqual([2, 2])
    // Overdue invoices: what «Finance» counts as owed — a draft was never sent, a «paid» one is paid.
    expect([overdue.overdueInvoices, overdue.overdueInvoiceAmount]).toEqual([2, 1500])
    // Open tickets: everything but resolved and closed, «open» and «escalated» included.
    expect(tickets?.open).toBe(4)
    expect([screen.operations.openTickets, plain.openTickets]).toEqual([4, 4])
    // Won this month: the recorded win, the same function on both sides.
    expect(sold.wonCount).toBe(1)
    expect([screen.pipeline.wonThisMonth, screen.pipeline.wonValue]).toEqual([1, 2000])
  })

  it("Da Vinci's lists and count_records count by the same rules, and only what the person's own list shows", async () => {
    const { executeCountRecords } = await import("@/lib/ai/count-records")
    const { executeReadTool } = await import("@/lib/ai/read-tool-executor")
    const admin = { orgId: ORG, userId: ADMIN, role: "admin" as const, timezone: "Asia/Baku", now }
    const count = (input: unknown, ctx: typeof admin | { orgId: string; userId: string; role: "sales"; timezone: string; now: Date } = admin) =>
      rls.runWithTenant(ORG, () => executeCountRecords(input, ctx)) as Promise<{ success: boolean; data?: any; error?: string }>

    const open = await count({ entity: "deal", filter: { state: "open" } })
    expect([open.data.count, open.data.amounts]).toEqual([2, [{ currency: "AZN", amount: 1500 }]])
    const won = await count({ entity: "deal", filter: { state: "won" } })
    expect(won.data.count).toBe(2) // WON and its alias CLOSED_WON
    expect((await count({ entity: "task", filter: { state: "overdue" } })).data.count).toBe(2)
    const owed = await count({ entity: "invoice", filter: { state: "overdue" } })
    expect([owed.data.count, owed.data.amounts]).toEqual([2, [{ currency: "AZN", amount: 1500 }]])
    expect((await count({ entity: "ticket", filter: { state: "open" } })).data.count).toBe(4)
    const byStage = await count({ entity: "deal", groupBy: "stage" })
    expect(Object.fromEntries(byStage.data.groups.map((group: { key: string; count: number }) => [group.key, group.count]))).toEqual({ NEW: 2, WON: 1, CLOSED_WON: 1, LOST: 1 })

    // The list says the same as the count.
    const listed = await rls.runWithTenant(ORG, () => executeReadTool("list_deals", { state: "open" }, ORG, ADMIN, "admin", "Asia/Baku")) as { data: { total: number; rows: Array<{ id: string }>; amounts?: unknown } }
    expect([listed.data.total, listed.data.rows.map((row) => row.id).sort()]).toEqual([2, ["d-open-1", "d-open-2"]])
    // The list carries its own sum, so the model never adds the rows up itself.
    expect(listed.data.amounts).toEqual([{ currency: "AZN", amount: 1500 }])
    // «The two biggest deals» is an order, not the two newest: the newest here are a lost deal and a smaller won one.
    const rows = async (input: Record<string, unknown>) => ((await rls.runWithTenant(ORG, () => executeReadTool("list_deals", input, ORG, ADMIN, "admin", "Asia/Baku"))) as { data: { rows: Array<{ id: string }> } }).data.rows.map((row) => row.id)
    expect(await rows({ sort: "largest", limit: 2 })).toEqual(["d-won-alias", "d-won"])
    expect(await rows({ state: "open", sort: "largest", limit: 1 })).toEqual(["d-open-1"])
    expect(await rows({ limit: 1 })).toEqual(["d-lost"])

    // A salesperson counts what their own deal list shows: their deal, not a colleague's.
    await bypass(async () => {
      await prisma.user.create({ data: { id: SALES, organizationId: ORG, email: "sales@example.test", name: "Sales", passwordHash: "x", role: "sales" } })
      await prisma.deal.updateMany({ where: { organizationId: ORG }, data: { assignedTo: ADMIN } })
      await prisma.deal.update({ where: { id: "d-open-1" }, data: { assignedTo: SALES } })
    })
    const own = await count({ entity: "deal", filter: { state: "open" } }, { orgId: ORG, userId: SALES, role: "sales", timezone: "Asia/Baku", now })
    expect([own.data.count, own.data.amounts]).toEqual([1, [{ currency: "AZN", amount: 1000 }]])

    // A filter the list does not know, and a grouping the entity has not, are refused before any query.
    expect((await count({ entity: "deal", filter: { organizationId: OTHER } })).success).toBe(false)
    expect((await count({ entity: "task", groupBy: "stage" })).success).toBe(false)
  })

  it("tells the history and the activities of a record only to someone who may open it", async () => {
    const { executeRecordHistory, executeActivities } = await import("@/lib/ai/record-history")
    await bypass(async () => {
      await prisma.pipelineStageTransition.create({ data: { organizationId: ORG, dealId: "d-open-1", fromStage: "LEAD", toStage: "NEW", transitionType: "forward", toAmount: 1000, currency: "AZN", actorUserId: SALES, transitionedAt: new Date(now.getTime() - DAY) } as never })
      await prisma.auditLog.create({ data: { organizationId: ORG, userId: ADMIN, action: "update", entityType: "deal", entityId: "d-open-1", newValue: { valueAmount: 1000, stage: "NEW" } } })
      await prisma.activity.create({ data: { organizationId: ORG, type: "call", subject: "Called about the offer", relatedType: "deal", relatedId: "d-open-1", createdBy: SALES } })
      await prisma.activity.create({ data: { organizationId: ORG, type: "meeting", subject: "Board meeting", relatedType: "deal", relatedId: "d-open-2", createdBy: ADMIN } })
    })
    const sales = { orgId: ORG, userId: SALES, role: "sales" as const, timezone: "Asia/Baku", now }
    const asSales = <T,>(fn: () => Promise<T>) => rls.runWithTenant(ORG, fn) as Promise<T>

    const history = await asSales(() => executeRecordHistory({ entity: "deal", id: "d-open-1" }, sales)) as { success: boolean; data: { events: Array<{ kind: string; who: string | null; fields?: string[] }> } }
    expect(history.success).toBe(true)
    expect(history.data.events.map((event) => [event.kind, event.who])).toEqual([["update", "Admin"], ["stage_forward", "Sales"]])
    expect(history.data.events[0].fields?.sort()).toEqual(["stage", "valueAmount"]) // which fields, never their values
    // A colleague's deal: not found, the same as one that does not exist.
    expect(await asSales(() => executeRecordHistory({ entity: "deal", id: "d-open-2" }, sales))).toEqual({ success: false, error: "RECORD_NOT_FOUND" })
    expect(await asSales(() => executeActivities({ entity: "deal", id: "d-open-2" }, sales))).toEqual({ success: false, error: "RECORD_NOT_FOUND" })

    // Without a record a salesperson sees what they recorded; a manager sees the organization's.
    const own = await asSales(() => executeActivities({}, sales)) as { data: { activities: Array<{ subject: string; href: string }> } }
    expect(own.data.activities.map((activity) => [activity.subject, activity.href])).toEqual([["Called about the offer", "/deals/d-open-1"]])
    const all = await asSales(() => executeActivities({}, { ...sales, userId: ADMIN, role: "admin" as never })) as { data: { total: number } }
    expect(all.data.total).toBe(2)
  })

  // The KPI Arena (owner, 2026-12-29): a deal counts on the day it was won, not on the day it was last corrected; nothing to
  // measure is a reason and not a zero; what is late and still open lowers the percent. Last: its rows would move the figures above.
  it("counts the KPI Arena from the work itself, and only the company's own", async () => {
    const { computeBoard } = await import("@/lib/leaderboard/board")
    const { scoreWindow, localDay } = await import("@/lib/leaderboard/window")
    const { resolveLeaderboardConfig } = await import("@/lib/leaderboard/config-loader")
    const window = scoreWindow("month", now, "Asia/Baku")!, [year, month] = localDay(now, "Asia/Baku").split("-").map(Number), quarter = Math.floor((month - 1) / 3) + 1
    const long = new Date(window.start!.getTime() - 200 * DAY), today = new Date(now.getTime() - 1), BARE = "user-metrics-bare", FAR = "user-metrics-far"
    await bypass(async () => {
      await prisma.user.create({ data: { id: BARE, organizationId: ORG, email: "bare@example.test", name: "Bare", passwordHash: "x", role: "sales" } })
      await prisma.user.create({ data: { id: FAR, organizationId: OTHER, email: "far@example.test", name: "Far", passwordHash: "x", role: "sales" } })
      await prisma.salesQuota.createMany({ data: [{ organizationId: ORG, userId: ADMIN, year, quarter, amount: 30_000, currency: "AZN" }, { organizationId: OTHER, userId: FAR, year, quarter, amount: 9_000, currency: "AZN" }] })
      const won = (id: string, valueAmount: number, rest: object) => prisma.deal.create({ data: { id, organizationId: ORG, name: id, stage: "WON", valueAmount, currency: "AZN", assignedTo: ADMIN, ...rest } as never })
      await won("a-won", 6_000, { stageChangedAt: today })
      await won("a-won-old", 50_000, { stageChangedAt: long, createdAt: long }) // corrected today: its updatedAt is now
      await won("a-won-usd", 7_000, { stageChangedAt: today, currency: "USD" })
      const task = (id: string, rest: object) => prisma.task.create({ data: { id, organizationId: ORG, title: id, assignedTo: ADMIN, createdBy: ADMIN, ...rest } as never })
      for (const id of ["a-1", "a-2", "a-3"]) await task(id, { status: "completed", dueDate: today, completedAt: today })
      await task("b-1", { status: "completed", dueDate: today, completedAt: today, assignedTo: BARE })
      await prisma.user.create({ data: { id: "user-metrics-desk", organizationId: ORG, email: "desk@example.test", name: "Desk", passwordHash: "x", role: "support" } })
      for (const [id, days] of [["c-1", 1], ["c-2", 1], ["c-3", -1]] as const) await prisma.ticket.create({ data: { id, organizationId: ORG, ticketNumber: id, subject: id, status: "closed", assignedTo: "user-metrics-desk", closedAt: today, slaDueAt: new Date(now.getTime() + days * DAY) } })
      await prisma.mtmAgent.createMany({ data: [{ id: "agent-a", organizationId: ORG, name: "Agent", role: "AGENT", status: "ACTIVE" }, { id: "agent-far", organizationId: OTHER, name: "Far agent", role: "AGENT", status: "ACTIVE" }] as never })
    })

    const { GET } = await import("@/app/api/v1/leaderboard/arena/route")
    const arena = async (group: string) => (await GET(new NextRequest(`http://localhost/api/v1/leaderboard/arena?group=${group}&period=month`), { params: Promise.resolve({}) } as never)).json()
    const sales = await arena("sales")
    expect(sales.agents).toMatchObject([{ id: ADMIN, rank: 1, volume: 6_000, attainmentPct: 60, currency: "AZN", parts: [{ key: "plan", done: 6_000, total: 10_000 }] }])
    expect(sales.waiting).toMatchObject([{ id: BARE, reason: "no_plan" }, { id: SALES, reason: "no_plan" }]) // and nobody of the other company

    const { GET: items } = await import("@/app/api/v1/leaderboard/agent-items/route")
    const deals = await (await items(new NextRequest(`http://localhost/api/v1/leaderboard/agent-items?group=sales&agentId=${ADMIN}&period=month`), { params: Promise.resolve({}) } as never)).json()
    expect(deals.items.map((item: { id: string }) => item.id)).toContain("a-won")
    expect(deals.items.map((item: { id: string }) => item.id)).not.toContain("a-won-old")

    await rls.runWithTenant(ORG, async () => {
      const read = (group: "tasks" | "tickets" | "projects" | "mtm") => computeBoard(ORG, group, window, resolveLeaderboardConfig(null))
      const tasks = await read("tasks")
      expect(tasks.agents).toMatchObject([{ id: ADMIN, attainmentPct: 100, parts: [{ done: 3, total: 3 }] }])
      expect(tasks.waiting).toMatchObject([{ id: BARE, reason: "few", count: 1 }])
      expect((await read("mtm")).waiting).toMatchObject([{ id: "agent-a", reason: "no_work" }])
      expect((await read("projects")).agents).toEqual([])
      // Closed without «solved» ever pressed: finished all the same, in the promised time.
      expect((await read("tickets")).agents).toMatchObject([{ id: "user-metrics-desk", attainmentPct: 66.7, parts: [{ key: "sla", done: 2, total: 3 }] }])
    })
  })
})
