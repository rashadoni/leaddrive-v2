/**
 * Personnel → «Vəzifələr» and an employee's «Maaş və keçirilmə» on a real Postgres (owner 2026-12-23, step 1 of
 * docs/module-plans/hr-pay-and-orders.md): the routes the page and the card call, connected as an application role without
 * BYPASSRLS, the tables made by their own migration — only the browser session, the mail and WhatsApp are stood in.
 *
 *  - Positions are gathered from the cards; a new name goes to the cards that hold it; a held position is not removed.
 *  - A salary lies in the database sealed, and the journal never names one; HR lose sight of every sum when the company
 *    keeps salaries to administrators.
 *  - A job description is kept by versions; people sign the version, and nobody is asked twice.
 *  - A transfer goes with its order, agreement and job description as one paper, and changes the card only when both have
 *    signed and its day has come; what was before stays in the history.
 *  - A signed change is not rewritten, not even by a query; an administrator cancels the last one, and the card goes back.
 *  - Another organization sees none of it; deleting a company takes it all.
 *
 * People and sums are invented. Runs with MTM_ATTENDANCE_TEST_DATABASE_URL («MTM attendance database gate»).
 */
import { spawnSync } from "node:child_process"
import { createRequire } from "node:module"
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { tmpdir } from "node:os"
import { NextRequest } from "next/server"
import { PDFDocument } from "pdf-lib"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"

const adminUrl = process.env.MTM_ATTENDANCE_TEST_DATABASE_URL
if (!adminUrl && process.env.MTM_ATTENDANCE_DB_GATE === "required") throw new Error("MTM_ATTENDANCE_TEST_DATABASE_URL is required")
const scratch = vi.hoisted(() => {
  const admin = process.env.MTM_ATTENDANCE_TEST_DATABASE_URL
  if (!admin) return null
  const name = `mtm_positions_${process.pid}_${Date.now()}`, role = `${name}_app`
  const db = new URL(admin); db.pathname = `/${name}`
  const app = new URL(db); app.username = role; app.password = "positions-fixture-only"
  process.env.DATABASE_URL = app.toString()
  process.env.TENANT_PII_MASTER_KEY = "0123456789abcdef".repeat(4) // gitleaks:allow — synthetic test key
  process.env.ESIGN_SECRET = "positions-esign-secret-fixture-only-0123456789" // gitleaks:allow — synthetic
  process.env.NEXT_PUBLIC_BASE_URL = "https://app.example.test"
  return { name, role, adminDb: db.toString() }
})
const caller = vi.hoisted(() => ({ orgId: "pos-a", userId: "pos-admin", role: "admin", principalType: "session" as "session" | "api_key" }))
vi.mock("@/lib/api-auth", () => ({ getOrgId: vi.fn(), getSession: vi.fn(), requireSessionAuth: vi.fn(),
  requireAuth: async () => ({ ...caller, email: "fixture@example.test", name: "Fixture" }), isAuthError: (value: unknown) => value instanceof Response }))
vi.mock("@/lib/tenant-capability-access", async original => ({ ...await original<typeof import("@/lib/tenant-capability-access")>(),
  requireTenantCapabilityAccessResponse: async () => null, getTenantCapabilityAccess: async () => ({ allowed: true }) }))
const uploads = vi.hoisted(() => ({ root: "" }))
vi.mock("@/lib/runtime-paths", async original => {
  const actual = await original<typeof import("@/lib/runtime-paths")>()
  const nodePath = await import("node:path")
  return { ...actual, runtimePrivateUploadDirectory: (subdir: string) => nodePath.join(uploads.root, subdir) }
})
// No WhatsApp number on this host: the link goes by e-mail, without a code.
vi.mock("@/lib/mtm/whatsapp-login-code", async original => ({ ...await original<typeof import("@/lib/mtm/whatsapp-login-code")>(), loginCodeSender: vi.fn(async () => null) }))
const mail = vi.hoisted(() => ({ sent: [] as Array<{ to: string; subject: string }> }))
vi.mock("@/lib/email", () => ({ sendEmail: vi.fn(async (input: { to: string; subject: string }) => { mail.sent.push({ to: input.to, subject: input.subject }); return { success: true } }) }))
vi.mock("@/lib/push-send", async original => ({ ...await original<typeof import("@/lib/push-send")>(), sendPushToUser: vi.fn(async () => ({ sent: 0, removed: 0 })) }))

function sql(url: string, statement: string) {
  const file = createRequire(import.meta.url).resolve("prisma/build/index.js")
  const result = spawnSync(process.execPath, [file, "db", "execute", "--url", url, "--stdin"], { input: statement, encoding: "utf8", timeout: 180_000, maxBuffer: 1024 * 1024 })
  if (result.status !== 0) throw new Error(`Positions fixture SQL failed: ${String(result.stderr || result.stdout).replace(/postgres(?:ql)?:\/\/[^\s]+/g, "[test database]")}`)
}
const BASE = "http://localhost/api/v1/mtm/attendance"
const as = (userId: string, role: string, orgId = "pos-a", principalType: "session" | "api_key" = "session") => { Object.assign(caller, { userId, role, orgId, principalType }) }
const admin = () => as("pos-admin", "admin"), hr = () => as("pos-hr", "manager")
const json = async (response: Response) => ({ status: response.status, body: await response.json() })
/** A sealed value is letters and digits of its own: a number is not looked for in it, its form is what is checked (2026-12-24). */
const SEALED = /^v2:\d+:[A-Za-z0-9+/]+=*$/
/** What rows say, without their ids, times and file hashes: a cuid minted at «…14» with the counter «0009» reads as
 *  «1400», and so did the hash «…2621400a6c…» of a paper that names no salary (deploy 52154681552, 2026-12-27). */
