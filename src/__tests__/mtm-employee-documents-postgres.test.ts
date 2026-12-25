/**
 * Personnel → an employee's documents on a real Postgres (owner 2026-12-20, mock «Панель, карточка сотрудника,
 * SİMA» — «Давай»): the routes the card and the page «Sənədlər» call, connected as an application role without
 * BYPASSRLS, the two tables made by their own migration — only the browser session, the mail and WhatsApp are
 * stood in.
 *
 *  - A file HR keep for a person lies on disk sealed: the bytes there are not the picture. Opening it gives the
 *    picture back and goes to the journal; HR do not add files to their own card; nobody else gets anything.
 *  - A leave order goes for signature signed on its own lines: the director first (an e-mail with the link), the
 *    employee second. The same order is not sent twice while it is out.
 *  - Any PDF goes with a signature page after it, the file itself untouched.
 *  - The page counts what it lists; a document taken back stops, and is not reminded.
 *  - Another organization sees none of it; the tables are under FORCE RLS.
 *
 * Step 2b on the same database:
 *  - A ready template goes filled in from the card and the personal file, numbered once a year: the same
 *    number again is refused, a wrong field is named, the preview writes nothing.
 *  - The company keeps its own PDFs sealed, one name each, and sends from them.
 *  - «Hamıya göndər»: one file, a copy each, all of them or none; the page lists it as one line, reminds the
 *    rest and takes the copies back.
 *
 * People and numbers are invented. Runs with MTM_ATTENDANCE_TEST_DATABASE_URL (an admin connection); CI runs it in
 * `static-checks` and in the deploy with the other Personnel database tests («MTM attendance database gate»).
 */
import { spawnSync } from "node:child_process"
import { createHash } from "node:crypto"
import { createRequire } from "node:module"
import { existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { tmpdir } from "node:os"
import { NextRequest } from "next/server"
import { PDFDocument } from "pdf-lib"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"
import { dossierBody, emptyDossier } from "@/lib/mtm/employee-dossier"

const adminUrl = process.env.MTM_ATTENDANCE_TEST_DATABASE_URL
if (!adminUrl && process.env.MTM_ATTENDANCE_DB_GATE === "required") throw new Error("MTM_ATTENDANCE_TEST_DATABASE_URL is required")
const scratch = vi.hoisted(() => {
  const admin = process.env.MTM_ATTENDANCE_TEST_DATABASE_URL
  if (!admin) return null
  const name = `mtm_documents_${process.pid}_${Date.now()}`, role = `${name}_app`
  const db = new URL(admin); db.pathname = `/${name}`
  const app = new URL(db); app.username = role; app.password = "documents-fixture-only"
  process.env.DATABASE_URL = app.toString()
  process.env.TENANT_PII_MASTER_KEY = "0123456789abcdef".repeat(4) // gitleaks:allow — synthetic test key
  process.env.ESIGN_SECRET = "documents-esign-secret-fixture-only-0123456789" // gitleaks:allow — synthetic
  process.env.NEXT_PUBLIC_BASE_URL = "https://app.example.test"
  return { name, role, adminDb: db.toString() }
})
const caller = vi.hoisted(() => ({ orgId: "docs-a", userId: "docs-admin", role: "admin", principalType: "session" as "session" | "api_key" }))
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
  if (result.status !== 0) throw new Error(`Documents fixture SQL failed: ${String(result.stderr || result.stdout).replace(/postgres(?:ql)?:\/\/[^\s]+/g, "[test database]")}`)
}
const BASE = "http://localhost/api/v1/mtm/attendance"
const as = (userId: string, role: string, orgId = "docs-a", principalType: "session" | "api_key" = "session") => { Object.assign(caller, { userId, role, orgId, principalType }) }
const admin = () => as("docs-admin", "admin"), hr = () => as("docs-hr", "manager"), lead = () => as("docs-lead", "manager")
const json = async (response: Response) => ({ status: response.status, body: await response.json() })
const pgDescribe = adminUrl ? describe : describe.skip
// A one-pixel PNG: what a phone photo of an identity card would be, without anybody's card.
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64")
const sha = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex")

