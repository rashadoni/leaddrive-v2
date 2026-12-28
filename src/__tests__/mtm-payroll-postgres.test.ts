/**
 * Personnel → «Əmək haqqı» on a real Postgres (owner 2026-12-25, step 3 of docs/module-plans/hr-pay-and-orders.md): the
 * routes the page, «Kabinetim» and Time call, connected as an application role without BYPASSRLS, the tables made by their
 * own migrations — only the browser session and the push are stood in.
 *
 *  - The month is laid down from the timesheet, the salaries, leave, illness, a trip and a signed bonus; what cannot be known
 *    is asked, and an answer holds only for the days it was given for.
 *  - Nothing is approved while a question stands, nor when the figures are not the ones that were shown.
 *  - Approved, a slip is frozen: the database refuses to rewrite it; a later change of the timesheet or a salary is paid as a
 *    difference in the next open month, once.
 *  - Sums lie sealed, the journal has none; HR do not answer about themselves; whoever may not see salaries sees nothing here.
 *  - A person sees their own approved slips only; another organization sees nothing; deleting a company takes it all.
 *
 * The clock of the run stands on 3 January 2027: December is over, January is open. People and sums are invented. Runs with
 * MTM_ATTENDANCE_TEST_DATABASE_URL («MTM attendance database gate»).
 */
import { randomUUID } from "node:crypto"
import { spawnSync } from "node:child_process"
import { createRequire } from "node:module"
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { tmpdir } from "node:os"
import ExcelJS from "exceljs"
import { NextRequest } from "next/server"
import { PDFDocument } from "pdf-lib"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"
import { organizationForeignKeys } from "./helpers/organization-foreign-keys"
import { defaultAttendanceDayKinds } from "@/lib/mtm/attendance-day-kinds"
import type { PayrollPage, PayrollPersonView } from "@/lib/mtm/payroll-store"
import { calculatePayroll, ownRates, type PayrollResult } from "@/lib/mtm/payroll"

const adminUrl = process.env.MTM_ATTENDANCE_TEST_DATABASE_URL
if (!adminUrl && process.env.MTM_ATTENDANCE_DB_GATE === "required") throw new Error("MTM_ATTENDANCE_TEST_DATABASE_URL is required")
const scratch = vi.hoisted(() => {
  const admin = process.env.MTM_ATTENDANCE_TEST_DATABASE_URL
  if (!admin) return null
  const name = `mtm_payroll_${process.pid}_${Date.now()}`, role = `${name}_app`
  const db = new URL(admin); db.pathname = `/${name}`
  const app = new URL(db); app.username = role; app.password = "payroll-fixture-only"
  process.env.DATABASE_URL = app.toString()
  process.env.TENANT_PII_MASTER_KEY = "0123456789abcdef".repeat(4) // gitleaks:allow — synthetic test key
  return { name, role, adminDb: db.toString() }
})
const caller = vi.hoisted(() => ({ orgId: "pay-a", userId: "pay-admin", role: "admin", principalType: "session" as "session" | "api_key" }))
vi.mock("@/lib/api-auth", () => ({ getOrgId: vi.fn(), getSession: vi.fn(), requireSessionAuth: vi.fn(),
  requireAuth: async () => ({ ...caller, email: "fixture@example.test", name: "Fixture" }), isAuthError: (value: unknown) => value instanceof Response }))
vi.mock("@/lib/tenant-capability-access", async original => ({ ...await original<typeof import("@/lib/tenant-capability-access")>(),
  requireTenantCapabilityAccessResponse: async () => null, getTenantCapabilityAccess: async () => ({ allowed: true }) }))
const pushed = vi.hoisted(() => [] as Array<{ agentIds: string[]; title: string; body: string; data?: Record<string, string> }>)
vi.mock("@/lib/mtm/push-notify", async original => ({ ...await original<typeof import("@/lib/mtm/push-notify")>(), notifyAgents: vi.fn(async (input: { agentIds: string[]; title: string; body: string; data?: Record<string, string> }) => { pushed.push(input); return { sent: 0 } }) }))

function sql(url: string, statement: string) {
  const file = createRequire(import.meta.url).resolve("prisma/build/index.js")
  const result = spawnSync(process.execPath, [file, "db", "execute", "--url", url, "--stdin"], { input: statement, encoding: "utf8", timeout: 180_000, maxBuffer: 1024 * 1024 })
  if (result.status !== 0) throw new Error(`Payroll fixture SQL failed: ${String(result.stderr || result.stdout).replace(/postgres(?:ql)?:\/\/[^\s]+/g, "[test database]")}`)
}
const BASE = "http://localhost/api/v1/mtm/attendance"
const NOW = Date.parse("2027-01-03T08:00:00Z")
const as = (userId: string, role: string, orgId = "pay-a") => { Object.assign(caller, { userId, role, orgId }) }
const admin = () => as("pay-admin", "admin"), hr = () => as("pay-hr", "manager")
const json = async (response: Response) => ({ status: response.status, body: await response.json() })
const pgDescribe = adminUrl ? describe : describe.skip
const kindOf = (key: string) => defaultAttendanceDayKinds(name => ({ az: name, ru: name, en: name })).find(one => one.key === key)!
const sums = (result: PayrollResult) => Object.fromEntries(result.lines.map(line => [line.key, line.cents]))

