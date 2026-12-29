/**
 * The invented staff of the demonstration company on a real Postgres (owner 2026-12-22: «заполнишь тенант leaddrive
 * сотрудниками и демо данными, чтоб можно было показывать и анализировать»). The real job, connected as an
 * application role without BYPASSRLS, with the module's own checks and triggers from their migrations; what it made
 * is read by the stores behind the Kadr uçotu screens.
 *
 * Two companies stand next to the demonstration one: a customer who was given the flag by mistake, and the
 * demonstration company's own real employee. Neither may be written to.
 *
 * Every moment is handed to the job and to each reader (`now`), so the date here is a plain one.
 */
import { spawnSync } from "node:child_process"
import { createRequire } from "node:module"
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { tmpdir } from "node:os"
import { Prisma } from "@prisma/client"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"
import { MTM_DEMO_PULSE_FEATURE } from "@/lib/mtm/demo-pulse-plan"
import { addDateKeyDays } from "@/lib/mtm/mobile-week"
import { PERSONNEL_DEMO_EXIT, PERSONNEL_DEMO_PEOPLE, PERSONNEL_DEMO_PROPERTY, PERSONNEL_DEMO_PREFIX, PERSONNEL_DEMO_START, personnelDemoCode } from "@/lib/mtm/personnel-demo-plan"

const adminUrl = process.env.MTM_ATTENDANCE_TEST_DATABASE_URL
if (!adminUrl && process.env.MTM_ATTENDANCE_DB_GATE === "required") throw new Error("MTM_ATTENDANCE_TEST_DATABASE_URL is required")
const scratch = vi.hoisted(() => {
  const admin = process.env.MTM_ATTENDANCE_TEST_DATABASE_URL
  if (!admin) return null
  const name = `mtm_pdemo_${process.pid}_${Date.now()}`, role = `${name}_app`
  const db = new URL(admin); db.pathname = `/${name}`
  const app = new URL(db); app.username = role; app.password = "pdemo-fixture-only"
  process.env.DATABASE_URL = app.toString()
  process.env.TENANT_PII_MASTER_KEY = "0123456789abcdef".repeat(4) // gitleaks:allow — synthetic test key
  return { name, role, adminDb: db.toString() }
})
const told = vi.hoisted(() => [] as unknown[])
vi.mock("@/lib/mtm/push-notify", async original => ({ ...await original<typeof import("@/lib/mtm/push-notify")>(), notifyAgents: vi.fn(async (input: unknown) => { told.push(input); return { sent: 0, failed: 0, retired: 0 } }) }))
vi.mock("@/lib/push-send", async original => ({ ...await original<typeof import("@/lib/push-send")>(), sendPushToUser: vi.fn(async (...input: unknown[]) => { told.push(input); return { sent: 0, removed: 0 } }) }))
vi.mock("@/lib/email", () => ({ sendEmail: vi.fn(async (input: unknown) => { told.push(input); return { success: true } }) }))

function sql(url: string, statement: string) {
  const file = createRequire(import.meta.url).resolve("prisma/build/index.js")
  const result = spawnSync(process.execPath, [file, "db", "execute", "--url", url, "--stdin"], { input: statement, encoding: "utf8", timeout: 180_000, maxBuffer: 1024 * 1024 })
  if (result.status !== 0) throw new Error(`Personnel demo fixture SQL failed: ${String(result.stderr || result.stdout).replace(/postgres(?:ql)?:\/\/[^\s]+/g, "[test database]")}`)
}
const pgDescribe = adminUrl ? describe : describe.skip
/** Wednesday, ten past three in Baku: everybody has come and eaten, nobody has left. */
const AFTERNOON = new Date("2026-12-23T11:10:00.000Z"), TODAY = "2026-12-23"
/** The same evening, after the last of them has gone. */
const NIGHT = new Date("2026-12-23T18:50:00.000Z")
const ORG = "pdemo-org"
type ReportRow = { kind: string; employeeName: string; date: string; flags: string[] }
type DemoCard = { id: string; name: string; phone: string | null; email: string | null; userId: string | null; passwordHash: string | null; role: string; status: string
  personnelNumber: string | null; workPhone: string | null; departmentId: string | null }

