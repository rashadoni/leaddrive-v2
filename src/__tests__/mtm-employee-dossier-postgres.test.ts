/**
 * Personnel → an employee's personal file on a real Postgres (owner 2026-12-20, mock «Панель, карточка сотрудника,
 * SİMA» — «Давай»): the routes the card calls, connected as an application role without BYPASSRLS, the table made by
 * its own migration — only the browser session is stood in.
 *
 *  - The file is not in the database as text: the row holds it sealed with the organization's key and a blind
 *    index of the FİN. A reader gets dots; the whole numbers come only from «show», which writes who looked.
 *  - A save replaces the version it read, and only that one; the secrets the form never held stay as kept.
 *  - What is wrong is refused by field, and nothing is written.
 *  - HR keep everyone's file but their own; a team manager, a viewer, an API key and another organization get nothing.
 *  - The table is under FORCE RLS and goes with its card.
 *
 * People and numbers are invented. Runs with MTM_ATTENDANCE_TEST_DATABASE_URL (an admin connection); CI runs it in
 * `static-checks` and in the deploy with the other Personnel database tests («MTM attendance database gate»).
 */
import { spawnSync } from "node:child_process"
import { createRequire } from "node:module"
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { tmpdir } from "node:os"
import { NextRequest } from "next/server"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"
import { dossierBody, emptyDossier, type DossierSecret, type EmployeeDossier } from "@/lib/mtm/employee-dossier"

const adminUrl = process.env.MTM_ATTENDANCE_TEST_DATABASE_URL
if (!adminUrl && process.env.MTM_ATTENDANCE_DB_GATE === "required") throw new Error("MTM_ATTENDANCE_TEST_DATABASE_URL is required")
const scratch = vi.hoisted(() => {
  const admin = process.env.MTM_ATTENDANCE_TEST_DATABASE_URL
  if (!admin) return null
  const name = `mtm_dossier_${process.pid}_${Date.now()}`, role = `${name}_app`
  const db = new URL(admin); db.pathname = `/${name}`
  const app = new URL(db); app.username = role; app.password = "dossier-fixture-only"
  process.env.DATABASE_URL = app.toString()
  process.env.TENANT_PII_MASTER_KEY = "0123456789abcdef".repeat(4) // gitleaks:allow — synthetic test key
  return { name, role, adminDb: db.toString() }
})
const caller = vi.hoisted(() => ({ orgId: "dossier-a", userId: "dossier-admin", role: "admin", principalType: "session" as "session" | "api_key" }))
vi.mock("@/lib/api-auth", () => ({ getOrgId: vi.fn(), getSession: vi.fn(), requireSessionAuth: vi.fn(),
  requireAuth: async () => ({ ...caller, email: "fixture@example.test", name: "Fixture" }), isAuthError: (value: unknown) => value instanceof Response }))
vi.mock("@/lib/tenant-capability-access", async original => ({ ...await original<typeof import("@/lib/tenant-capability-access")>(),
  requireTenantCapabilityAccessResponse: async () => null, getTenantCapabilityAccess: async () => ({ allowed: true }) }))

function sql(url: string, statement: string) {
  const file = createRequire(import.meta.url).resolve("prisma/build/index.js")
  const result = spawnSync(process.execPath, [file, "db", "execute", "--url", url, "--stdin"], { input: statement, encoding: "utf8", timeout: 180_000, maxBuffer: 1024 * 1024 })
  if (result.status !== 0) throw new Error(`Dossier fixture SQL failed: ${String(result.stderr || result.stdout).replace(/postgres(?:ql)?:\/\/[^\s]+/g, "[test database]")}`)
}
const BASE = "http://localhost/api/v1/mtm/attendance/employees"
const as = (userId: string, role: string, orgId = "dossier-a", principalType: "session" | "api_key" = "session") => { Object.assign(caller, { userId, role, orgId, principalType }) }
const admin = () => as("dossier-admin", "admin"), hr = () => as("dossier-hr", "manager"), lead = () => as("dossier-lead", "manager")
const json = async (response: Response) => ({ status: response.status, body: await response.json() })
const pgDescribe = adminUrl ? describe : describe.skip

