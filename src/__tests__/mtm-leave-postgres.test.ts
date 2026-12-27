/** Personnel → Leave on a real schema: the routes the screens call, under the tenant policy, with the migration's own checks and triggers. */
import { randomUUID } from "node:crypto"
import { spawnSync } from "node:child_process"
import { createRequire } from "node:module"
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { tmpdir } from "node:os"
import ExcelJS from "exceljs"
import { NextRequest } from "next/server"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"
import { addDateKeyDays, currentDateKey } from "@/lib/mtm/mobile-week"
import { addLeaveMonths, leaveWorkYear } from "@/lib/mtm/leave-year"
import { attendancePdfText } from "./helpers/attendance-pdf"
import type { LeaveEmployee, LeaveOrders, LeaveOverview } from "@/lib/mtm/leave-contract"

const adminUrl = process.env.MTM_ATTENDANCE_TEST_DATABASE_URL
if (!adminUrl && process.env.MTM_ATTENDANCE_DB_GATE === "required") throw new Error("MTM_ATTENDANCE_TEST_DATABASE_URL is required")
const scratch = vi.hoisted(() => {
  const admin = process.env.MTM_ATTENDANCE_TEST_DATABASE_URL
  if (!admin) return null
  const name = `mtm_leave_${process.pid}_${Date.now()}`, role = `${name}_app`
  const db = new URL(admin); db.pathname = `/${name}`
  const app = new URL(db); app.username = role; app.password = "leave-fixture-only"
  process.env.DATABASE_URL = app.toString()
  return { name, role, adminDb: db.toString() }
})
const caller = vi.hoisted(() => ({ orgId: "leave-a", userId: "leave-admin", role: "admin", principalType: "session" as "session" | "api_key" }))
const phone = vi.hoisted(() => ({ orgId: "leave-a", agentId: "leave-aygun", role: "EMPLOYEE" }))
vi.mock("@/lib/api-auth", () => ({ getOrgId: vi.fn(), getSession: vi.fn(), requireSessionAuth: vi.fn(),
  requireAuth: async () => ({ ...caller, email: "fixture@example.test", name: "Fixture" }), isAuthError: (value: unknown) => value instanceof Response }))
vi.mock("@/lib/tenant-capability-access", async original => ({ ...await original<typeof import("@/lib/tenant-capability-access")>(),
  requireTenantCapabilityAccessResponse: async () => null, getTenantCapabilityAccess: async () => ({ allowed: true }) }))
vi.mock("@/lib/mobile-auth", () => ({ resolveMobileAuth: async () => ({ ...phone, tenantCapabilities: { routeField: true, workforceHrm: false, personnel: true } }) }))
vi.mock("@/lib/mtm/push-notify", async original => ({ ...(await original<typeof import("@/lib/mtm/push-notify")>()), notifyAgents: vi.fn(async () => ({ sent: 1, failed: 0, retired: 0 })) }))

function sql(url: string, statement: string) {
  const file = createRequire(import.meta.url).resolve("prisma/build/index.js")
  const result = spawnSync(process.execPath, [file, "db", "execute", "--url", url, "--stdin"], { input: statement, encoding: "utf8", timeout: 180_000, maxBuffer: 1024 * 1024 })
  if (result.status !== 0) throw new Error(`Leave fixture SQL failed: ${String(result.stderr || result.stdout).replace(/postgres(?:ql)?:\/\/[^\s]+/g, "[test database]")}`)
}
const BASE = "http://localhost/api/v1/mtm/attendance"
const as = (userId: string, role: string, orgId = "leave-a") => { Object.assign(caller, { userId, role, orgId, principalType: "session" }) }
const admin = () => as("leave-admin", "admin"), hr = () => as("leave-hr", "manager"), lead = () => as("leave-lead", "manager")
const json = async (response: Response) => ({ status: response.status, body: await response.json() })
const pgDescribe = adminUrl ? describe : describe.skip

