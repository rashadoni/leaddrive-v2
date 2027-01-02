/**
 * «ƏMAS-dan gətir» on a real Postgres (owner 2027-01-02, mock docs/mockups/personnel-emas-import): the route the page calls, as an
 * application role without BYPASSRLS, the table made by its own migration — only the browser session, pushes and mail are stood in.
 *
 *  - The comparison writes nothing and says no FİN and no salary to whoever may not see them.
 *  - Somebody new is added without a phone; the same press twice adds nobody twice; a case that changed is not written.
 *  - What HR settled is on the cards, the rest on the list; for ten minutes it can be taken back, except what was changed since.
 *
 * People and numbers are invented. Runs with MTM_ATTENDANCE_TEST_DATABASE_URL («MTM attendance database gate»).
 */
import { spawnSync } from "node:child_process"
import { createRequire } from "node:module"
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { tmpdir } from "node:os"
import { randomUUID } from "node:crypto"
import ExcelJS from "exceljs"
import { NextRequest } from "next/server"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"
import { organizationForeignKeys } from "./helpers/organization-foreign-keys"
import { emasBook } from "./fixtures/emas-file"
import type { EmasApplyItem, EmasApplyResult, EmasLastCheck, EmasPreview } from "@/lib/mtm/emas-check-store"

const adminUrl = process.env.MTM_ATTENDANCE_TEST_DATABASE_URL
if (!adminUrl && process.env.MTM_ATTENDANCE_DB_GATE === "required") throw new Error("MTM_ATTENDANCE_TEST_DATABASE_URL is required")
const scratch = vi.hoisted(() => {
  const admin = process.env.MTM_ATTENDANCE_TEST_DATABASE_URL
  if (!admin) return null
  const name = `mtm_emas_${process.pid}_${Date.now()}`, role = `${name}_app`
  const db = new URL(admin); db.pathname = `/${name}`
  const app = new URL(db); app.username = role; app.password = "emas-fixture-only"
  process.env.DATABASE_URL = app.toString()
  process.env.TENANT_PII_MASTER_KEY = "0123456789abcdef".repeat(4) // gitleaks:allow — synthetic test key
  return { name, role, adminDb: db.toString() }
})
const caller = vi.hoisted(() => ({ orgId: "ems-a", userId: "ems-admin", role: "admin", principalType: "session" as "session" | "api_key" }))
vi.mock("@/lib/api-auth", () => ({ getOrgId: vi.fn(async () => caller.orgId), getSession: vi.fn(async () => ({ ...caller, email: "fixture@example.test", name: "Fixture" })), requireSessionAuth: vi.fn(),
  getOrgModuleContext: async () => ({ plan: "enterprise", addons: [], modules: { personnel: true } }),
  requireAuth: async () => ({ ...caller, email: "fixture@example.test", name: "Fixture" }), isAuthError: (value: unknown) => value instanceof Response }))
vi.mock("@/lib/tenant-capability-access", async original => ({ ...await original<typeof import("@/lib/tenant-capability-access")>(),
  requireTenantCapabilityAccessResponse: async () => null, getTenantCapabilityAccess: async () => ({ allowed: true }) }))
vi.mock("@/lib/email", () => ({ sendEmail: vi.fn(async () => ({ success: true })) }))
vi.mock("@/lib/push-send", async original => ({ ...await original<typeof import("@/lib/push-send")>(), sendPushToUser: vi.fn(async () => ({ sent: 0, removed: 0 })) }))
vi.mock("@/lib/mtm/push-notify", async original => ({ ...await original<typeof import("@/lib/mtm/push-notify")>(), notifyAgents: vi.fn(async () => ({ sent: 0 })) }))
vi.mock("@/lib/public-abuse-guard", async original => ({ ...await original<typeof import("@/lib/public-abuse-guard")>(), consumePublicRateLimitBatch: vi.fn(async () => ({ allowed: true, unavailable: false })),
  acquirePublicConcurrencySlot: vi.fn(async () => ({ allowed: true, unavailable: false })), releasePublicConcurrencySlot: vi.fn(async () => {}) }))