const FIN = "5JK2P7Q", NUMBER = "AA 1234567", SSN = "1234567890123", NAME = "Məmmədova Aynur Rauf qızı"
/**
 * The child was born seven years before this year: «children under 14» is counted against today, and a year written
 * here (1 September 2019) made that count 0 from 1 September 2033 on, with no code changed.
 */
const CHILD_BORN = `${new Date().getUTCFullYear() - 7}-01-15`
/** The file as the screen holds it: everything but the three numbers, which are typed. */
function aynur(): EmployeeDossier {
  const file = emptyDossier()
  file.person = { ...file.person, legalName: NAME, birthDate: "1992-04-11", gender: "female", citizenship: "Azərbaycan", docKind: "id_card", docIssuedOn: "2021-06-02", docIssuedBy: "ASAN xidmət",
    registeredAddress: "Bakı şəh., Nümunə küç. 12, m. 45", emergencyName: "Rauf Məmmədov", emergencyRelation: "ata", emergencyPhone: "+994 50 123 45 67" }
  file.family = { maritalStatus: "married", members: [{ relation: "child", name: "Leyla Quliyeva", birthDate: CHILD_BORN }] }
  file.education = [{ level: "bachelor", institution: "Nümunə Universiteti", speciality: "Mühasibat uçotu", graduatedYear: 2014 }]
  file.contract = { ...file.contract, number: "ƏM-2023/014", signedOn: "2023-02-01", term: "indefinite", probationMonths: 3, regime: "full", workplace: "main" }
  return file
}