pgDescribe("the demonstration company's invented staff on real PostgreSQL", () => {
  let prisma: typeof import("@/lib/prisma").prisma
  let tenant: typeof import("@/lib/rls-context").runWithTenant
  let bypass: typeof import("@/lib/rls-context").runWithRlsBypass
  let demo: typeof import("@/lib/mtm/personnel-demo")
  let createdRole = false, createdDb = false
  const actor = { organizationId: ORG, userId: "pdemo-admin", principalType: "session" as const }
  const run = async (now: Date) => {
    const result = await demo.runPersonnelDemoJob(now)
    expect(result.status).toBe("completed")
    return result.status === "completed" ? result.value : []
  }
  const counts = () => tenant(ORG, async () => ({
    cards: await prisma.mtmAgent.count(), days: await prisma.mtmAgentWorkday.count(), marks: await prisma.mtmAgentWorkdayEvent.count(), requests: await prisma.mtmHrmRequest.count(),
    dossiers: await prisma.mtmEmployeeDossier.count(), announcements: await prisma.mtmAnnouncement.count(), departments: await prisma.mtmDepartment.count(), explanations: await prisma.mtmAttendanceExplanation.count(),
    orders: (await prisma.$queryRaw<Array<{ count: number }>>`SELECT count(*)::int AS count FROM mtm_leave_orders`)[0].count,
  }))
  const demoCards = (): Promise<DemoCard[]> => tenant(ORG, () => prisma.mtmAgent.findMany({ where: { externalCode: { startsWith: PERSONNEL_DEMO_PREFIX } }, orderBy: { externalCode: "asc" } }))
  const reportOf = async (from: string, to: string, now: Date, employeeId?: string) => {
    const { readAttendanceProjectionInTransaction } = await import("@/lib/mtm/attendance-report-store")
    const ids = employeeId ? [employeeId] : (await demoCards()).map(card => card.id)
    return tenant(ORG, () => prisma.$transaction((tx: Prisma.TransactionClient) => readAttendanceProjectionInTransaction(tx, { organizationId: ORG, authorizedEmployeeIds: ids, query: { from, to, form: "ALL", ...(employeeId ? { employeeId } : {}) }, now })))
  }

  beforeAll(async () => {
    sql(adminUrl!, `CREATE ROLE "${scratch!.role}" LOGIN PASSWORD 'pdemo-fixture-only' NOSUPERUSER NOBYPASSRLS`); createdRole = true
    sql(adminUrl!, `CREATE DATABASE "${scratch!.name}"`); createdDb = true
    const schemaFile = join(mkdtempSync(join(tmpdir(), "pdemo-schema-")), "schema.prisma")
    writeFileSync(schemaFile, readFileSync("prisma/schema.prisma", "utf8").split("\n").filter(line => !/Unsupported\("vector/.test(line)).join("\n"))
    const cli = createRequire(import.meta.url).resolve("prisma/build/index.js")
    const pushed = spawnSync(process.execPath, [cli, "db", "push", "--schema", schemaFile, "--skip-generate"], { env: { ...process.env, DATABASE_URL: scratch!.adminDb }, encoding: "utf8", timeout: 180_000, maxBuffer: 1024 * 1024 })
    if (pushed.status !== 0) throw new Error(`Personnel demo fixture schema push failed: ${String(pushed.stderr).slice(-600)}`)
    // What production's migrations add and the schema cannot say: the checks, the triggers and the tenant policies.
    sql(scratch!.adminDb, `DROP TABLE mtm_file_requests; DROP TABLE mtm_candidate_events; DROP TABLE mtm_candidates; DROP TABLE mtm_vacancies; DROP TABLE mtm_certificates; DROP TABLE mtm_employee_property; DROP TABLE mtm_personnel_deadlines; DROP TABLE mtm_employee_sign_documents; DROP TABLE mtm_employee_files; DROP TABLE mtm_employee_doc_templates; DROP TABLE mtm_employment_exits; DROP TABLE mtm_employment_changes; DROP TABLE mtm_position_instructions; DROP TABLE mtm_positions; DROP TABLE mtm_leave_orders; DROP TABLE mtm_leave_entitlements; DROP TABLE mtm_attendance_explanations; DROP TABLE mtm_announcements;
      DROP TABLE workforce_employment_events; DROP TYPE "WorkforceEmploymentEventKind"; DROP TABLE mtm_attendance_attachments; ALTER TABLE mtm_hrm_requests DROP COLUMN "attendanceDetails";
      ALTER TABLE mtm_agents DROP COLUMN "workPhone"; ALTER TABLE workforce_time_corrections DROP COLUMN "requestHash"; ALTER TABLE mtm_employee_dossiers DROP COLUMN "birthday", DROP COLUMN "birthdayRead", DROP COLUMN "birthdayHidden";`)
    const migration = (name: string) => readFileSync(`prisma/migrations/${name}/migration.sql`, "utf8")
    for (const name of ["20260830150000_workforce_employment_history", "20260806120000_mtm_rls_coverage_completion", "20260806160000_mtm_rls_bypass_clause_normalization", "20261013040000_mtm_attendance_requests",
      "20261013060000_mtm_attendance_hr_recording", "20261016210000_mtm_attendance_explanations", "20270209090000_mtm_leave_entitlements_orders", "20270301090000_mtm_agent_work_phone", "20270302090000_mtm_announcements_birthdays", "20270225090000_mtm_employee_documents", "20270226090000_mtm_employee_document_templates", "20270319090000_mtm_positions_and_changes", "20270321090000_mtm_employment_exits", "20270326090000_mtm_personnel_papers_property_deadlines", "20270330090000_mtm_exit_settlement", "20270420093000_personnel_hiring", "20270505090000_personnel_file_requests"]) sql(scratch!.adminDb, migration(name))
    const foundation = migration("20260828223000_workforce_h3_foundation")
    sql(scratch!.adminDb, foundation.slice(foundation.indexOf("-- Tenant data ships fail-closed."), foundation.indexOf("-- A migration runner may own new tables")))
    // The database's own guard on working time: a finished day is neither rewritten nor deleted.
    for (const name of ["20260828224500_workforce_h3_legacy_fact_guard", "20260828230000_workforce_direct_correction_contract"]) sql(scratch!.adminDb, migration(name))
    const departments = migration("20261029090000_mtm_departments")
    sql(scratch!.adminDb, departments.slice(departments.indexOf('ALTER TABLE "mtm_departments" ENABLE'), departments.indexOf('ALTER TABLE "mtm_teams"')))
    sql(scratch!.adminDb, readFileSync("scripts/rls/enable-batch-5.sql", "utf8"))
    sql(scratch!.adminDb, `GRANT USAGE ON SCHEMA public TO "${scratch!.role}"; GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO "${scratch!.role}";`)
    prisma = (await import("@/lib/prisma")).prisma
    ;({ runWithTenant: tenant, runWithRlsBypass: bypass } = await import("@/lib/rls-context"))
    demo = await import("@/lib/mtm/personnel-demo")
    await bypass(async () => {
      for (const [id, slug] of [[ORG, "leaddrive"], ["pdemo-customer", "nümunə-müştəri"]]) {
        await prisma.organization.create({ data: { id, name: `Fictional ${id}`, slug, features: ["personnel", MTM_DEMO_PULSE_FEATURE], modules: { personnel: true }, settings: { invoice: { companyName: "Nümunə MMC", signerName: "Vüqar Cəfərov", signerTitle: "Direktor" } } } })
        await prisma.mtmSetting.create({ data: { organizationId: id, key: "attendanceEnabled", value: true } })
        await prisma.user.create({ data: { id: id === ORG ? "pdemo-admin" : `${id}-admin`, organizationId: id, email: `${id}@example.test`, name: "Fictional administrator", role: "admin", passwordHash: "unusable-fixture-hash" } })
      }
      // A real employee of the demonstration company, and a department it already has under the same name.
      await prisma.mtmDepartment.create({ data: { id: "pdemo-sales", organizationId: ORG, name: "satış" } })
      await prisma.mtmAgent.create({ data: { id: "pdemo-real", organizationId: ORG, name: "Həqiqi Əməkdaş", role: "EMPLOYEE", status: "ACTIVE", attendanceParticipant: true, phone: "+994500000099" } })
    })
  }, 240_000)
  afterAll(async () => {
    await prisma?.$disconnect()
    if (createdDb) sql(adminUrl!, `DROP DATABASE "${scratch!.name}" WITH (FORCE)`)
    if (createdRole) sql(adminUrl!, `DROP ROLE "${scratch!.role}"`)
  })

  it("does nothing while attendance is off, then fills one company and no other", async () => {
    await tenant(ORG, () => prisma.mtmSetting.updateMany({ where: { key: "attendanceEnabled" }, data: { value: false } }))
    expect(await run(AFTERNOON)).toEqual([expect.objectContaining({ state: "off", created: 0, days: 0 })])
    expect((await counts()).cards).toBe(1)
    await tenant(ORG, () => prisma.mtmSetting.updateMany({ where: { key: "attendanceEnabled" }, data: { value: true } }))

    const [result, ...others] = await run(AFTERNOON)
    expect(others).toEqual([])
    expect(result).toMatchObject({ state: "ready", created: PERSONNEL_DEMO_PEOPLE.length, waiting: 3 })
    // The customer who has the flag by mistake has nobody new.
    expect(await tenant("pdemo-customer", async () => [await prisma.mtmAgent.count(), await prisma.mtmDepartment.count(), await prisma.mtmHrmRequest.count()])).toEqual([0, 0, 0])
  }, 180_000)

  it("gives cards nobody can be reached by or sign in with, in the company's own departments", async () => {
    const cards = await demoCards()
    expect(cards).toHaveLength(PERSONNEL_DEMO_PEOPLE.length)
    for (const card of cards) {
      expect(card).toMatchObject({ phone: null, email: null, userId: null, passwordHash: null, role: "EMPLOYEE", status: "ACTIVE", personnelNumber: expect.stringMatching(/^\d{4}$/), workPhone: expect.stringMatching(/^Daxili \d{3}$/) })
      expect(card.departmentId).toBeTruthy()
    }
    expect(new Set(cards.map(card => card.personnelNumber)).size).toBe(cards.length)
    await tenant(ORG, async () => {
      expect(await prisma.user.count()).toBe(1)
      // «satış» was there: the demo's people joined it instead of making a second «Satış».
      expect(await prisma.mtmDepartment.count({ where: { name: { equals: "satış", mode: "insensitive" } } })).toBe(1)
      expect(cards.filter(card => card.departmentId === "pdemo-sales").length).toBeGreaterThan(2)
      const [row] = await prisma.$queryRaw<Array<{ dossier: string; birthday: string }>>`SELECT dossier, birthday FROM mtm_employee_dossiers LIMIT 1`
      expect(row.dossier).not.toContain("DEMO")
      expect(row.birthday).toMatch(/^\d{2}-\d{2}$/)
    })
    const { readEmployeeDossierView } = await import("@/lib/mtm/employee-dossier-store")
    const view = await tenant(ORG, () => readEmployeeDossierView(actor, cards[0].id, AFTERNOON))
    expect(view.dossier.person.legalName).toBe(PERSONNEL_DEMO_PEOPLE[0].legalName)
    expect(JSON.stringify(view)).not.toContain("7DEMO01")
  }, 60_000)

  it("writes every working day since the start: marks, or the reason there are none", async () => {
    const report = await reportOf(PERSONNEL_DEMO_START, addDateKeyDays(TODAY, -1), AFTERNOON)
    const states = new Map<string, number>(), rows: ReportRow[] = report.rows
    for (const row of rows) states.set(row.kind, (states.get(row.kind) ?? 0) + 1)
    const seen = JSON.stringify([...states])
    // Nothing half-written, nobody forgotten to leave, and only a handful of days nobody explained.
    expect([...states.keys()].filter(state => /INVALID|MISSING|OPEN/.test(state)), seen).toEqual([])
    // The newest of them has a hire date in November: before it they are not the company's, on any screen.
    const newest = PERSONNEL_DEMO_PEOPLE.find(person => person.hired > PERSONNEL_DEMO_START)!
    expect(new Set(rows.filter(row => row.kind === "NOT_EMPLOYED").map(row => row.employeeName))).toEqual(new Set([newest.name]))
    expect(rows.filter(row => row.employeeName === newest.name && row.date >= newest.hired && row.kind === "NOT_EMPLOYED")).toEqual([])
    expect(states.get("WORKED") ?? 0, seen).toBeGreaterThan(900)
    expect(states.get("ABSENT") ?? 0, seen).toBeLessThan(20)
    // On every working day somebody is away with a reason.
    const working = [...new Set(rows.filter(row => row.kind === "WORKED").map(row => row.date))]
    expect(working.filter(date => !rows.some(row => row.date === date && row.kind === "APPROVED_REQUEST"))).toEqual([])
    const late = rows.filter(row => row.flags.includes("LATE_START")).length
    expect(late, "late arrivals to look at").toBeGreaterThan(25)
    expect(late, "but not a company that is always late").toBeLessThan(200)
  }, 60_000)

  it("shows the day as it stands, leaves the real employee alone, and a repeated tick adds nothing", async () => {
    await tenant(ORG, async () => {
      const today = await prisma.mtmAgentWorkday.findMany({ where: { workDate: new Date(`${TODAY}T00:00:00Z`) }, select: { status: true, startedAt: true } })
      expect(today.length).toBeGreaterThan(10)
      // Somebody is always away for a reason: a company with everyone in every day is not believed.
      expect(await prisma.mtmHrmRequest.count({ where: { status: "APPROVED", startDate: { lte: new Date(`${TODAY}T00:00:00Z`) }, endDate: { gte: new Date(`${TODAY}T00:00:00Z`) } } })).toBeGreaterThan(0)
      expect(today.length).toBeLessThan(PERSONNEL_DEMO_PEOPLE.length)
      expect(today.every((day: { status: string; startedAt: Date }) => day.status !== "COMPLETED" && day.startedAt < AFTERNOON)).toBe(true)
      expect(await prisma.mtmAgentWorkday.count({ where: { agentId: "pdemo-real" } })).toBe(0)
      expect(await prisma.mtmHrmRequest.count({ where: { agentId: "pdemo-real" } })).toBe(0)
      expect(await prisma.mtmAgent.findFirst({ where: { id: "pdemo-real" }, select: { name: true, phone: true, departmentId: true } })).toEqual({ name: "Həqiqi Əməkdaş", phone: "+994500000099", departmentId: null })
    })
    const before = await counts()
    expect(await run(new Date(AFTERNOON.getTime() + 60_000))).toEqual([expect.objectContaining({ created: 0, days: 0, absences: 0, waiting: 0, orders: 0 })])
    const after = await counts()
    expect({ ...after, marks: 0 }).toEqual({ ...before, marks: 0 })
    expect(after.marks - before.marks).toBeLessThan(4)
  }, 60_000)

  it("keeps a leave book that adds up: balances known and not overdrawn, orders issued, requests to decide", async () => {
    const { readLeaveOverview } = await import("@/lib/mtm/leave-store"), { readLeaveOrders } = await import("@/lib/mtm/leave-orders")
    const overview = await tenant(ORG, () => readLeaveOverview(actor, { from: PERSONNEL_DEMO_START, to: "2027-01-31" }, AFTERNOON))
    const demoIds = new Set((await demoCards()).map(card => card.id)), people = overview.people.filter(person => demoIds.has(person.id))
    expect(people).toHaveLength(PERSONNEL_DEMO_PEOPLE.length)
    for (const person of people) {
      expect(person.balance.state, person.name).toBe("READY")
      expect(person.balance.remainingDays!, person.name).toBeGreaterThanOrEqual(0)
    }
    expect(new Set(overview.spans.map(span => span.tone))).toEqual(new Set(["leave", "sick", "trip", "other"]))
    expect(overview.queue.length).toBeGreaterThan(0)
    const book = await tenant(ORG, () => readLeaveOrders(actor, AFTERNOON))
    expect(book.orders.length).toBeGreaterThan(2)
    expect(new Set(book.orders.map(order => order.number)).size).toBe(book.orders.length)
    await tenant(ORG, async () => {
      expect((await prisma.mtmAttendanceExplanation.findMany({ select: { status: true } })).map((row: { status: string }) => row.status).sort()).toEqual(["ACCEPTED", "ANSWERED", "REQUESTED"])
      expect(await prisma.mtmAnnouncement.findMany({ where: { notifiedAt: { not: null } } })).toEqual([])
      expect(await prisma.mtmAnnouncement.count()).toBe(3)
    })
  }, 60_000)

  it("has a staff list with everybody in their place, salaries, and a raise, a stand-in and an order that waits", async () => {
    const { readPositionsPage } = await import("@/lib/mtm/positions-store"), { readPayRoster, readEmploymentTerms } = await import("@/lib/mtm/employment-changes-store")
    const page = await tenant(ORG, () => readPositionsPage(actor, AFTERNOON))
    expect(page.positions.flatMap(position => position.people)).toHaveLength(PERSONNEL_DEMO_PEOPLE.length); expect(page.unlisted).toEqual([])
    expect(page.positions.find(position => position.name === "Satış meneceri")).toMatchObject({ headcount: 3, pay: { cents: 95_000 }, instruction: { version: 1 } })
    const roster = await tenant(ORG, () => readPayRoster(actor, AFTERNOON)), of = (key: string) => PERSONNEL_DEMO_PEOPLE.find(person => person.key === key)!.name
    expect(roster.people.filter(person => person.name !== "Həqiqi Əməkdaş" && !person.pay)).toEqual([])
    // The real employee has no salary anybody invented.
    expect(roster.people.find(person => person.name === "Həqiqi Əməkdaş")?.pay ?? null).toBeNull()
    expect(roster.people.find(person => person.name === of("p03"))?.pay?.cents).toBe(155_000)
    const card = (key: string) => roster.people.find(person => person.name === of(key))!.id
    expect((await tenant(ORG, () => readEmploymentTerms(actor, card("p07"), AFTERNOON))).current.additions).toMatchObject([{ pay: { cents: 15_000 } }])
    expect((await tenant(ORG, () => readEmploymentTerms(actor, card("p12"), AFTERNOON))).changes[0]).toMatchObject({ kind: "salary", state: "unsigned", document: null })
    // HR took a position off the list: the next tick does not bring it back.
    const { archivePosition } = await import("@/lib/mtm/positions-store"), before = await tenant(ORG, () => prisma.mtmEmploymentChange.count())
    await tenant(ORG, () => prisma.mtmPosition.create({ data: { id: "pdemo-spare", organizationId: ORG, name: "Kuryer", headcount: 1 } })); await tenant(ORG, () => archivePosition(actor, "pdemo-spare"))
    await run(AFTERNOON)
    expect(await tenant(ORG, async () => [await prisma.mtmPosition.count({ where: { archivedAt: null } }), await prisma.mtmEmploymentChange.count()])).toEqual([page.positions.length, before])
  }, 60_000)

  it("counts the company's people for «Analitika» exactly as the timesheet and the cards do, and gives LeadDrive's «Analytics» the same figures", async () => {
    const { readPeopleAnalytics } = await import("@/lib/mtm/people-analytics-store"), { loadHome, loadHomeRecords } = await import("@/lib/reports/home/figures")
    const page = (await tenant(ORG, () => readPeopleAnalytics(actor, "month", AFTERNOON)))!
    // Everybody the demo made and the company's own employee, who has no hire date and is named as such.
    expect(page.staff).toHaveLength(PERSONNEL_DEMO_PEOPLE.length + 1); expect(page.noHireDate).toBe(1); expect(page.manages).toBe(true)
    expect(page.months).toHaveLength(12); expect(page.months.at(-1)!.count).toBe(page.staff.length)
    for (const [index, month] of page.months.entries()) if (index) expect(month.count, month.month).toBe(page.months[index - 1].count + month.joined - month.left)
    const ids = [...(await demoCards()).map(card => card.id), "pdemo-real"], { readAttendanceProjectionInTransaction } = await import("@/lib/mtm/attendance-report-store")
    const rows = async (from: string, to: string) => (await tenant(ORG, () => prisma.$transaction((tx: Prisma.TransactionClient) => readAttendanceProjectionInTransaction(tx, { organizationId: ORG, authorizedEmployeeIds: ids, query: { from, to, form: "ALL" }, now: AFTERNOON })))).rows as Array<ReportRow & { lateSeconds: number | null; explanations?: Array<{ kind: string; status: string }> }>
    const december = await rows("2026-12-01", TODAY), november = await rows("2026-11-01", "2026-11-23"), late = (list: typeof december) => list.filter(row => row.kind !== "ABSENT" && (row.lateSeconds ?? 0) > 0).length
    expect(late(december)).toBeGreaterThan(0)
    expect(page.marks!.late).toMatchObject({ now: late(december), before: late(november) })
    expect(page.marks!.absent.now).toBe(december.filter(row => row.kind === "ABSENT" && !row.explanations?.some(one => one.kind === "ABSENT" && one.status === "ACCEPTED")).length)
    for (const parts of [page.marks!.late.units.map(one => one.count), page.marks!.late.weekdays, page.marks!.late.people.map(one => one.count)]) expect(parts.reduce((sum, one) => sum + one, 0)).toBe(page.marks!.late.now)
    expect(page.marks!.absent.months.map(one => one.month)).toEqual(["2026-09", "2026-10", "2026-11", "2026-12"])
    // The company began in September: a year has nothing before it to be compared with, and says so.
    const year = (await tenant(ORG, () => readPeopleAnalytics(actor, "year", AFTERNOON)))!
    expect(year.marks!.late.before).toBeNull(); expect(year.marks!.late.now).toBeGreaterThan(page.marks!.late.now)
    expect(page.leave).not.toBeNull(); expect(page.leave!.people).toBe(new Set(page.leave!.bars.map(bar => bar.id)).size)
    expect(page.pay).toMatchObject({ months: [] }); expect(page.probation).toEqual(expect.any(Array))

    const reader = { orgId: ORG, userId: "pdemo-admin", role: "admin", hiddenModules: [], hiddenChannelConfigIds: [] } as unknown as Parameters<typeof loadHome>[0]
    const home = await tenant(ORG, () => loadHome(reader, { period: "month", now: AFTERNOON })), figure = (key: string) => home.figures.find(one => one.key === key)
    expect(figure("staffWorking")).toMatchObject({ block: "people", now: page.staff.length, standing: true })
    expect(figure("staffLate")).toMatchObject({ now: page.marks!.late.now, before: page.marks!.late.before }); expect(figure("staffAbsent")).toMatchObject({ now: page.marks!.absent.now })
    expect(figure("staffJoined")).toMatchObject({ now: page.joined.now }); expect(figure("staffLeft")).toMatchObject({ now: page.left.now })
    expect(await tenant(ORG, () => loadHomeRecords(reader, { figure: "staffLate", period: "month", now: AFTERNOON }))).toHaveLength(Math.min(50, page.marks!.late.now))

    // Closed in the person's card — no page and no block; HR kept from salaries sees everything but the pay.
    await bypass(async () => { for (const [id, hidden, all] of [["pdemo-hr", [], true], ["pdemo-closed", ["personnel"], false]] as const) await prisma.user.create({ data: { id, organizationId: ORG, email: `${id}@example.test`, name: id, role: "manager", passwordHash: "x", hiddenModules: [...hidden], mtmAttendanceAll: all } })
      await prisma.mtmSetting.create({ data: { organizationId: ORG, key: "personnelPayAdminOnly", value: true } }) })
    try {
      const hr = (await tenant(ORG, () => readPeopleAnalytics({ ...actor, userId: "pdemo-hr" }, "month", AFTERNOON)))!
      expect(hr.pay).toBeNull(); expect(hr.staff).toHaveLength(page.staff.length); expect(hr.marks!.late.now).toBe(page.marks!.late.now)
      expect(await tenant(ORG, () => readPeopleAnalytics({ ...actor, userId: "pdemo-closed" }, "month", AFTERNOON))).toBeNull()
      const closed = await tenant(ORG, () => loadHome({ ...reader, userId: "pdemo-closed", role: "manager", hiddenModules: ["personnel"] }, { period: "month", now: AFTERNOON }))
      expect(closed.figures.filter(one => one.block === "people")).toEqual([])
    } finally {
      await bypass(async () => { await prisma.mtmSetting.deleteMany({ where: { organizationId: ORG, key: "personnelPayAdminOnly" } }); await prisma.user.deleteMany({ where: { id: { in: ["pdemo-hr", "pdemo-closed"] } } }) })
    }
  }, 120_000)

  it("shows one person leaving: the order signed, the last day ahead and part of the things handed over", async () => {
    const { readExitPage } = await import("@/lib/mtm/employment-exits-store"), leaving = PERSONNEL_DEMO_PEOPLE.find(person => person.key === PERSONNEL_DEMO_EXIT.person)!
    const { id } = await tenant(ORG, () => prisma.mtmAgent.findFirst({ where: { externalCode: personnelDemoCode(leaving) }, select: { id: true } }))
    const page = await tenant(ORG, () => readExitPage(actor, id, AFTERNOON))
    expect(page.exit).toMatchObject({ state: "ahead", reason: "own", signed: "paper", document: null, lastDay: addDateKeyDays(TODAY, PERSONNEL_DEMO_EXIT.lastDay) })
    expect(page.exit!.items.filter(item => item.doneOn)).toHaveLength(PERSONNEL_DEMO_EXIT.handedOver); expect(page.exit!.items.length).toBeGreaterThan(PERSONNEL_DEMO_EXIT.handedOver)
    // Written once: the company cancels it and the next tick leaves it cancelled.
    const { cancelEmploymentExit } = await import("@/lib/mtm/employment-exits-store")
    await tenant(ORG, () => cancelEmploymentExit(actor, id, page.exit!.id, { reason: "Nümunə" }, { baseUrl: "", actor: { userId: actor.userId, ip: null, ua: null }, now: AFTERNOON }))
    await run(AFTERNOON)
    expect((await tenant(ORG, () => readExitPage(actor, id, AFTERNOON))).exit).toBeNull()
  }, 60_000)

  it("shows what the company gave to whom, a certificate that waits and two days that are near — and tells nobody", async () => {
    const { readPropertyBook } = await import("@/lib/mtm/employee-property-store"), { readCertificatesPage } = await import("@/lib/mtm/certificates-store"), { readPersonnelDeadlines, runPersonnelDeadlines } = await import("@/lib/mtm/personnel-deadlines-store")
    const book = await tenant(ORG, () => readPropertyBook(actor)), nameOf = (key: string) => PERSONNEL_DEMO_PEOPLE.find(person => person.key === key)!.name
    expect(book.held).toHaveLength(PERSONNEL_DEMO_PROPERTY.filter(one => one.returned === undefined).length); expect(book.returned).toHaveLength(1)
    const page = await tenant(ORG, () => readCertificatesPage(actor, {}, AFTERNOON))
    expect(page.waiting).toMatchObject([{ kind: "pay", employee: { name: nameOf("p14") }, addressee: "Bank" }]); expect(page.done.map(row => row.number).sort()).toEqual(["1-A", "2-A"])
    expect((await tenant(ORG, () => readPersonnelDeadlines(actor, {}, AFTERNOON))).deadlines.map(row => [row.employee.name, row.kind, row.left])).toEqual([[nameOf("p12"), "document", 18], [nameOf("p09"), "contract", 26]])
    // The company's real administrators hear nothing of invented people.
    await bypass(() => runPersonnelDeadlines(new Date(AFTERNOON.getTime() + 18 * 3_600_000)))
    expect(await bypass(() => prisma.notification.count({ where: { organizationId: ORG, entityType: { in: ["mtm_attendance_certificate", "mtm_attendance_deadline"] } } }))).toBe(0)
  }, 60_000)

  it("has a change of address to check and one person asked for an account, and tells nobody", async () => {
    const { readFileRequestsPage, readFileRequest } = await import("@/lib/mtm/file-requests-store"), page = await tenant(ORG, () => readFileRequestsPage(actor, AFTERNOON)), nameOf = (key: string) => PERSONNEL_DEMO_PEOPLE.find(person => person.key === key)!.name
    expect(page.requests.map(row => [row.employee.name, row.origin, row.state])).toEqual(expect.arrayContaining([[nameOf("p07"), "self", "sent"], [nameOf("p16"), "hr", "asked"]])); expect(page.requests).toHaveLength(2)
    const change = await tenant(ORG, () => readFileRequest(actor, page.requests.find(row => row.state === "sent")!.id, AFTERNOON))
    expect(change.answers).toMatchObject([{ question: "address", changes: true }]); expect(change.answers[0].before.length).toBeGreaterThan(0)
    expect(await bypass(() => prisma.notification.count({ where: { organizationId: ORG, entityType: "mtm_attendance_file_request" } }))).toBe(0)
  }, 60_000)

  it("looks for two people: candidates at every step, and nobody is told of them", async () => {
    const { readHiringPage, readVacancyBoard, runHiring } = await import("@/lib/mtm/hiring-store")
    const page = await tenant(ORG, () => readHiringPage(actor, AFTERNOON))
    expect(page.vacancies.map(row => [row.title, row.days, row.stages, row.rejected])).toEqual([["Dəstək mütəxəssisi", 6, { new: 1, call: 0, meet: 1, offer: 0, hired: 0 }, 0], ["Satış meneceri", 12, { new: 2, call: 1, meet: 1, offer: 1, hired: 0 }, 1]])
    expect(page.waiting.map(row => [row.kind, row.count])).toEqual(expect.arrayContaining([["call", 4], ["answer", 1]]))
    const board = async (now: Date) => (await tenant(ORG, () => readVacancyBoard(actor, page.vacancies[1].id, now))).candidates.find(one => one.name === "Aysel Nağıyeva")!
    const first = await board(AFTERNOON); expect(new Date(first.meetAt!).getTime()).toBeGreaterThan(AFTERNOON.getTime())
    // The real administrators hear of none of them, not even an hour before a meeting or on the day of a call.
    for (const at of [new Date(new Date(first.meetAt!).getTime() - 30 * 60_000), new Date(AFTERNOON.getTime() + 3 * 86_400_000)]) expect(await runHiring(at)).toEqual({ told: 0, erased: 0 })
    expect(await bypass(() => prisma.notification.count({ where: { organizationId: ORG, entityType: "mtm_attendance_hiring" } }))).toBe(0)
  }, 60_000)

  it("goes home in the evening and comes back the next morning; a weekend stays empty", async () => {
    await run(NIGHT)
    const night = await reportOf(TODAY, TODAY, NIGHT)
    expect((night.rows as ReportRow[]).filter(row => row.kind === "WORKED").length).toBeGreaterThan(10)
    await tenant(ORG, async () => expect(await prisma.mtmAgentWorkday.count({ where: { status: { not: "COMPLETED" } } })).toBe(0))
    // The scheduler was stopped from Wednesday evening to Sunday noon: Thursday and Friday are filled, the weekend is not.
    await run(new Date("2026-12-27T08:00:00.000Z"))
    await tenant(ORG, async () => {
      const days = await prisma.mtmAgentWorkday.groupBy({ by: ["workDate"], where: { workDate: { gt: new Date(`${TODAY}T00:00:00Z`) } }, _count: true, orderBy: { workDate: "asc" } })
      expect(days.map((day: { workDate: Date }) => day.workDate.toISOString().slice(0, 10))).toEqual(["2026-12-24", "2026-12-25"])
      // The meeting of the 24th that nobody opened stands on Monday now, and is still told to nobody.
      const meetings = await prisma.mtmCandidate.findMany({ where: { stage: "meet", rejectedAt: null }, select: { meetAt: true, meetToldAt: true } })
      expect(meetings).toHaveLength(2); for (const one of meetings) expect([one.meetAt?.toISOString(), one.meetToldAt !== null]).toEqual(["2026-12-28T07:00:00.000Z", true])
    })
  }, 60_000)

  it("follows what HR decides: an approved request empties the day, a dismissed person stops coming, a deleted announcement stays deleted", async () => {
    const monday = "2026-12-28", [chosen, dismissed] = await tenant(ORG, async () => {
      const free = (await prisma.mtmAgent.findMany({ where: { externalCode: { startsWith: PERSONNEL_DEMO_PREFIX }, hrmRequests: { none: { startDate: { lte: new Date("2027-01-05T00:00:00Z") }, endDate: { gte: new Date(`${monday}T00:00:00Z`) } } } }, select: { id: true }, orderBy: { externalCode: "asc" } }))
      return [free[0].id, free[1].id]
    })
    const { recordAttendanceDays } = await import("@/lib/mtm/attendance-hr-recording")
    await tenant(ORG, () => recordAttendanceDays(actor, { clientRequestId: "3f0c1f2e-6f0a-4c55-9d5a-0a2b6d1c9e11", agentIds: [chosen], dayKindKey: "TIME_OFF", catalogueVersion: null, unit: "DAYS", startDate: monday, endDate: monday, reason: "Fictional day off" }))
    await tenant(ORG, async () => { await prisma.mtmAgent.update({ where: { id: dismissed }, data: { status: "INACTIVE" } }); await prisma.mtmAnnouncement.deleteMany({ where: { pinned: true } }) })
    await run(new Date("2026-12-28T11:00:00.000Z"))
    await tenant(ORG, async () => {
      const came = (await prisma.mtmAgentWorkday.findMany({ where: { workDate: new Date(`${monday}T00:00:00Z`) }, select: { agentId: true } })).map((row: { agentId: string }) => row.agentId)
      expect(came.length).toBeGreaterThan(8)
      expect(came).not.toContain(chosen)
      expect(came).not.toContain(dismissed)
      expect(await prisma.mtmAnnouncement.count()).toBe(2)
      expect((await prisma.mtmAgent.findFirst({ where: { id: dismissed } }))?.status).toBe("INACTIVE")
    })
  }, 60_000)

  it("tells nobody anything: no push, no e-mail, no bell — and the reminders pass the invented people by", async () => {
    await tenant(ORG, async () => {
      for (const key of ["attendanceReminderEmployee", "attendanceReminderManager"]) await prisma.mtmSetting.create({ data: { organizationId: ORG, key, value: true } })
    })
    const { ATTENDANCE_REMINDER_KEYS } = await import("@/lib/mtm/attendance-reminder-contract"), { createAttendanceReminders } = await import("@/lib/mtm/attendance-reminder-store")
    await tenant(ORG, async () => { for (const key of ATTENDANCE_REMINDER_KEYS) await prisma.mtmSetting.upsert({ where: { organizationId_key: { organizationId: ORG, key } }, create: { organizationId: ORG, key, value: true }, update: { value: true } }) })
    // An ordinary Tuesday at noon with nobody at work yet: the real employee is missed, an invented one is not.
    const noon = new Date("2026-12-29T08:00:00.000Z"), [card] = await demoCards()
    expect(await tenant(ORG, () => createAttendanceReminders(ORG, "pdemo-real", noon))).toBeGreaterThan(0)
    expect(await tenant(ORG, () => createAttendanceReminders(ORG, card.id, noon))).toBe(0)
    await tenant(ORG, async () => {
      const ids = (await prisma.mtmAgent.findMany({ where: { externalCode: { startsWith: PERSONNEL_DEMO_PREFIX } }, select: { id: true } })).map((row: { id: string }) => row.id)
      // The one notice there is, HR's own record above wrote.
      expect(await prisma.mtmNotification.count({ where: { agentId: { in: ids } } })).toBe(1)
    })
    expect(told).toEqual([])
  }, 60_000)
})