function sql(url: string, statement: string) {
  const file = createRequire(import.meta.url).resolve("prisma/build/index.js")
  const result = spawnSync(process.execPath, [file, "db", "execute", "--url", url, "--stdin"], { input: statement, encoding: "utf8", timeout: 180_000, maxBuffer: 1024 * 1024 })
  if (result.status !== 0) throw new Error(`ƏMAS fixture SQL failed: ${String(result.stderr || result.stdout).replace(/postgres(?:ql)?:\/\/[^\s]+/g, "[test database]")}`)
}
const URL_ = "http://localhost/api/v1/mtm/attendance/employees/emas"
const as = (userId: string, role: string, orgId = "ems-a") => { Object.assign(caller, { userId, role, orgId, principalType: "session" }) }
const admin = () => as("ems-admin", "admin"), hr = () => as("ems-hr", "manager")
const json = async (response: Response) => ({ status: response.status, body: await response.json() })
const pgDescribe = adminUrl ? describe : describe.skip
/** Ten in the morning in Baku of the day the run began: midnight may pass meanwhile, the routes still read this day. */
const TEN = Date.parse(`${new Date(Date.now() + 4 * 3_600_000).toISOString().slice(0, 10)}T06:00:00Z`)
const day = (offset: number) => new Date(TEN + offset * 86_400_000).toISOString().slice(0, 10)
const at = (offset: number, hours = 0) => new Date(TEN + offset * 86_400_000 + hours * 3_600_000)
/** A contract that agrees with Rauf's card in everything. */
const RAUF = { "FİN": "1AAAA11", "Tam adı": "NÜMUNƏLİ RAUF KAMİL OĞLU", "Doğum tarixi": "02.01.1990", "İşçinin aylıq əmək haqqı": "1000", "Vəzifənin adı": "Kassir", "İşçinin işə başlama tarixi": "01.03.2024", "İş yeri: əsas və ya əlavə": "Əsas iş yeri", "Məzuniyyət günlərinin sayı (Ümumi)": 21, "Əlavə məzuniyyət günlərinin sayı": 0 }

