/**
 * Personnel → papers, property and deadlines on a real Postgres (owner 2026-12-24, step 4 of
 * docs/module-plans/hr-pay-and-orders.md): the routes the pages call, connected as an application role without BYPASSRLS, the
 * tables made by their own migrations — only the browser session, the mail, WhatsApp and pushes are stood in.
 *
 *  - A labour contract is written from the card, lies sealed, is signed by both, and then fills the personal file and the
 *    person's first salary — once.
 *  - A paper that names a salary is neither written nor opened by HR who may not see salaries.
 *  - A person asks for a certificate, HR hear of it in the bell; it says what the card says, is numbered once a year and is
 *    not rewritten; a file needs the company's signature; nobody opens somebody else's.
 *  - A thing given is with one person at a time; in the handover list of a leaving it stands by itself, and either side ticks both.
 *  - HR hear of a day that is near once a month before and once a week before, and never again after «Baxıldı».
 *  - Another organization sees nothing; deleting a company takes it all.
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
import { organizationForeignKeys } from "./helpers/organization-foreign-keys"
import type { ContractFields } from "@/lib/mtm/employee-templates"
import type { CertificatesPage, OwnCertificate } from "@/lib/mtm/certificates-store"
import type { CertificateText } from "@/lib/mtm/certificates"
import type { DocumentChoices } from "@/components/mtm/attendance-document-send"
import type { EmployeeDocumentRow } from "@/lib/mtm/employee-documents"
import type { PropertyBook, PropertyPage } from "@/lib/mtm/employee-property-store"
import type { PersonnelDeadlineRow } from "@/lib/mtm/personnel-deadlines-store"
import type { ExitPage } from "@/lib/mtm/employment-exits-store"

const adminUrl = process.env.MTM_ATTENDANCE_TEST_DATABASE_URL
if (!adminUrl && process.env.MTM_ATTENDANCE_DB_GATE === "required") throw new Error("MTM_ATTENDANCE_TEST_DATABASE_URL is required")
const scratch = vi.hoisted(() => {
  const admin = process.env.MTM_ATTENDANCE_TEST_DATABASE_URL
  if (!admin) return null
  const name = `mtm_papers_${process.pid}_${Date.now()}`, role = `${name}_app`
  const db = new URL(admin); db.pathname = `/${name}`
  const app = new URL(db); app.username = role; app.password = "papers-fixture-only"
  process.env.DATABASE_URL = app.toString()
  process.env.TENANT_PII_MASTER_KEY = "0123456789abcdef".repeat(4) // gitleaks:allow — synthetic test key
  process.env.ESIGN_SECRET = "papers-esign-secret-fixture-only-012345678" // gitleaks:allow — synthetic
  process.env.NEXT_PUBLIC_BASE_URL = "https://app.example.test"
  return { name, role, adminDb: db.toString() }
})
const caller = vi.hoisted(() => ({ orgId: "pap-a", userId: "pap-admin", role: "admin", principalType: "session" as "session" | "api_key" }))
vi.mock("@/lib/api-auth", () => ({ getOrgId: vi.fn(async () => caller.orgId), getSession: vi.fn(async () => ({ ...caller, email: "fixture@example.test", name: "Fixture" })), requireSessionAuth: vi.fn(),
  // Personnel bought alone: the bell must bring HR their notices without the old field bundle.
  getOrgModuleContext: async () => ({ plan: "enterprise", addons: [], modules: { personnel: true } }),
  requireAuth: async () => ({ ...caller, email: "fixture@example.test", name: "Fixture" }), isAuthError: (value: unknown) => value instanceof Response }))
vi.mock("@/lib/tenant-capability-access", async original => ({ ...await original<typeof import("@/lib/tenant-capability-access")>(),
  requireTenantCapabilityAccessResponse: async () => null, getTenantCapabilityAccess: async () => ({ allowed: true }) }))
const uploads = vi.hoisted(() => ({ root: "" }))
vi.mock("@/lib/runtime-paths", async original => {
  const actual = await original<typeof import("@/lib/runtime-paths")>()
  const nodePath = await import("node:path")
  return { ...actual, runtimePrivateUploadDirectory: (subdir: string) => nodePath.join(uploads.root, subdir) }
})
vi.mock("@/lib/mtm/whatsapp-login-code", async original => ({ ...await original<typeof import("@/lib/mtm/whatsapp-login-code")>(), loginCodeSender: vi.fn(async () => null) }))
vi.mock("@/lib/email", () => ({ sendEmail: vi.fn(async () => ({ success: true })) }))
vi.mock("@/lib/push-send", async original => ({ ...await original<typeof import("@/lib/push-send")>(), sendPushToUser: vi.fn(async () => ({ sent: 0, removed: 0 })) }))
// A certificate is drawn for real; what it was drawn from is kept to read.
const sheets = vi.hoisted(() => ({ seen: [] as Array<{ text: unknown; signed: boolean }> }))
vi.mock("@/lib/mtm/certificate-pdf", async original => { const actual = await original<typeof import("@/lib/mtm/certificate-pdf")>(); return { ...actual, drawCertificate: (text: CertificateText, marks: Parameters<typeof actual.drawCertificate>[1]) => { sheets.seen.push({ text, signed: Boolean(marks?.signature) }); return actual.drawCertificate(text, marks) } } })
const lastSheet = () => { const seen = sheets.seen.at(-1)!; return { signed: seen.signed, words: JSON.stringify(seen.text) } }

function sql(url: string, statement: string) {
  const file = createRequire(import.meta.url).resolve("prisma/build/index.js")
  const result = spawnSync(process.execPath, [file, "db", "execute", "--url", url, "--stdin"], { input: statement, encoding: "utf8", timeout: 180_000, maxBuffer: 1024 * 1024 })
  if (result.status !== 0) throw new Error(`Papers fixture SQL failed: ${String(result.stderr || result.stdout).replace(/postgres(?:ql)?:\/\/[^\s]+/g, "[test database]")}`)
}
const BASE = "http://localhost/api/v1/mtm/attendance"
const as = (userId: string, role: string, orgId = "pap-a") => { Object.assign(caller, { userId, role, orgId }) }
const admin = () => as("pap-admin", "admin"), hr = () => as("pap-hr", "manager")
const json = async (response: Response) => ({ status: response.status, body: await response.json() })
const pgDescribe = adminUrl ? describe : describe.skip
/** Noon in Baku of the day the run began: midnight may pass meanwhile, the routes still read this day. */
const NOON = Date.parse(`${new Date(Date.now() + 4 * 3_600_000).toISOString().slice(0, 10)}T08:00:00Z`)
const day = (offset: number) => new Date(NOON + offset * 86_400_000).toISOString().slice(0, 10)
const at = (offset: number, hours = 0) => new Date(NOON + offset * 86_400_000 + hours * 3_600_000)
const dotted = (value: string) => `${value.slice(8)}.${value.slice(5, 7)}.${value.slice(0, 4)}`
const PIXEL = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="