pgDescribe("Personnel → a month of pay on real PostgreSQL", () => {
  let prisma: typeof import("@/lib/prisma").prisma
  let bypass: typeof import("@/lib/rls-context").runWithRlsBypass
  let tenant: typeof import("@/lib/rls-context").runWithTenant
  let store: typeof import("@/lib/mtm/payroll-store")
  const routes = {} as Record<"page" | "answers" | "month" | "person" | "approve" | "reopen" | "advance" | "differences" | "file" | "finance" | "pay" | "settings", Record<string, (req: NextRequest, ctx: { params: Promise<Record<string, string>> }) => Promise<Response>>>
  let createdRole = false, createdDb = false
  const request = (path: string, method = "GET", body?: unknown) => new NextRequest(`${BASE}/${path}`, { method, ...(body === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }) })
  const none = { params: Promise.resolve({}) }
  const send = async (route: keyof typeof routes, body: unknown, method = "POST", params: Record<string, string> = {}) => json(await routes[route][method](request("payroll", method, body), { params: Promise.resolve(params) }))
  const read = async (month = "2026-12") => { const got = await json(await routes.page.GET(request(`payroll?month=${month}`), none)); expect(got, JSON.stringify(got.body).slice(0, 400)).toMatchObject({ status: 200 }); return got.body.data as PayrollPage & { finance: boolean } }
  const who = (page: PayrollPage, id: string) => page.people.find(one => one.id === `pay-${id}`) as PayrollPersonView
  const answer = async (kind: string, id: string, value: unknown, more: Record<string, unknown> = {}) => send("answers", { month: "2026-12", kind, ids: [`pay-${id}`], answer: value, ...more })
  const take = async (query: string) => { const response = await routes.file.GET(request(`payroll/file?${query}`), none); return { status: response.status, type: response.headers.get("content-type"), bytes: Buffer.from(await response.arrayBuffer()) } }
  const self = (id: string) => ({ organizationId: "pay-a", agentId: `pay-${id}`, role: "EMPLOYEE" })
  const own = (id: string) => tenant("pay-a", () => store.readOwnPayslips(self(id)))

  beforeAll(async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: NOW })
    sql(adminUrl!, `CREATE ROLE "${scratch!.role}" LOGIN PASSWORD 'payroll-fixture-only' NOSUPERUSER NOBYPASSRLS`); createdRole = true
    sql(adminUrl!, `CREATE DATABASE "${scratch!.name}"`); createdDb = true
    const schemaFile = join(mkdtempSync(join(tmpdir(), "payroll-schema-")), "schema.prisma")
    writeFileSync(schemaFile, readFileSync("prisma/schema.prisma", "utf8").split("\n").filter(line => !/Unsupported\("vector/.test(line)).join("\n"))
    const cli = createRequire(import.meta.url).resolve("prisma/build/index.js")
    const push = spawnSync(process.execPath, [cli, "db", "push", "--schema", schemaFile, "--skip-generate"], { env: { ...process.env, DATABASE_URL: scratch!.adminDb }, encoding: "utf8", timeout: 180_000, maxBuffer: 1024 * 1024 })
    if (push.status !== 0) throw new Error(`Payroll fixture schema push failed: ${String(push.stderr).slice(-600)}`)
    const migration = (name: string) => readFileSync(`prisma/migrations/${name}/migration.sql`, "utf8")
    sql(scratch!.adminDb, `DROP TABLE mtm_payroll_slips; DROP TABLE mtm_payroll_runs; DROP TABLE mtm_payroll_persons; DROP TABLE mtm_certificates; DROP TABLE mtm_employee_property; DROP TABLE mtm_personnel_deadlines; DROP TABLE mtm_employee_sign_documents; DROP TABLE mtm_employee_files; DROP TABLE mtm_employee_doc_templates; DROP TABLE mtm_employment_exits; DROP TABLE mtm_employment_changes; DROP TABLE mtm_position_instructions; DROP TABLE mtm_positions;
      DROP TABLE mtm_leave_orders; DROP TABLE mtm_leave_entitlements; DROP TABLE workforce_employment_events; DROP TYPE "WorkforceEmploymentEventKind"; DROP TABLE mtm_attendance_attachments; ALTER TABLE mtm_hrm_requests DROP COLUMN "attendanceDetails"; ALTER TABLE workforce_time_corrections DROP COLUMN "requestHash";`)
    for (const name of ["20260830150000_workforce_employment_history", "20260806120000_mtm_rls_coverage_completion", "20260806160000_mtm_rls_bypass_clause_normalization", "20261013040000_mtm_attendance_requests", "20261013060000_mtm_attendance_hr_recording", "20270209090000_mtm_leave_entitlements_orders",
      "20270225090000_mtm_employee_documents", "20270226090000_mtm_employee_document_templates", "20270319090000_mtm_positions_and_changes", "20270321090000_mtm_employment_exits", "20270326090000_mtm_personnel_papers_property_deadlines", "20270330090000_mtm_exit_settlement", "20270331090000_mtm_payroll"]) sql(scratch!.adminDb, migration(name))
    sql(scratch!.adminDb, readFileSync("scripts/rls/enable-batch-5.sql", "utf8"))
    sql(scratch!.adminDb, organizationForeignKeys())
    sql(scratch!.adminDb, `GRANT USAGE ON SCHEMA public TO "${scratch!.role}"; GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO "${scratch!.role}";`)
    prisma = (await import("@/lib/prisma")).prisma
    ;({ runWithRlsBypass: bypass, runWithTenant: tenant } = await import("@/lib/rls-context"))
    store = await import("@/lib/mtm/payroll-store")
    Object.assign(routes, {
      page: await import("@/app/api/v1/mtm/attendance/payroll/route"), answers: await import("@/app/api/v1/mtm/attendance/payroll/answers/route"), month: await import("@/app/api/v1/mtm/attendance/payroll/month/route"),
      person: await import("@/app/api/v1/mtm/attendance/payroll/people/[agentId]/route"), approve: await import("@/app/api/v1/mtm/attendance/payroll/approve/route"), reopen: await import("@/app/api/v1/mtm/attendance/payroll/reopen/route"),
      advance: await import("@/app/api/v1/mtm/attendance/payroll/advance/route"), differences: await import("@/app/api/v1/mtm/attendance/payroll/differences/route"), file: await import("@/app/api/v1/mtm/attendance/payroll/file/route"),
      finance: await import("@/app/api/v1/mtm/attendance/payroll/finance/route"), pay: await import("@/app/api/v1/mtm/attendance/positions/pay/route"), settings: await import("@/app/api/v1/mtm/attendance/positions/settings/route"),
    })
    const employees = await import("@/lib/mtm/attendance-employee-store")
    const working = Array.from({ length: 30 }, (_, index) => `2026-12-${String(index + 1).padStart(2, "0")}`).filter(day => ![0, 6].includes(new Date(`${day}T00:00:00Z`).getUTCDay()))
    await bypass(async () => {
      for (const orgId of ["pay-a", "pay-b"]) {
        await prisma.organization.create({ data: { id: orgId, name: `Nümunə ${orgId} MMC`, slug: orgId, modules: { "route-field": true, personnel: true, finance: true }, features: ["finance"], settings: { timezone: "Asia/Baku", language: "az", invoice: { defaultCurrency: "AZN", signerName: "Rauf Səfərov", signerTitle: "Direktor" } } } })
        await prisma.mtmSetting.create({ data: { organizationId: orgId, key: "attendanceEnabled", value: true } })
        await prisma.mtmWorkCalendarDay.create({ data: { organizationId: orgId, date: new Date("2026-12-31T00:00:00Z"), kind: "PUBLIC_HOLIDAY", name: "Həmrəylik günü", source: "MANUAL" } })
      }
      const user = (id: string, role: string, over: Record<string, unknown> = {}, organizationId = "pay-a") => prisma.user.create({ data: { id, organizationId, email: `${id}@example.test`, name: id === "pay-admin" ? "Rauf Səfərov" : id === "pay-hr" ? "Aytən Quliyeva" : id, role, passwordHash: "unusable-fixture-hash", ...over } })
      await user("pay-admin", "admin"); await user("pay-hr", "manager", { mtmAttendanceAll: true }); await user("pay-foreign", "admin", {}, "pay-b")
      await prisma.mtmDepartment.create({ data: { id: "pay-money", organizationId: "pay-a", name: "Mühasibatlıq" } })
      const base = { organizationId: "pay-a", attendanceParticipant: true, status: "ACTIVE" as const, role: "EMPLOYEE" as const, createdAt: new Date("2024-01-05T08:00:00Z") }
      await prisma.mtmAgent.createMany({ data: [
        { ...base, id: "pay-elcin", name: "Elçin Babayev", position: "Mühasib", departmentId: "pay-money" }, { ...base, id: "pay-gunel", name: "Günel Həsənova", position: "Satış meneceri", appLanguage: "ru" },
        { ...base, id: "pay-vusal", name: "Vüsal Kərimov", position: "Anbar müdiri" }, { ...base, id: "pay-sevda", name: "Sevda Cəfərova", position: "Baş mühasib" }, { ...base, id: "pay-nigar", name: "Nigar Əliyeva", position: "Kassir" },
        { ...base, id: "pay-rena", name: "Rəna Salmanova", position: "Satış meneceri" }, { ...base, id: "pay-hr-card", name: "Aytən Quliyeva", position: "Kadrlar", userId: "pay-hr" }, { ...base, id: "pay-orxan", name: "Orxan Əliyev", position: "Sürücü" },
        { ...base, id: "pay-new", name: "Fərid Abbasov", position: "Anbardar" }, { ...base, id: "pay-foreign-card", organizationId: "pay-b", name: "Başqa Şirkət" },
      ] })
    })
    const actor = { organizationId: "pay-a", userId: "pay-admin", principalType: "session" as const }
    for (const [id, hired] of [["elcin", "2024-02-01"], ["gunel", "2024-02-01"], ["vusal", "2024-02-01"], ["sevda", "2024-02-01"], ["nigar", "2024-02-01"], ["rena", "2024-02-01"], ["hr-card", "2024-02-01"], ["orxan", "2024-02-01"], ["new", "2026-12-16"]])
      await tenant("pay-a", () => prisma.$transaction((tx: Parameters<typeof employees.recordAttendanceInitialHire>[0]) => employees.recordAttendanceInitialHire(tx, actor, `pay-${id}`, hired, "Asia/Baku")))
    await bypass(async () => {
      const day = async (id: string, date: string, from = "05:00", to = "14:00") => {
        const workdayId = `${id}-${date}`, startedAt = new Date(`${date}T${from}:00Z`), completedAt = new Date(`${date}T${to}:00Z`)
        await prisma.mtmAgentWorkday.create({ data: { id: workdayId, organizationId: "pay-a", agentId: `pay-${id}`, workDate: new Date(`${date}T00:00:00Z`), status: "COMPLETED", startedAt, completedAt, totalPausedSeconds: 0 } })
        await prisma.mtmAgentWorkdayEvent.createMany({ data: [["START", startedAt], ["FINISH", completedAt]].map(([type, at]) => ({ id: `${workdayId}-${type}`, clientEventId: `${workdayId}-${type}`, organizationId: "pay-a", agentId: `pay-${id}`, workdayId, type: type as "START", occurredAt: at as Date, claimedAt: at as Date, capturedAt: at as Date, queuedAt: at as Date, serverReceivedAt: at as Date, appliedAt: at as Date, schemaVersion: 1 })) })
      }
      const away = (id: string, key: string, from: string, to: string, type = "LEAVE") => prisma.mtmHrmRequest.create({ data: { id: randomUUID(), organizationId: "pay-a", agentId: `pay-${id}`, clientRequestId: randomUUID(), type: type as "LEAVE", reason: "", status: "APPROVED", startDate: new Date(`${from}T00:00:00Z`), endDate: new Date(`${to}T00:00:00Z`), submittedAt: new Date(`${from}T04:00:00Z`), decidedAt: new Date(`${from}T04:10:00Z`),
        attendanceDetails: { version: 1, kind: key, unit: "DAYS", startTime: null, endTime: null, timezone: "Asia/Baku", dayKind: kindOf(key), attachmentIds: [], submissionHash: "0".repeat(64) } } })
      await away("gunel", "SICK_LEAVE", "2026-12-14", "2026-12-20"); await away("sevda", "ANNUAL_LEAVE", "2026-12-21", "2026-12-30"); await away("rena", "BUSINESS_TRIP", "2026-12-07", "2026-12-09")
      // Begins on a holiday: nothing of it is December's.
      await away("hr-card", "ANNUAL_LEAVE", "2026-12-31", "2027-01-08")
      const off: Record<string, [string, string]> = { gunel: ["2026-12-14", "2026-12-20"], sevda: ["2026-12-21", "2026-12-30"], rena: ["2026-12-07", "2026-12-09"], new: ["2026-12-01", "2026-12-15"], orxan: ["2026-12-16", "2026-12-31"] }
      for (const id of ["elcin", "gunel", "vusal", "sevda", "nigar", "rena", "hr-card", "orxan", "new"]) for (const date of working) {
        if (off[id] && date >= off[id][0] && date <= off[id][1]) continue
        // Three hours over on the 8th; Rəna has nothing written on the 3rd and the 4th.
        if (id === "rena" && ["2026-12-03", "2026-12-04"].includes(date)) continue
        await day(id, date, "05:00", id === "vusal" && date === "2026-12-08" ? "17:00" : "14:00")
      }
      // A Saturday morning of four hours.
      await day("vusal", "2026-12-12", "05:00", "09:00")
      await prisma.mtmEmploymentExit.create({ data: { organizationId: "pay-a", agentId: "pay-orxan", reason: "own", lastDay: new Date("2026-12-15T00:00:00Z"), noticeOn: new Date("2026-12-01T00:00:00Z"), issuedOn: new Date("2026-12-01T00:00:00Z"), orderYear: 2026, orderNumber: "1-X", details: "v2:1:fixture", createdBy: "pay-admin" } })
    })
    admin()
    for (const [id, pay, from] of [["elcin", "1000", "2024-02-01"], ["gunel", "900", "2024-02-01"], ["vusal", "1760", "2024-02-01"], ["sevda", "2200", "2024-02-01"], ["rena", "1400", "2024-02-01"], ["hr-card", "800", "2024-02-01"], ["new", "880", "2026-12-16"]])
      expect((await json(await routes.pay.POST(request("positions/pay", "POST", { from, people: [{ agentId: `pay-${id}`, pay }] }), none))).status, id).toBe(201)
  }, 240_000)
  afterAll(async () => {
    vi.useRealTimers()
    await prisma?.$disconnect()
    if (createdDb) sql(adminUrl!, `DROP DATABASE "${scratch!.name}" WITH (FORCE)`)
    if (createdRole) sql(adminUrl!, `DROP ROLE "${scratch!.role}"`)
  })

  it("lays the month down from what is known, and asks only for the rest", async () => {
    hr()
    const page = await read()
    expect(page).toMatchObject({ month: "2026-12", state: "open", paidOn: "2027-01-05", currency: "AZN", rules: { sector: null }, timesheet: { finished: true, closed: 0, people: 8 }, isAdmin: false, finance: true, changed: [] })
    expect(page.people.map(one => one.name)).toHaveLength(8)
    // Whoever leaves in the month is paid by the final settlement, and is only named.
    expect(page.leaving).toMatchObject([{ id: "pay-orxan", lastDay: "2026-12-15" }])
    expect(who(page, "elcin").facts).toMatchObject({ salary: 100_000, monthDays: 22, workedDays: 22, norm: 22 * 480, absent: [], overtime: { minutes: 0 }, night: { minutes: 0 } })
    expect(Object.fromEntries(page.people.map(one => [one.id.slice(4), one.questions.map(q => q.kind)]))).toEqual({
      elcin: ["taxes"], gunel: ["sick", "taxes"], vusal: ["overtime", "offday", "taxes"], sevda: ["leave", "taxes"], nigar: ["salary", "taxes"], rena: ["absent", "taxes"], "hr-card": ["taxes"], new: ["taxes"] })
    // One question about the company, and nobody's taxes are asked any more.
    expect(await send("month", { month: "2026-12", rules: { payDay: 31 } }, "PUT")).toMatchObject({ status: 400, body: { problem: "payDay:range" } })
    expect(await send("month", { month: "2026-12", rules: { sector: "private" } }, "PUT")).toMatchObject({ status: 200 })
    const now = await read()
    expect(now.people.flatMap(one => one.questions.map(q => q.kind)).sort()).toEqual(["absent", "leave", "offday", "overtime", "salary", "sick"])
    expect(sums(who(now, "elcin").result)).toEqual({ salary: 100_000, incomeTax: 2400, social: 8600, unemployment: 500, medical: 2000 })
    // Hired in the middle: the days from then on. A trip: three days by the average of October and November.
    expect(who(now, "new").facts).toMatchObject({ monthDays: 22, workedDays: 11 }); expect(sums(who(now, "new").result).salary).toBe(44_000)
    expect(who(now, "rena").facts!.trip).toMatchObject({ days: 3, earned: 280_000, workDays: 43 }); expect(sums(who(now, "rena").result).trip).toBe(19_535)
    expect(who(now, "gunel").facts!.sick).toMatchObject({ days: 7, companyDays: 7, start: "2026-12-14", earned: 1_080_000, quarterDays: 365, excluded: 0, record: true })
    expect(who(now, "vusal").facts).toMatchObject({ overtime: { minutes: 180, agreed: 0 }, offday: { minutes: 240, dates: ["2026-12-12"] } })
    expect(await bypass(() => prisma.mtmPayrollRun.count())).toBe(0)
  })

  it("takes the answers, each for what is asked now, and keeps them sealed", async () => {
    hr()
    expect(await answer("sick", "gunel", { of: 6, by: "rule", earned: "10800", excluded: 0 })).toMatchObject({ status: 409, body: { problem: "sick:stale" } })
    expect(await answer("sick", "gunel", { of: 7, by: "rule", earned: "", excluded: 0 })).toMatchObject({ status: 400, body: { problem: "earned:required" } })
    for (const [kind, id, value] of [["sick", "gunel", { of: 7, by: "rule", earned: "10800", excluded: 0 }], ["overtime", "vusal", { of: 180, by: "rule" }], ["offday", "vusal", { of: 240, by: "rule" }], ["leave", "sevda", { of: 10, monthly: "2200", given: "600" }], ["absent", "rena", { of: 2, paid: false }]] as const)
      expect(await answer(kind, id, value), kind).toMatchObject({ status: 200, body: { data: { answered: 1 } } })
    expect(await answer("overtime", "vusal", { of: 180, by: "none" })).toMatchObject({ status: 409, body: { code: "MTM_ATTENDANCE_PAYROLL_ANSWERED" } })
    expect(await answer("salary", "nigar", { pay: "" })).toMatchObject({ status: 400 })
    expect(await answer("salary", "nigar", { pay: "700" })).toMatchObject({ status: 200 })
    const page = await read()
    expect(page.people.flatMap(one => one.questions)).toEqual([])
    expect(sums(who(page, "gunel").result)).toMatchObject({ salary: 69_545, sick: 20_712 })
    // 1 760 over 176 hours: three hours twice, four of a Saturday twice — the month's hours are all worked.
    expect(sums(who(page, "vusal").result)).toMatchObject({ overtime: 6000, offday: 8000 })
    // Ten days by the average are 723,68; eight of the twenty-two working days at 2 200 are 800,00, and that is paid.
    expect(who(page, "sevda").facts!.leave).toMatchObject({ days: 10, monthly: 220_000, parts: [{ from: "2026-12-21", days: 10, workDays: 8, last: 220_000 }] })
    expect(sums(who(page, "sevda").result)).toMatchObject({ salary: 140_000, leave: 80_000, leavePaid: 60_000 })
    expect(who(page, "sevda").result.lines.find(one => one.key === "leave")!.how).toMatchObject({ kind: "leaveFloor", compared: { average: 72_368, floor: 80_000, last: 220_000, workDays: 8, of: 22 } })
    // The part of a leave in the next month keeps its first day, and the average of the months before it.
    expect(who(page, "hr-card").facts!.leave).toBeNull()
    expect(who(await read("2027-01"), "hr-card").facts!.leave).toMatchObject({ days: 8, monthly: 80_000, parts: [{ from: "2026-12-31", days: 8, workDays: 6, last: 80_000 }] })
    expect(sums(who(page, "nigar").result).salary).toBe(70_000)
    const rows = await bypass(() => prisma.mtmPayrollSlip.findMany({ select: { answers: true, slip: true } }))
    expect(rows).toHaveLength(4); for (const row of rows) { expect(row.answers).toMatch(/^v2:\d+:/); expect(row.slip).toBeNull() }
    // An answer is taken back, and the question stands again.
    expect(await answer("absent", "rena", undefined, { clear: true })).toMatchObject({ status: 200 })
    expect(who(await read(), "rena").questions).toEqual([{ kind: "absent" }])
    expect(await send("answers", { month: "2026-12", kind: "absent", ids: ["pay-rena", "pay-elcin"], common: true })).toMatchObject({ status: 200, body: { data: { answered: 1 } } })
  })

  it("holds alimony by its share, and what stands for a person from month to month", async () => {
    hr()
    const save = (id: string, body: unknown) => send("person", body, "PUT", { agentId: `pay-${id}` })
    expect(await save("elcin", { standing: { account: "AZ00XXXX", held: [] } })).toMatchObject({ status: 400, body: { problem: "account:number" } })
    expect(await save("elcin", { standing: { held: [{ kind: "alimony", name: "Aliment", percent: 80 }] } })).toMatchObject({ status: 400, body: { problem: "held.0.percent:range" } })
    expect(await save("elcin", { standing: { account: "AZ21 NABZ 0000 0000 1370 1000 1944", bank: "Nümunə Bank", held: [{ kind: "alimony", name: "Aliment", percent: "25" }] } })).toMatchObject({ status: 200 })
    expect(await save("vusal", { standing: { relief: { status: 400, dependents: true }, held: [] } })).toMatchObject({ status: 200 })
    expect(await save("gunel", { month: "2026-12", lines: { extra: [{ name: "Yemək pulu", cents: "50", withheld: "none" }] } })).toMatchObject({ status: 200 })
    // HR do not answer about themselves; an administrator does.
    expect(await save("hr-card", { month: "2026-12", lines: { extra: [{ name: "Mükafat", cents: "500" }] } })).toMatchObject({ status: 403, body: { code: "MTM_ATTENDANCE_PAYROLL_OWN" } })
    const page = await read()
    expect(who(page, "hr-card").own).toBe(true)
    expect(who(page, "elcin").result).toMatchObject({ held: 24_400, pay: 62_100, notes: [] })
    expect(who(page, "vusal").result.lines.find(one => one.key === "incomeTax")!.how).toMatchObject({ kind: "tax", relief: 65_000 })
    expect(sums(who(page, "gunel").result)["extra.0"]).toBe(5000)
    const kept = await bypass(() => prisma.mtmPayrollPerson.findMany({ select: { details: true } }))
    for (const row of kept) { expect(row.details).toMatch(/^v2:\d+:/); expect(row.details).not.toContain("AZ21") }
  })

  it("shows nothing to whoever may not see salaries, or belongs elsewhere", async () => {
    admin(); expect((await json(await routes.settings.PUT(request("positions/settings", "PUT", { payAdminOnly: true }), none))).status).toBe(200)
    hr(); expect(await json(await routes.page.GET(request("payroll?month=2026-12"), none))).toMatchObject({ status: 403, body: { code: "MTM_ATTENDANCE_PAY_FORBIDDEN" } })
    expect((await take("month=2026-12&what=bank")).status).toBe(403)
    admin(); expect((await json(await routes.settings.PUT(request("positions/settings", "PUT", { payAdminOnly: false }), none))).status).toBe(200)
    as("pay-foreign", "admin", "pay-b")
    expect((await read()).people.map(one => one.id)).toEqual(["pay-foreign-card"])
    expect(await answer("absent", "rena", { of: 2, paid: true })).toMatchObject({ status: 404 })
    as("pay-seller", "sales"); expect((await json(await routes.page.GET(request("payroll?month=2026-12"), none))).status).toBeGreaterThanOrEqual(403)
  })

  it("approves the month that was shown, freezes every slip, and tells people without a sum", async () => {
    hr()
    const page = await read()
    expect(await send("approve", { month: "2026-12", seal: "0".repeat(64) })).toMatchObject({ status: 409, body: { code: "MTM_ATTENDANCE_PAYROLL_CHANGED" } })
    expect(await own("elcin")).toEqual({ slips: [] })
    const both = await Promise.all([send("approve", { month: "2026-12", seal: page.seal }), send("approve", { month: "2026-12", seal: page.seal })])
    expect(both.map(one => one.status).sort()).toEqual([200, 409])
    const approved = await read()
    expect(approved).toMatchObject({ state: "approved", approved: { by: "Aytən Quliyeva" }, changed: [], payChangesIn: "2027-01" })
    expect(approved.people.map(one => one.result)).toEqual(expect.arrayContaining(page.people.map(one => one.result)))
    expect(approved.totals).toEqual(page.totals)
    // «Analitika» shows the month's sum, and not to whoever may not see salaries.
    const { readApprovedPay } = await import("@/lib/mtm/payroll-store"), gross = approved.people.filter(one => one.currency === approved.currency).reduce((sum, one) => sum + one.result.gross, 0) / 100
    const months = await tenant("pay-a", () => readApprovedPay({ organizationId: "pay-a", userId: "pay-admin", principalType: "session" }, ["2026-11", "2026-12"], new Date("2026-12-31T12:00:00Z")))
    expect(months.months).toMatchObject([{ month: "2026-12", joined: 0, left: 0, raised: 0 }]); expect(months.months[0].gross).toBeCloseTo(gross, 2)
    expect(months.months[0].units.reduce((sum, one) => sum + one.gross, 0)).toBeCloseTo(gross, 2)
    expect(pushed.map(one => one.title).sort()).toEqual(["Dekabr: maaş vərəqəniz hazırdır", "Декабрь: расчётный лист готов"])
    // The tap opens «Maaşım» itself in the app that knows it; an older one opens Kabinet.
    for (const one of pushed) expect(one.data).toMatchObject({ target: "OwnKabinet", section: "pay" })
    expect(JSON.stringify(pushed.map(({ title, body }) => [title, body]))).not.toMatch(/\d{3}/)
    expect(() => sql(scratch!.adminDb, `UPDATE mtm_payroll_slips SET "updatedBy" = 'x'`)).toThrow(/not rewritten/)
    expect(() => sql(scratch!.adminDb, `DELETE FROM mtm_payroll_slips`)).toThrow(/not rewritten/)
    expect(await answer("absent", "rena", undefined, { clear: true })).toMatchObject({ status: 409, body: { code: "MTM_ATTENDANCE_PAYROLL_APPROVED" } })
    const journal = JSON.stringify(await bypass(() => prisma.mtmAuditLog.findMany({ where: { entity: "mtm_payroll" }, select: { action: true, newData: true } })))
    expect(journal).toContain("MTM_ATTENDANCE_PAYROLL_APPROVED"); expect(journal).not.toMatch(/62100|621|69545|Aliment|AZ21/)
  })

  it("shows a person their own slip, and nobody else's", async () => {
    const { slips } = await own("elcin")
    expect(slips).toMatchObject([{ month: "2026-12", paidOn: "2027-01-05", currency: "AZN", result: { gross: 100_000, pay: 62_100 } }])
    const opened = await tenant("pay-a", () => store.openOwnPayslip(self("elcin"), "2026-12"))
    expect(opened.slip.person.name).toBe("Elçin Babayev")
    await expect(tenant("pay-a", () => store.openOwnPayslip(self("elcin"), "2026-11"))).rejects.toMatchObject({ code: "MTM_ATTENDANCE_PAYROLL_NOT_FOUND" })
    await expect(tenant("pay-b", () => store.readOwnPayslips({ organizationId: "pay-b", agentId: "pay-elcin", role: "EMPLOYEE" }))).rejects.toMatchObject({ status: 403 })
  })

  it("gives the bank's list, the sheet, a slip, and drafts in «Maliyyə» with both parts of the insurance", async () => {
    hr()
    const bank = await take("month=2026-12&what=bank"), book = new ExcelJS.Workbook()
    await book.xlsx.load(bank.bytes as unknown as ArrayBuffer)
    const rows: unknown[][] = []; book.worksheets[0].eachRow(row => rows.push((row.values as unknown[]).slice(1)))
    // Only who has an account; the others sign for the money.
    expect(rows.slice(1)).toEqual([[1, "Elçin Babayev", "AZ21NABZ00000000137010001944", "Nümunə Bank", 621, "AZN", "Əmək haqqı, dekabr 2026"]])
    for (const query of ["what=sheet", "what=slip&agentId=pay-sevda"]) { const file = await take(`month=2026-12&${query}`); expect(file).toMatchObject({ status: 200, type: "application/pdf" }); expect((await PDFDocument.load(file.bytes)).getPageCount()).toBe(1) }
    expect((await take("month=2026-12&what=slip&agentId=pay-orxan")).status).toBe(404)
    const page = await read(), total = page.totals[0], line = (key: string) => page.people.reduce((sum, one) => sum + (sums(one.result)[key] ?? 0), 0), company = (key: "social" | "unemployment" | "medical") => page.people.reduce((sum, one) => sum + one.result.employer![key], 0)
    expect(await send("finance", { month: "2026-12" })).toMatchObject({ status: 200, body: { data: { orders: 6 } } })
    expect(await send("finance", { month: "2026-12" })).toMatchObject({ status: 409 })
    const orders = await bypass(() => prisma.paymentOrder.findMany({ where: { organizationId: "pay-a" }, orderBy: { orderNumber: "asc" }, select: { counterpartyName: true, amount: true, status: true } }))
    expect(orders.map((one: { counterpartyName: string | null; amount: number; status: string }) => [one.counterpartyName, Math.round(one.amount * 100), one.status])).toEqual([
      ["Əməkdaşlar", total.pay, "draft"], ["Dövlət Vergi Xidməti", line("incomeTax"), "draft"], ["Dövlət Sosial Müdafiə Fondu", line("social") + company("social"), "draft"],
      ["İşsizlikdən sığorta fondu", line("unemployment") + company("unemployment"), "draft"], ["İcbari tibbi sığorta", line("medical") + company("medical"), "draft"], ["İcra sənədləri üzrə", 24_400, "draft"]])
  })

  it("gives the accountant the month as lines that close on what is still to be paid, once the units are known", async () => {
    hr()
    const books = await import("@/app/api/v1/mtm/attendance/payroll/books/route"), look = async () => json(await books.GET(request("payroll/books?month=2026-12"), none as never)), write = async (body: unknown) => json(await books.PUT(request("payroll/books", "PUT", body), none as never))
    const first = (await look()).body.data as import("@/lib/mtm/payroll-books-store").PayrollBooksView, page = await read()
    expect(first.book).toBeNull(); expect(first.units.reduce((sum, one) => sum + one.people, 0)).toBe(page.people.length)
    expect((await take("month=2026-12&what=books")).status).toBe(409)
    for (const wrong of [{}, { units: { x: "bank" } }, { accounts: { people: "abc" } }, { accounts: { nothing: "533" } }]) expect((await write(wrong)).status).toBe(400)
    // Two units answered at the same moment: neither loses the other's answer.
    expect((await Promise.all(first.units.map((one, index) => write({ units: { [one.unit]: index ? "office" : "sales" } })))).every(one => one.status === 200)).toBe(true)
    expect((await write({ accounts: { people: "533" } })).status).toBe(200)
    const { book, accounts } = (await look()).body.data as import("@/lib/mtm/payroll-books-store").PayrollBooksView, total = page.totals[0], sum = (pick: (line: { debit: string; credit: string }) => boolean) => book!.lines.filter(pick).reduce((all, line) => all + line.cents, 0)
    expect(accounts).toMatchObject({ people: "533", incomeTax: "521.01" })
    expect(book!.totals).toMatchObject([{ currency: "AZN", expense: total.gross + total.employer!, people: total.pay + total.given, held: total.held }])
    expect(sum(line => line.credit === "533") - sum(line => line.debit === "533")).toBe(total.pay + total.given)
    // The file is those lines and nothing else on its first sheet; names only when they are asked for.
    const open = async (query: string) => { const file = await take(`month=2026-12&what=books${query}`), workbook = new ExcelJS.Workbook(); expect(file.status).toBe(200); await workbook.xlsx.load(file.bytes as unknown as ArrayBuffer); return { workbook, text: JSON.stringify(workbook.worksheets.map(sheet => sheet.getSheetValues())) } }
    const plain = await open(""), named = await open("&names=1"), rows: unknown[][] = []
    plain.workbook.worksheets[0].eachRow(row => rows.push((row.values as unknown[]).slice(1)))
    expect(rows[0]).toEqual(["Tarix", "Dövr", "Debet", "Kredit", "Məbləğ", "Valyuta", "Şöbə", "Əməliyyat kodu", "Qrup", "Açıqlama", "Paket ID", "Sətir ID"])
    expect(rows.slice(1).map(row => [row[0], row[1], row[2], row[3], Math.round(Number(row[4]) * 100)])).toEqual(book!.lines.map(line => [new Date("2026-12-31T00:00:00.000Z"), "2026-12", line.debit, line.credit, line.cents]))
    expect(new Set(rows.slice(1).map(row => row[11])).size).toBe(book!.lines.length)
    // The check sheet counts the lines by formulas and holds the slips' own sums beside them: the two agree.
    const check: unknown[][] = []; plain.workbook.worksheets[1].eachRow(row => check.push((row.values as unknown[]).slice(1)))
    const group = (name: string) => rows.slice(1).filter(row => row[8] === name).reduce((all, row) => all + Math.round(Number(row[4]) * 100), 0), kept = (name: string) => Math.round(Number(check.find(row => row[0] === name)![2]) * 100)
    expect([kept("Hesablanıb"), kept("Şirkətin sığorta payı"), kept("İşçilərdən digər tutulmalar"), kept("Əməkdaşlara, əvvəl verilən daxil")]).toEqual([group("PAY"), group("EMPLOYER"), group("DEDUCTION"), group("PAY") - group("STATE") - group("DEDUCTION")])
    expect(kept("Hesablanıb")).toBe(total.gross); expect(check[1][1]).toMatchObject({ formula: expect.stringContaining("SUMIFS") })
    expect(plain.text).not.toContain("Elçin"); expect(named.text).toContain("Elçin Babayev"); expect(named.workbook.worksheets).toHaveLength(4)
    as("pay-foreign", "admin", "pay-b"); expect((await look()).status).toBe(409)
    as("pay-seller", "sales"); expect((await look()).status).toBeGreaterThanOrEqual(403)
  })

  it("pays what an approved month should have been as a difference, by its own rates and once", async () => {
    // A salary written wrong: December had to be 1 100.
    admin()
    expect((await json(await routes.pay.POST(request("positions/pay", "POST", { from: "2024-02-01", people: [{ agentId: "pay-elcin", pay: "1100" }] }), none))).status).toBe(201)
    hr()
    const page = await read()
    expect(who(page, "elcin").result.gross).toBe(100_000)
    expect(page.changed).toMatchObject([{ id: "pay-elcin", difference: { month: "2026-12", gross: 10_000, incomeTax: 300, social: 1000, unemployment: 50, medical: 200, net: 8450 } }])
    expect(await send("differences", { month: "2026-12", ids: ["pay-elcin", "pay-gunel"] })).toMatchObject({ status: 200, body: { data: { people: 1, month: "2027-01" } } })
    expect(await send("differences", { month: "2026-12", ids: ["pay-elcin"] })).toMatchObject({ status: 409, body: { code: "MTM_ATTENDANCE_PAYROLL_NOTHING_TO_PAY" } })
    expect((await read()).changed).toEqual([])
    const january = who(await read("2027-01"), "elcin"), plain = january.result.lines.filter(one => one.section !== "adjust")
    expect(january.result.lines.find(one => one.section === "adjust")).toMatchObject({ key: "adjust.2026-12", cents: 8450 })
    // January itself is taxed as January, with nothing of December in it: 5 % of 1 100 less 200.
    expect(plain.find(one => one.key === "incomeTax")).toMatchObject({ cents: Math.round((january.result.gross - 20_000) * 0.05) })
    // The month cannot be opened again under a difference that is already on its way.
    admin(); expect(await send("reopen", { month: "2026-12", reason: "Səhv" })).toMatchObject({ status: 409, body: { code: "MTM_ATTENDANCE_PAYROLL_ADJUSTED" } })
    await bypass(() => prisma.mtmPayrollRun.deleteMany({ where: { month: new Date("2027-01-01T00:00:00Z") } }))
  })

  it("takes an answer that comes after the approval: the slip stays, the difference is paid", async () => {
    // Rəna's two days without a mark turned out to be worked.
    hr(); const slip = who(await read(), "rena").result
    expect(await answer("absent", "rena", { of: 5, paid: true })).toMatchObject({ status: 409, body: { problem: "absent:stale" } })
    expect(await answer("absent", "rena", { of: 2, paid: true })).toMatchObject({ status: 200, body: { data: { answered: 1 } } })
    expect(await answer("overtime", "hr-card", { of: 60, by: "rule" })).toMatchObject({ status: 403 })
    const page = await read(), rena = who(page, "rena"), part = page.changed.find(one => one.id === "pay-rena")!
    expect(rena.result).toEqual(slip); expect(rena.now!.answers.absent).toEqual({ of: 2, paid: true })
    // Two of twenty-two working days of 1 400.
    expect(part.difference.gross).toBe(sums(calculatePayroll(rena.now!.facts, rena.now!.answers, ownRates(page.rules, "AZN", "2026-12"))).salary - sums(slip).salary)
    expect(Math.abs(part.difference.gross - 12_727)).toBeLessThanOrEqual(1)
    expect(await send("differences", { month: "2026-12", ids: ["pay-rena"] })).toMatchObject({ status: 200, body: { data: { people: 1 } } })
    expect((await read()).changed.map(one => one.id)).not.toContain("pay-rena")
    // Answered back, it is money paid too much: shown, and never taken off by itself.
    expect(await answer("absent", "rena", { of: 2, paid: false })).toMatchObject({ status: 200 })
    expect((await read()).changed.find(one => one.id === "pay-rena")!.difference.gross).toBe(-part.difference.gross)
    expect(await send("differences", { month: "2026-12", ids: ["pay-rena"] })).toMatchObject({ status: 409 })
    admin(); expect(await send("reopen", { month: "2026-12", reason: "Səhv" })).toMatchObject({ status: 409, body: { code: "MTM_ATTENDANCE_PAYROLL_ADJUSTED" } })
    await bypass(() => prisma.mtmPayrollRun.deleteMany({ where: { month: new Date("2027-01-01T00:00:00Z") } }))
  })

  it("is opened again only by an administrator with a reason, takes its drafts back, and gives an advance once", async () => {
    hr(); expect(await send("reopen", { month: "2026-12", reason: "Səhv" })).toMatchObject({ status: 403, body: { code: "MTM_ATTENDANCE_PAYROLL_ADMIN_ONLY" } })
    admin(); expect(await send("reopen", { month: "2026-12", reason: " " })).toMatchObject({ status: 400, body: { problem: "reason:required" } })
    const [order] = await bypass(() => prisma.paymentOrder.findMany({ where: { organizationId: "pay-a" }, take: 1, select: { id: true } }))
    await bypass(() => prisma.paymentOrder.update({ where: { id: order.id }, data: { status: "approved" } }))
    expect(await send("reopen", { month: "2026-12", reason: "Səhv" })).toMatchObject({ status: 409, body: { code: "MTM_ATTENDANCE_PAYROLL_ORDER_SENT" } })
    await bypass(() => prisma.paymentOrder.update({ where: { id: order.id }, data: { status: "draft" } }))
    expect(await send("reopen", { month: "2026-12", reason: "Maaş səhv yazılıb" })).toMatchObject({ status: 200 })
    expect(await bypass(() => prisma.paymentOrder.count({ where: { organizationId: "pay-a" } }))).toBe(0)
    expect(await own("elcin")).toEqual({ slips: [] })
    const page = await read()
    // The answers stayed, and the figures are today's.
    expect(page).toMatchObject({ state: "open", reopenReason: "Maaş səhv yazılıb" }); expect(page.people.flatMap(one => one.questions)).toEqual([]); expect(who(page, "elcin").result.gross).toBe(110_000)

    hr(); expect(await send("month", { month: "2027-01", rules: { advanceDay: 20 } }, "PUT")).toMatchObject({ status: 200 })
    const january = await read("2027-01")
    expect(january.advance).toMatchObject({ state: "due", on: "2027-01-20" }); expect(january.advance.rows.find(one => one.id === "pay-elcin")).toMatchObject({ cents: 44_000 })
    expect(await send("advance", { month: "2027-01", paidOn: "2027-01-20", rows: [{ id: "pay-elcin", cents: "440" }, { id: "pay-gunel", cents: "" }] })).toMatchObject({ status: 200, body: { data: { people: 1 } } })
    expect(await send("advance", { month: "2027-01", paidOn: "2027-01-20", rows: [{ id: "pay-gunel", cents: "100" }] })).toMatchObject({ status: 409, body: { code: "MTM_ATTENDANCE_PAYROLL_ADVANCE_GIVEN" } })
    const after = await read("2027-01")
    expect(sums(who(after, "elcin").result).advance).toBe(44_000); expect(sums(who(after, "gunel").result).advance).toBeUndefined()
    expect((await take("month=2027-01&run=advance&what=bank")).status).toBe(200)
    // An advance is not a payslip.
    expect(await own("elcin")).toEqual({ slips: [] })
    admin(); expect(await send("reopen", { month: "2027-01", kind: "advance", reason: "Məbləğ səhvdir" })).toMatchObject({ status: 200 })
    expect(sums(who(await read("2027-01"), "elcin").result).advance).toBeUndefined()
  })

  it("goes away with the company, approved or not", async () => {
    hr(); const page = await read(); expect(await send("approve", { month: "2026-12", seal: page.seal })).toMatchObject({ status: 200 })
    await bypass(async () => { await prisma.organization.delete({ where: { id: "pay-a" } }) }).catch((error: Error) => { if (!/work|immutable|retention/i.test(error.message)) throw error })
    sql(scratch!.adminDb, `DELETE FROM mtm_payroll_runs WHERE "organizationId" = 'pay-a'`)
    expect(await bypass(() => prisma.mtmPayrollSlip.count({ where: { organizationId: "pay-a" } }))).toBe(0)
  })
})
