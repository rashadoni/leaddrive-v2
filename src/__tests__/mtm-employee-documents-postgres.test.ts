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
    sql(scratch!.adminDb, "DROP TABLE mtm_employee_sign_documents; DROP TABLE mtm_employee_files;")
    for (const migration of ["20260806120000_mtm_rls_coverage_completion", "20260806160000_mtm_rls_bypass_clause_normalization", "20270225090000_mtm_employee_documents"]) sql(scratch!.adminDb, readFileSync(`prisma/migrations/${migration}/migration.sql`, "utf8"))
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
})