pgDescribe("Personnel → papers, property and deadlines on real PostgreSQL", () => {
  let prisma: typeof import("@/lib/prisma").prisma
  let bypass: typeof import("@/lib/rls-context").runWithRlsBypass
  let tenant: typeof import("@/lib/rls-context").runWithTenant
  let certificates: typeof import("@/lib/mtm/certificates-store")
  let contracts: typeof import("@/lib/mtm/labour-contract-store")
  let deadlines: typeof import("@/lib/mtm/personnel-deadlines-store")
  let routes: Record<string, { GET?: any; POST?: any; DELETE?: any }>
  let createdRole = false, createdDb = false
  const params = (value: Record<string, string>) => ({ params: Promise.resolve(value) })
  const request = (path: string, method = "GET", body?: unknown) => new NextRequest(`${BASE}/${path}`, { method, ...(body === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }) })
  const get = async <T,>(route: string, path: string, of: Record<string, string> = {}) => (await json(await routes[route].GET(request(path), params(of)))).body.data as T
  const post = async (route: string, path: string, body: unknown, of: Record<string, string> = {}) => json(await routes[route].POST(request(path, "POST", body), params(of)))
  const choices = (agentId: string) => get<DocumentChoices>("documents", `employees/${agentId}/documents`, { agentId })
  const send = (agentId: string, body: unknown) => post("documents", `employees/${agentId}/documents`, body, { agentId })
  const property = (agentId: string) => get<PropertyPage>("property", `employees/${agentId}/property`, { agentId })
  const give = (agentId: string, items: unknown[]) => post("property", `employees/${agentId}/property`, { items }, { agentId })
  const change = (agentId: string, propertyId: string, body: unknown) => post("thing", `employees/${agentId}/property/${propertyId}`, body, { agentId, propertyId })
  const exitPage = (agentId: string) => get<ExitPage>("exit", `employees/${agentId}/exit`, { agentId })
  const near = async (agentId?: string) => (await get<{ deadlines: PersonnelDeadlineRow[] }>("deadlines", `deadlines${agentId ? `?agentId=${agentId}` : ""}`)).deadlines
  const self = (agentId: string) => ({ organizationId: "pap-a", agentId, role: "EMPLOYEE" })
  const mine = (agentId: string): Promise<OwnCertificate[]> => tenant("pap-a", async () => (await certificates.readOwnCertificates(self(agentId))).certificates)
  const bell = async () => ((await json(await routes.bell.GET(new NextRequest("http://localhost/api/v1/notifications"), params({})))).body.data?.notifications ?? []) as Array<{ entityType: string; title: string; message: string; url: string | null }>
  const signAll = (documentId: string) => bypass(async () => {
    const envelope = await prisma.esignEnvelope.findFirstOrThrow({ where: { signDocumentId: documentId, status: { in: ["sent", "in_progress"] } } })
    await prisma.esignSigner.updateMany({ where: { envelopeId: envelope.id }, data: { status: "signed", signedAt: new Date() } })
    await prisma.esignEnvelope.update({ where: { id: envelope.id }, data: { status: "completed", completedAt: new Date() } })
  })
  const payOf = async (agentId: string) => tenant("pap-a", async () => { const { payInForce } = await import("@/lib/mtm/pay-store"); return prisma.$transaction((tx: Parameters<typeof payInForce>[0]) => payInForce(tx, "pap-a", agentId, day(0))) })
  const hidePay = (value: boolean) => bypass(() => prisma.mtmSetting.upsert({ where: { organizationId_key: { organizationId: "pap-a", key: "personnelPayAdminOnly" } }, create: { organizationId: "pap-a", key: "personnelPayAdminOnly", value }, update: { value } }))

  beforeAll(async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: NOON })
    uploads.root = mkdtempSync(join(tmpdir(), "papers-"))
    sql(adminUrl!, `CREATE ROLE "${scratch!.role}" LOGIN PASSWORD 'papers-fixture-only' NOSUPERUSER NOBYPASSRLS`); createdRole = true
    sql(adminUrl!, `CREATE DATABASE "${scratch!.name}"`); createdDb = true
    const schemaFile = join(mkdtempSync(join(tmpdir(), "papers-schema-")), "schema.prisma")
    writeFileSync(schemaFile, readFileSync("prisma/schema.prisma", "utf8").split("\n").filter(line => !/Unsupported\("vector/.test(line)).join("\n"))
    const cli = createRequire(import.meta.url).resolve("prisma/build/index.js")
    const pushed = spawnSync(process.execPath, [cli, "db", "push", "--schema", schemaFile, "--skip-generate"], { env: { ...process.env, DATABASE_URL: scratch!.adminDb }, encoding: "utf8", timeout: 180_000, maxBuffer: 1024 * 1024 })
    if (pushed.status !== 0) throw new Error(`Papers fixture schema push failed: ${String(pushed.stderr).slice(-600)}`)
    const migration = (name: string) => readFileSync(`prisma/migrations/${name}/migration.sql`, "utf8")
    sql(scratch!.adminDb, `DROP TABLE mtm_certificates; DROP TABLE mtm_employee_property; DROP TABLE mtm_personnel_deadlines; DROP TABLE mtm_employee_sign_documents; DROP TABLE mtm_employee_files; DROP TABLE mtm_employee_doc_templates; DROP TABLE mtm_employment_exits; DROP TABLE mtm_employment_changes; DROP TABLE mtm_position_instructions; DROP TABLE mtm_positions;
      DROP TABLE mtm_leave_orders; DROP TABLE mtm_leave_entitlements; DROP TABLE workforce_employment_events; DROP TYPE "WorkforceEmploymentEventKind"; DROP TABLE mtm_attendance_attachments; ALTER TABLE mtm_hrm_requests DROP COLUMN "attendanceDetails"; ALTER TABLE workforce_time_corrections DROP COLUMN "requestHash";`)
    for (const name of ["20260830150000_workforce_employment_history", "20260806120000_mtm_rls_coverage_completion", "20260806160000_mtm_rls_bypass_clause_normalization", "20261013040000_mtm_attendance_requests", "20261013060000_mtm_attendance_hr_recording", "20270209090000_mtm_leave_entitlements_orders",
      "20270225090000_mtm_employee_documents", "20270226090000_mtm_employee_document_templates", "20270319090000_mtm_positions_and_changes", "20270321090000_mtm_employment_exits", "20270326090000_mtm_personnel_papers_property_deadlines", "20270330090000_mtm_exit_settlement"]) sql(scratch!.adminDb, migration(name))
    sql(scratch!.adminDb, readFileSync("scripts/rls/enable-batch-5.sql", "utf8"))
    sql(scratch!.adminDb, organizationForeignKeys())
    sql(scratch!.adminDb, `GRANT USAGE ON SCHEMA public TO "${scratch!.role}"; GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO "${scratch!.role}";`)
    prisma = (await import("@/lib/prisma")).prisma
    ;({ runWithRlsBypass: bypass, runWithTenant: tenant } = await import("@/lib/rls-context"))
    certificates = await import("@/lib/mtm/certificates-store")
    contracts = await import("@/lib/mtm/labour-contract-store")
    deadlines = await import("@/lib/mtm/personnel-deadlines-store")
    routes = {
      documents: await import("@/app/api/v1/mtm/attendance/employees/[agentId]/documents/route"), preview: await import("@/app/api/v1/mtm/attendance/employees/[agentId]/documents/preview/route"), all: await import("@/app/api/v1/mtm/attendance/documents/route"), paper: await import("@/app/api/v1/mtm/attendance/documents/[id]/file/route"),
      certificates: await import("@/app/api/v1/mtm/attendance/certificates/route"), certificate: await import("@/app/api/v1/mtm/attendance/certificates/[id]/route"), certificateFile: await import("@/app/api/v1/mtm/attendance/certificates/[id]/file/route"),
      property: await import("@/app/api/v1/mtm/attendance/employees/[agentId]/property/route"), thing: await import("@/app/api/v1/mtm/attendance/employees/[agentId]/property/[propertyId]/route"), act: await import("@/app/api/v1/mtm/attendance/employees/[agentId]/property/act/route"), book: await import("@/app/api/v1/mtm/attendance/property/route"),
      deadlines: await import("@/app/api/v1/mtm/attendance/deadlines/route"), dossier: await import("@/app/api/v1/mtm/attendance/employees/[agentId]/dossier/route"),
      exit: await import("@/app/api/v1/mtm/attendance/employees/[agentId]/exit/route"), exitOne: await import("@/app/api/v1/mtm/attendance/employees/[agentId]/exit/[exitId]/route"), bell: await import("@/app/api/v1/notifications/route"),
    }
    const { USER_HIDEABLE_MODULE_IDS } = await import("@/lib/user-module-access"), employees = await import("@/lib/mtm/attendance-employee-store")
    await bypass(async () => {
      for (const orgId of ["pap-a", "pap-b"]) {
        await prisma.organization.create({ data: { id: orgId, name: `Nümunə ${orgId} MMC`, slug: orgId, modules: { "route-field": true, personnel: true }, features: ["personnel"], settings: { timezone: "Asia/Baku", language: "az", invoice: { companyName: "Nümunə Ticarət MMC", companyVoen: "1234567890", companyAddress: "Bakı, Nümunə küç. 1", defaultCurrency: "AZN", signerName: "Rauf Səfərov", signerTitle: "Direktor" } } } })
        await prisma.mtmSetting.create({ data: { organizationId: orgId, key: "attendanceEnabled", value: true } })
      }
      const user = (id: string, role: string, over: Record<string, unknown> = {}, organizationId = "pap-a") => prisma.user.create({ data: { id, organizationId, email: `${id}@example.test`, name: id === "pap-admin" ? "Rauf Səfərov" : id === "pap-hr" ? "Aytən Quliyeva" : id, role, passwordHash: "unusable-fixture-hash", ...over } })
      await user("pap-admin", "admin"); await user("pap-hr", "manager", { mtmAttendanceAll: true }); await user("pap-sales", "sales"); await user("pap-foreign", "admin", {}, "pap-b")
      await user("pap-elcin-user", "viewer", { hiddenModules: [...USER_HIDEABLE_MODULE_IDS] })
      await prisma.mtmDepartment.create({ data: { id: "pap-money", organizationId: "pap-a", name: "Mühasibatlıq" } })
      const base = { organizationId: "pap-a", attendanceParticipant: true, status: "ACTIVE" as const, role: "EMPLOYEE" as const, createdAt: at(-900) }
      await prisma.mtmAgent.createMany({ data: [
        { ...base, id: "pap-elcin", name: "Elçin Babayev", position: "Mühasib", departmentId: "pap-money", userId: "pap-elcin-user", phone: "+994501234567", email: "elcin@example.test" },
        { ...base, id: "pap-gunel", name: "Günel Həsənova", position: "Satış meneceri", email: "gunel@example.test" },
        { ...base, id: "pap-orxan", name: "Orxan Əliyev", email: "orxan@example.test" },
        { ...base, id: "pap-hr-card", name: "Aytən Quliyeva", position: "Kadrlar", userId: "pap-hr", email: "hr@example.test" },
        { ...base, id: "pap-foreign-card", organizationId: "pap-b", name: "Başqa Şirkət", position: "Sürücü" },
      ] })
    })
    const actor = { organizationId: "pap-a", userId: "pap-admin", principalType: "session" as const }
    for (const [id, since] of [["pap-elcin", -5], ["pap-gunel", -400], ["pap-orxan", -300], ["pap-hr-card", -500]] as const)
      await tenant("pap-a", () => prisma.$transaction((tx: Parameters<typeof employees.recordAttendanceInitialHire>[0]) => employees.recordAttendanceInitialHire(tx, actor, id, day(since), "Asia/Baku")))
  }, 240_000)
  afterAll(async () => {
    vi.useRealTimers()
    await prisma?.$disconnect()
    if (createdDb) sql(adminUrl!, `DROP DATABASE "${scratch!.name}" WITH (FORCE)`)
    if (createdRole) sql(adminUrl!, `DROP ROLE "${scratch!.role}"`)
  })

  it("writes a labour contract from the card, sealed, for both to sign", async () => {
    hr()
    const from = await choices("pap-elcin")
    expect(from.contractParties.company).toMatchObject({ name: "Nümunə Ticarət MMC", voen: "1234567890", director: "Rauf Səfərov" })
    expect(from.templates.contract).toMatchObject({ number: "1-ƏM", position: "Mühasib", department: "Mühasibatlıq", startDate: day(-5), term: "indefinite", pay: "" })
    const fields = { ...from.templates.contract!, pay: "1 400", probationMonths: 3, weeklyHours: 40, leaveDays: 21, extra: "Həftədə bir gün evdən işləyir" }
    // Both sides sign a contract, always; and what is missing is said at its field.
    expect(await send("pap-elcin", { source: "template", templateKey: "contract", fields })).toMatchObject({ status: 400, body: { code: "MTM_ATTENDANCE_DOCUMENT_INVALID", problem: "SIGNER" } })
    expect(await send("pap-elcin", { source: "template", templateKey: "contract", fields: { ...fields, pay: "1,400" }, companySignerId: "pap-admin" })).toMatchObject({ status: 400, body: { problem: "pay:number" } })
    const shown = await routes.preview.POST(request("employees/pap-elcin/documents/preview", "POST", { source: "template", templateKey: "contract", fields, companySignerId: "pap-admin" }), params({ agentId: "pap-elcin" }))
    expect((await PDFDocument.load(Buffer.from(await shown.arrayBuffer()))).getPageCount(), "several pages, not one form").toBeGreaterThan(1)
    const sent = await send("pap-elcin", { source: "template", templateKey: "contract", fields, companySignerId: "pap-admin" })
    expect(sent, JSON.stringify(sent.body)).toMatchObject({ status: 201, body: { data: { firstSigner: "Rauf Səfərov" } } })
    const row = await bypass(() => prisma.mtmEmployeeSignDocument.findFirstOrThrow({ where: { agentId: "pap-elcin", templateKey: "contract" } }))
    expect(row.fields).toBeNull(); expect(row.sealedFields).toMatch(/^v2:\d+:/)
    expect(JSON.stringify(await bypass(() => prisma.mtmAuditLog.findMany({ where: { agentId: "pap-elcin" }, select: { newData: true } })))).not.toMatch(/1 400|140000/)
    // Not signed by both: the file and the salary stay as they were.
    expect(await bypass(() => contracts.runSignedContracts(at(0)))).toEqual({ organizations: 0, filed: 0 }); expect(await payOf("pap-elcin")).toBeNull()
    await signAll(row.signDocumentId)
    expect(await bypass(() => contracts.runSignedContracts(at(0)))).toEqual({ organizations: 1, filed: 1 })
    expect(await bypass(() => contracts.runSignedContracts(at(0))), "filed once").toEqual({ organizations: 0, filed: 0 })
    expect(await payOf("pap-elcin")).toMatchObject({ cents: 140_000, currency: "AZN" })
    expect((await get<{ dossier: { contract: unknown } }>("dossier", "employees/pap-elcin/dossier", { agentId: "pap-elcin" })).dossier.contract).toMatchObject({ number: "1-ƏM", signedOn: day(0), term: "indefinite", probationMonths: 3 })
  })

  it("keeps conduct and sums sealed, and numbers each kind of order on its own", async () => {
    hr()
    const from = (await choices("pap-gunel")).templates
    expect([from.bonus!.number, from.thanks.number, from.reprimand.number]).toEqual(["1-P", "1-Ş", "1-T"])
    const bonus = { ...from.bonus!, amount: "250", reason: "İllik planı artıqlaması ilə yerinə yetirib" }, reprimand = { ...from.reprimand, happenedOn: day(-3), reason: "Xəbərdarlıq etmədən gecikib", explainedOn: day(-2) }
    expect((await send("pap-gunel", { source: "template", templateKey: "bonus", fields: bonus })).status).toBe(201)
    expect((await send("pap-gunel", { source: "template", templateKey: "reprimand", fields: reprimand })).status).toBe(201)
    expect((await send("pap-gunel", { source: "template", templateKey: "thanks", fields: { ...from.thanks, reason: "Yeni əməkdaşları öyrədib" } })).status).toBe(201)
    expect(await send("pap-elcin", { source: "template", templateKey: "bonus", fields: bonus })).toMatchObject({ status: 409, body: { code: "MTM_ATTENDANCE_DOCUMENT_NUMBER_TAKEN" } })
    const rows = await bypass(() => prisma.mtmEmployeeSignDocument.findMany({ where: { agentId: "pap-gunel" }, select: { templateKey: true, fields: true, sealedFields: true } })) as Array<{ templateKey: string; fields: unknown; sealedFields: string | null }>
    expect(Object.fromEntries(rows.map(row => [row.templateKey, [row.fields !== null, row.sealedFields !== null]]))).toEqual({ bonus: [false, true], reprimand: [false, true], thanks: [true, false] })
    expect(() => sql(scratch!.adminDb, `UPDATE mtm_employee_sign_documents SET fields = '{"amount":"250"}', "sealedFields" = NULL WHERE "templateKey" = 'bonus'`)).toThrow()
  })

  it("does not let HR without sight of salaries write or open a paper that names one", async () => {
    await hidePay(true)
    hr()
    const from = await choices("pap-gunel")
    expect([from.templates.contract, from.templates.bonus]).toEqual([null, null]); expect(from.templates.thanks.number).toBe("2-Ş")
    expect(await send("pap-gunel", { source: "template", templateKey: "bonus", fields: { number: "9-P", issuedOn: day(0), amount: "10", month: day(0).slice(0, 7), reason: "x" } })).toMatchObject({ status: 403, body: { code: "MTM_ATTENDANCE_PAY_FORBIDDEN" } })
    const listed = (await get<{ documents: EmployeeDocumentRow[] }>("all", "documents")).documents, bonus = listed.find(row => row.templateKey === "bonus")!
    expect(listed.filter(row => row.payHidden).map(row => row.templateKey).sort()).toEqual(["bonus", "contract"])
    expect((await routes.paper.GET(request(`documents/${bonus.id}/file`), params({ id: bonus.id }))).status).toBe(403)
    expect(await json(await routes.certificates.GET(request("certificates?agentId=pap-elcin&kind=pay"), params({})))).toMatchObject({ status: 403 })
    admin()
    expect((await routes.paper.GET(request(`documents/${bonus.id}/file`), params({ id: bonus.id }))).status).toBe(200)
    expect((await get<{ documents: EmployeeDocumentRow[] }>("all", "documents")).documents.some(row => row.payHidden)).toBe(false)
    await hidePay(false)
  })

  it("a person asks for a certificate, HR hear of it and make it from the card", async () => {
    await tenant("pap-a", () => certificates.askCertificate(self("pap-elcin"), { kind: "pay", addressee: "  Nümunə   Bank ", note: "Kredit üçün" }))
    await expect(tenant("pap-a", () => certificates.askCertificate(self("pap-elcin"), { kind: "pay", addressee: "Səfirlik" }))).rejects.toMatchObject({ code: "MTM_ATTENDANCE_CERTIFICATE_ASKED" })
    for (const who of [admin, hr]) { who(); expect((await bell()).find(row => row.entityType === "mtm_attendance_certificate"), caller.userId).toMatchObject({ message: "Elçin Babayev: əmək haqqı barədə arayış istəyir", url: "/mtm/attendance/documents" }) }
    as("pap-sales", "sales"); expect((await bell()).some(row => row.entityType === "mtm_attendance_certificate")).toBe(false)
    hr()
    const page = await get<CertificatesPage>("certificates", "certificates")
    expect(page).toMatchObject({ nextNumber: "1-A", marks: { signature: false, stamp: false }, seesPay: true, waiting: [{ kind: "pay", addressee: "Nümunə Bank", note: "Kredit üçün", asked: true }] })
    const id = page.waiting[0].id, issue = { action: "issue", addressee: "Nümunə Bank", number: "1-A", issuedOn: day(0), delivery: "file" }, push = vi.fn(async () => ({ sent: 0, failed: 0 }) as never)
    // No signature image of the company: a file would go out unsigned.
    expect(await post("certificate", `certificates/${id}`, issue, { id })).toMatchObject({ status: 409, body: { problem: "delivery:marks" } })
    const { markImageFromDataUrl, writeCompanyMark, MARK_FILE_FIELD } = await import("@/lib/company-marks"), image = markImageFromDataUrl(PIXEL)
    if (typeof image === "string") throw new Error(image)
    const file = await tenant("pap-a", () => writeCompanyMark("pap-a", "signature", image))
    await bypass(async () => { const organization = await prisma.organization.findUniqueOrThrow({ where: { id: "pap-a" }, select: { settings: true } }), settings = organization.settings as { invoice: Record<string, unknown> }; await prisma.organization.update({ where: { id: "pap-a" }, data: { settings: { ...settings, invoice: { ...settings.invoice, [MARK_FILE_FIELD.signature]: file } } } }) })
    const made = await tenant("pap-a", () => certificates.issueCertificate({ organizationId: "pap-a", userId: "pap-hr", principalType: "session" }, id, issue, new Date(), { notify: push }))
    expect(made).toMatchObject({ state: "ready", number: "1-A", delivery: "file" })
    expect(push).toHaveBeenCalledWith(expect.objectContaining({ agentIds: ["pap-elcin"], title: "Arayışınız hazırdır", data: expect.objectContaining({ target: "OwnKabinet", section: "certificates" }) }))
    expect(await post("certificate", `certificates/${id}`, { ...issue, number: "2-A" }, { id })).toMatchObject({ status: 409, body: { code: "MTM_ATTENDANCE_CERTIFICATE_DECIDED" } })
    // The person's own file, with what the card says; somebody else's is not found.
    const own = await tenant("pap-a", () => certificates.openOwnCertificate(self("pap-elcin"), id))
    expect((await PDFDocument.load(own.bytes)).getPageCount()).toBe(1)
    expect(lastSheet().signed).toBe(true); for (const words of ["Elçin Babayev", "Mühasib, Mühasibatlıq", dotted(day(-5)), "1 400", "Nümunə Bank", "Direktor Rauf Səfərov"]) expect(lastSheet().words, words).toContain(words)
    await expect(tenant("pap-a", () => certificates.openOwnCertificate(self("pap-gunel"), id))).rejects.toMatchObject({ status: 404 })
    await expect(tenant("pap-a", () => certificates.withdrawCertificate(self("pap-elcin"), id))).rejects.toMatchObject({ code: "MTM_ATTENDANCE_CERTIFICATE_DECIDED" })
    const row = await bypass(() => prisma.mtmCertificate.findUniqueOrThrow({ where: { id } }))
    expect(row.details).toMatch(/^v2:\d+:/)
    expect(() => sql(scratch!.adminDb, `UPDATE mtm_certificates SET addressee = 'Başqa yer'`)).toThrow(/rewritten/)
    // The company's signature goes away: what was issued keeps the one it was issued with.
    const signature = (value: string | null) => bypass(async () => { const { settings } = await prisma.organization.findUniqueOrThrow({ where: { id: "pap-a" }, select: { settings: true } }) as { settings: { invoice: Record<string, unknown> } }; await prisma.organization.update({ where: { id: "pap-a" }, data: { settings: { ...settings, invoice: { ...settings.invoice, [MARK_FILE_FIELD.signature]: value } } } }) })
    await signature(null); expect((await get<CertificatesPage>("certificates", "certificates")).marks.signature).toBe(false)
    await tenant("pap-a", () => certificates.openOwnCertificate(self("pap-elcin"), id)); expect(lastSheet().signed).toBe(true)
    await signature(file)
    // Still the salary of its day after a raise, and still theirs on the page.
    expect((await mine("pap-elcin"))[0]).toMatchObject({ state: "ready", number: "1-A", kind: "pay" })
  })

  it("says why a certificate cannot be made, declines with a reason, prints without being asked", async () => {
    hr()
    expect(await post("certificates", "certificates", { agentId: "pap-orxan", kind: "work", number: "2-A", issuedOn: day(0), delivery: "paper" })).toMatchObject({ status: 409, body: { code: "MTM_ATTENDANCE_CERTIFICATE_NO_POSITION" } })
    expect(await post("certificates", "certificates", { agentId: "pap-gunel", kind: "pay", number: "2-A", issuedOn: day(0), delivery: "paper" })).toMatchObject({ status: 409, body: { code: "MTM_ATTENDANCE_CERTIFICATE_NO_PAY" } })
    expect(await post("certificates", "certificates", { agentId: "pap-gunel", kind: "work", number: "1-A", issuedOn: day(0), delivery: "paper" })).toMatchObject({ status: 409, body: { problem: "number:taken" } })
    expect(await post("certificates", "certificates", { agentId: "pap-hr-card", kind: "work", number: "2-A", issuedOn: day(0), delivery: "paper" })).toMatchObject({ status: 403, body: { code: "MTM_ATTENDANCE_DOCUMENTS_OWN" } })
    // Dated before the first working day, it would say what was not so.
    expect(await post("certificates", "certificates", { agentId: "pap-elcin", kind: "work", number: "2-A", issuedOn: day(-6), delivery: "paper" })).toMatchObject({ status: 409, body: { code: "MTM_ATTENDANCE_CERTIFICATE_NOT_STARTED" } })
    const made = await post("certificates", "certificates", { agentId: "pap-gunel", kind: "work", number: "2-A", issuedOn: day(0), delivery: "paper" })
    expect(made).toMatchObject({ status: 201, body: { data: { asked: false, delivery: "paper" } } })
    expect((await routes.certificateFile.GET(request(`certificates/${made.body.data.id}/file`), params({ id: made.body.data.id }))).status).toBe(200)
    expect(lastSheet().signed, "a printed one is signed by hand").toBe(false)
    // On paper there is no file to download.
    await expect(tenant("pap-a", () => certificates.openOwnCertificate(self("pap-gunel"), made.body.data.id))).rejects.toMatchObject({ status: 404 })
    const asked = await tenant("pap-a", () => certificates.askCertificate(self("pap-orxan"), { kind: "work" }))
    expect(await post("certificate", `certificates/${asked.id}`, { action: "decline", reason: " " }, { id: asked.id })).toMatchObject({ status: 400, body: { problem: "reason:required" } })
    expect((await post("certificate", `certificates/${asked.id}`, { action: "decline", reason: "Əvvəlcə vəzifəni yazırıq" }, { id: asked.id })).status).toBe(200)
    expect(await mine("pap-orxan")).toMatchObject([{ state: "declined", declineReason: "Əvvəlcə vəzifəni yazırıq" }])
    const again = await tenant("pap-a", () => certificates.askCertificate(self("pap-orxan"), { kind: "work" }))
    await tenant("pap-a", () => certificates.withdrawCertificate(self("pap-orxan"), again.id))
    expect((await get<CertificatesPage>("certificates", "certificates")).waiting).toEqual([])
  })

  it("gives things out, keeps each with one person, and sends the act of them to sign", async () => {
    hr()
    expect(await give("pap-elcin", [{ name: "Dell noutbuk", number: "SN-204", note: "", issuedOn: day(-4) }, { name: "Ofisin açarı", number: "", note: "2 ədəd", issuedOn: day(-4) }])).toMatchObject({ status: 201, body: { data: { issued: 2 } } })
    expect(await give("pap-gunel", [{ name: "Noutbuk", number: "sn-204", note: "", issuedOn: day(0) }])).toMatchObject({ status: 409, body: { problem: "number:taken", detail: { holder: "Elçin Babayev", index: 0 } } })
    expect(await give("pap-gunel", [{ name: "Telefon", number: "T-1", note: "", issuedOn: day(0) }, { name: "", number: "", note: "", issuedOn: day(0) }]), "all of them or none").toMatchObject({ status: 400, body: { problem: "name:required" } })
    expect((await property("pap-gunel")).held).toEqual([])
    const page = await property("pap-elcin")
    expect(page.held.find(row => row.number === "SN-204")).toMatchObject({ name: "Dell noutbuk", issuedOn: day(-4), issuedBy: "Aytən Quliyeva" })
    expect(page.held.map(row => row.name).sort()).toEqual(["Dell noutbuk", "Ofisin açarı"]); expect(page.act!.items).toHaveLength(2)
    expect((await PDFDocument.load(Buffer.from(await (await routes.act.GET(request("employees/pap-elcin/property/act"), params({ agentId: "pap-elcin" }))).arrayBuffer()))).getPageCount()).toBe(1)
    const sent = await post("act", "employees/pap-elcin/property/act", { companySignerId: null }, { agentId: "pap-elcin" })
    expect(sent, JSON.stringify(sent.body)).toMatchObject({ status: 201, body: { data: { firstSigner: "Elçin Babayev" } } })
    expect((await get<{ documents: EmployeeDocumentRow[] }>("all", "documents")).documents.find(row => row.templateKey === "property")).toMatchObject({ employee: { id: "pap-elcin" }, status: "waiting" })
    expect(await post("act", "employees/pap-gunel/property/act", {}, { agentId: "pap-gunel" })).toMatchObject({ status: 409, body: { code: "MTM_ATTENDANCE_PROPERTY_EMPTY" } })
    expect((await give("pap-hr-card", [{ name: "Noutbuk", number: "", note: "", issuedOn: day(0) }])).status).toBe(403)
    const book = await get<PropertyBook>("book", "property")
    expect([book.held.length, new Set(book.held.map(row => row.employee.name)).size]).toEqual([2, 1])
  })

  it("puts what is not returned into the handover list, and either side ticks both", async () => {
    hr()
    expect((await exitPage("pap-elcin")).property.sort()).toEqual(["Dell noutbuk, № SN-204", "Ofisin açarı"])
    const written = await post("exit", "employees/pap-elcin/exit", { how: "paper", reason: "own", lastDay: day(6), noticeOn: day(-1), ground: "", article: "", number: "1-X", issuedOn: day(0), items: ["Sənədlər"] }, { agentId: "pap-elcin" })
    expect(written, JSON.stringify(written.body)).toMatchObject({ status: 201 })
    const items = async () => (await exitPage("pap-elcin")).exit!, one = async (text: string) => (await items()).items.find(item => item.text.startsWith(text))!
    expect((await items()).items.map(item => [item.text, Boolean(item.propertyId)]).slice(-1)).toEqual([["Sənədlər", false]]); expect((await items()).items).toHaveLength(3)
    expect((await exitPage("pap-elcin")).items, "the company's own list does not learn the person's things").toEqual(["Sənədlər"])
    const exitId = (await items()).id, line = (body: unknown) => post("exitOne", `employees/pap-elcin/exit/${exitId}`, { action: "handover", ...(body as object) }, { agentId: "pap-elcin", exitId })
    // Ticked in the list — returned in «Əmlak»; taken back there — unticked here.
    expect((await line({ itemId: (await one("Dell")).id, done: true })).status).toBe(200)
    const returned = (await property("pap-elcin")).returned
    expect(returned).toMatchObject([{ name: "Dell noutbuk", returnedOn: day(0), returnedBy: "Aytən Quliyeva" }])
    expect((await change("pap-elcin", returned[0].id, { action: "keep" })).status).toBe(200); expect((await one("Dell")).doneOn).toBeNull()
    expect((await change("pap-elcin", returned[0].id, { action: "return" })).status).toBe(200); expect(await one("Dell")).toMatchObject({ doneOn: day(0), doneBy: "Aytən Quliyeva" })
    expect(await line({ remove: (await one("Ofisin")).id })).toMatchObject({ status: 409, body: { code: "MTM_ATTENDANCE_EXIT_ITEM_PROPERTY" } })
    // Given while already leaving: the list learns it; written by mistake: it goes from both.
    expect((await give("pap-elcin", [{ name: "Giriş kartı", number: "", note: "", issuedOn: day(0) }])).status).toBe(201); expect((await one("Giriş")).propertyId).toBeTruthy()
    const badge = (await property("pap-elcin")).held.find(row => row.name === "Giriş kartı")!
    expect((await change("pap-elcin", badge.id, { action: "remove" })).status).toBe(200); expect(await one("Giriş")).toBeUndefined()
    // The number is free again once the thing is back.
    expect((await give("pap-gunel", [{ name: "Noutbuk", number: "SN-204", note: "", issuedOn: day(0) }])).status).toBe(201)
    expect(await change("pap-elcin", returned[0].id, { action: "keep" })).toMatchObject({ status: 409, body: { problem: "number:taken" } })
    expect(await line({ itemId: (await one("Dell")).id, done: false }), "the list says it too").toMatchObject({ status: 409, body: { code: "MTM_ATTENDANCE_EXIT_ITEM_TAKEN" } }); expect((await one("Dell")).doneOn).toBe(day(0))
    // Two things that read the same, and one with a long name, do not stand in the way of a new line.
    expect((await give("pap-elcin", [{ name: "Monitor", number: "", note: "", issuedOn: day(0) }, { name: "Monitor", number: "", note: "", issuedOn: day(0) }, { name: "Uzun ad ".repeat(12).trim(), number: "N".repeat(50), note: "", issuedOn: day(0) }])).status).toBe(201)
    expect((await line({ add: "Parol siyahısı" })).status).toBe(200); expect(await one("Parol")).toMatchObject({ doneOn: null })
    expect(await line({ add: "parol siyahısı" })).toMatchObject({ status: 400, body: { problem: "items:required" } })
    // Returned on one page and ticked on the other at the same moment: one waits for the other, neither fails.
    const monitor = await one("Monitor"), thing = monitor.propertyId!
    const both = await Promise.all([change("pap-elcin", thing, { action: "return" }), line({ itemId: monitor.id, done: true })])
    expect(both.map(answer => answer.status)).toEqual([200, 200]); expect((await one("Monitor")).doneOn).toBe(day(0))
  })

  it("tells HR of a day that is near once, once more a week before, and not after it is dealt with", async () => {
    hr()
    const dossier = async (agentId: string, change: (file: any) => void) => {
      const view = await get<{ dossier: any; version: number }>("dossier", `employees/${agentId}/dossier`, { agentId }), { dossierBody } = await import("@/lib/mtm/employee-dossier"), file = JSON.parse(JSON.stringify(view.dossier)); change(file)
      const route = routes.dossier as { PUT?: any; POST?: any }, saved = await json(await (route.PUT ?? route.POST)(request(`employees/${agentId}/dossier`, route.PUT ? "PUT" : "POST", dossierBody(file, {}, view.version)), params({ agentId })))
      expect(saved.status, JSON.stringify(saved.body)).toBe(200)
    }
    await dossier("pap-gunel", file => { file.contract.term = "fixed"; file.contract.endsOn = day(20); file.person.docExpiresOn = day(400) })
    await dossier("pap-orxan", file => { file.person.docExpiresOn = day(5) })
    expect((await near()).map(row => [row.employee.name, row.kind, row.left])).toEqual([["Orxan Əliyev", "document", 5], ["Günel Həsənova", "contract", 20]])
    const morning = (offset: number, hours = -2) => bypass(() => deadlines.runPersonnelDeadlines(at(offset, hours)))
    expect((await morning(0, 1)).told, "past noon nobody is told").toBe(0)
    expect((await morning(0)).told).toBe(2); expect((await morning(0)).told, "one round a morning").toBe(0); expect((await morning(1)).told, "and each day once").toBe(0)
    const heard = (await bell()).filter(row => row.entityType === "mtm_attendance_deadline")
    expect(heard).toHaveLength(1); expect(heard[0]).toMatchObject({ title: "Yaxınlaşan müddətlər: 2", url: "/mtm/attendance/people" }); expect(heard[0].message).toContain("Günel Həsənova: əmək müqaviləsi bitir")
    const close = (closed: boolean) => post("deadlines", "deadlines", { agentId: "pap-orxan", kind: "document", dueOn: day(5), closed })
    expect((await close(true)).status).toBe(200); expect((await near("pap-orxan"))).toEqual([]); expect((await close(false)).status).toBe(200); expect(await near("pap-orxan")).toHaveLength(1); await close(true)
    expect((await morning(13)).told, "a week before, the contract again").toBe(1); expect((await morning(14)).told).toBe(0)
    // Written anew on the card: the old day is gone, the new one is told when it comes near.
    await dossier("pap-gunel", file => { file.contract.endsOn = day(200) })
    expect(await near("pap-gunel")).toEqual([]); expect(await post("deadlines", "deadlines", { agentId: "pap-gunel", kind: "contract", dueOn: day(20) })).toMatchObject({ status: 404 })
  })

  it("keeps the day of a contract signed long ago, and the key sweep rewrites it by its own key", async () => {
    hr()
    const from = (await choices("pap-gunel")).templates.contract!, old = await send("pap-gunel", { source: "template", templateKey: "contract", companySignerId: "pap-admin", fields: { ...from, number: "7", issuedOn: "1998-05-04", startDate: "1998-05-04", pay: "900", probationMonths: null, weeklyHours: 40, leaveDays: 21 } })
    expect(old, JSON.stringify(old.body)).toMatchObject({ status: 201 })
    const where = { agentId: "pap-gunel", templateKey: "contract" }, row = await bypass(() => prisma.mtmEmployeeSignDocument.findFirstOrThrow({ where }))
    expect(row).toMatchObject({ orderYear: 1998, orderNumber: "7" })
    // Its salary is today's: known from the day it was written, not from 1998.
    await signAll(row.signDocumentId); expect(await bypass(() => contracts.runSignedContracts(at(0)))).toMatchObject({ filed: 1 })
    const pay = await bypass(() => prisma.mtmEmploymentChange.findFirstOrThrow({ where: { agentId: "pap-gunel", kind: "start" }, select: { effectiveFrom: true } }))
    expect(pay.effectiveFrom.toISOString().slice(0, 10)).toBe(row.createdAt.toISOString().slice(0, 10))

    // A value sealed before the organization had its own key: the sweep finds the row, though its key is not called «id».
    const { forgetTenantDataKeyRings } = await import("@/lib/crypto/tenant-data-key-cache"), { encryptForTenantBound } = await import("@/lib/crypto/tenant-pii-encryption"), { reencryptTenantColumns } = await import("@/lib/crypto/tenant-data-key-reencrypt"), { openPaperFields } = await import("@/lib/mtm/employee-documents-store")
    const said = await tenant("pap-a", () => openPaperFields<ContractFields>("pap-a", row.sealedFields!)); forgetTenantDataKeyRings()
    const before = encryptForTenantBound("pap-a", "mtm_employee_sign_documents", "sealedFields", JSON.stringify(said)); expect(before).not.toMatch(/^v2:/)
    sql(scratch!.adminDb, `UPDATE mtm_employee_sign_documents SET "sealedFields" = '${before}' WHERE "signDocumentId" = '${row.signDocumentId}'`)
    expect((await bypass(() => reencryptTenantColumns({ limit: 500 }))).counts.rewritten).toBeGreaterThan(0)
    const after = await bypass(() => prisma.mtmEmployeeSignDocument.findFirstOrThrow({ where }))
    expect(after.sealedFields).toMatch(/^v2:\d+:/); expect(await tenant("pap-a", () => openPaperFields<ContractFields>("pap-a", after.sealedFields!))).toEqual(said)
  })

  it("shows another organization nothing, and goes with a deleted company", async () => {
    const id = (await bypass(() => prisma.mtmCertificate.findFirstOrThrow({ where: { agentId: "pap-elcin" } }))).id
    as("pap-foreign", "admin", "pap-b")
    expect(await get<PropertyBook>("book", "property")).toMatchObject({ held: [], returned: [], people: [{ id: "pap-foreign-card" }] })
    expect(await get<CertificatesPage>("certificates", "certificates")).toMatchObject({ waiting: [], done: [], nextNumber: "1-A" })
    expect((await routes.certificateFile.GET(request(`certificates/${id}/file`), params({ id }))).status).toBe(404)
    expect((await give("pap-gunel", [{ name: "Telefon", number: "", note: "", issuedOn: day(0) }])).status).toBe(404)
    expect(await near()).toEqual([])
    as("pap-sales", "sales"); expect((await routes.book.GET(request("property"), params({}))).status).toBe(403)
    for (const table of ["mtm_certificates", "mtm_employee_property", "mtm_personnel_deadlines"]) {
      expect((await bypass(() => prisma.$queryRawUnsafe(`SELECT count(*)::int AS n FROM ${table}`)) as Array<{ n: number }>)[0].n, table).toBeGreaterThan(0)
      // Both keys — the organization's and the person's — take their rows with them.
      expect(await bypass(() => prisma.$queryRawUnsafe(`SELECT string_agg(confdeltype::text, '') AS rules FROM pg_constraint WHERE conrelid = '${table}'::regclass AND contype = 'f'`)), table).toEqual([{ rules: "cc" }])
    }
  })
})