pgDescribe("Personnel → Leave on real PostgreSQL", () => {
  // The clock stands where «today» was read: a run that crossed midnight in Baku had yesterday's days against today's routes.
  vi.useFakeTimers({ toFake: ["Date"], now: new Date() })
  const today = currentDateKey(new Date(), "Asia/Baku")
  // A work year that began about half a year ago, so a leave next month is still inside it.
  const hired = addLeaveMonths(today, -30), workYear = leaveWorkYear(hired, today)!
  const from = addDateKeyDays(today, 20), to = addDateKeyDays(from, 6), holiday = addDateKeyDays(from, 2)
  let prisma: typeof import("@/lib/prisma").prisma
  let tenant: typeof import("@/lib/rls-context").runWithTenant
  let bypass: typeof import("@/lib/rls-context").runWithRlsBypass
  let routes: Record<"overview" | "entitlements" | "norm" | "employee" | "orders" | "pdf" | "voiding" | "excel" | "decision" | "own" | "submit", any>
  let createdRole = false, createdDb = false
  const get = (route: (req: NextRequest, context?: unknown) => Promise<Response>, path: string, params?: Record<string, string>) => route(new NextRequest(`${BASE}${path}`), { params: Promise.resolve(params ?? {}) })
  const send = (route: (req: NextRequest, context?: unknown) => Promise<Response>, path: string, body: unknown, params?: Record<string, string>, method = "POST") =>
    route(new NextRequest(`${BASE}${path}`, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) }), { params: Promise.resolve(params ?? {}) })
  const overview = async (a = from, b = to): Promise<LeaveOverview> => { const result = await json(await get(routes.overview.GET, `/leave?from=${a}&to=${b}`)); expect(result.status, JSON.stringify(result.body)).toBe(200); return result.body.data }
  const person = async (id: string) => (await overview()).people.find(item => item.id === id)!
  const entitle = (agentId: string, body: Record<string, unknown>) => send(routes.entitlements.POST, "/leave/entitlements", { requestId: randomUUID(), agentId, expectedVersion: 0, baseDays: null, extraDays: 0, reason: "Fictional opening balance", ...body })
  const askLeave = async (agentId: string, startDate: string, endDate: string, kind = "ANNUAL_LEAVE") => {
    phone.agentId = agentId
    const response = await routes.submit.POST(new NextRequest("http://localhost/api/v2/mtm/mobile/route-field/attendance/requests", { method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ clientRequestId: randomUUID(), kind, unit: "DAYS", startDate, endDate, reason: "Fictional family trip" }) }))
    const result = await json(response); expect(result.status, JSON.stringify(result.body)).toBe(201)
    return result.body.data.request as { id: string; version: string }
  }
  const decide = async (request: { id: string; version: string }, decision = "APPROVED") => json(await send(routes.decision.POST, `/requests/${request.id}/decision`, { decision, version: request.version, note: null }, { id: request.id }))

  beforeAll(async () => {
    sql(adminUrl!, `CREATE ROLE "${scratch!.role}" LOGIN PASSWORD 'leave-fixture-only' NOSUPERUSER NOBYPASSRLS`); createdRole = true
    sql(adminUrl!, `CREATE DATABASE "${scratch!.name}"`); createdDb = true
    const schemaFile = join(mkdtempSync(join(tmpdir(), "leave-schema-")), "schema.prisma")
    writeFileSync(schemaFile, readFileSync("prisma/schema.prisma", "utf8").split("\n").filter(line => !/Unsupported\("vector/.test(line)).join("\n"))
    const cli = createRequire(import.meta.url).resolve("prisma/build/index.js")
    const pushed = spawnSync(process.execPath, [cli, "db", "push", "--schema", schemaFile, "--skip-generate"], { env: { ...process.env, DATABASE_URL: scratch!.adminDb }, encoding: "utf8", timeout: 180_000, maxBuffer: 1024 * 1024 })
    if (pushed.status !== 0) throw new Error(`Leave fixture schema push failed: ${String(pushed.stderr).slice(-600)}`)
    // The employee's documents point at leave orders; that table is not this test's, so it goes first.
    sql(scratch!.adminDb, 'DROP TABLE mtm_employee_sign_documents; DROP TABLE mtm_leave_orders; DROP TABLE mtm_leave_entitlements; DROP TABLE workforce_employment_events; DROP TYPE "WorkforceEmploymentEventKind"; DROP TABLE mtm_attendance_attachments; ALTER TABLE mtm_hrm_requests DROP COLUMN "attendanceDetails";')
    for (const migration of ["20260830150000_workforce_employment_history", "20260806120000_mtm_rls_coverage_completion", "20260806160000_mtm_rls_bypass_clause_normalization", "20261013040000_mtm_attendance_requests",
      "20261013060000_mtm_attendance_hr_recording", "20270209090000_mtm_leave_entitlements_orders"]) sql(scratch!.adminDb, readFileSync(`prisma/migrations/${migration}/migration.sql`, "utf8"))
    sql(scratch!.adminDb, readFileSync("scripts/rls/enable-batch-5.sql", "utf8"))
    sql(scratch!.adminDb, `GRANT USAGE ON SCHEMA public TO "${scratch!.role}"; GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO "${scratch!.role}";`)
    prisma = (await import("@/lib/prisma")).prisma
    ;({ runWithTenant: tenant, runWithRlsBypass: bypass } = await import("@/lib/rls-context"))
    routes = {
      overview: await import("@/app/api/v1/mtm/attendance/leave/route"), entitlements: await import("@/app/api/v1/mtm/attendance/leave/entitlements/route"), norm: await import("@/app/api/v1/mtm/attendance/leave/norm/route"),
      employee: await import("@/app/api/v1/mtm/attendance/leave/employees/[agentId]/route"), orders: await import("@/app/api/v1/mtm/attendance/leave/orders/route"), pdf: await import("@/app/api/v1/mtm/attendance/leave/orders/[id]/pdf/route"),
      voiding: await import("@/app/api/v1/mtm/attendance/leave/orders/[id]/void/route"), excel: await import("@/app/api/v1/mtm/attendance/leave/export/route"), decision: await import("@/app/api/v1/mtm/attendance/requests/[id]/decision/route"),
      own: await import("@/app/api/v2/mtm/mobile/route-field/attendance/leave/route"), submit: await import("@/app/api/v2/mtm/mobile/route-field/attendance/requests/route"),
    }
    await bypass(async () => {
      for (const id of ["leave-a", "leave-b"]) {
        await prisma.organization.create({ data: { id, name: `Fictional ${id}`, slug: id, modules: { "route-field": true, personnel: true }, settings: { invoice: { companyName: "Nümunə MMC", signerName: "Vüqar Cəfərov", signerTitle: "Direktor" } } } })
        await prisma.mtmSetting.create({ data: { organizationId: id, key: "attendanceEnabled", value: true } })
      }
      for (const [id, org, role, all] of [["leave-admin", "leave-a", "admin", false], ["leave-hr", "leave-a", "manager", true], ["leave-lead", "leave-a", "manager", false], ["leave-foreign", "leave-b", "admin", false]] as const)
        await prisma.user.create({ data: { id, organizationId: org, email: `${id}@example.test`, name: id, role, mtmAttendanceAll: all, passwordHash: "unusable-fixture-hash" } })
      await prisma.mtmDepartment.create({ data: { id: "leave-sales", organizationId: "leave-a", name: "Satış" } })
      const card = { organizationId: "leave-a", attendanceParticipant: true, status: "ACTIVE" as const }
      await prisma.mtmAgent.create({ data: { ...card, id: "leave-lead-card", name: "Elvin Məmmədov", role: "MANAGER", userId: "leave-lead" } })
      await prisma.mtmAgent.createMany({ data: [
        { ...card, id: "leave-aygun", name: "Aygün Nəbiyeva", position: "Satış meneceri", role: "EMPLOYEE", managerId: "leave-lead-card", departmentId: "leave-sales" },
        { ...card, id: "leave-rauf", name: "Rauf Əliyev", role: "EMPLOYEE", managerId: "leave-lead-card", departmentId: "leave-sales" },
        { ...card, id: "leave-hr-card", name: "Günel Həsənova", role: "EMPLOYEE", userId: "leave-hr" },
        { ...card, id: "leave-foreign-card", organizationId: "leave-b", name: "Başqa Şirkət", role: "EMPLOYEE" },
      ] })
      await prisma.mtmWorkCalendarDay.create({ data: { organizationId: "leave-a", date: new Date(`${holiday}T00:00:00Z`), kind: "COMPANY_HOLIDAY", name: "Fictional holiday" } })
    })
  }, 240_000)
  afterAll(async () => {
    vi.useRealTimers()
    await prisma?.$disconnect()
    if (createdDb) sql(adminUrl!, `DROP DATABASE "${scratch!.name}" WITH (FORCE)`)
    if (createdRole) sql(adminUrl!, `DROP ROLE "${scratch!.role}"`)
  })

  it("takes the hire date and what was used before LeadDrive in one row, once, and never guesses either", async () => {
    admin()
    expect((await person("leave-aygun")).balance.state).toBe("HIRE_DATE_MISSING")
    // The hire date alone is kept, and the row then asks for the rest: this person could already have been on leave.
    expect((await entitle("leave-aygun", { hireDate: hired })).status).toBe(200)
    expect(await person("leave-aygun")).toMatchObject({ entitlementVersion: 1, balance: { state: "OPENING_MISSING", hireDate: hired, workYear } })
    const body = { requestId: randomUUID(), expectedVersion: 1, extraDays: 2, opening: { usedDays: 5, carryDays: 3 } }
    const twice = await Promise.all([entitle("leave-aygun", body), entitle("leave-aygun", body)])
    expect(twice.map(response => response.status)).toEqual([200, 200])
    expect((await person("leave-aygun"))).toMatchObject({ entitlementVersion: 2, balance: { state: "READY", baseDays: 21, extraDays: 2, carryDays: 3, entitledDays: 26, usedDays: 5, remainingDays: 21 } })
    // A stale screen, another hire date, a date ahead, a foreign card: refused by name, nothing written.
    expect(await json(await entitle("leave-aygun", { expectedVersion: 1 }))).toMatchObject({ status: 409, body: { code: "MTM_LEAVE_CHANGED" } })
    expect(await json(await entitle("leave-aygun", { expectedVersion: 2, hireDate: today }))).toMatchObject({ body: { code: "MTM_LEAVE_HIRE_DATE_RECORDED" } })
    expect(await json(await entitle("leave-rauf", { hireDate: addDateKeyDays(today, 1) }))).toMatchObject({ body: { code: "MTM_LEAVE_HIRE_DATE_FUTURE" } })
    expect(await json(await entitle("leave-foreign-card", { hireDate: hired }))).toMatchObject({ status: 404 })
    expect(await person("leave-rauf")).toMatchObject({ entitlementVersion: 0, balance: { state: "HIRE_DATE_MISSING" } })
    await tenant("leave-a", async () => expect(await prisma.mtmAuditLog.count({ where: { action: "MTM_LEAVE_ENTITLEMENT_SAVED" } })).toBe(2))
  })

  it("lets HR write for everyone but themselves, and a manager only read their own people", async () => {
    hr()
    expect((await entitle("leave-rauf", { hireDate: addDateKeyDays(today, -30) })).status).toBe(200)
    expect(await person("leave-rauf")).toMatchObject({ editable: true, balance: { state: "READY", remainingDays: 21, eligibleFrom: addLeaveMonths(addDateKeyDays(today, -30), 6) } })
    expect(await person("leave-hr-card")).toMatchObject({ editable: false })
    expect(await json(await entitle("leave-hr-card", { hireDate: hired }))).toMatchObject({ status: 403, body: { code: "MTM_LEAVE_ADMIN_REQUIRED" } })
    lead()
    const own = await overview()
    expect(own.people.map(item => item.id)).not.toContain("leave-hr-card")
    expect(own.people.find(item => item.id === "leave-aygun")).toMatchObject({ editable: false })
    expect(own.canManage).toBe(false)
    expect((await entitle("leave-rauf", { expectedVersion: 1 })).status).toBe(403)
    expect((await get(routes.orders.GET, "/leave/orders")).status).toBe(403)
    expect((await get(routes.employee.GET, "/leave/employees/leave-hr-card", { agentId: "leave-hr-card" })).status).toBe(404)
    caller.principalType = "api_key"
    expect((await get(routes.overview.GET, `/leave?from=${from}&to=${to}`)).status).toBe(403)
  })

  it("shows the employee the balance before the request, and whoever decides the same one with who else is away", async () => {
    phone.agentId = "leave-aygun"
    const own = async (query = "") => (await json(await routes.own.GET(new NextRequest(`http://localhost/api/v2/mtm/mobile/route-field/attendance/leave${query}`)))).body.data
    expect(await own()).toMatchObject({ balance: { remainingDays: 21 }, preview: null })
    // Seven calendar days with a holiday inside are six.
    expect((await own(`?from=${from}&to=${to}`)).preview).toEqual({ days: 6, holidays: [holiday], before: 21, after: 15 })
    const colleague = await askLeave("leave-rauf", addDateKeyDays(from, 3), addDateKeyDays(from, 4)), request = await askLeave("leave-aygun", from, to)
    admin()
    const data = await overview(today, addDateKeyDays(today, 60)), item = data.queue.find(row => row.id === request.id)!
    expect(item).toMatchObject({ annual: true, days: 6, balance: { before: 21, after: 15 }, departmentSize: 2, holidays: [holiday], canDecide: true, tooEarlyUntil: null })
    expect(item.absent).toEqual([{ name: "Rauf Əliyev", from: addDateKeyDays(from, 3), to: addDateKeyDays(from, 4), pending: true }])
    expect(data.queue.find(row => row.id === colleague.id)!.tooEarlyUntil).toBe(addLeaveMonths(addDateKeyDays(today, -30), 6))
    expect(data.spans.find(span => span.id === request.id)).toMatchObject({ status: "PENDING", tone: "leave", days: 6 })
    expect((await decide(request)).status).toBe(200)
    expect(await person("leave-aygun")).toMatchObject({ balance: { usedDays: 5, plannedDays: 6, remainingDays: 15 } })
    expect(await own()).toMatchObject({ balance: { remainingDays: 15 } })
    expect((await overview()).queue.map(row => row.id)).toEqual([colleague.id])
    as("leave-foreign", "admin", "leave-b")
    const foreign = await overview()
    expect([foreign.people.map(row => row.id), foreign.spans, foreign.queue]).toEqual([["leave-foreign-card"], [], []])
  })

  it("issues one order per leave whatever is pressed twice, numbers them in turn and keeps a voided one", async () => {
    hr()
    const orders = async (): Promise<LeaveOrders> => (await json(await get(routes.orders.GET, "/leave/orders"))).body.data
    const before = await orders(), draft = before.waiting[0]
    expect(before).toMatchObject({ nextNumber: "1-M", orders: [] })
    expect(draft).toMatchObject({ agentId: "leave-aygun", from, to, days: 6, workYear, noticeDays: 20, facts: { company: "Nümunə MMC", employee: "Aygün Nəbiyeva", department: "Satış", director: "Vüqar Cəfərov" } })
    expect(draft.returnDate > to).toBe(true)
    const issue = (number: string) => send(routes.orders.POST, "/leave/orders", { leaveRequestId: draft.leaveRequestId, number, issuedOn: today })
    const [one, two] = await Promise.all([issue("46-M"), issue("46-M")])
    const ids = (await Promise.all([json(one), json(two)])).map(result => { expect(result.status, JSON.stringify(result.body)).toBe(200); return result.body.data.order.id })
    expect(new Set(ids).size).toBe(1)
    expect(await json(await issue("47-M"))).toMatchObject({ status: 409, body: { code: "MTM_LEAVE_ORDER_EXISTS" } })
    expect(await orders()).toMatchObject({ nextNumber: "47-M", waiting: [], orders: [{ number: "46-M", days: 6 }] })
    const pdf = await get(routes.pdf.GET, `/leave/orders/${ids[0]}/pdf`, { id: ids[0] })
    expect(pdf.headers.get("content-type")).toBe("application/pdf")
    const text = attendancePdfText(Buffer.from(await pdf.arrayBuffer())).replace(/\s+/g, " ")
    expect(text).toContain("46-M"); expect(text).toContain("Aygün Nəbiyeva"); expect(text).toContain("Nümunə MMC")
    const card: LeaveEmployee = (await json(await get(routes.employee.GET, "/leave/employees/leave-aygun", { agentId: "leave-aygun" }))).body.data
    expect(card.history).toEqual([expect.objectContaining({ from, to, orderNumber: "46-M", closed: null })])
    expect((await send(routes.voiding.POST, `/leave/orders/${ids[0]}/void`, { reason: "Tarix səhvdir" }, { id: ids[0] })).status).toBe(200)
    expect((await send(routes.voiding.POST, `/leave/orders/${ids[0]}/void`, { reason: "Tarix səhvdir" }, { id: ids[0] })).status).toBe(404)
    expect(await json(await issue("46-M"))).toMatchObject({ body: { code: "MTM_LEAVE_ORDER_NUMBER_TAKEN" } })
    expect((await issue("47-M")).status).toBe(200)
    expect((await orders()).orders.map(order => [order.number, Boolean(order.voidedAt)])).toEqual([["47-M", false], ["46-M", true]])
    as("leave-foreign", "admin", "leave-b")
    expect((await get(routes.pdf.GET, `/leave/orders/${ids[0]}/pdf`, { id: ids[0] })).status).toBe(404)
    expect((await orders()).orders).toEqual([])
  })

  it("changes the company's norm for the years still running, once per screen", async () => {
    hr()
    const norm = async (days: number, version: string | null) => json(await send(routes.norm.PUT, "/leave/norm", { days, version }, undefined, "PUT"))
    const first = await norm(24, null)
    expect(first).toMatchObject({ status: 200, body: { data: { days: 24 } } })
    expect(await norm(30, null)).toMatchObject({ status: 409, body: { code: "MTM_LEAVE_CHANGED" } })
    expect(await person("leave-aygun")).toMatchObject({ balance: { baseDays: 24, remainingDays: 18 } })
    expect((await norm(21, (first.body.data.version))).status).toBe(200)
    expect(await person("leave-aygun")).toMatchObject({ balance: { baseDays: 21, remainingDays: 15 } })
  })

  it("exports the year in the reader's language, without orders for a manager", async () => {
    admin()
    const load = async (cookie: string) => {
      const response: Response = await routes.excel.GET(new NextRequest(`${BASE}/leave/export?year=${from.slice(0, 4)}`, { headers: { cookie } }), { params: Promise.resolve({}) })
      expect(response.status).toBe(200)
      const book = new ExcelJS.Workbook(); await book.xlsx.load(await response.arrayBuffer() as never); return book
    }
    const book = await load("NEXT_LOCALE=ru")
    expect(book.worksheets.map(sheet => sheet.name)).toEqual(["Остатки", `Отсутствия ${from.slice(0, 4)}`, "Журнал приказов"])
    const names = book.worksheets[0].getColumn(1).values.map(String)
    expect(names).toContain("Aygün Nəbiyeva")
    lead()
    expect((await load("NEXT_LOCALE=az")).worksheets.map(sheet => sheet.name)).toEqual(["Qalıqlar", `Yoxluqlar ${from.slice(0, 4)}`])
  })

  it("keeps norms and orders unchangeable in the database itself, and lets them go only with the organization", async () => {
    await tenant("leave-a", async () => {
      await expect(prisma.$executeRaw`UPDATE mtm_leave_entitlements SET "extraDays" = 30`).rejects.toThrow()
      await expect(prisma.$executeRaw`DELETE FROM mtm_leave_entitlements`).rejects.toThrow()
      await expect(prisma.$executeRaw`UPDATE mtm_leave_orders SET days = 1`).rejects.toThrow()
      await expect(prisma.$executeRaw`DELETE FROM mtm_leave_orders`).rejects.toThrow()
    })
    await tenant("leave-b", async () => {
      expect(await prisma.$queryRaw`SELECT count(*)::int AS n FROM mtm_leave_entitlements`).toEqual([{ n: 0 }])
      expect(await prisma.$queryRaw`SELECT count(*)::int AS n FROM mtm_leave_orders`).toEqual([{ n: 0 }])
    })
  })
})