const saidIn = (rows: unknown) => JSON.stringify(rows, (key, value) => (/^id$|Id$|At$|Hash$/.test(key) ? undefined : value))
const pgDescribe = adminUrl ? describe : describe.skip
/** A day of Baku, counted from today: the routes read the real clock. */
const day = (offset: number) => new Date(Date.now() + 4 * 3_600_000 + offset * 86_400_000).toISOString().slice(0, 10)

pgDescribe("Personnel → positions, pay and changes on real PostgreSQL", () => {
  let prisma: typeof import("@/lib/prisma").prisma
  let bypass: typeof import("@/lib/rls-context").runWithRlsBypass
  let tick: typeof import("@/lib/mtm/employment-changes-store").runEmploymentChanges
  let list: typeof import("@/app/api/v1/mtm/attendance/positions/route")
  let one: typeof import("@/app/api/v1/mtm/attendance/positions/[id]/route")
  let fromCards: typeof import("@/app/api/v1/mtm/attendance/positions/from-cards/route")
  let settings: typeof import("@/app/api/v1/mtm/attendance/positions/settings/route")
  let payRoute: typeof import("@/app/api/v1/mtm/attendance/positions/pay/route")
  let table: typeof import("@/app/api/v1/mtm/attendance/positions/table/route")
  let instruction: typeof import("@/app/api/v1/mtm/attendance/positions/[id]/instruction/route")
  let instructionFile: typeof import("@/app/api/v1/mtm/attendance/positions/[id]/instruction/file/route")
  let instructionSend: typeof import("@/app/api/v1/mtm/attendance/positions/[id]/instruction/send/route")
  let changes: typeof import("@/app/api/v1/mtm/attendance/employees/[agentId]/changes/route")
  let preview: typeof import("@/app/api/v1/mtm/attendance/employees/[agentId]/changes/preview/route")
  let change: typeof import("@/app/api/v1/mtm/attendance/employees/[agentId]/changes/[changeId]/route")
  let changeFile: typeof import("@/app/api/v1/mtm/attendance/employees/[agentId]/changes/[changeId]/file/route")
  let documents: typeof import("@/app/api/v1/mtm/attendance/documents/route")
  let createdRole = false, createdDb = false
  const id = (value: string) => ({ params: Promise.resolve({ id: value }) }), of = (agentId: string, changeId = "") => ({ params: Promise.resolve({ agentId, changeId }) })
  const request = (path: string, method = "GET", body?: unknown) => new NextRequest(`${BASE}/${path}`, { method, ...(body === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }) })
  const page = async () => (await json(await list.GET(request("positions"), {}))).body.data as import("@/lib/mtm/positions-store").PositionsPage
  const positionNamed = async (name: string) => (await page()).positions.find(row => row.name === name)!
  const terms = async (agentId: string) => (await json(await changes.GET(request(`employees/${agentId}/changes`), of(agentId)))).body.data as import("@/lib/mtm/employment-changes-store").EmploymentTerms
  const write = async (agentId: string, body: unknown) => json(await changes.POST(request(`employees/${agentId}/changes`, "POST", body), of(agentId)))
  const act = async (agentId: string, changeId: string, body: unknown) => json(await change.POST(request(`employees/${agentId}/changes/${changeId}`, "POST", body), of(agentId, changeId)))
  const firstPay = async (people: Array<{ agentId: string; pay: string }>, from = day(-200)) => json(await payRoute.POST(request("positions/pay", "POST", { from, people }), {}))
  /** Everybody signs a document, as the signing page leaves it. */
  const signAll = (documentId: string) => bypass(async () => {
    const envelope = await prisma.esignEnvelope.findFirstOrThrow({ where: { signDocumentId: documentId, status: { in: ["sent", "in_progress"] } } })
    await prisma.esignSigner.updateMany({ where: { envelopeId: envelope.id }, data: { status: "signed", signedAt: new Date() } })
    await prisma.esignEnvelope.update({ where: { id: envelope.id }, data: { status: "completed", completedAt: new Date() } })
  })
  const cardOf = (agentId: string) => bypass(() => prisma.mtmAgent.findUniqueOrThrow({ where: { id: agentId }, select: { position: true, departmentId: true, teamId: true } }))

  beforeAll(async () => {
    uploads.root = mkdtempSync(join(tmpdir(), "positions-"))
    sql(adminUrl!, `CREATE ROLE "${scratch!.role}" LOGIN PASSWORD 'positions-fixture-only' NOSUPERUSER NOBYPASSRLS`); createdRole = true
    sql(adminUrl!, `CREATE DATABASE "${scratch!.name}"`); createdDb = true
    const schemaFile = join(mkdtempSync(join(tmpdir(), "positions-schema-")), "schema.prisma")
    writeFileSync(schemaFile, readFileSync("prisma/schema.prisma", "utf8").split("\n").filter(line => !/Unsupported\("vector/.test(line)).join("\n"))
    const cli = createRequire(import.meta.url).resolve("prisma/build/index.js")
    const pushed = spawnSync(process.execPath, [cli, "db", "push", "--schema", schemaFile, "--skip-generate"], { env: { ...process.env, DATABASE_URL: scratch!.adminDb }, encoding: "utf8", timeout: 180_000, maxBuffer: 1024 * 1024 })
    if (pushed.status !== 0) throw new Error(`Positions fixture schema push failed: ${String(pushed.stderr).slice(-600)}`)
    sql(scratch!.adminDb, "DROP TABLE mtm_certificates; DROP TABLE mtm_employee_property; DROP TABLE mtm_personnel_deadlines; DROP TABLE mtm_employee_sign_documents; DROP TABLE mtm_employee_files; DROP TABLE mtm_employee_doc_templates; DROP TABLE mtm_employment_exits; DROP TABLE mtm_employment_changes; DROP TABLE mtm_position_instructions; DROP TABLE mtm_positions;")
    for (const migration of ["20260806120000_mtm_rls_coverage_completion", "20260806160000_mtm_rls_bypass_clause_normalization", "20270225090000_mtm_employee_documents", "20270226090000_mtm_employee_document_templates", "20270319090000_mtm_positions_and_changes", "20270321090000_mtm_employment_exits", "20270326090000_mtm_personnel_papers_property_deadlines", "20270330090000_mtm_exit_settlement"]) sql(scratch!.adminDb, readFileSync(`prisma/migrations/${migration}/migration.sql`, "utf8"))
    sql(scratch!.adminDb, readFileSync("scripts/rls/enable-batch-5.sql", "utf8"))
    sql(scratch!.adminDb, `GRANT USAGE ON SCHEMA public TO "${scratch!.role}"; GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO "${scratch!.role}";`)
    prisma = (await import("@/lib/prisma")).prisma
    ;({ runWithRlsBypass: bypass } = await import("@/lib/rls-context"))
    ;({ runEmploymentChanges: tick } = await import("@/lib/mtm/employment-changes-store"))
    list = await import("@/app/api/v1/mtm/attendance/positions/route")
    one = await import("@/app/api/v1/mtm/attendance/positions/[id]/route")
    fromCards = await import("@/app/api/v1/mtm/attendance/positions/from-cards/route")
    settings = await import("@/app/api/v1/mtm/attendance/positions/settings/route")
    payRoute = await import("@/app/api/v1/mtm/attendance/positions/pay/route")
    table = await import("@/app/api/v1/mtm/attendance/positions/table/route")
    instruction = await import("@/app/api/v1/mtm/attendance/positions/[id]/instruction/route")
    instructionFile = await import("@/app/api/v1/mtm/attendance/positions/[id]/instruction/file/route")
    instructionSend = await import("@/app/api/v1/mtm/attendance/positions/[id]/instruction/send/route")
    changes = await import("@/app/api/v1/mtm/attendance/employees/[agentId]/changes/route")
    preview = await import("@/app/api/v1/mtm/attendance/employees/[agentId]/changes/preview/route")
    change = await import("@/app/api/v1/mtm/attendance/employees/[agentId]/changes/[changeId]/route")
    changeFile = await import("@/app/api/v1/mtm/attendance/employees/[agentId]/changes/[changeId]/file/route")
    documents = await import("@/app/api/v1/mtm/attendance/documents/route")
    await bypass(async () => {
      for (const orgId of ["pos-a", "pos-b"]) {
        await prisma.organization.create({ data: { id: orgId, name: `Nümunə ${orgId} MMC`, slug: orgId, modules: { "route-field": true, personnel: true }, settings: { timezone: "Asia/Baku", language: "az", invoice: { defaultCurrency: "AZN", signerName: "Elçin Quliyev", signerTitle: "Direktor" } } } })
        await prisma.mtmSetting.create({ data: { organizationId: orgId, key: "attendanceEnabled", value: true } })
      }
      for (const [userId, org, role, all] of [["pos-admin", "pos-a", "admin", false], ["pos-hr", "pos-a", "manager", true], ["pos-lead", "pos-a", "manager", false], ["pos-foreign", "pos-b", "admin", false]] as const)
        await prisma.user.create({ data: { id: userId, organizationId: org, email: `${userId}@example.test`, name: userId === "pos-admin" ? "Elçin Quliyev" : userId, role, mtmAttendanceAll: all, passwordHash: "unusable-fixture-hash" } })
      await prisma.mtmDepartment.createMany({ data: [{ id: "pos-sales", organizationId: "pos-a", name: "Satış" }, { id: "pos-stock", organizationId: "pos-a", name: "Anbar" }] })
      const base = { organizationId: "pos-a", attendanceParticipant: true, status: "ACTIVE" as const, role: "EMPLOYEE" as const }
      await prisma.mtmAgent.createMany({ data: [
        { ...base, id: "pos-gunel", name: "Günel Həsənova", position: "Satış meneceri", departmentId: "pos-sales", phone: "+994501234567", email: "gunel@example.test" },
        { ...base, id: "pos-orxan", name: "Orxan Əliyev", position: "satış  meneceri", departmentId: "pos-sales", phone: "+994502223344", email: "orxan@example.test" },
        { ...base, id: "pos-vusal", name: "Vüsal Kərimov", position: "Anbardar", departmentId: "pos-stock", phone: "+994503334455" },
        { ...base, id: "pos-hr-card", name: "Aytən Quliyeva", position: "Kadrlar üzrə mütəxəssis", userId: "pos-hr", phone: "+994504445566" },
        { ...base, id: "pos-new", name: "Rauf Məmmədov", email: "rauf@example.test" },
        { ...base, id: "pos-gone", name: "Köhnə İşçi", position: "Sürücü", status: "INACTIVE" },
        { ...base, id: "pos-foreign-card", organizationId: "pos-b", name: "Başqa Şirkət", position: "Satış meneceri", phone: "+994701112233" },
      ] })
    })
  }, 240_000)
  afterAll(async () => {
    await prisma?.$disconnect()
    if (createdDb) sql(adminUrl!, `DROP DATABASE "${scratch!.name}" WITH (FORCE)`)
    if (createdRole) sql(adminUrl!, `DROP ROLE "${scratch!.role}"`)
  })

  it("gathers the positions from the cards, and the cards follow a new name", async () => {
    hr()
    const empty = await page()
    // Two spellings of one position are one; who does not work any more brings none.
    expect(empty).toMatchObject({ positions: [], withoutPosition: 1, seesPay: true, payAdminOnly: false, currency: "AZN" })
    expect(empty.unlisted.map(row => [row.name, row.departmentId, row.people])).toEqual([["Satış meneceri", "pos-sales", 2], ["Anbardar", "pos-stock", 1], ["Kadrlar üzrə mütəxəssis", null, 1]])
    expect(await json(await fromCards.POST(request("positions/from-cards", "POST"), {}))).toMatchObject({ status: 200, body: { data: { added: 3 } } })
    expect((await json(await fromCards.POST(request("positions/from-cards", "POST"), {}))).body.data).toEqual({ added: 0 })
    const seller = await positionNamed("Satış meneceri")
    expect(seller).toMatchObject({ unit: "Satış", headcount: 2, pay: null, instruction: null })
    expect(seller.people.map(person => person.id)).toEqual(["pos-gunel", "pos-orxan"])
    // One name per unit; the same name in another unit is another position.
    expect(await json(await list.POST(request("positions", "POST", { name: " satış MENECERİ ", headcount: 1, departmentId: "pos-sales", teamId: null }), {}))).toMatchObject({ status: 409, body: { problem: "name:taken" } })
    expect(await json(await list.POST(request("positions", "POST", { name: "Satış rəhbəri", headcount: "abc", departmentId: "pos-sales", teamId: null }), {}))).toMatchObject({ status: 400, body: { problem: "headcount:range" } })
    expect((await json(await list.POST(request("positions", "POST", { name: "Satış rəhbəri", headcount: 2, departmentId: "pos-sales", teamId: null, pay: "1 400" }), {}))).status).toBe(201)
    // Renamed: both cards say the new word, and are still on the position.
    const renamed = await json(await one.PATCH(request(`positions/${seller.id}`, "PATCH", { name: "Satış mütəxəssisi", headcount: 4, departmentId: "pos-sales", teamId: null, pay: "900,50" }), id(seller.id)))
    expect(renamed, JSON.stringify(renamed.body)).toMatchObject({ status: 200, body: { data: { renamed: 2 } } })
    expect((await cardOf("pos-orxan")).position).toBe("Satış mütəxəssisi")
    expect(await positionNamed("Satış mütəxəssisi")).toMatchObject({ headcount: 4, pay: { cents: 90050, currency: "AZN" }, people: [{ id: "pos-gunel" }, { id: "pos-orxan" }] })
    // Held — not removed; empty — removed.
    expect(await json(await one.DELETE(request(`positions/${seller.id}`, "DELETE"), id(seller.id)))).toMatchObject({ status: 409, body: { code: "MTM_ATTENDANCE_POSITION_HELD" } })
    const spare = (await json(await list.POST(request("positions", "POST", { name: "Kuryer", headcount: 1, departmentId: null, teamId: null }), {}))).body.data.id
    expect((await json(await one.DELETE(request(`positions/${spare}`, "DELETE"), id(spare)))).status).toBe(200)
    expect((await page()).positions.map(row => row.name)).not.toContain("Kuryer")
  })

  it("keeps salaries sealed and out of the journal, and hides them from HR when the company says so", async () => {
    admin()
    const kept = await bypass(() => prisma.mtmPosition.findMany({ where: { pay: { not: null } }, select: { pay: true } }))
    expect(kept).toHaveLength(2)
    for (const row of kept) expect(row.pay).toMatch(SEALED)
    expect(saidIn(await bypass(() => prisma.mtmAuditLog.findMany({ where: { metadataKind: "mtm_attendance_positions" } })))).not.toMatch(/90050|140000|900[.,]5|1 ?400/)
    hr()
    expect((await json(await settings.PUT(request("positions/settings", "PUT", { payAdminOnly: true }), {}))).status).toBe(403)
    admin()
    expect(await json(await settings.PUT(request("positions/settings", "PUT", { payAdminOnly: true }), {}))).toMatchObject({ status: 200, body: { data: { payAdminOnly: true } } })
    hr()
    const seller = await positionNamed("Satış mütəxəssisi")
    expect(seller.pay).toBeNull()
    expect((await json(await payRoute.GET(request("positions/pay"), {}))).body.data).toMatchObject({ seesPay: false, people: [] })
    expect(await firstPay([{ agentId: "pos-gunel", pay: "900" }])).toMatchObject({ status: 403, body: { code: "MTM_ATTENDANCE_PAY_FORBIDDEN" } })
    expect(await json(await one.PATCH(request(`positions/${seller.id}`, "PATCH", { name: seller.name, headcount: 4, departmentId: "pos-sales", teamId: null, pay: "5" }), id(seller.id)))).toMatchObject({ status: 403 })
    // Without the salary in the form HR still keep the rest, and the salary stays as it was.
    expect((await json(await one.PATCH(request(`positions/${seller.id}`, "PATCH", { name: seller.name, headcount: 4, departmentId: "pos-sales", teamId: null }), id(seller.id)))).status).toBe(200)
    admin()
    expect((await positionNamed("Satış mütəxəssisi")).pay).toEqual({ cents: 90050, currency: "AZN" })
    expect((await json(await settings.PUT(request("positions/settings", "PUT", { payAdminOnly: false }), {}))).status).toBe(200)
  })

  it("prints the staffing table and gives it as Excel", async () => {
    hr()
    const pdf = await table.GET(request("positions/table"), {}), bytes = Buffer.from(await pdf.arrayBuffer())
    expect(pdf.headers.get("content-type")).toBe("application/pdf")
    expect((await PDFDocument.load(bytes)).getPageCount()).toBe(1)
    const excel = await table.GET(request("positions/table?format=xlsx"), {})
    const { default: ExcelJS } = await import("exceljs"), book = new ExcelJS.Workbook()
    await book.xlsx.load(await excel.arrayBuffer())
    const rows = book.worksheets[0].getSheetValues().slice(1).map(row => (row as unknown[]).slice(1))
    expect(rows[0]).toEqual(["Struktur bölməsi", "Vəzifə", "Ştat", "Tutulub", "Boş", "Aylıq əmək haqqı", "Valyuta", "Aylıq fond"])
    expect(rows).toContainEqual(["Satış", "Satış mütəxəssisi", 4, 2, 2, 900.5, "AZN", 3602])
    expect(rows).toContainEqual(["Satış", "Satış rəhbəri", 2, 0, 2, 1400, "AZN", 2800])
  })

  it("keeps a job description by versions and asks each person to sign the current one once", async () => {
    hr()
    const seller = await positionNamed("Satış mütəxəssisi"), put = async (body: unknown) => json(await instruction.PUT(request(`positions/${seller.id}/instruction`, "PUT", body), id(seller.id)))
    expect(await put({ duties: "  ", rights: "x" })).toMatchObject({ status: 400, body: { problem: "duties:required" } })
    expect(await put({ duties: "- Müştərilərlə danışır\n2) Təklif hazırlayır", rights: "", responsibility: "", requirements: "" })).toMatchObject({ status: 200, body: { data: { version: 1, changed: true } } })
    // The same words again are the same version.
    expect((await put({ duties: "Müştərilərlə danışır\nTəklif hazırlayır" })).body.data).toMatchObject({ version: 1, changed: false })
    expect((await json(await instruction.GET(request(`positions/${seller.id}/instruction`), id(seller.id)))).body.data).toMatchObject({ body: { duties: "Müştərilərlə danışır\nTəklif hazırlayır" }, versions: [{ version: 1, kind: "text", savedBy: "pos-hr" }] })
    const file = await instructionFile.GET(request(`positions/${seller.id}/instruction/file`), id(seller.id))
    expect((await PDFDocument.load(await file.arrayBuffer())).getPageCount()).toBe(1)
    mail.sent = []
    const send = async () => json(await instructionSend.POST(request(`positions/${seller.id}/instruction/send`, "POST"), id(seller.id)))
    const sent = await send()
    expect(sent, JSON.stringify(sent.body)).toMatchObject({ status: 201, body: { data: { total: 2, delivered: 2 } } })
    expect(mail.sent.map(row => row.to).sort()).toEqual(["gunel@example.test", "orxan@example.test"])
    // Everybody has it: nobody is asked again.
    expect(await send()).toMatchObject({ status: 409, body: { code: "MTM_ATTENDANCE_INSTRUCTION_NOBODY" } })
    const copies = await bypass(() => prisma.mtmEmployeeSignDocument.findMany({ where: { source: "instruction" }, include: { signDocument: true }, orderBy: { agentId: "asc" } }))
    expect(copies.map((row: { agentId: string; signDocument: { places: unknown } }) => [row.agentId, (row.signDocument.places as unknown[]).length])).toEqual([["pos-gunel", 1], ["pos-orxan", 1]])
    await signAll(copies[0].signDocumentId)
    expect((await positionNamed("Satış mütəxəssisi")).people).toEqual([{ id: "pos-gunel", name: "Günel Həsənova", instruction: "signed" }, { id: "pos-orxan", name: "Orxan Əliyev", instruction: "waiting" }])
    // A new version is to be read anew, and the one that was signed keeps its words.
    expect((await put({ duties: "Müştərilərlə danışır\nTəklif hazırlayır\nHesabat verir" })).body.data).toMatchObject({ version: 2, changed: true })
    expect((await positionNamed("Satış mütəxəssisi")).people.map(person => person.instruction)).toEqual(["none", "none"])
    await expect(bypass(() => prisma.$executeRaw`UPDATE mtm_position_instructions SET body = '{"duties":"başqa"}'::jsonb WHERE version = 1`)).rejects.toThrow(/not rewritten/)
    const boss = await positionNamed("Satış rəhbəri")
    expect((await json(await instruction.PUT(request(`positions/${boss.id}/instruction`, "PUT", { duties: "Komandanı idarə edir", rights: "Güzəşt təsdiqləyir" }), id(boss.id)))).body.data).toMatchObject({ version: 1 })
  })

  it("writes down what people earn now, all or nobody, and corrects it while nothing stands on it", async () => {
    hr()
    expect(await firstPay([{ agentId: "pos-hr-card", pay: "1000" }])).toMatchObject({ status: 403, body: { code: "MTM_ATTENDANCE_PAY_OWN" } })
    expect(await firstPay([{ agentId: "pos-gunel", pay: "900" }, { agentId: "pos-orxan", pay: "min" }])).toMatchObject({ status: 400, body: { problem: "pay:number", detail: { agentIds: ["pos-orxan"] } } })
    expect(await firstPay([{ agentId: "pos-gunel", pay: "900" }], day(3))).toMatchObject({ status: 400, body: { problem: "effectiveFrom:range" } })
    expect((await terms("pos-gunel")).current.pay).toBeNull()
    expect(await firstPay([{ agentId: "pos-gunel", pay: "900" }, { agentId: "pos-orxan", pay: "850" }, { agentId: "pos-vusal", pay: "700" }])).toMatchObject({ status: 201, body: { data: { written: 3 } } })
    // The same again writes nothing; another sum is a correction that leaves its trace.
    expect((await firstPay([{ agentId: "pos-orxan", pay: "850,00" }])).body.data).toEqual({ written: 0 })
    expect((await firstPay([{ agentId: "pos-orxan", pay: "880" }])).body.data).toEqual({ written: 1 })
    const orxan = await terms("pos-orxan")
    expect(orxan).toMatchObject({ editable: true, current: { position: "Satış mütəxəssisi", unit: "Satış", pay: { cents: 88000, currency: "AZN" }, since: day(-200) }, firstPay: { open: true } })
    expect(orxan.changes.map(row => [row.kind, row.state, row.after.pay?.cents])).toEqual([["start", "active", 88000], ["start", "cancelled", 85000]])
    const roster = (await json(await payRoute.GET(request("positions/pay"), {}))).body.data
    expect(roster.people.find((row: { id: string }) => row.id === "pos-gunel")).toMatchObject({ pay: { cents: 90000 }, suggested: { cents: 90050 }, open: true, own: false })
    expect(roster.people.find((row: { id: string }) => row.id === "pos-hr-card")).toMatchObject({ pay: null, own: true })
    const stored = await bypass(() => prisma.mtmEmploymentChange.findMany({ select: { details: true } }))
    for (const row of stored) expect(row.details).toMatch(SEALED)
  })

  const base = { effectiveFrom: day(0), initiative: "agreed", reason: "", issuedOn: day(0), companySignerId: "pos-admin" }
  it("moves a person to another position only when both have signed: one paper, one code, the card after", async () => {
    hr()
    const boss = await positionNamed("Satış rəhbəri"), start = await terms("pos-gunel")
    expect(start.nextNumber).toBe("1-D")
    expect(start.positions.find(row => row.id === boss.id)).toMatchObject({ headcount: 2, occupied: 0, pay: { cents: 140000 }, instructionVersion: 1, current: false })
    const ask = { ...base, kind: "transfer", positionId: boss.id, pay: "1 400", number: "1-D", how: "send" }
    for (const [body, problem] of [
      [{ ...ask, positionId: "" }, "positionId:required"], [{ ...ask, positionId: (await positionNamed("Satış mütəxəssisi")).id }, "positionId:same"], [{ ...ask, pay: "" }, "pay:required"],
      [{ ...ask, effectiveFrom: day(-201) }, "effectiveFrom:order"], [{ ...ask, initiative: "company" }, "reason:required"], [{ ...ask, companySignerId: null }, "companySignerId:required"], [{ ...ask, number: " " }, "number:required"],
    ] as const) expect(await write("pos-gunel", body), problem).toMatchObject({ body: { code: "MTM_ATTENDANCE_CHANGE_INVALID", problem } })
    expect((await terms("pos-gunel")).changes).toHaveLength(1)
    // The order, the agreement and the job description, nothing written yet.
    const shown = await preview.POST(request("employees/pos-gunel/changes/preview", "POST", ask), of("pos-gunel"))
    expect((await PDFDocument.load(await shown.arrayBuffer())).getPageCount()).toBe(3)
    expect(await bypass(() => prisma.mtmEmploymentChange.count({ where: { kind: "transfer" } }))).toBe(0)
    mail.sent = []
    const sent = await write("pos-gunel", ask)
    expect(sent, JSON.stringify(sent.body)).toMatchObject({ status: 201, body: { data: { firstSigner: "Elçin Quliyev", delivery: { email: "sent" } } } })
    expect(mail.sent.map(row => row.to)).toEqual(["pos-admin@example.test"])
    const { id: changeId, documentId } = sent.body.data
    const document = await bypass(() => prisma.signDocument.findUniqueOrThrow({ where: { id: documentId }, include: { employeeLink: true } }))
    expect(document).toMatchObject({ title: "Vəzifə dəyişikliyi, əmr № 1-D", employeeLink: { source: "change", changeId, agentId: "pos-gunel" } })
    // Both sides sign on each of the three pages.
    expect((document.places as Array<{ signer: number; page: number }>).map(place => [place.page, place.signer])).toEqual([[1, 1], [1, 2], [2, 1], [2, 2], [3, 1], [3, 2]])
    // Its day is today, and it is not signed: the card is as it was, and a second change waits for this one.
    expect(await terms("pos-gunel")).toMatchObject({ current: { position: "Satış mütəxəssisi", pay: { cents: 90000 } }, changes: [{ id: changeId, state: "unsigned", signed: null, document: { status: "waiting", waitingFor: "Elçin Quliyev" } }, { kind: "start" }] })
    expect(await write("pos-gunel", { ...base, kind: "salary", pay: "950", number: "2-D", how: "paper" })).toMatchObject({ status: 409, body: { code: "MTM_ATTENDANCE_CHANGE_OPEN" } })
    expect((await json(await documents.GET(request("documents"), {}))).body.data.documents[0]).toMatchObject({ source: "change", changeId, employee: { id: "pos-gunel" } })
    await signAll(documentId)
    // Signed: the next look at the card finds the new position in force, and the old one in its history.
    const after = await terms("pos-gunel")
    expect(after).toMatchObject({ current: { position: "Satış rəhbəri", unit: "Satış", pay: { cents: 140000 }, since: day(0) }, firstPay: { open: false } })
    expect(after.changes[0]).toMatchObject({ state: "active", signed: "code", number: "1-D", before: { position: "Satış mütəxəssisi", pay: { cents: 90000 } }, after: { position: "Satış rəhbəri", pay: { cents: 140000 } }, instructionVersion: 1 })
    expect(await cardOf("pos-gunel")).toEqual({ position: "Satış rəhbəri", departmentId: "pos-sales", teamId: null })
    // Whoever signed the paper has read the job description that was in it.
    expect((await positionNamed("Satış rəhbəri")).people).toEqual([{ id: "pos-gunel", name: "Günel Həsənova", instruction: "signed" }])
    // The first salary is history now: it is not corrected from under the change.
    expect(await firstPay([{ agentId: "pos-gunel", pay: "910" }])).toMatchObject({ status: 409, body: { code: "MTM_ATTENDANCE_CHANGE_STANDS" } })
    const journal = saidIn(await bypass(() => prisma.mtmAuditLog.findMany({ where: { agentId: "pos-gunel" } })))
    expect(journal).toContain("MTM_ATTENDANCE_CHANGE_APPLIED")
    expect(journal).not.toMatch(/140000|90000|1 ?400/)
  })

  it("keeps a signed raise waiting for its day, and the tick puts it in force", async () => {
    hr()
    expect(await write("pos-orxan", { ...base, kind: "salary", pay: "880", number: "2-D", how: "paper" })).toMatchObject({ status: 400, body: { problem: "pay:same" } })
    expect(await write("pos-orxan", { ...base, kind: "salary", pay: "950", number: "1-D", how: "paper" })).toMatchObject({ status: 409, body: { problem: "number:taken" } })
    const written = await write("pos-orxan", { ...base, kind: "salary", pay: "950", number: "2-D", effectiveFrom: day(20), how: "paper" })
    expect(written, JSON.stringify(written.body)).toMatchObject({ status: 201, body: { data: { documentId: null } } })
    const changeId = written.body.data.id
    expect((await terms("pos-orxan")).changes[0]).toMatchObject({ state: "unsigned", document: null, cancellable: true })
    const printed = await changeFile.GET(request(`employees/pos-orxan/changes/${changeId}/file`), of("pos-orxan", changeId))
    expect((await PDFDocument.load(await printed.arrayBuffer())).getPageCount()).toBe(2)
    expect(await act("pos-orxan", changeId, { action: "paper", signedOn: day(2) })).toMatchObject({ status: 400, body: { problem: "issuedOn:range" } })
    expect(await act("pos-orxan", changeId, { action: "paper", signedOn: day(0) })).toMatchObject({ status: 200, body: { data: { state: "scheduled" } } })
    // Signed by both: HR do not take it back any more, and today's salary is still the old one.
    expect(await act("pos-orxan", changeId, { action: "cancel", reason: "səhv" })).toMatchObject({ status: 403, body: { code: "MTM_ATTENDANCE_CHANGE_ADMIN_ONLY" } })
    expect((await terms("pos-orxan")).current.pay).toEqual({ cents: 88000, currency: "AZN" })
    expect(await bypass(() => tick(new Date()))).toEqual({ organizations: 0, applied: 0 })
    const later = new Date(Date.now() + 20 * 86_400_000 + 3_600_000)
    expect(await bypass(() => tick(later))).toEqual({ organizations: 1, applied: 1 })
    expect(await bypass(() => tick(later))).toEqual({ organizations: 0, applied: 0 })
    expect(await bypass(() => prisma.mtmEmploymentChange.findUniqueOrThrow({ where: { id: changeId }, select: { signedAt: true, appliedAt: true, paperSignedOn: true } }))).toMatchObject({ appliedAt: later, paperSignedOn: new Date(`${day(0)}T00:00:00Z`) })
  })

  it("has a person stand in for somebody for a while, with an addition that ends by itself", async () => {
    hr()
    const ask = { ...base, kind: "acting", actingFor: "agent:pos-gunel", allowance: "200", effectiveFrom: day(-5), effectiveTo: day(5), number: "3-D", how: "paper" }
    expect(await write("pos-vusal", { ...ask, allowance: "" })).toMatchObject({ body: { problem: "allowance:required" } })
    expect(await write("pos-vusal", { ...ask, effectiveTo: day(-6) })).toMatchObject({ body: { problem: "effectiveTo:order" } })
    expect(await write("pos-vusal", { ...ask, actingFor: "agent:pos-foreign-card" })).toMatchObject({ status: 409, body: { problem: "actingFor:gone" } })
    const written = await write("pos-vusal", ask), changeId = written.body.data.id
    expect((await terms("pos-vusal")).current.additions).toEqual([])
    expect((await act("pos-vusal", changeId, { action: "paper", signedOn: day(-5) })).body.data).toEqual({ id: changeId, state: "active" })
    expect(await terms("pos-vusal")).toMatchObject({ current: { position: "Anbardar", pay: { cents: 70000 }, additions: [{ pay: { cents: 20000 }, until: day(5), actingFor: { name: "Günel Həsənova", position: "Satış rəhbəri" } }] } })
    const { payOn } = await import("@/lib/mtm/employment-changes"), rows = (await terms("pos-vusal")).changes
    const facts = rows.map(row => ({ id: row.id, createdAt: row.createdAt, kind: row.kind, effectiveFrom: row.effectiveFrom, effectiveTo: row.effectiveTo, signed: row.signed !== null, cancelled: row.state === "cancelled", details: { after: row.after as never, allowance: row.allowance, actingFor: row.actingFor } }))
    expect(payOn(facts, day(6))).toMatchObject({ pay: { cents: 70000 }, additions: [] })
  })

  it("takes the link back when the paper was signed by hand, and an administrator undoes the last change", async () => {
    hr()
    const stock = await json(await list.POST(request("positions", "POST", { name: "Anbar müdiri", headcount: 1, departmentId: "pos-stock", teamId: null, pay: "1100" }), {}))
    const sent = await write("pos-vusal", { ...base, kind: "transfer", positionId: stock.body.data.id, pay: "1100", number: "4-D", how: "send" })
    expect(sent, JSON.stringify(sent.body)).toMatchObject({ status: 201 })
    const { id: changeId, documentId } = sent.body.data
    expect(await act("pos-vusal", changeId, { action: "send", companySignerId: "pos-admin" })).toMatchObject({ status: 409, body: { code: "MTM_ATTENDANCE_DOCUMENT_ALREADY_SENT" } })
    expect(await act("pos-vusal", changeId, { action: "paper", signedOn: day(0) })).toMatchObject({ status: 200, body: { data: { state: "active" } } })
    expect(await bypass(() => prisma.esignEnvelope.findFirstOrThrow({ where: { signDocumentId: documentId }, select: { status: true } }))).toEqual({ status: "voided" })
    expect(await cardOf("pos-vusal")).toMatchObject({ position: "Anbar müdiri", departmentId: "pos-stock" })
    admin()
    expect(await act("pos-vusal", changeId, { action: "cancel", reason: " " })).toMatchObject({ status: 400, body: { problem: "reason:required" } })
    expect((await act("pos-vusal", changeId, { action: "cancel", reason: "Səhv vəzifə seçilib" })).status).toBe(200)
    expect(await cardOf("pos-vusal")).toMatchObject({ position: "Anbardar", departmentId: "pos-stock" })
    const back = await terms("pos-vusal")
    expect(back.current.pay).toEqual({ cents: 70000, currency: "AZN" })
    expect(back.changes[0]).toMatchObject({ state: "cancelled", cancelReason: "Səhv vəzifə seçilib", cancellable: false })
    // A cancelled order keeps its number.
    expect(await write("pos-vusal", { ...base, kind: "salary", pay: "750", number: "4-D", how: "paper" })).toMatchObject({ status: 409, body: { problem: "number:taken" } })
    expect((await terms("pos-vusal")).nextNumber).toBe("5-D")
    // Two first presses at once on the last free number: one of them gets it.
    const both = await Promise.all(["pos-vusal", "pos-new"].map(agentId => write(agentId, { ...base, kind: "salary", pay: "777", number: "5-D", how: "paper" })))
    expect(both.map(answer => answer.status).sort()).toEqual([201, 409])
  })

  it("refuses in the database what the code never does: a rewritten change, one in force unsigned, a readable salary", async () => {
    const row = await bypass(() => prisma.mtmEmploymentChange.findFirstOrThrow({ where: { orderNumber: "1-D" } }))
    await expect(bypass(() => prisma.$executeRaw`UPDATE mtm_employment_changes SET "effectiveFrom" = "effectiveFrom" - 1 WHERE id = ${row.id}`)).rejects.toThrow(/not rewritten/)
    await expect(bypass(() => prisma.$executeRaw`UPDATE mtm_employment_changes SET details = 'x' WHERE id = ${row.id}`)).rejects.toThrow(/not rewritten/)
    await expect(bypass(() => prisma.$executeRaw`UPDATE mtm_employment_changes SET "signedAt" = now() WHERE id = ${row.id}`)).rejects.toThrow(/once/)
    await expect(bypass(() => prisma.$executeRaw`INSERT INTO mtm_employment_changes (id, "organizationId", "agentId", kind, "effectiveFrom", initiative, "issuedOn", "orderYear", "orderNumber", details, "appliedAt") VALUES ('bad', 'pos-a', 'pos-new', 'salary', now(), 'agreed', now(), 2026, 'x', 'sealed', now())`)).rejects.toThrow(/applied_check/)
    await expect(bypass(() => prisma.$executeRaw`INSERT INTO mtm_employment_changes (id, "organizationId", "agentId", kind, "effectiveFrom", details) VALUES ('bad', 'pos-a', 'pos-new', 'salary', now(), 'sealed')`)).rejects.toThrow(/order_check/)
    await expect(bypass(() => prisma.$executeRaw`UPDATE mtm_positions SET pay = '{"cents":1}' WHERE "organizationId" = 'pos-a'`)).rejects.toThrow(/pay_check/)
  })

  it("lets nobody else in, and goes whole with the company", async () => {
    as("pos-lead", "manager")
    expect((await json(await list.GET(request("positions"), {}))).status).toBe(403)
    expect((await json(await changes.GET(request("employees/pos-gunel/changes"), of("pos-gunel")))).status).toBe(403)
    as("pos-admin", "admin", "pos-a", "api_key")
    expect((await json(await list.GET(request("positions"), {}))).status).toBe(403)
    as("pos-foreign", "admin", "pos-b")
    expect(await page()).toMatchObject({ positions: [], unlisted: [{ name: "Satış meneceri", people: 1 }] })
    expect((await json(await changes.GET(request("employees/pos-gunel/changes"), of("pos-gunel")))).status).toBe(404)
    hr()
    expect(await terms("pos-hr-card")).toMatchObject({ own: true, editable: false })
    expect(await write("pos-hr-card", { ...base, kind: "salary", pay: "3000", number: "9-D", how: "paper" })).toMatchObject({ status: 403, body: { code: "MTM_ATTENDANCE_PAY_OWN" } })
    const { organizationForeignKeys } = await import("./helpers/organization-foreign-keys")
    sql(scratch!.adminDb, organizationForeignKeys())
    sql(scratch!.adminDb, `DELETE FROM organizations WHERE id = 'pos-a'`)
    expect(await bypass(async () => [await prisma.mtmPosition.count(), await prisma.mtmPositionInstruction.count(), await prisma.mtmEmploymentChange.count()])).toEqual([0, 0, 0])
  })
})