pgDescribe("Personnel → an employee's personal file on real PostgreSQL", () => {
  let prisma: typeof import("@/lib/prisma").prisma
  let tenant: typeof import("@/lib/rls-context").runWithTenant
  let bypass: typeof import("@/lib/rls-context").runWithRlsBypass
  let file: typeof import("@/app/api/v1/mtm/attendance/employees/[agentId]/dossier/route")
  let reveal: typeof import("@/app/api/v1/mtm/attendance/employees/[agentId]/dossier/reveal/route")
  let store: typeof import("@/lib/mtm/employee-dossier-store")
  let createdRole = false, createdDb = false
  const context = (agentId: string) => ({ params: Promise.resolve({ agentId }) })
  const read = async (agentId: string) => json(await file.GET(new NextRequest(`${BASE}/${agentId}/dossier`), context(agentId)))
  const save = async (agentId: string, dossier: EmployeeDossier, typed: Partial<Record<DossierSecret, string>>, version: number) =>
    json(await file.PUT(new NextRequest(`${BASE}/${agentId}/dossier`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(dossierBody(dossier, typed, version)) }), context(agentId)))
  const put = async (agentId: string, body: unknown) =>
    json(await file.PUT(new NextRequest(`${BASE}/${agentId}/dossier`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }), context(agentId)))
  const show = async (agentId: string) => json(await reveal.POST(new NextRequest(`${BASE}/${agentId}/dossier/reveal`, { method: "POST" }), context(agentId)))
  const rows = (agentId?: string) => bypass(() => prisma.mtmEmployeeDossier.findMany({ where: agentId ? { agentId } : {}, orderBy: { agentId: "asc" } }))
  const journal = (action: string) => bypass(() => prisma.mtmAuditLog.findMany({ where: { action }, orderBy: { createdAt: "asc" } }))

  beforeAll(async () => {
    sql(adminUrl!, `CREATE ROLE "${scratch!.role}" LOGIN PASSWORD 'dossier-fixture-only' NOSUPERUSER NOBYPASSRLS`); createdRole = true
    sql(adminUrl!, `CREATE DATABASE "${scratch!.name}"`); createdDb = true
    const schemaFile = join(mkdtempSync(join(tmpdir(), "dossier-schema-")), "schema.prisma")
    writeFileSync(schemaFile, readFileSync("prisma/schema.prisma", "utf8").split("\n").filter(line => !/Unsupported\("vector/.test(line)).join("\n"))
    const cli = createRequire(import.meta.url).resolve("prisma/build/index.js")
    const pushed = spawnSync(process.execPath, [cli, "db", "push", "--schema", schemaFile, "--skip-generate"], { env: { ...process.env, DATABASE_URL: scratch!.adminDb }, encoding: "utf8", timeout: 180_000, maxBuffer: 1024 * 1024 })
    if (pushed.status !== 0) throw new Error(`Dossier fixture schema push failed: ${String(pushed.stderr).slice(-600)}`)
    // The table as its own migration makes it: the check, the keys and the tenant policy.
    // Step 6 adds the birthday columns and «Elanlar» by their own migration, so the table here is the one the release ships.
    sql(scratch!.adminDb, "DROP TABLE mtm_announcements; DROP TABLE mtm_employee_dossiers;")
    for (const migration of ["20260806120000_mtm_rls_coverage_completion", "20260806160000_mtm_rls_bypass_clause_normalization", "20270224090000_mtm_employee_dossiers", "20270302090000_mtm_announcements_birthdays"]) sql(scratch!.adminDb, readFileSync(`prisma/migrations/${migration}/migration.sql`, "utf8"))
    sql(scratch!.adminDb, readFileSync("scripts/rls/enable-batch-5.sql", "utf8"))
    sql(scratch!.adminDb, `GRANT USAGE ON SCHEMA public TO "${scratch!.role}"; GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO "${scratch!.role}";`)
    prisma = (await import("@/lib/prisma")).prisma
    ;({ runWithTenant: tenant, runWithRlsBypass: bypass } = await import("@/lib/rls-context"))
    file = await import("@/app/api/v1/mtm/attendance/employees/[agentId]/dossier/route")
    reveal = await import("@/app/api/v1/mtm/attendance/employees/[agentId]/dossier/reveal/route")
    store = await import("@/lib/mtm/employee-dossier-store")
    await bypass(async () => {
      for (const id of ["dossier-a", "dossier-b"]) {
        await prisma.organization.create({ data: { id, name: `Fictional ${id}`, slug: id, modules: { "route-field": true, personnel: true } } })
        await prisma.mtmSetting.create({ data: { organizationId: id, key: "attendanceEnabled", value: true } })
      }
      for (const [id, org, role, all] of [["dossier-admin", "dossier-a", "admin", false], ["dossier-hr", "dossier-a", "manager", true], ["dossier-lead", "dossier-a", "manager", false],
        ["dossier-viewer", "dossier-a", "viewer", true], ["dossier-foreign", "dossier-b", "admin", false]] as const)
        await prisma.user.create({ data: { id, organizationId: org, email: `${id}@example.test`, name: id, role, mtmAttendanceAll: all, passwordHash: "unusable-fixture-hash" } })
      const card = { organizationId: "dossier-a", attendanceParticipant: true, status: "ACTIVE" as const }
      await prisma.mtmAgent.create({ data: { ...card, id: "dossier-lead-card", name: "Elvin Məmmədov", role: "MANAGER", userId: "dossier-lead" } })
      await prisma.mtmAgent.createMany({ data: [
        { ...card, id: "dossier-aynur", name: "Aynur Məmmədova", role: "EMPLOYEE", managerId: "dossier-lead-card" },
        { ...card, id: "dossier-rauf", name: "Rauf Əliyev", role: "EMPLOYEE", managerId: "dossier-lead-card" },
        { ...card, id: "dossier-hr-card", name: "Günel Həsənova", role: "EMPLOYEE", userId: "dossier-hr" },
        { ...card, id: "dossier-foreign-card", organizationId: "dossier-b", name: "Başqa Şirkət", role: "EMPLOYEE" },
      ] })
    })
  }, 240_000)
  afterAll(async () => {
    await prisma?.$disconnect()
    if (createdDb) sql(adminUrl!, `DROP DATABASE "${scratch!.name}" WITH (FORCE)`)
    if (createdRole) sql(adminUrl!, `DROP ROLE "${scratch!.role}"`)
  })

  it("keeps the file sealed, shows a reader dots, and gives the whole numbers only to whoever asks — in the journal", async () => {
    admin()
    expect(await read("dossier-aynur")).toMatchObject({ status: 200, body: { data: { version: 0, editable: true, masked: { fin: null, docNumber: null, ssn: null }, completeness: { percent: 0 } } } })
    const saved = await save("dossier-aynur", aynur(), { fin: "5jk 2p7q", docNumber: NUMBER, ssn: SSN }, 0)
    expect(saved, JSON.stringify(saved.body)).toMatchObject({ status: 200, body: { data: { version: 1, masked: { fin: "••••P7Q", docNumber: "••••567", ssn: "••••123" }, childrenUnder14: 1, completeness: { percent: 100, missing: [] } } } })
    const answer = await read("dossier-aynur")
    expect(answer.body.data.dossier.person).toMatchObject({ legalName: NAME, fin: null, docNumber: null })
    for (const text of [JSON.stringify(saved.body), JSON.stringify(answer.body)]) expect(text).not.toMatch(/5JK2P7Q|AA 1234567|1234567890123/)
    // At rest: one row, nothing of the person readable in it, the FİN only as its blind index.
    const [row] = await rows("dossier-aynur")
    expect(row).toMatchObject({ organizationId: "dossier-a", version: 1, updatedBy: "dossier-admin" })
    const { dossier: sealed, ...open } = row!
    // The sealed file is known by its form: four letters of a name turn up in random ones too («ASAN», 2026-12-24).
    expect(sealed).toMatch(/^v2:\d+:[A-Za-z0-9+/]+=*$/)
    for (const text of [FIN, "1234567", SSN, "Məmmədova", "Leyla", "ASAN", "Nümunə"]) expect(JSON.stringify(open)).not.toContain(text)
    expect(row!.finBlindIndex).toBeTruthy(); expect(row!.finBlindIndex).not.toContain(FIN)
    expect(await journal("MTM_ATTENDANCE_DOSSIER_REVEALED")).toEqual([])
    expect(await show("dossier-aynur")).toEqual({ status: 200, body: { success: true, data: { fin: FIN, docNumber: NUMBER, ssn: SSN } } })
    const looked = await journal("MTM_ATTENDANCE_DOSSIER_REVEALED")
    expect(looked).toHaveLength(1)
    expect(looked[0]).toMatchObject({ actorUserId: "dossier-admin", agentId: "dossier-aynur", newData: { secrets: ["fin", "docNumber", "ssn"] } })
    const wrote = await journal("MTM_ATTENDANCE_DOSSIER_SAVED")
    expect(wrote).toHaveLength(1)
    expect(wrote[0]!.newData).toEqual({ version: 1, sections: ["person", "family", "education", "contract"], secrets: ["fin", "docNumber", "ssn"] })
    // The journal holds names of sections, never a value.
    for (const text of [FIN, NUMBER, SSN, "Məmmədova"]) expect(JSON.stringify([...looked, ...wrote].map(line => line.newData))).not.toContain(text)
    // The whole FİN finds the card in its own organization; a part of it, or another organization, finds nobody.
    expect(await tenant("dossier-a", () => store.agentIdsWithFin("dossier-a", FIN))).toEqual(["dossier-aynur"])
    expect(await tenant("dossier-a", () => store.agentIdsWithFin("dossier-a", "5JK2P7"))).toEqual([])
    expect(await tenant("dossier-b", () => store.agentIdsWithFin("dossier-b", FIN))).toEqual([])
  })

  it("replaces only the version it read, and leaves the numbers the form never held as they were", async () => {
    admin()
    const next = aynur(); next.person.livingAddress = "Sumqayıt şəh., Nümunə küç. 3"; next.family.members.push({ relation: "spouse", name: "Elçin Quliyev", birthDate: "1990-01-30" })
    // A screen opened before the first save.
    expect(await save("dossier-aynur", next, {}, 0)).toMatchObject({ status: 409, body: { code: "MTM_ATTENDANCE_DOSSIER_STALE" } })
    expect((await rows("dossier-aynur"))[0]!.version).toBe(1)
    const saved = await save("dossier-aynur", next, { ssn: "" }, 1)
    expect(saved, JSON.stringify(saved.body)).toMatchObject({ status: 200, body: { data: { version: 2, masked: { fin: "••••P7Q", docNumber: "••••567", ssn: null } } } })
    expect((await show("dossier-aynur")).body.data).toEqual({ fin: FIN, docNumber: NUMBER, ssn: null })
    expect((await journal("MTM_ATTENDANCE_DOSSIER_SAVED")).at(-1)!.newData).toEqual({ version: 2, sections: ["person", "family", "contract"], secrets: ["ssn"] })
    // Two first saves at once: one file, one refusal.
    const first = emptyDossier(), second = emptyDossier(); first.person.legalName = "Əliyev Rauf Kamil oğlu"; second.person.legalName = "Əliyev Rauf"
    const both = await Promise.all([save("dossier-rauf", first, {}, 0), save("dossier-rauf", second, {}, 0)])
    expect(both.map(result => result.status).sort()).toEqual([200, 409])
    expect(await rows("dossier-rauf")).toHaveLength(1)
    expect((await read("dossier-rauf")).body.data.version).toBe(1)
  })

  it("refuses what is wrong by the field it is in, and writes nothing", async () => {
    admin()
    const before = (await rows("dossier-aynur"))[0]!
    const wrong = aynur(); wrong.person.birthDate = "2999-01-01"
    expect(await save("dossier-aynur", wrong, {}, 2)).toEqual({ status: 400, body: { error: "MTM_ATTENDANCE_DOSSIER_INVALID", code: "MTM_ATTENDANCE_DOSSIER_INVALID", field: "person.birthDate", problem: "IN_FUTURE" } })
    expect(await save("dossier-aynur", aynur(), { fin: "12345" }, 2)).toMatchObject({ status: 400, body: { field: "person.fin", problem: "FIN_INVALID" } })
    const nameless = aynur(); nameless.family.members[0]!.name = ""
    expect(await save("dossier-aynur", nameless, {}, 2)).toMatchObject({ status: 400, body: { field: "family.members.0.name", problem: "INVALID" } })
    expect(await put("dossier-aynur", {})).toMatchObject({ status: 400, body: { code: "MTM_ATTENDANCE_DOSSIER_INVALID", field: "expectedVersion" } })
    expect(await put("dossier-aynur", "not a file")).toMatchObject({ status: 400 })
    expect((await rows("dossier-aynur"))[0]).toEqual(before)
  })

  it("lets HR keep everyone's file but their own, and nobody else see one", async () => {
    hr()
    expect(await read("dossier-aynur")).toMatchObject({ status: 200, body: { data: { version: 2, editable: true } } })
    const next = aynur(); next.military = { status: "not_liable", ticketNumber: null, rank: null }
    expect((await save("dossier-aynur", next, {}, 2)).status).toBe(200)
    expect((await show("dossier-aynur")).status).toBe(200)
    expect((await journal("MTM_ATTENDANCE_DOSSIER_REVEALED")).at(-1)).toMatchObject({ actorUserId: "dossier-hr" })
    // Their own: read, not changed — an administrator does that.
    expect(await read("dossier-hr-card")).toMatchObject({ status: 200, body: { data: { version: 0, editable: false } } })
    expect(await save("dossier-hr-card", aynur(), { fin: FIN }, 0)).toMatchObject({ status: 403, body: { code: "MTM_ATTENDANCE_DOSSIER_OWN" } })
    expect(await rows("dossier-hr-card")).toEqual([])
    admin()
    expect((await save("dossier-hr-card", emptyDossier(), { fin: "7AB3C9D" }, 0)).status).toBe(200)
    hr()
    expect((await read("dossier-hr-card")).body.data.masked.fin).toBe("••••C9D")

    const looks = (await journal("MTM_ATTENDANCE_DOSSIER_REVEALED")).length, files = JSON.stringify(await rows())
    const refused = async (status: number) => {
      for (const result of [await read("dossier-aynur"), await save("dossier-aynur", emptyDossier(), {}, 3), await show("dossier-aynur")]) {
        expect(result.status, JSON.stringify(result.body)).toBe(status)
        expect(JSON.stringify(result.body)).not.toMatch(/Məmmədova|P7Q/)
      }
    }
    // A team manager without the HR grant, HR on a role that only reads, an API key.
    lead(); await refused(403)
    as("dossier-viewer", "viewer"); await refused(403)
    as("dossier-admin", "admin", "dossier-a", "api_key"); await refused(403)
    // Another organization's administrator: there is no such card for them — and none of theirs for us.
    as("dossier-foreign", "admin", "dossier-b"); await refused(404)
    expect(await read("dossier-foreign-card")).toMatchObject({ status: 200, body: { data: { version: 0 } } })
    admin()
    expect((await read("dossier-foreign-card")).status).toBe(404)
    expect((await show("dossier-foreign-card")).status).toBe(404)
    expect((await journal("MTM_ATTENDANCE_DOSSIER_REVEALED")).length).toBe(looks)
    expect(JSON.stringify(await rows())).toBe(files)
  })

  it("is closed by the database itself, and goes with its card", async () => {
    const [table] = await bypass(() => prisma.$queryRaw<Array<{ enabled: boolean; forced: boolean }>>`SELECT relrowsecurity AS enabled, relforcerowsecurity AS forced FROM pg_class WHERE relname = 'mtm_employee_dossiers'`)
    expect(table).toEqual({ enabled: true, forced: true })
    expect(await bypass(() => prisma.$queryRaw<Array<{ policyname: string }>>`SELECT policyname FROM pg_policies WHERE tablename = 'mtm_employee_dossiers'`)).toEqual([{ policyname: "tenant_isolation" }])
    // No tenant named — nothing; another tenant — nothing; its own — its rows.
    expect(await prisma.$queryRaw`SELECT id FROM mtm_employee_dossiers`).toEqual([])
    expect(await tenant("dossier-b", () => prisma.mtmEmployeeDossier.count())).toBe(0)
    expect(await tenant("dossier-a", () => prisma.mtmEmployeeDossier.count())).toBe(3)
    // Another organization cannot be written into from this one.
    await expect(tenant("dossier-a", () => prisma.mtmEmployeeDossier.create({ data: { organizationId: "dossier-b", agentId: "dossier-foreign-card", dossier: "x" } }))).rejects.toThrow()
    await expect(bypass(() => prisma.mtmEmployeeDossier.updateMany({ where: { agentId: "dossier-rauf" }, data: { version: 0 } }))).rejects.toThrow(/mtm_employee_dossiers_version_check/)
    // A file of a card of another organization is not a row the database takes.
    await expect(bypass(() => prisma.mtmEmployeeDossier.create({ data: { organizationId: "dossier-a", agentId: "dossier-foreign-card", dossier: "x" } }))).rejects.toThrow()
    await bypass(() => prisma.$executeRaw`DELETE FROM mtm_agents WHERE id = 'dossier-rauf'`)
    expect(await rows("dossier-rauf")).toEqual([])
    expect(await rows()).toHaveLength(2)
  })
})