pgDescribe("Personnel → an employee's documents on real PostgreSQL", () => {
  let prisma: typeof import("@/lib/prisma").prisma
  let bypass: typeof import("@/lib/rls-context").runWithRlsBypass
  let files: typeof import("@/app/api/v1/mtm/attendance/employees/[agentId]/files/route")
  let oneFile: typeof import("@/app/api/v1/mtm/attendance/employees/[agentId]/files/[fileId]/route")
  let employeeDocs: typeof import("@/app/api/v1/mtm/attendance/employees/[agentId]/documents/route")
  let allDocs: typeof import("@/app/api/v1/mtm/attendance/documents/route")
  let remind: typeof import("@/app/api/v1/mtm/attendance/documents/[id]/remind/route")
  let recall: typeof import("@/app/api/v1/mtm/attendance/documents/[id]/recall/route")
  let pdfRoute: typeof import("@/app/api/v1/mtm/attendance/documents/[id]/file/route")
  let preview: typeof import("@/app/api/v1/mtm/attendance/employees/[agentId]/documents/preview/route")
  let batchRoute: typeof import("@/app/api/v1/mtm/attendance/documents/batch/route")
  let batchOne: typeof import("@/app/api/v1/mtm/attendance/documents/batch/[batchId]/route")
  let batchRemind: typeof import("@/app/api/v1/mtm/attendance/documents/batch/[batchId]/remind/route")
  let batchRecall: typeof import("@/app/api/v1/mtm/attendance/documents/batch/[batchId]/recall/route")
  let templatesRoute: typeof import("@/app/api/v1/mtm/attendance/document-templates/route")
  let templateOne: typeof import("@/app/api/v1/mtm/attendance/document-templates/[id]/route")
  let dossierRoute: typeof import("@/app/api/v1/mtm/attendance/employees/[agentId]/dossier/route")
  let createdRole = false, createdDb = false
  const card = (agentId: string) => ({ params: Promise.resolve({ agentId }) })
  const upload = async (agentId: string, bytes: Buffer, name: string, title?: string) => {
    const form = new FormData(); form.set("file", new File([new Uint8Array(bytes)], name)); if (title) form.set("title", title)
    return json(await files.POST(new NextRequest(`${BASE}/employees/${agentId}/files`, { method: "POST", body: form }), card(agentId)))
  }
  const listFiles = async (agentId: string) => json(await files.GET(new NextRequest(`${BASE}/employees/${agentId}/files`), card(agentId)))
  const choices = async (agentId: string) => json(await employeeDocs.GET(new NextRequest(`${BASE}/employees/${agentId}/documents`), card(agentId)))
  const sendJson = async (agentId: string, body: unknown) => json(await employeeDocs.POST(new NextRequest(`${BASE}/employees/${agentId}/documents`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }), card(agentId)))
  const sendPdf = async (agentId: string, bytes: Buffer, input: unknown) => {
    const form = new FormData(); form.set("file", new File([new Uint8Array(bytes)], "Daxili qaydalar.pdf")); form.set("input", JSON.stringify(input))
    return json(await employeeDocs.POST(new NextRequest(`${BASE}/employees/${agentId}/documents`, { method: "POST", body: form }), card(agentId)))
  }
  const page = async () => json(await allDocs.GET(new NextRequest(`${BASE}/documents`), {}))
  const doc = (id: string) => ({ params: Promise.resolve({ id }) })
  const journal = (action: string) => bypass(() => prisma.mtmAuditLog.findMany({ where: { action }, orderBy: { createdAt: "asc" } }))

  beforeAll(async () => {
    uploads.root = mkdtempSync(join(tmpdir(), "employee-documents-"))
    sql(adminUrl!, `CREATE ROLE "${scratch!.role}" LOGIN PASSWORD 'documents-fixture-only' NOSUPERUSER NOBYPASSRLS`); createdRole = true
    sql(adminUrl!, `CREATE DATABASE "${scratch!.name}"`); createdDb = true
    const schemaFile = join(mkdtempSync(join(tmpdir(), "documents-schema-")), "schema.prisma")
    writeFileSync(schemaFile, readFileSync("prisma/schema.prisma", "utf8").split("\n").filter(line => !/Unsupported\("vector/.test(line)).join("\n"))
    const cli = createRequire(import.meta.url).resolve("prisma/build/index.js")
    const pushed = spawnSync(process.execPath, [cli, "db", "push", "--schema", schemaFile, "--skip-generate"], { env: { ...process.env, DATABASE_URL: scratch!.adminDb }, encoding: "utf8", timeout: 180_000, maxBuffer: 1024 * 1024 })
    if (pushed.status !== 0) throw new Error(`Documents fixture schema push failed: ${String(pushed.stderr).slice(-600)}`)
    // The two tables as their own migration makes them: the checks, the keys and the tenant policy.
    sql(scratch!.adminDb, "DROP TABLE mtm_certificates; DROP TABLE mtm_employee_property; DROP TABLE mtm_personnel_deadlines; DROP TABLE mtm_employee_sign_documents; DROP TABLE mtm_employee_files; DROP TABLE mtm_employee_doc_templates; DROP TABLE mtm_employment_exits; DROP TABLE mtm_employment_changes; DROP TABLE mtm_position_instructions; DROP TABLE mtm_positions;")
    for (const migration of ["20260806120000_mtm_rls_coverage_completion", "20260806160000_mtm_rls_bypass_clause_normalization", "20270225090000_mtm_employee_documents", "20270226090000_mtm_employee_document_templates", "20270319090000_mtm_positions_and_changes", "20270321090000_mtm_employment_exits", "20270326090000_mtm_personnel_papers_property_deadlines", "20270330090000_mtm_exit_settlement"]) sql(scratch!.adminDb, readFileSync(`prisma/migrations/${migration}/migration.sql`, "utf8"))
    sql(scratch!.adminDb, readFileSync("scripts/rls/enable-batch-5.sql", "utf8"))
    sql(scratch!.adminDb, `GRANT USAGE ON SCHEMA public TO "${scratch!.role}"; GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO "${scratch!.role}";`)
    prisma = (await import("@/lib/prisma")).prisma
    ;({ runWithRlsBypass: bypass } = await import("@/lib/rls-context"))
    files = await import("@/app/api/v1/mtm/attendance/employees/[agentId]/files/route")
    oneFile = await import("@/app/api/v1/mtm/attendance/employees/[agentId]/files/[fileId]/route")
    employeeDocs = await import("@/app/api/v1/mtm/attendance/employees/[agentId]/documents/route")
    allDocs = await import("@/app/api/v1/mtm/attendance/documents/route")
    remind = await import("@/app/api/v1/mtm/attendance/documents/[id]/remind/route")
    recall = await import("@/app/api/v1/mtm/attendance/documents/[id]/recall/route")
    pdfRoute = await import("@/app/api/v1/mtm/attendance/documents/[id]/file/route")
    preview = await import("@/app/api/v1/mtm/attendance/employees/[agentId]/documents/preview/route")
    batchRoute = await import("@/app/api/v1/mtm/attendance/documents/batch/route")
    batchOne = await import("@/app/api/v1/mtm/attendance/documents/batch/[batchId]/route")
    batchRemind = await import("@/app/api/v1/mtm/attendance/documents/batch/[batchId]/remind/route")
    batchRecall = await import("@/app/api/v1/mtm/attendance/documents/batch/[batchId]/recall/route")
    templatesRoute = await import("@/app/api/v1/mtm/attendance/document-templates/route")
    templateOne = await import("@/app/api/v1/mtm/attendance/document-templates/[id]/route")
    dossierRoute = await import("@/app/api/v1/mtm/attendance/employees/[agentId]/dossier/route")
    await bypass(async () => {
      for (const id of ["docs-a", "docs-b"]) {
        await prisma.organization.create({ data: { id, name: `Nümunə ${id} MMC`, slug: id, modules: { "route-field": true, personnel: true }, settings: { timezone: "Asia/Baku", language: "az" } } })
        await prisma.mtmSetting.create({ data: { organizationId: id, key: "attendanceEnabled", value: true } })
      }
      for (const [id, org, role, all] of [["docs-admin", "docs-a", "admin", false], ["docs-hr", "docs-a", "manager", true], ["docs-lead", "docs-a", "manager", false], ["docs-foreign", "docs-b", "admin", false]] as const)
        await prisma.user.create({ data: { id, organizationId: org, email: `${id}@example.test`, name: id === "docs-admin" ? "Elçin Quliyev" : id, role, mtmAttendanceAll: all, passwordHash: "unusable-fixture-hash" } })
      const base = { organizationId: "docs-a", attendanceParticipant: true, status: "ACTIVE" as const }
      await prisma.mtmAgent.create({ data: { ...base, id: "docs-lead-card", name: "Elvin Məmmədov", role: "MANAGER", userId: "docs-lead" } })
      await prisma.mtmAgent.createMany({ data: [
        { ...base, id: "docs-aynur", name: "Aynur Məmmədova", role: "EMPLOYEE", managerId: "docs-lead-card", phone: "+994501234567", email: "aynur@example.test" },
        { ...base, id: "docs-hr-card", name: "Günel Həsənova", role: "EMPLOYEE", userId: "docs-hr", phone: "+994551112233" },
        { ...base, id: "docs-silent", name: "Rauf Əliyev", role: "EMPLOYEE" },
        { ...base, id: "docs-foreign-card", organizationId: "docs-b", name: "Başqa Şirkət", role: "EMPLOYEE", phone: "+994701112233" },
      ] })
      // An approved leave and the order issued for it.
      await prisma.mtmHrmRequest.create({ data: { id: "docs-leave", organizationId: "docs-a", agentId: "docs-aynur", clientRequestId: "docs-leave-1", type: "LEAVE", status: "APPROVED",
        startDate: new Date("2027-01-11T00:00:00Z"), endDate: new Date("2027-01-24T00:00:00Z"), reason: "Əmək məzuniyyəti", submittedAt: new Date("2026-12-15T09:00:00Z"), decidedAt: new Date("2026-12-16T09:00:00Z") } })
      await prisma.$executeRaw`INSERT INTO mtm_leave_orders (id, "organizationId", "agentId", "leaveRequestId", year, number, "issuedOn", "startDate", "endDate", "returnDate", days, "workYearStart", "workYearEnd", snapshot, "createdBy")
        VALUES ('docs-order', 'docs-a', 'docs-aynur', 'docs-leave', 2026, '47-M', '2026-12-20', '2027-01-11', '2027-01-24', '2027-01-25', 14, '2026-03-03', '2027-03-02',
        ${JSON.stringify({ company: "Nümunə docs-a MMC", employee: "Aynur Məmmədova", position: "Marketinq mütəxəssisi", department: "Marketinq", director: "Elçin Quliyev" })}::jsonb, 'docs-admin')`
    })
  }, 240_000)
  afterAll(async () => {
    await prisma?.$disconnect()
    if (createdDb) sql(adminUrl!, `DROP DATABASE "${scratch!.name}" WITH (FORCE)`)
    if (createdRole) sql(adminUrl!, `DROP ROLE "${scratch!.role}"`)
  })

  it("keeps a person's file sealed on disk, opens it for HR into the journal, and lets nobody else in", async () => {
    hr()
    const added = await upload("docs-aynur", PNG, "vesiqe.png", "Şəxsiyyət vəsiqəsinin surəti")
    expect(added, JSON.stringify(added.body)).toMatchObject({ status: 201, body: { data: { title: "Şəxsiyyət vəsiqəsinin surəti", mimeType: "image/png", fileSize: PNG.length } } })
    // At rest: one sealed file, which is not the picture.
    const folder = join(uploads.root, "employee-files", "docs-a")
    const [stored] = readdirSync(folder)
    expect(stored).toMatch(/^[0-9a-f]{32}\.png$/)
    const onDisk = readFileSync(join(folder, stored))
    expect(onDisk.subarray(0, 8).equals(PNG.subarray(0, 8))).toBe(false)
    expect(onDisk.includes(PNG.subarray(16))).toBe(false)
    // Opening gives the picture back, and says so in the journal.
    const opened = await oneFile.GET(new NextRequest(`${BASE}/employees/docs-aynur/files/${added.body.data.id}`), { params: Promise.resolve({ agentId: "docs-aynur", fileId: added.body.data.id }) })
    expect(opened.status).toBe(200)
    expect(opened.headers.get("content-type")).toBe("image/png")
    expect(Buffer.from(await opened.arrayBuffer()).equals(PNG)).toBe(true)
    expect((await journal("MTM_ATTENDANCE_FILE_OPENED")).map((row: { actorUserId: string | null }) => row.actorUserId)).toEqual(["docs-hr"])
    expect(await listFiles("docs-aynur")).toMatchObject({ status: 200, body: { data: { manageable: true, files: [{ title: "Şəxsiyyət vəsiqəsinin surəti", uploadedBy: "docs-hr" }] } } })
    // A text file called .pdf is refused by its bytes; HR do not add to their own card.
    expect(await upload("docs-aynur", Buffer.from("this is not a document at all"), "fake.pdf")).toMatchObject({ status: 400, body: { code: "MTM_ATTENDANCE_FILE_INVALID", problem: "TYPE" } })
    expect(await upload("docs-hr-card", PNG, "own.png")).toMatchObject({ status: 403, body: { code: "MTM_ATTENDANCE_DOCUMENTS_OWN" } })
    // A team manager, an API key and another organization get nothing.
    lead(); expect((await listFiles("docs-aynur")).status).toBe(403)
    as("docs-admin", "admin", "docs-a", "api_key"); expect((await listFiles("docs-aynur")).status).toBe(403)
    as("docs-foreign", "admin", "docs-b"); expect((await listFiles("docs-aynur")).status).toBe(404)
    // Removed: the row and the file both go.
    admin()
    const removed = await json(await oneFile.DELETE(new NextRequest(`${BASE}/employees/docs-aynur/files/${added.body.data.id}`, { method: "DELETE" }), { params: Promise.resolve({ agentId: "docs-aynur", fileId: added.body.data.id }) }))
    expect(removed.status).toBe(200)
    expect(existsSync(join(folder, stored))).toBe(false)
    expect(await bypass(() => prisma.mtmEmployeeFile.count())).toBe(0)
  })

  let orderDocument = "", pdfDocument = ""
  it("sends an issued leave order signed on its own lines: the director first, then the employee — and only once", async () => {
    hr()
    const offered = await choices("docs-aynur")
    expect(offered, JSON.stringify(offered.body)).toMatchObject({ status: 200, body: { data: { documents: [], manageable: true, reachable: { phone: true, email: true },
      leaveOrders: [{ id: "docs-order", number: "47-M", from: "2027-01-11", to: "2027-01-24", days: 14, sent: false }] } } })
    // The sheet on the screen says what the order's PDF says, and the page offers the order before anybody asks.
    expect(offered.body.data.leaveOrders[0].paper).toMatchObject({ title: "ƏMR № 47-M", rows: expect.arrayContaining([["Başlayır – bitir", "11.01.2027 – 24.01.2027"]]) })
    expect(offered.body.data.company).toMatchObject({ company: expect.any(String) })
    expect((await page()).body.data.readyOrders).toEqual([{ id: "docs-order", number: "47-M", from: "2027-01-11", to: "2027-01-24", days: 14, employee: { id: "docs-aynur", name: "Aynur Məmmədova" } }])
    expect(offered.body.data.companySigners.map((one: { id: string }) => one.id)).toEqual(expect.arrayContaining(["docs-admin", "docs-hr"]))
    mail.sent = []
    const sent = await sendJson("docs-aynur", { source: "leave_order", leaveOrderId: "docs-order", companySignerId: "docs-admin", expiresInDays: 7 })
    expect(sent, JSON.stringify(sent.body)).toMatchObject({ status: 201, body: { data: { firstSigner: "Elçin Quliyev", delivery: { email: "sent" } } } })
    orderDocument = sent.body.data.documentId
    expect(mail.sent.map(one => one.to)).toEqual(["docs-admin@example.test"])
    const document = await bypass(() => prisma.signDocument.findUniqueOrThrow({ where: { id: orderDocument }, include: { employeeLink: true, envelopes: { include: { signers: { orderBy: { order: "asc" } } } } } }))
    expect(document).toMatchObject({ organizationId: "docs-a", title: "Məzuniyyət əmri № 47-M", createdBy: "docs-hr", employeeLink: { agentId: "docs-aynur", source: "leave_order", leaveOrderId: "docs-order" } })
    expect(document.places).toEqual([expect.objectContaining({ signer: 1, kind: "signature", page: 1 }), expect.objectContaining({ signer: 2, kind: "signature", page: 1 })])
    const [director, employee] = document.places as Array<{ x: number; y: number }>
    expect(director.x).toBeLessThan(0.5); expect(employee.x).toBeGreaterThan(0.5); expect(director.y).toBeCloseTo(employee.y, 5)
    expect(document.envelopes).toHaveLength(1)
    expect(document.envelopes[0]).toMatchObject({ status: "sent", boundContentHash: document.fileHash })
    expect(document.envelopes[0].signers.map((one: { fullName: string; status: string; email: string | null; phone: string | null; userId: string | null }) => ({ name: one.fullName, status: one.status, email: one.email, phone: one.phone, userId: one.userId }))).toEqual([
      { name: "Elçin Quliyev", status: "sent", email: "docs-admin@example.test", phone: null, userId: "docs-admin" },
      { name: "Aynur Məmmədova", status: "pending", email: "aynur@example.test", phone: "+994501234567", userId: null },
    ])
    // The paper on disk is the order PDF, sealed, and what the hash says.
    const pdf = await pdfRoute.GET(new NextRequest(`${BASE}/documents/${orderDocument}/file`), doc(orderDocument))
    expect(pdf.status).toBe(200)
    const bytes = Buffer.from(await pdf.arrayBuffer())
    expect(sha(bytes)).toBe(document.fileHash)
    expect((await PDFDocument.load(bytes)).getPageCount()).toBe(1)
    // Out once: the same order is not sent again, and the panel says it went.
    expect(await sendJson("docs-aynur", { source: "leave_order", leaveOrderId: "docs-order" })).toMatchObject({ status: 409, body: { code: "MTM_ATTENDANCE_DOCUMENT_ALREADY_SENT" } })
    expect((await choices("docs-aynur")).body.data.leaveOrders[0]).toMatchObject({ sent: true })
    expect((await page()).body.data.readyOrders).toEqual([])
    expect(await journal("MTM_ATTENDANCE_DOCUMENT_SENT")).toHaveLength(1)
  })

  it("sends any PDF with a signature page after it, the file itself untouched", async () => {
    hr()
    const original = await PDFDocument.create(); original.addPage([595.28, 841.89]); original.addPage([595.28, 841.89])
    const bytes = Buffer.from(await original.save())
    const sent = await sendPdf("docs-aynur", bytes, { source: "file", title: "Daxili intizam qaydaları ilə tanışlıq" })
    expect(sent, JSON.stringify(sent.body)).toMatchObject({ status: 201, body: { data: { firstSigner: "Aynur Məmmədova", delivery: { email: "sent" } } } })
    pdfDocument = sent.body.data.documentId
    const document = await bypass(() => prisma.signDocument.findUniqueOrThrow({ where: { id: pdfDocument }, include: { employeeLink: true } }))
    expect(document).toMatchObject({ title: "Daxili intizam qaydaları ilə tanışlıq", employeeLink: { source: "file", leaveOrderId: null } })
    expect(document.pages).toHaveLength(3)
    expect(document.places).toEqual([expect.objectContaining({ signer: 1, kind: "signature", page: 3 })])
    // Refusals before anything is written: not a PDF, a card with nowhere to send the link, HR's own card.
    expect(await sendPdf("docs-aynur", Buffer.from("not a pdf at all, just words"), { source: "file" })).toMatchObject({ status: 400, body: { code: "MTM_ATTENDANCE_DOCUMENT_FILE", problem: "NOT_PDF" } })
    expect(await sendPdf("docs-silent", bytes, { source: "file" })).toMatchObject({ status: 409, body: { code: "MTM_ATTENDANCE_DOCUMENT_NO_CONTACT" } })
    expect(await sendPdf("docs-hr-card", bytes, { source: "file" })).toMatchObject({ status: 403, body: { code: "MTM_ATTENDANCE_DOCUMENTS_OWN" } })
    expect(await bypass(() => prisma.mtmEmployeeSignDocument.count())).toBe(2)
  })

  it("a number corrected on the card is where «Xatırlat» sends the new link", async () => {
    hr()
    const contact = () => bypass(() => prisma.esignSigner.findFirstOrThrow({ where: { envelope: { signDocumentId: pdfDocument } }, select: { phone: true, email: true } }))
    expect(await contact()).toEqual({ phone: "+994501234567", email: "aynur@example.test" })
    await bypass(() => prisma.mtmAgent.update({ where: { id: "docs-aynur" }, data: { phone: "+994507654321", email: "aynur.new@example.test" } }))
    mail.sent = []
    expect(await json(await remind.POST(new NextRequest(`${BASE}/documents/${pdfDocument}/remind`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }), doc(pdfDocument)))).toMatchObject({ status: 200 })
    expect(await contact()).toEqual({ phone: "+994507654321", email: "aynur.new@example.test" })
    expect(mail.sent.map(one => one.to)).toEqual(["aynur.new@example.test"])
    await bypass(() => prisma.mtmAgent.update({ where: { id: "docs-aynur" }, data: { phone: "+994501234567", email: "aynur@example.test" } }))
  })

  it("counts on the page what it lists, takes a document back, and does not remind a document that stopped", async () => {
    hr()
    const listed = await page()
    expect(listed.body.data.documents.map((row: { id: string; status: string }) => [row.id, row.status])).toEqual([[pdfDocument, "waiting"], [orderDocument, "waiting"]])
    expect(listed.body.data.counts).toEqual({ waiting: 2, signedThisMonth: 0, declined: 0, silent: 0 })
    // The employee signs the PDF (as «İmzalar» would write it).
    await bypass(async () => {
      const envelope = await prisma.esignEnvelope.findFirstOrThrow({ where: { signDocumentId: pdfDocument } })
      await prisma.esignSigner.updateMany({ where: { envelopeId: envelope.id }, data: { status: "signed", signedAt: new Date() } })
      await prisma.esignEnvelope.update({ where: { id: envelope.id }, data: { status: "completed", completedAt: new Date() } })
    })
    expect((await page()).body.data.counts).toEqual({ waiting: 1, signedThisMonth: 1, declined: 0, silent: 0 })
    // Take the order back: its links stop, it is not reminded.
    expect(await json(await recall.POST(new NextRequest(`${BASE}/documents/${orderDocument}/recall`, { method: "POST" }), doc(orderDocument)))).toMatchObject({ status: 200 })
    const after = await page()
    expect(after.body.data.documents.find((row: { id: string }) => row.id === orderDocument)).toMatchObject({ status: "recalled" })
    expect(await json(await remind.POST(new NextRequest(`${BASE}/documents/${orderDocument}/remind`, { method: "POST", body: "{}" }), doc(orderDocument)))).toMatchObject({ status: 409, body: { code: "MTM_ATTENDANCE_DOCUMENT_NOT_OUT" } })
    // A recalled order may go again.
    expect((await choices("docs-aynur")).body.data.leaveOrders[0]).toMatchObject({ sent: false })
    // Another organization sees none of it.
    as("docs-foreign", "admin", "docs-b")
    expect(await page()).toMatchObject({ status: 200, body: { data: { documents: [], counts: { waiting: 0, signedThisMonth: 0 } } } })
    expect((await json(await pdfRoute.GET(new NextRequest(`${BASE}/documents/${pdfDocument}/file`), doc(pdfDocument)))).status).toBe(404)
  })

  it("keeps both tables under FORCE RLS with their checks", async () => {
    const tables = await bypass(() => prisma.$queryRaw<Array<{ relname: string; relrowsecurity: boolean; relforcerowsecurity: boolean }>>`
      SELECT relname, relrowsecurity, relforcerowsecurity FROM pg_class WHERE relname IN ('mtm_employee_files', 'mtm_employee_sign_documents') ORDER BY relname`)
    expect(tables).toEqual([{ relname: "mtm_employee_files", relrowsecurity: true, relforcerowsecurity: true }, { relname: "mtm_employee_sign_documents", relrowsecurity: true, relforcerowsecurity: true }])
    await expect(bypass(() => prisma.$executeRaw`INSERT INTO mtm_employee_files (id, "organizationId", "agentId", title, "fileName", "fileKey", "mimeType", "fileSize") VALUES ('x', 'docs-a', 'docs-aynur', 'x', 'x.exe', 'nothex.exe', 'application/x-msdownload', 1)`)).rejects.toThrow()
  })

  // ── Step 2b ──────────────────────────────────────────────────────────────────────────────────────────────

  const todayInBaku = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Baku", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date())
  const links = () => bypass(() => prisma.mtmEmployeeSignDocument.count())
  const pdfOf = async (pages = 1) => { const made = await PDFDocument.create(); for (let i = 0; i < pages; i++) made.addPage([595.28, 841.89]); return Buffer.from(await made.save()) }

  it("sends a ready template filled in from the card and the personal file, numbered once a year", async () => {
    admin()
    // The personal file holds the contract the hire order names.
    const contract = { ...emptyDossier(), contract: { ...emptyDossier().contract, number: "ƏM-2027/001", signedOn: "2026-12-28", probationMonths: 3 } }
    const saved = await json(await dossierRoute.PUT(new NextRequest(`${BASE}/employees/docs-aynur/dossier`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(dossierBody(contract, {}, 0)) }), card("docs-aynur")))
    expect(saved.status, JSON.stringify(saved.body)).toBe(200)
    hr()
    const today = todayInBaku(), year = Number(today.slice(0, 4))
    const offered = (await choices("docs-aynur")).body.data
    expect(offered.templates.hire).toEqual({ number: "1-K", issuedOn: today, startDate: today, position: "", department: "", probationMonths: 3, contractNumber: "ƏM-2027/001", contractDate: "2026-12-28" })
    expect(offered.templates.trip).toMatchObject({ number: "1-E", issuedOn: today })
    expect(offered.savedTemplates).toEqual([])
    const fields = { ...offered.templates.hire, position: "Mühasib", department: "Mühasibatlıq" }
    // The preview is the paper as it would go, and writes nothing.
    const before = await links()
    const looked = await preview.POST(new NextRequest(`${BASE}/employees/docs-aynur/documents/preview`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ source: "template", templateKey: "hire", fields }) }), card("docs-aynur"))
    expect(looked.status).toBe(200)
    expect(looked.headers.get("content-type")).toBe("application/pdf")
    expect(Buffer.from(await looked.arrayBuffer()).subarray(0, 5).toString()).toBe("%PDF-")
    expect(await links()).toBe(before)
    // Sent with the director first: on the order's own lines, numbered, what was filled in frozen.
    mail.sent = []
    const sent = await sendJson("docs-aynur", { source: "template", templateKey: "hire", fields, companySignerId: "docs-admin" })
    expect(sent, JSON.stringify(sent.body)).toMatchObject({ status: 201, body: { data: { firstSigner: "Elçin Quliyev" } } })
    const document = await bypass(() => prisma.signDocument.findUniqueOrThrow({ where: { id: sent.body.data.documentId }, include: { employeeLink: true } }))
    expect(document).toMatchObject({ title: "İşə qəbul əmri № 1-K", employeeLink: { source: "template", templateKey: "hire", orderNumber: "1-K", orderYear: year, fields } })
    expect((document.places as Array<{ signer: number; x: number; page: number }>).map(place => [place.signer, place.page, place.x < 0.5])).toEqual([[1, 1, true], [2, 1, false]])
    expect(mail.sent.map(one => one.to)).toEqual(["docs-admin@example.test"])
    // The next number is offered; the same number again is refused at the number, nothing written.
    expect((await choices("docs-aynur")).body.data.templates.hire.number).toBe("2-K")
    const count = await links()
    expect(await sendJson("docs-aynur", { source: "template", templateKey: "hire", fields })).toMatchObject({ status: 409, body: { code: "MTM_ATTENDANCE_DOCUMENT_NUMBER_TAKEN", problem: "number:taken" } })
    // A wrong field is named; an acquaintance sheet takes no company signer. The trip's days stand next to today:
    // a day further than a year from now is refused before the order of the two is looked at (`from:range`), and
    // with January 2027 written here this case would have gone red on 16 January 2028.
    const fromToday = (days: number) => new Date(Date.parse(`${today}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10)
    expect(await sendJson("docs-aynur", { source: "template", templateKey: "trip", fields: { ...offered.templates.trip, destination: "Gəncə", from: fromToday(10), to: fromToday(8), purpose: "Yoxlama" } }))
      .toMatchObject({ status: 400, body: { code: "MTM_ATTENDANCE_DOCUMENT_INVALID", problem: "to:order" } })
    expect(await sendJson("docs-aynur", { source: "template", templateKey: "acquaintance", fields: { issuedOn: today, document: "Qaydalar" }, companySignerId: "docs-admin" })).toMatchObject({ status: 400 })
    // A place the CRM has no norm for is asked, never taken for a town of the country.
    const trip = { ...offered.templates.trip, destination: "Tiflis", from: fromToday(8), to: fromToday(10), purpose: "Yoxlama" }
    expect(await sendJson("docs-aynur", { source: "template", templateKey: "trip", fields: trip })).toMatchObject({ status: 400, body: { code: "MTM_ATTENDANCE_DOCUMENT_INVALID", problem: "allowance:required" } })
    expect(await links()).toBe(count)
    // What the trip is paid by the day is kept with the order as it was chosen.
    const allowance = { ...trip.allowance, hotelDays: 2 }, paid = await sendJson("docs-aynur", { source: "template", templateKey: "trip", fields: { ...trip, destination: "Gəncə", allowance } })
    expect(paid.status, JSON.stringify(paid.body)).toBe(201)
    expect(await bypass(() => prisma.mtmEmployeeSignDocument.findUniqueOrThrow({ where: { signDocumentId: paid.body.data.documentId } }))).toMatchObject({ templateKey: "trip", orderNumber: "1-E", fields: { destination: "Gəncə", allowance } })
    // An acquaintance sheet: the employee alone, no number.
    const sheet = await sendJson("docs-aynur", { source: "template", templateKey: "acquaintance", fields: { issuedOn: today, document: "Daxili intizam qaydaları" } })
    expect(sheet, JSON.stringify(sheet.body)).toMatchObject({ status: 201, body: { data: { firstSigner: "Aynur Məmmədova" } } })
    expect(await bypass(() => prisma.mtmEmployeeSignDocument.findUniqueOrThrow({ where: { signDocumentId: sheet.body.data.documentId } }))).toMatchObject({ templateKey: "acquaintance", orderNumber: null, orderYear: null })
    // The database keeps one number per template in a year, whoever writes.
    await expect(bypass(() => prisma.$executeRaw`UPDATE mtm_employee_sign_documents SET "orderNumber" = '1-K', "orderYear" = ${year} WHERE "signDocumentId" = ${sheet.body.data.documentId}`)).rejects.toThrow()
  })

  it("keeps the company's own templates sealed, one name each, and sends from them", async () => {
    hr()
    const original = await pdfOf(2)
    const add = async (bytes: Buffer, title: string) => {
      const form = new FormData(); form.set("file", new File([new Uint8Array(bytes)], "qaydalar.pdf")); form.set("title", title)
      return json(await templatesRoute.POST(new NextRequest(`${BASE}/document-templates`, { method: "POST", body: form }), {}))
    }
    const added = await add(original, "Daxili intizam qaydaları")
    expect(added, JSON.stringify(added.body)).toMatchObject({ status: 201, body: { data: { title: "Daxili intizam qaydaları", pages: 2, createdBy: "docs-hr" } } })
    const [stored] = readdirSync(join(uploads.root, "employee-templates", "docs-a"))
    expect(readFileSync(join(uploads.root, "employee-templates", "docs-a", stored)).subarray(0, 5).toString()).not.toBe("%PDF-")
    expect(await add(original, "  daxili İNTİZAM qaydaları ")).toMatchObject({ status: 409, body: { code: "MTM_ATTENDANCE_TEMPLATE_NAME_TAKEN" } })
    expect(await add(Buffer.from("words, not a document"), "Başqa")).toMatchObject({ status: 400, body: { code: "MTM_ATTENDANCE_DOCUMENT_FILE", problem: "NOT_PDF" } })
    const opened = await templateOne.GET(new NextRequest(`${BASE}/document-templates/${added.body.data.id}`), { params: Promise.resolve({ id: added.body.data.id }) })
    expect(Buffer.from(await opened.arrayBuffer()).equals(original)).toBe(true)
    // Sent from it: its title, its pages and the signature page after them.
    const sent = await sendJson("docs-aynur", { source: "file", savedTemplateId: added.body.data.id })
    expect(sent, JSON.stringify(sent.body)).toMatchObject({ status: 201 })
    expect(await bypass(() => prisma.signDocument.findUniqueOrThrow({ where: { id: sent.body.data.documentId } }))).toMatchObject({ title: "Daxili intizam qaydaları", pages: expect.arrayContaining([expect.anything()]) })
    // A file sent may be kept as one; a name taken does not undo the sending.
    const keep = async (title: string) => sendPdf("docs-aynur", await pdfOf(), { source: "file", title, saveAsTemplate: true })
    expect(await keep("Təhlükəsizlik təlimatı")).toMatchObject({ status: 201, body: { data: { templateSaved: "saved" } } })
    expect(await keep("Təhlükəsizlik təlimatı")).toMatchObject({ status: 201, body: { data: { templateSaved: "NAME_TAKEN" } } })
    expect((await json(await templatesRoute.GET(new NextRequest(`${BASE}/document-templates`), {}))).body.data.templates.map((one: { title: string }) => one.title)).toEqual(["Təhlükəsizlik təlimatı", "Daxili intizam qaydaları"])
    // Another organization sees none of them.
    as("docs-foreign", "admin", "docs-b")
    expect((await json(await templatesRoute.GET(new NextRequest(`${BASE}/document-templates`), {}))).body.data.templates).toEqual([])
    expect((await json(await templateOne.GET(new NextRequest(`${BASE}/document-templates/${added.body.data.id}`), { params: Promise.resolve({ id: added.body.data.id }) }))).status).toBe(404)
    // Removed: the row and the file go, and it cannot be sent from.
    hr()
    expect((await json(await templateOne.DELETE(new NextRequest(`${BASE}/document-templates/${added.body.data.id}`, { method: "DELETE" }), { params: Promise.resolve({ id: added.body.data.id }) }))).status).toBe(200)
    expect(readdirSync(join(uploads.root, "employee-templates", "docs-a"))).not.toContain(stored)
    expect(await sendJson("docs-aynur", { source: "file", savedTemplateId: added.body.data.id })).toMatchObject({ status: 404, body: { code: "MTM_ATTENDANCE_TEMPLATE_NOT_FOUND" } })
  })

  it("sends one file to everybody chosen, a copy each, all or none — one line on the page, reminded and taken back", async () => {
    await bypass(() => prisma.mtmAgent.createMany({ data: [
      { organizationId: "docs-a", attendanceParticipant: true, status: "ACTIVE", id: "docs-elcin", name: "Elçin Babayev", role: "EMPLOYEE", email: "elcin@example.test" },
      { organizationId: "docs-a", attendanceParticipant: true, status: "ACTIVE", id: "docs-nigar", name: "Nigar Əliyeva", role: "EMPLOYEE", email: "nigar@example.test", phone: "+994502223344" },
    ] }))
    hr()
    const offered = (await json(await batchRoute.GET(new NextRequest(`${BASE}/documents/batch`), {}))).body.data
    const person = (id: string) => offered.people.find((one: { id: string }) => one.id === id)
    expect([person("docs-aynur"), person("docs-silent"), person("docs-hr-card")]).toEqual([
      expect.objectContaining({ reachable: true, own: false }), expect.objectContaining({ reachable: false, own: false }), expect.objectContaining({ own: true }),
    ])
    const send = async (agentIds: string[], bytes: Buffer) => {
      const form = new FormData(); form.set("file", new File([new Uint8Array(bytes)], "Daxili qaydalar.pdf")); form.set("input", JSON.stringify({ agentIds, title: "Daxili qaydaların yeni redaksiyası" }))
      return json(await batchRoute.POST(new NextRequest(`${BASE}/documents/batch`, { method: "POST", body: form }), {}))
    }
    const file = await pdfOf(2), before = await links(), documentsBefore = await bypass(() => prisma.signDocument.count())
    // All or none: somebody nobody can reach, HR's own card, a card of another company — nothing is written.
    expect(await send(["docs-aynur", "docs-silent"], file)).toMatchObject({ status: 409, body: { code: "MTM_ATTENDANCE_DOCUMENT_NO_CONTACT", problem: "PEOPLE", detail: { agentIds: ["docs-silent"] } } })
    expect(await send(["docs-aynur", "docs-hr-card"], file)).toMatchObject({ status: 403, body: { code: "MTM_ATTENDANCE_DOCUMENTS_OWN" } })
    expect(await send(["docs-aynur", "docs-foreign-card"], file)).toMatchObject({ status: 404 })
    expect([await links(), await bypass(() => prisma.signDocument.count())]).toEqual([before, documentsBefore])
    // Sent: a copy each, one file, named by the first copy.
    const sent = await send(["docs-aynur", "docs-elcin", "docs-nigar"], file)
    expect(sent, JSON.stringify(sent.body)).toMatchObject({ status: 201, body: { data: { total: 3 } } })
    const batchId = sent.body.data.batchId
    const copies = await bypass(() => prisma.signDocument.findMany({ where: { batchId }, orderBy: { createdAt: "asc" }, include: { employeeLink: true, envelopes: { include: { signers: true } } } }))
    expect(copies.map(copy => copy.employeeLink?.agentId)).toEqual(["docs-aynur", "docs-elcin", "docs-nigar"])
    expect(copies[0].id).toBe(batchId)
    expect(new Set(copies.map(copy => copy.fileKey)).size).toBe(1)
    expect(copies.every(copy => copy.envelopes.length === 1 && copy.envelopes[0].signers.length === 1 && copy.pages && (copy.pages as unknown[]).length === 3)).toBe(true)
    expect(copies.map(copy => copy.envelopes[0].signers[0].fullName)).toEqual(["Aynur Məmmədova", "Elçin Babayev", "Nigar Əliyeva"])
    // The page: one line for the sending, the copies counted one by one; the card shows its own copy.
    const listed = (await page()).body.data
    expect(listed.batches).toEqual([expect.objectContaining({ id: batchId, title: "Daxili qaydaların yeni redaksiyası", total: 3, signed: 0, waiting: 3, status: "waiting" })])
    expect(listed.documents.some((row: { batchId: string | null }) => row.batchId)).toBe(false)
    expect((await choices("docs-elcin")).body.data.documents).toEqual([expect.objectContaining({ batchId, status: "waiting" })])
    // One signs; the rest are reminded, and not again at once.
    await bypass(async () => {
      const envelope = copies[1].envelopes[0]
      await prisma.esignSigner.updateMany({ where: { envelopeId: envelope.id }, data: { status: "signed", signedAt: new Date() } })
      await prisma.esignEnvelope.update({ where: { id: envelope.id }, data: { status: "completed", completedAt: new Date() } })
    })
    const one = (await json(await batchOne.GET(new NextRequest(`${BASE}/documents/batch/${batchId}`), { params: Promise.resolve({ batchId }) }))).body.data
    expect(one.batch).toMatchObject({ total: 3, signed: 1, waiting: 2 })
    const reminded = await json(await batchRemind.POST(new NextRequest(`${BASE}/documents/batch/${batchId}/remind`, { method: "POST" }), { params: Promise.resolve({ batchId }) }))
    expect(reminded, JSON.stringify(reminded.body)).toMatchObject({ status: 200, body: { data: { reminded: 2, recently: 0 } } })
    expect(await json(await batchRemind.POST(new NextRequest(`${BASE}/documents/batch/${batchId}/remind`, { method: "POST" }), { params: Promise.resolve({ batchId }) }))).toMatchObject({ status: 429, body: { code: "REMINDED_RECENTLY" } })
    // Taken back: the two still out stop, the signed one stays signed.
    expect(await json(await batchRecall.POST(new NextRequest(`${BASE}/documents/batch/${batchId}/recall`, { method: "POST" }), { params: Promise.resolve({ batchId }) }))).toMatchObject({ status: 200, body: { data: { recalled: 2 } } })
    expect((await page()).body.data.batches[0]).toMatchObject({ signed: 1, waiting: 0, ended: 2, status: "recalled" })
    expect(await json(await batchRecall.POST(new NextRequest(`${BASE}/documents/batch/${batchId}/recall`, { method: "POST" }), { params: Promise.resolve({ batchId }) }))).toMatchObject({ status: 409 })
    // Another organization finds no such sending.
    as("docs-foreign", "admin", "docs-b")
    expect((await json(await batchOne.GET(new NextRequest(`${BASE}/documents/batch/${batchId}`), { params: Promise.resolve({ batchId }) }))).status).toBe(404)
    expect((await page()).body.data.batches).toEqual([])
  })

  it("keeps the templates' table under FORCE RLS with its checks", async () => {
    const [table] = await bypass(() => prisma.$queryRaw<Array<{ relrowsecurity: boolean; relforcerowsecurity: boolean }>>`SELECT relrowsecurity, relforcerowsecurity FROM pg_class WHERE relname = 'mtm_employee_doc_templates'`)
    expect(table).toEqual({ relrowsecurity: true, relforcerowsecurity: true })
    await expect(bypass(() => prisma.$executeRaw`INSERT INTO mtm_employee_doc_templates (id, "organizationId", title, "fileName", "fileKey", "fileSize", pages) VALUES ('x', 'docs-a', 'x', 'x.pdf', 'not-a-key.pdf', 1, 1)`)).rejects.toThrow()
    // A number goes only with an order of a template.
    const [any] = await bypass(() => prisma.$queryRaw<Array<{ signDocumentId: string }>>`SELECT "signDocumentId" FROM mtm_employee_sign_documents WHERE source = 'file' LIMIT 1`)
    await expect(bypass(() => prisma.$executeRaw`UPDATE mtm_employee_sign_documents SET "orderNumber" = '5-K', "orderYear" = 2026 WHERE "signDocumentId" = ${any.signDocumentId}`)).rejects.toThrow()
  })
})