pgDescribe("Personnel → «ƏMAS-dan gətir» on real PostgreSQL", () => {
  let prisma: typeof import("@/lib/prisma").prisma
  let bypass: typeof import("@/lib/rls-context").runWithRlsBypass
  let route: Record<"GET" | "POST", (req: NextRequest, ctx: unknown) => Promise<Response>>
  let createdRole = false, createdDb = false
  const send = async (fields: Record<string, string>, bytes?: Buffer, name = "emas.xlsx") => {
    const form = new FormData()
    for (const [key, value] of Object.entries(fields)) form.set(key, value)
    if (bytes) form.set("file", new File([new Uint8Array(bytes)], name))
    return json(await route.POST(new NextRequest(URL_, { method: "POST", body: form }), { params: Promise.resolve({}) }))
  }
  /** The clock of this file stands still: two presses a moment apart must not share their time, or «the latest» is a toss. */
  const newCheck = () => { vi.setSystemTime(Date.now() + 1000); return randomUUID() }
  const preview = async (bytes: Buffer, links = {}) => (await send({ action: "preview", links: JSON.stringify(links) }, bytes)).body.data as EmasPreview
  const apply = async (bytes: Buffer, check: string, items: EmasApplyItem[], links = {}) => send({ action: "apply", check, links: JSON.stringify(links), items: JSON.stringify(items) }, bytes)
  const results = async (...args: Parameters<typeof apply>) => (await apply(...args)).body.data.results as EmasApplyResult[]
  const last = async () => (await json(await route.GET(new NextRequest(URL_), { params: Promise.resolve({}) }))).body.data as EmasLastCheck | null
  const item = (plan: EmasPreview, id: string, more: Partial<EmasApplyItem> = {}): EmasApplyItem => ({ id, key: plan.cases.find((one) => one.id === id)!.key, ...more })
  const card = (id: string) => bypass(() => prisma.mtmAgent.findFirst({ where: { id }, select: { id: true, name: true, phone: true, position: true, department: { select: { name: true } } } }))
  const pays = (agentId: string) => bypass(() => prisma.mtmEmploymentChange.findMany({ where: { agentId, cancelledAt: null }, orderBy: { createdAt: "asc" } }))
  let files: typeof import("@/lib/mtm/employee-dossier-store"), changes: typeof import("@/lib/mtm/employment-changes-store"), tenant: typeof import("@/lib/rls-context").runWithTenant
  const dossier = (agentId: string) => tenant("ems-a", () => prisma.$transaction(async (tx: never) => (await files.readEmployeeDossierFiles(tx, "ems-a", [agentId])).get(agentId)!)) as Promise<import("@/lib/mtm/employee-dossier").EmployeeDossier>
  const pay = (agentId: string, on = day(0)) => tenant("ems-a", () => prisma.$transaction(async (tx: never) => (await changes.payStandsOf(tx, "ems-a", [agentId], on)).get(agentId)!)) as Promise<{ cents: number | null }>

  beforeAll(async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: TEN })
    sql(adminUrl!, `CREATE ROLE "${scratch!.role}" LOGIN PASSWORD 'emas-fixture-only' NOSUPERUSER NOBYPASSRLS`); createdRole = true
    sql(adminUrl!, `CREATE DATABASE "${scratch!.name}"`); createdDb = true
    const schemaFile = join(mkdtempSync(join(tmpdir(), "emas-schema-")), "schema.prisma")
    writeFileSync(schemaFile, readFileSync("prisma/schema.prisma", "utf8").split("\n").filter(line => !/Unsupported\("vector/.test(line)).join("\n"))
    const cli = createRequire(import.meta.url).resolve("prisma/build/index.js")
    const done = spawnSync(process.execPath, [cli, "db", "push", "--schema", schemaFile, "--skip-generate"], { env: { ...process.env, DATABASE_URL: scratch!.adminDb }, encoding: "utf8", timeout: 180_000, maxBuffer: 1024 * 1024 })
    if (done.status !== 0) throw new Error(`ƏMAS fixture schema push failed: ${String(done.stderr).slice(-600)}`)
    sql(scratch!.adminDb, `DROP TABLE mtm_emas_checks;`)
    for (const name of ["20260806120000_mtm_rls_coverage_completion", "20260806160000_mtm_rls_bypass_clause_normalization", "20270518090000_personnel_emas_checks"]) sql(scratch!.adminDb, readFileSync(`prisma/migrations/${name}/migration.sql`, "utf8"))
    // The tables beside it, closed as their own migrations close them.
    sql(scratch!.adminDb, ["mtm_employee_dossiers", "mtm_employment_changes", "workforce_employment_events"].map((table) => `ALTER TABLE ${table} ENABLE ROW LEVEL SECURITY; ALTER TABLE ${table} FORCE ROW LEVEL SECURITY; DROP POLICY IF EXISTS tenant_isolation ON ${table};
      CREATE POLICY tenant_isolation ON ${table} USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on') WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');`).join("\n"))
    sql(scratch!.adminDb, readFileSync("scripts/rls/enable-batch-5.sql", "utf8"))
    sql(scratch!.adminDb, organizationForeignKeys())
    sql(scratch!.adminDb, `GRANT USAGE ON SCHEMA public TO "${scratch!.role}"; GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO "${scratch!.role}"; GRANT USAGE ON ALL SEQUENCES IN SCHEMA public TO "${scratch!.role}";`)
    prisma = (await import("@/lib/prisma")).prisma
    ;({ runWithRlsBypass: bypass, runWithTenant: tenant } = await import("@/lib/rls-context"))
    files = await import("@/lib/mtm/employee-dossier-store"); changes = await import("@/lib/mtm/employment-changes-store")
    route = await import("@/app/api/v1/mtm/attendance/employees/emas/route") as unknown as typeof route
    const store = await import("@/lib/mtm/attendance-employee-store"), { emptyDossier } = await import("@/lib/mtm/employee-dossier")
    await bypass(async () => {
      for (const orgId of ["ems-a", "ems-b"]) {
        await prisma.organization.create({ data: { id: orgId, name: `Nümunə ${orgId} MMC`, slug: orgId, modules: { "route-field": true, personnel: true }, features: ["personnel"], settings: { timezone: "Asia/Baku", language: "az" } } })
        await prisma.mtmSetting.create({ data: { organizationId: orgId, key: "attendanceEnabled", value: true } })
      }
      const user = (id: string, role: string, over: Record<string, unknown> = {}, organizationId = "ems-a") => prisma.user.create({ data: { id, organizationId, email: `${id}@example.test`, name: id, role, passwordHash: "unusable-fixture-hash", ...over } })
      await user("ems-admin", "admin"); await user("ems-hr", "manager", { mtmAttendanceAll: true }); await user("ems-sales", "sales", { name: "Kamran Adaşlı" }); await user("ems-foreign", "admin", {}, "ems-b")
      const base = { organizationId: "ems-a", attendanceParticipant: true, status: "ACTIVE" as const, role: "EMPLOYEE" as const, createdAt: at(-900) }
      await prisma.mtmAgent.createMany({ data: [
        { ...base, id: "ems-rauf", name: "Rauf Nümunəli", position: "Kassir", phone: "+994500000001" },
        { ...base, id: "ems-lale", name: "Lalə Sınaqlı", position: "Satıcı", phone: "+994500000002" },
        { ...base, id: "ems-murad", name: "Murad Örnəkli", position: "Kuryer" },
        { ...base, id: "ems-hr-card", name: "Aytən Kadrlı", position: "Kadrlar", userId: "ems-hr" },
        { ...base, id: "ems-foreign-card", organizationId: "ems-b", name: "Başqa Şirkət" },
      ] })
    })
    await tenant("ems-a", () => prisma.$transaction(async (tx: never) => {
      const by = { organizationId: "ems-a", userId: "ems-admin", principalType: "session" as const }
      await store.recordAttendanceInitialHire(tx, by, "ems-rauf", "2024-03-01", "Asia/Baku")
      await files.changeEmployeeDossier(tx, "ems-a", "ems-rauf", "ems-admin", "questionnaire", () => { const file = emptyDossier(); file.person.fin = "1AAAA11"; file.person.birthDate = "1990-01-02"; return file })
      await changes.writePayOfEmas(tx, { organizationId: "ems-a", agentId: "ems-rauf", cents: 100_000, from: "2024-03-01", createdBy: "ems-admin", now: at(0), today: day(0) })
    }))
  }, 240_000)
  afterAll(async () => {
    vi.useRealTimers()
    await prisma?.$disconnect()
    if (createdDb) sql(adminUrl!, `DROP DATABASE "${scratch!.name}" WITH (FORCE)`)
    if (createdRole) sql(adminUrl!, `DROP ROLE "${scratch!.role}"`)
  })

  it("compares and writes nothing, for those who keep the personnel only", async () => {
    admin()
    const plan = await preview(await emasBook([RAUF]))
    expect(plan).toMatchObject({ error: null, seesPay: true, today: day(0) })
    expect(plan.cases.map((one) => [one.agentId, one.group, one.questions.map((question) => question.kind)])).toEqual([["ems-rauf", "same", []], ["ems-hr-card", "ask", ["missing"]], ["ems-lale", "ask", ["missing"]], ["ems-murad", "ask", ["missing"]]])
    expect(JSON.stringify(plan)).not.toContain("1AAAA11")
    expect(await last()).toBeNull()
    expect(await preview(await emasBook([{ "FİN": "x" }]))).toMatchObject({ error: "EMPTY", cases: [] })
    expect((await send({ action: "preview" }, Buffer.from("x"), "emas.xls")).status).toBe(415)
    expect((await send({ action: "preview" }, Buffer.from("x"))).body.data).toMatchObject({ error: "NOT_EMAS", cases: [] })
    as("ems-sales", "sales"); expect((await send({ action: "preview" }, await emasBook([RAUF]))).status).toBe(403)
    admin(); caller.principalType = "api_key"; expect((await send({ action: "preview" }, await emasBook([RAUF]))).status).toBe(403)
    // Another company sees its own people only.
    as("ems-foreign", "admin", "ems-b"); expect((await preview(await emasBook([RAUF]))).cases.map((one) => [one.group, one.agentId])).toEqual([["new", null], ["ask", "ems-foreign-card"]])
  })

  it("adds somebody without a phone, with everything ƏMAS says", async () => {
    admin()
    const book = await emasBook([RAUF, { "FİN": "3CCCC33", "Tam adı": "YENİYEV SƏBUHİ ƏLİ OĞLU", ssn: "9876543210123", "Doğum tarixi": "05.05.1995", "İşçinin aylıq əmək haqqı": "900,50", "Vəzifənin adı": "Anbardar", "Struktur bölmə": "Anbar", "İşçinin işə başlama tarixi": "15.06.2025", "Müqavilənin bağlanma tarixi": "14.06.2025", "Müqavilənin bitmə tarixi": "14.06.2030", "Sənədin nömrəsi": "ƏM-3", "İş rejimi": "Tam iş vaxtı", "İş yeri: əsas və ya əlavə": "Əsas iş yeri", "Məzuniyyət günlərinin sayı (Ümumi)": 30, "Əlavə məzuniyyət günlərinin sayı": 9 },
      { "FİN": "4DDDD44", "Tam adı": "ADAŞLI KAMRAN VƏLİ OĞLU" }])
    const plan = await preview(book), check = newCheck()
    expect(plan.cases.filter((one) => one.group === "new").map((one) => [one.id, one.name, one.namesake])).toEqual([["r3", "Səbuhi Yeniyev", false], ["r4", "Kamran Adaşlı", true]])
    expect(await results(book, check, [item(plan, "r3", { phone: "12" })])).toEqual([{ id: "r3", outcome: "FAILED", code: "MTM_ATTENDANCE_EMPLOYEE_PHONE_INVALID" }])
    expect(await results(book, check, [item(plan, "r3"), { id: "r4", key: "0".repeat(32) }])).toEqual([{ id: "r3", outcome: "WRITTEN" }, { id: "r4", outcome: "CHANGED" }])
    const added = (await last())!.written.find((one) => one.kind === "new")!.agentId
    expect(await card(added)).toMatchObject({ name: "Səbuhi Yeniyev", phone: null, position: "Anbardar", department: { name: "Anbar" } })
    expect(await dossier(added)).toMatchObject({ person: { fin: "3CCCC33", legalName: "Yeniyev Səbuhi Əli oğlu", birthDate: "1995-05-05" }, contract: { ssn: "9876543210123", number: "ƏM-3", signedOn: "2025-06-14", term: "fixed", endsOn: "2030-06-14", regime: "full", workplace: "main" } })
    expect(await pay(added)).toMatchObject({ cents: 90_050 }); expect(await pay(added, "2025-06-14")).toMatchObject({ cents: null })
    expect((await bypass(() => prisma.mtmLeaveEntitlement.findMany({ where: { agentId: added }, select: { baseDays: true, extraDays: true } }))).map((one: { baseDays: unknown; extraDays: unknown }) => [Number(one.baseDays), Number(one.extraDays)])).toEqual([[21, 9]])
    // The same press repeated: this person is known now and is not added twice.
    expect(await results(book, check, [item(plan, "r3")])).toEqual([{ id: "r3", outcome: "CHANGED" }])
    expect((await preview(book)).cases.find((one) => one.id === "r3")).toMatchObject({ group: "same", agentId: added, fills: [] })
    // Somebody added cannot be taken back, and nothing offers to.
    expect((await last())!.undoUntil).toBeNull()
  })

  it("writes what HR settled, lists the rest, and takes it back for ten minutes", async () => {
    admin()
    const book = await emasBook([{ ...RAUF, "İşçinin aylıq əmək haqqı": 1200, "Vəzifənin adı": "Baş kassir", "Məzuniyyət günlərinin sayı (Ümumi)": 25, "Əlavə məzuniyyət günlərinin sayı": 4, ssn: "111" }, { "FİN": "2BBBB22", "Tam adı": "SINAQLI LALƏ", "Doğum tarixi": "03.03.1993", "İşçinin işə başlama tarixi": "01.02.2026", "Vəzifənin adı": "Satıcı" }])
    const plan = await preview(book), check = newCheck()
    expect(plan.cases.find((one) => one.id === "r2")!.questions.map((one) => one.kind)).toEqual(["pay", "position", "leave"])
    const rauf = item(plan, "r2", { answers: { pay: "emas", position: "emas", leave: "emas" } })
    // A salary without its day is refused before anything else of it is written.
    expect((await results(book, check, [rauf]))[0]).toMatchObject({ outcome: "FAILED", code: "MTM_ATTENDANCE_EMAS_PAY_DAY" })
    const again = await preview(book), written = await results(book, check, [item(again, "r2", { payFrom: day(-40), answers: rauf.answers }), item(again, "r3"), item(again, "aems-murad", { answers: { missing: "us" } }), item(again, "aems-hr-card", { answers: { missing: "outside" } })])
    expect(written.map((one) => one.outcome)).toEqual(["WRITTEN", "WRITTEN", "WRITTEN", "WRITTEN"])
    expect([await pay("ems-rauf"), await pay("ems-rauf", day(-41))]).toMatchObject([{ cents: 120_000 }, { cents: 100_000 }])
    expect(await card("ems-rauf")).toMatchObject({ position: "Baş kassir" }); expect((await dossier("ems-lale")).person).toMatchObject({ fin: "2BBBB22", birthDate: "1993-03-03" })
    const kept = (await last())!
    expect(kept.todo).toEqual([expect.objectContaining({ where: "emas", kind: "missing", name: "Murad Örnəkli" })])
    expect(kept.written.filter((one) => one.agentId === "ems-rauf" && one.kind !== "fill").map((one) => [one.kind, one.was, one.value, one.from])).toEqual([["pay", 100_000, 120_000, day(-40)], ["position", "Kassir", "Baş kassir", null], ["leave", 21, 25, null]])
    const excel = new ExcelJS.Workbook(); await excel.xlsx.load(await (await route.GET(new NextRequest(`${URL_}?file=todo&check=${check}&locale=az`), { params: Promise.resolve({}) })).arrayBuffer())
    expect(excel.worksheets[0].getRow(2).values).toEqual([undefined, "Murad Örnəkli", "ƏMAS-da əmək müqaviləsi bağlayın"])
    // «Without a labour contract» is remembered; the rest is asked again.
    expect((await preview(book)).cases.filter((one) => one.row === null).map((one) => one.agentId).sort()).toEqual(expect.not.arrayContaining(["ems-hr-card"]))
    // Sealed, and the journal names no sum.
    const row = await bypass(() => prisma.mtmEmasCheck.findFirst({ where: { id: check } })); expect(row!.details).not.toMatch(/Rauf|120000/)
    expect(JSON.stringify(await bypass(() => prisma.mtmAuditLog.findMany({ where: { metadataKind: "mtm_attendance_emas" } })))).not.toMatch(/120000|1AAAA11|Rauf/)

    // Somebody else of HR may neither add to this check nor undo it, and sees it without salaries when those are the administrator's.
    await bypass(() => prisma.mtmSetting.create({ data: { organizationId: "ems-a", key: "personnelPayAdminOnly", value: true } }))
    hr(); expect((await apply(book, check, [item(again, "r3")])).status).toBe(409); expect((await send({ action: "undo", check })).status).toBe(403)
    expect((await last())!.written.some((one) => one.kind === "pay")).toBe(false)
    const blind = await preview(await emasBook([{ ...RAUF, "İşçinin aylıq əmək haqqı": 5000 }])); expect(blind.seesPay).toBe(false); expect(JSON.stringify(blind)).not.toContain("500000")
    as("ems-foreign", "admin", "ems-b"); expect(await last()).toBeNull(); expect((await send({ action: "undo", check })).status).toBe(404)

    admin()
    expect((await send({ action: "undo", check })).body.data).toMatchObject({ kept: 0 })
    expect(await pay("ems-rauf")).toMatchObject({ cents: 100_000 }); expect(await pays("ems-rauf")).toHaveLength(1)
    expect(await card("ems-rauf")).toMatchObject({ position: "Kassir" }); expect((await dossier("ems-lale")).person).toMatchObject({ fin: null, birthDate: null }); expect((await dossier("ems-rauf")).person.fin).toBe("1AAAA11")
    expect((await preview(await emasBook([RAUF]))).cases.find((one) => one.agentId === "ems-rauf")).toMatchObject({ group: "same", questions: [] })
    expect((await send({ action: "undo", check })).status).toBe(409)
  })

  it("leaves what was changed since, and is late after ten minutes", async () => {
    admin()
    const book = await emasBook([{ ...RAUF, "Vəzifənin adı": "Müdir" }]), plan = await preview(book), first = newCheck(), second = newCheck(), answers = { position: "emas" as const }
    await results(book, first, [item(plan, "r2", { answers })])
    await bypass(() => prisma.mtmAgent.update({ where: { id: "ems-rauf" }, data: { position: "Direktor" } }))
    // The blanks filled in the personal file go back; the position, changed by hand meanwhile, stays.
    expect((await send({ action: "undo", check: first })).body.data).toEqual({ restored: 1, kept: 1 }); expect(await card("ems-rauf")).toMatchObject({ position: "Direktor" })
    await results(book, second, [item(await preview(book), "r2", { answers })])
    vi.setSystemTime(Date.now() + 11 * 60_000)
    expect((await last())!.undoUntil).toBeNull(); expect((await send({ action: "undo", check: second })).body.code).toBe("MTM_ATTENDANCE_EMAS_UNDO_LATE")
    vi.setSystemTime(TEN)
  })

  it("keeps the details sealed by the database's own rule, and goes with the company", async () => {
    const insert = (details: string, organizationId = "ems-a") => bypass(() => prisma.mtmEmasCheck.create({ data: { id: randomUUID(), organizationId, createdBy: "ems-admin", details } }))
    await expect(insert('{"v":1}')).rejects.toThrow(/mtm_emas_checks_/)
    await insert("v2:1:sealed", "ems-b"); await bypass(() => prisma.$executeRaw`DELETE FROM organizations WHERE id = 'ems-b'`)
    expect(await bypass(() => prisma.mtmEmasCheck.count({ where: { organizationId: "ems-b" } }))).toBe(0)
  })
})
