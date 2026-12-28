/**
 * Personnel → an employee's «İşdən çıxma» on a real Postgres (owner 2026-12-24, step 2 of
 * docs/module-plans/hr-pay-and-orders.md): the routes the card calls, connected as an application role without BYPASSRLS,
 * the tables made by their own migrations — only the browser session, the mail and WhatsApp are stood in.
 *
 *  - The order lies in the database sealed; the journal says who, when and the number, never why.
 *  - Till the last day is over the person works as before; the day after the card and the sign-in close, signed or not, once.
 *  - A CRM account is not closed from here, and the screen is told so.
 *  - Before the last day an order may be cancelled — signed by both, only by an administrator; afterwards the way back is a
 *    return to work, and the person may leave again.
 *  - The accountant's sheet carries the days, the salaries and the unused leave; HR who may not see salaries get none there.
 *  - «Son haqq-hesab» opens with what the CRM knows, is saved sealed by who sees salaries, prints the same sums on the sheet,
 *    and is not written over by somebody who has not seen it; when what it was counted from changes, the page says so.
 *  - The order is not rewritten, not even by a query; another organization sees nothing; deleting a company takes it all.
 *
 * People and sums are invented. Runs with MTM_ATTENDANCE_TEST_DATABASE_URL («MTM attendance database gate»).
 */
import { randomUUID } from "node:crypto"
import { spawnSync } from "node:child_process"
import { createRequire } from "node:module"
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { tmpdir } from "node:os"
import { NextRequest } from "next/server"
import { PDFDocument } from "pdf-lib"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"
import { organizationForeignKeys } from "./helpers/organization-foreign-keys"
import { defaultAttendanceDayKinds } from "@/lib/mtm/attendance-day-kinds"
import type { SettlementText } from "@/lib/mtm/employment-exits"
import type { ExitPage } from "@/lib/mtm/employment-exits-store"
import type { SettlementPage } from "@/lib/mtm/final-settlement-store"
import { calculateSettlement, readSettlementInput } from "@/lib/mtm/final-settlement"
import { payText } from "@/lib/mtm/positions"
import { withoutIds } from "./helpers/without-ids"

const adminUrl = process.env.MTM_ATTENDANCE_TEST_DATABASE_URL
if (!adminUrl && process.env.MTM_ATTENDANCE_DB_GATE === "required") throw new Error("MTM_ATTENDANCE_TEST_DATABASE_URL is required")
const scratch = vi.hoisted(() => {
  const admin = process.env.MTM_ATTENDANCE_TEST_DATABASE_URL
  if (!admin) return null
  const name = `mtm_exits_${process.pid}_${Date.now()}`, role = `${name}_app`
  const db = new URL(admin); db.pathname = `/${name}`
  const app = new URL(db); app.username = role; app.password = "exits-fixture-only"
  process.env.DATABASE_URL = app.toString()
  process.env.TENANT_PII_MASTER_KEY = "0123456789abcdef".repeat(4) // gitleaks:allow — synthetic test key
  process.env.ESIGN_SECRET = "exits-esign-secret-fixture-only-0123456789" // gitleaks:allow — synthetic
  process.env.NEXT_PUBLIC_BASE_URL = "https://app.example.test"
  return { name, role, adminDb: db.toString() }
})
const caller = vi.hoisted(() => ({ orgId: "exit-a", userId: "exit-admin", role: "admin", principalType: "session" as "session" | "api_key" }))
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
vi.mock("@/lib/email", () => ({ sendEmail: vi.fn(async () => ({ success: true })) }))
vi.mock("@/lib/push-send", async original => ({ ...await original<typeof import("@/lib/push-send")>(), sendPushToUser: vi.fn(async () => ({ sent: 0, removed: 0 })) }))
// The sheet is drawn for real; what it was drawn from is kept to read.
const sheets = vi.hoisted(() => ({ seen: [] as unknown[] }))
vi.mock("@/lib/mtm/exit-paper-pdf", async original => { const actual = await original<typeof import("@/lib/mtm/exit-paper-pdf")>(); return { ...actual, drawSettlement: (text: SettlementText) => { sheets.seen.push(text); return actual.drawSettlement(text) } } })

function sql(url: string, statement: string) {
  const file = createRequire(import.meta.url).resolve("prisma/build/index.js")
  const result = spawnSync(process.execPath, [file, "db", "execute", "--url", url, "--stdin"], { input: statement, encoding: "utf8", timeout: 180_000, maxBuffer: 1024 * 1024 })
  if (result.status !== 0) throw new Error(`Exits fixture SQL failed: ${String(result.stderr || result.stdout).replace(/postgres(?:ql)?:\/\/[^\s]+/g, "[test database]")}`)
}
const BASE = "http://localhost/api/v1/mtm/attendance"
const as = (userId: string, role: string, orgId = "exit-a") => { Object.assign(caller, { userId, role, orgId }) }
const admin = () => as("exit-admin", "admin"), hr = () => as("exit-hr", "manager")
const json = async (response: Response) => ({ status: response.status, body: await response.json() })
const pgDescribe = adminUrl ? describe : describe.skip
/** Noon in Baku of the day the run began: midnight may pass meanwhile, the routes still read this day. */
const NOON = Date.parse(`${new Date(Date.now() + 4 * 3_600_000).toISOString().slice(0, 10)}T08:00:00Z`)
const day = (offset: number) => new Date(NOON + offset * 86_400_000).toISOString().slice(0, 10)
const at = (offset: number, hours = 0) => new Date(NOON + offset * 86_400_000 + hours * 3_600_000)

pgDescribe("Personnel → leaving on real PostgreSQL", () => {
  let prisma: typeof import("@/lib/prisma").prisma
  let bypass: typeof import("@/lib/rls-context").runWithRlsBypass
  let tenant: typeof import("@/lib/rls-context").runWithTenant
  let runExits: typeof import("@/lib/mtm/employment-exits-store").runEmploymentExits
  let employees: typeof import("@/lib/mtm/attendance-employee-store")
  let exits: typeof import("@/app/api/v1/mtm/attendance/employees/[agentId]/exit/route")
  let preview: typeof import("@/app/api/v1/mtm/attendance/employees/[agentId]/exit/preview/route")
  let exit: typeof import("@/app/api/v1/mtm/attendance/employees/[agentId]/exit/[exitId]/route")
  let exitFile: typeof import("@/app/api/v1/mtm/attendance/employees/[agentId]/exit/[exitId]/file/route")
  let payRoute: typeof import("@/app/api/v1/mtm/attendance/positions/pay/route")
  let paySettings: typeof import("@/app/api/v1/mtm/attendance/positions/settings/route")
  let documents: typeof import("@/app/api/v1/mtm/attendance/documents/route")
  let sendRoute: typeof import("@/app/api/v1/mtm/attendance/employees/[agentId]/documents/route")
  let settlement: typeof import("@/app/api/v1/mtm/attendance/employees/[agentId]/exit/[exitId]/settlement/route")
  let createdRole = false, createdDb = false
  /** As the cron route calls it. */
  const tick = (now: Date) => bypass(() => runExits(now))
  const of = (agentId: string, exitId = "") => ({ params: Promise.resolve({ agentId, exitId }) })
  const request = (path: string, method = "GET", body?: unknown) => new NextRequest(`${BASE}/${path}`, { method, ...(body === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }) })
  const page = async (agentId: string) => (await json(await exits.GET(request(`employees/${agentId}/exit`), of(agentId)))).body.data as ExitPage
  const write = async (agentId: string, body: unknown) => json(await exits.POST(request(`employees/${agentId}/exit`, "POST", body), of(agentId)))
  const act = async (agentId: string, exitId: string, body: unknown) => json(await exit.POST(request(`employees/${agentId}/exit/${exitId}`, "POST", body), of(agentId, exitId)))
  const file = async (agentId: string, exitId: string, what: string) => { const response = await exitFile.GET(request(`employees/${agentId}/exit/${exitId}/file?what=${what}`), of(agentId, exitId)); return { status: response.status, bytes: Buffer.from(await response.arrayBuffer()) } }
  const order = (over: Record<string, unknown> = {}) => ({ how: "paper", reason: "own", lastDay: day(6), noticeOn: day(-20), ground: "", article: "", number: "1-X", issuedOn: day(0), items: ["Noutbuk", "Ofisin açarı"], ...over })
  const cardOf = (agentId: string) => bypass(async () => {
    const card = await prisma.mtmAgent.findUniqueOrThrow({ where: { id: agentId }, select: { status: true, userId: true } })
    const user = card.userId ? await prisma.user.findUniqueOrThrow({ where: { id: card.userId }, select: { isActive: true } }) : null
    return { status: card.status as string, signIn: user?.isActive ?? null }
  })
  const events = (agentId: string) => bypass(() => prisma.$queryRaw<Array<{ kind: string }>>`SELECT kind::text AS kind FROM workforce_employment_events WHERE "agentId" = ${agentId} ORDER BY "effectiveAt"`).then(rows => rows.map(row => row.kind))
  const signAll = (documentId: string) => bypass(async () => {
    const envelope = await prisma.esignEnvelope.findFirstOrThrow({ where: { signDocumentId: documentId, status: { in: ["sent", "in_progress"] } } })
    await prisma.esignSigner.updateMany({ where: { envelopeId: envelope.id }, data: { status: "signed", signedAt: new Date() } })
    await prisma.esignEnvelope.update({ where: { id: envelope.id }, data: { status: "completed", completedAt: new Date() } })
  })

  beforeAll(async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: NOON })
    uploads.root = mkdtempSync(join(tmpdir(), "exits-"))
    sql(adminUrl!, `CREATE ROLE "${scratch!.role}" LOGIN PASSWORD 'exits-fixture-only' NOSUPERUSER NOBYPASSRLS`); createdRole = true
    sql(adminUrl!, `CREATE DATABASE "${scratch!.name}"`); createdDb = true
    const schemaFile = join(mkdtempSync(join(tmpdir(), "exits-schema-")), "schema.prisma")
    writeFileSync(schemaFile, readFileSync("prisma/schema.prisma", "utf8").split("\n").filter(line => !/Unsupported\("vector/.test(line)).join("\n"))
    const cli = createRequire(import.meta.url).resolve("prisma/build/index.js")
    const pushed = spawnSync(process.execPath, [cli, "db", "push", "--schema", schemaFile, "--skip-generate"], { env: { ...process.env, DATABASE_URL: scratch!.adminDb }, encoding: "utf8", timeout: 180_000, maxBuffer: 1024 * 1024 })
    if (pushed.status !== 0) throw new Error(`Exits fixture schema push failed: ${String(pushed.stderr).slice(-600)}`)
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
    ;({ runEmploymentExits: runExits } = await import("@/lib/mtm/employment-exits-store"))
    employees = await import("@/lib/mtm/attendance-employee-store")
    exits = await import("@/app/api/v1/mtm/attendance/employees/[agentId]/exit/route")
    preview = await import("@/app/api/v1/mtm/attendance/employees/[agentId]/exit/preview/route")
    exit = await import("@/app/api/v1/mtm/attendance/employees/[agentId]/exit/[exitId]/route")
    exitFile = await import("@/app/api/v1/mtm/attendance/employees/[agentId]/exit/[exitId]/file/route")
    payRoute = await import("@/app/api/v1/mtm/attendance/positions/pay/route")
    paySettings = await import("@/app/api/v1/mtm/attendance/positions/settings/route")
    documents = await import("@/app/api/v1/mtm/attendance/documents/route")
    sendRoute = await import("@/app/api/v1/mtm/attendance/employees/[agentId]/documents/route")
    settlement = await import("@/app/api/v1/mtm/attendance/employees/[agentId]/exit/[exitId]/settlement/route")
    const { USER_HIDEABLE_MODULE_IDS } = await import("@/lib/user-module-access")
    await bypass(async () => {
      for (const orgId of ["exit-a", "exit-b"]) {
        await prisma.organization.create({ data: { id: orgId, name: `Nümunə ${orgId} MMC`, slug: orgId, modules: { "route-field": true, personnel: true }, settings: { timezone: "Asia/Baku", language: "az", invoice: { defaultCurrency: "AZN", signerName: "Rauf Səfərov", signerTitle: "Direktor" } } } })
        await prisma.mtmSetting.create({ data: { organizationId: orgId, key: "attendanceEnabled", value: true } })
      }
      const user = (id: string, role: string, over: Record<string, unknown> = {}, organizationId = "exit-a") => prisma.user.create({ data: { id, organizationId, email: `${id}@example.test`, name: id === "exit-admin" ? "Rauf Səfərov" : id === "exit-hr" ? "Aytən Quliyeva" : id, role, passwordHash: "unusable-fixture-hash", ...over } })
      await user("exit-admin", "admin"); await user("exit-hr", "manager", { mtmAttendanceAll: true }); await user("exit-foreign", "admin", {}, "exit-b")
      const office = { hiddenModules: [...USER_HIDEABLE_MODULE_IDS] }
      for (const id of ["elcin", "gunel", "orxan", "vusal", "nigar"]) await user(`exit-${id}-user`, "viewer", office)
      await user("exit-seller-user", "sales")
      await prisma.mtmDepartment.create({ data: { id: "exit-money", organizationId: "exit-a", name: "Mühasibatlıq" } })
      const base = { organizationId: "exit-a", attendanceParticipant: true, status: "ACTIVE" as const, role: "EMPLOYEE" as const, createdAt: at(-900) }
      await prisma.mtmAgent.createMany({ data: [
        { ...base, id: "exit-elcin", name: "Elçin Babayev", position: "Mühasib", departmentId: "exit-money", userId: "exit-elcin-user", phone: "+994501234567", email: "elcin@example.test" },
        { ...base, id: "exit-gunel", name: "Günel Həsənova", position: "Satış meneceri", userId: "exit-gunel-user", email: "gunel@example.test" },
        { ...base, id: "exit-orxan", name: "Orxan Əliyev", position: "Anbardar", userId: "exit-orxan-user", email: "orxan@example.test" },
        { ...base, id: "exit-vusal", name: "Vüsal Kərimov", position: "Sürücü", userId: "exit-vusal-user" },
        { ...base, id: "exit-seller", name: "Rəna Salmanova", position: "Satış meneceri", userId: "exit-seller-user", email: "rena@example.test" },
        { ...base, id: "exit-nigar", name: "Nigar Səfərli", position: "Dizayner", userId: "exit-nigar-user", email: "nigar@example.test" },
        { ...base, id: "exit-hr-card", name: "Aytən Quliyeva", position: "Kadrlar", userId: "exit-hr", email: "hr@example.test" },
        { ...base, id: "exit-new", name: "Fərid Abbasov", email: "ferid@example.test" },
        { ...base, id: "exit-foreign-card", organizationId: "exit-b", name: "Başqa Şirkət" },
      ] })
    })
    // Hired as the card's own form writes it.
    const actor = { organizationId: "exit-a", userId: "exit-admin", principalType: "session" as const }
    for (const id of ["exit-elcin", "exit-gunel", "exit-orxan", "exit-vusal", "exit-seller", "exit-nigar", "exit-hr-card"])
      await tenant("exit-a", () => prisma.$transaction((tx: Parameters<typeof employees.recordAttendanceInitialHire>[0]) => employees.recordAttendanceInitialHire(tx, actor, id, day(-800), "Asia/Baku")))
  }, 240_000)
  afterAll(async () => {
    vi.useRealTimers()
    await prisma?.$disconnect()
    if (createdDb) sql(adminUrl!, `DROP DATABASE "${scratch!.name}" WITH (FORCE)`)
    if (createdRole) sql(adminUrl!, `DROP ROLE "${scratch!.role}"`)
  })

  it("starts with what the form needs, and says at the field what is wrong", async () => {
    hr()
    expect(await page("exit-elcin")).toMatchObject({ hiredOn: day(-800), dismissed: false, own: false, crmUser: false, editable: true, position: "Mühasib", unit: "Mühasibatlıq", exit: null, cancelled: [], nextNumber: "1-X", reachable: true, companySigners: [{ name: "Aytən Quliyeva" }, { name: "Rauf Səfərov" }] })
    expect((await page("exit-elcin")).items).toHaveLength(5)
    expect(await write("exit-elcin", order({ lastDay: "" }))).toMatchObject({ status: 400, body: { code: "MTM_ATTENDANCE_EXIT_INVALID", problem: "lastDay:required" } })
    expect(await write("exit-elcin", order({ reason: "breach" }))).toMatchObject({ status: 400, body: { problem: "ground:required" } })
    // Nobody knows since when the person works: the hire date is written first.
    expect(await write("exit-new", order())).toMatchObject({ status: 409, body: { code: "MTM_ATTENDANCE_EMPLOYEE_HIRE_REQUIRED" } })
    expect(await write("exit-hr-card", order())).toMatchObject({ status: 403, body: { code: "MTM_ATTENDANCE_EXIT_OWN" } })
    expect((await page("exit-hr-card")).editable).toBe(false)
    const shown = await preview.POST(request("employees/exit-elcin/exit/preview", "POST", order()), of("exit-elcin"))
    expect((await PDFDocument.load(Buffer.from(await shown.arrayBuffer()))).getPageCount()).toBe(1)
    expect(await bypass(() => prisma.mtmEmploymentExit.count())).toBe(0)
  })

  it("writes the order sealed, keeps the person at work, and the journal does not say why", async () => {
    hr()
    const written = await write("exit-elcin", order({ reason: "breach", noticeOn: "", ground: "İzahat vərəqi alınıb" }))
    expect(written, JSON.stringify(written.body)).toMatchObject({ status: 201, body: { data: { state: "ahead", documentId: null } } })
    const row = await bypass(() => prisma.mtmEmploymentExit.findFirstOrThrow({ where: { agentId: "exit-elcin" } }))
    expect(row.details).toMatch(/^v2:\d+:/); expect(row.details).not.toContain("İzahat")
    const journal = JSON.stringify(await bypass(() => prisma.mtmAuditLog.findMany({ where: { entity: "mtm_employment_exit" }, select: { newData: true } })))
    expect(journal).toContain("1-X"); expect(journal).not.toMatch(/breach|İzahat/)
    expect(await cardOf("exit-elcin")).toEqual({ status: "ACTIVE", signIn: true }); expect(await events("exit-elcin")).toEqual(["HIRE"])
    // One leaving at a time, one number a year; the company's own list is what the next form starts with.
    expect(await write("exit-elcin", order({ number: "2-X" }))).toMatchObject({ status: 409, body: { code: "MTM_ATTENDANCE_EXIT_OPEN" } })
    expect(await write("exit-gunel", order())).toMatchObject({ status: 409, body: { problem: "number:taken" } })
    expect(await page("exit-gunel")).toMatchObject({ nextNumber: "2-X", items: ["Noutbuk", "Ofisin açarı"] })
    expect(() => sql(scratch!.adminDb, `UPDATE mtm_employment_exits SET "lastDay" = "lastDay" + 1`)).toThrow(/not rewritten/)
  })

  it("cancels an order while the person still works, and takes the link back", async () => {
    hr()
    const ahead = (await page("exit-elcin")).exit!
    expect(await act("exit-elcin", ahead.id, { action: "cancel", reason: " " })).toMatchObject({ status: 400, body: { problem: "reason:required" } })
    expect((await act("exit-elcin", ahead.id, { action: "cancel", reason: "Qalmağa razılaşdıq" })).status).toBe(200)
    expect(await page("exit-elcin")).toMatchObject({ exit: null, cancelled: [{ state: "cancelled", cancelReason: "Qalmağa razılaşdıq", number: "1-X" }] })
    // Sent to sign: the director first, then the person; a cancelled order asks nobody any more.
    admin()
    const director = (await page("exit-elcin")).companySigners.find(one => one.name === "Rauf Səfərov")!.id
    const sent = await write("exit-elcin", order({ how: "send", number: "2-X", companySignerId: director }))
    expect(sent, JSON.stringify(sent.body)).toMatchObject({ status: 201, body: { data: { firstSigner: "Rauf Səfərov", delivery: { email: "sent" } } } })
    const open = (await page("exit-elcin")).exit!
    expect(open).toMatchObject({ document: { status: "waiting", waitingFor: "Rauf Səfərov" }, signed: null })
    expect((await json(await documents.GET(request("documents"), {}))).body.data.documents[0]).toMatchObject({ source: "exit", employee: { id: "exit-elcin" } })
    expect(await act("exit-elcin", open.id, { action: "send", companySignerId: director })).toMatchObject({ status: 409, body: { code: "MTM_ATTENDANCE_DOCUMENT_ALREADY_SENT" } })
    expect((await act("exit-elcin", open.id, { action: "cancel", reason: "Səhv gün" })).status).toBe(200)
    expect(await bypass(() => prisma.esignEnvelope.findFirstOrThrow({ where: { signDocumentId: open.document!.id }, select: { status: true } }))).toEqual({ status: "voided" })
  })

  it("closes the card and the sign-in the day after the last one, once, signed or not", async () => {
    admin()
    const director = (await page("exit-elcin")).companySigners.find(one => one.name === "Rauf Səfərov")!.id
    const sent = await write("exit-elcin", order({ how: "send", number: "3-X", companySignerId: director, items: ["Noutbuk", "Ofisin açarı", "Möhür"] })), { id, documentId } = sent.body.data
    await signAll(documentId)
    expect((await page("exit-elcin")).exit).toMatchObject({ state: "ahead", signed: "code" })
    // Signed by both, only an administrator takes it back.
    hr(); expect(await act("exit-elcin", id, { action: "cancel", reason: "Qalır" })).toMatchObject({ status: 403, body: { code: "MTM_ATTENDANCE_EXIT_ADMIN_ONLY" } })
    expect((await write("exit-orxan", order({ number: "4-X", reason: "agreed" }))).status).toBe(201)
    // Till the end of the last day in Baku nothing changes.
    expect((await tick(at(6, 11.9))).applied).toBe(0)
    expect(await cardOf("exit-elcin")).toEqual({ status: "ACTIVE", signIn: true })
    const both = await Promise.all([tick(at(6, 12.2)), tick(at(6, 12.2))])
    expect(both[0].applied + both[1].applied).toBe(2)
    for (const agentId of ["exit-elcin", "exit-orxan"]) {
      expect(await cardOf(agentId)).toEqual({ status: "INACTIVE", signIn: false }); expect(await events(agentId)).toEqual(["HIRE", "TERMINATION"])
    }
    expect((await tick(at(7))).applied).toBe(0)
    // The end of the employment is the last working day itself, in the name of who wrote the order.
    const detail = await tenant("exit-a", () => employees.readAttendanceEmployee({ organizationId: "exit-a", userId: "exit-admin", principalType: "session" }, "exit-elcin"))
    expect(detail.employee.history.at(-1)).toMatchObject({ kind: "TERMINATION", date: day(6), byName: "Rauf Səfərov" })
    expect(await bypass(() => prisma.auditLog.count({ where: { organizationId: "exit-a", entityId: "exit-elcin-user", action: "user_updated" } }))).toBe(1)
    const left = await page("exit-elcin")
    expect(left).toMatchObject({ dismissed: true, leftOn: day(6), exit: { id, state: "left" } })
    expect(await act("exit-elcin", id, { action: "cancel", reason: "Qalır" })).toMatchObject({ status: 409, body: { code: "MTM_ATTENDANCE_EXIT_LEFT" } })
    expect(await write("exit-elcin", order({ number: "9-X" }))).toMatchObject({ status: 409, body: { code: "MTM_ATTENDANCE_EXIT_LEFT" } })
    // The order nobody signed is signed on paper afterwards.
    const orxan = (await page("exit-orxan")).exit!
    expect(await act("exit-orxan", orxan.id, { action: "paper", signedOn: day(1) })).toMatchObject({ status: 400, body: { problem: "issuedOn:range" } })
    expect((await act("exit-orxan", orxan.id, { action: "paper", signedOn: day(0) })).status).toBe(200)
    expect((await page("exit-orxan")).exit).toMatchObject({ state: "left", signed: "paper", signedOn: day(0) })
  })

  it("keeps the handover list: who took what over and when", async () => {
    hr()
    const { exit: left } = await page("exit-elcin"), [laptop, keys, stamp] = left!.items
    expect((await act("exit-elcin", left!.id, { action: "handover", itemId: laptop.id, done: true })).body.data.items[0]).toEqual({ ...laptop, doneOn: day(0), doneBy: "Aytən Quliyeva" })
    expect(await act("exit-elcin", left!.id, { action: "handover", remove: laptop.id })).toMatchObject({ status: 409, body: { code: "MTM_ATTENDANCE_EXIT_ITEM_DONE" } })
    expect((await act("exit-elcin", left!.id, { action: "handover", remove: stamp.id })).body.data.items).toHaveLength(2)
    expect((await act("exit-elcin", left!.id, { action: "handover", add: "Korporativ kart" })).body.data.items.map((one: { text: string }) => one.text)).toEqual(["Noutbuk", "Ofisin açarı", "Korporativ kart"])
    expect(await act("exit-elcin", left!.id, { action: "handover", add: "noutbuk" })).toMatchObject({ status: 400, body: { problem: "items:required" } })
    // Two people at the list at once: neither mark is lost.
    const card = (await page("exit-elcin")).exit!.items[2]
    await Promise.all([act("exit-elcin", left!.id, { action: "handover", itemId: keys.id, done: true }), act("exit-elcin", left!.id, { action: "handover", itemId: card.id, done: true })])
    expect((await page("exit-elcin")).exit!.items.every(one => one.doneOn === day(0))).toBe(true)
    expect((await PDFDocument.load((await file("exit-elcin", left!.id, "handover")).bytes)).getPageCount()).toBe(1)
  })

  it("gives the accountant the salaries, the timesheet and the unused leave, and hides sums from who may not see them", async () => {
    admin()
    expect((await json(await payRoute.POST(request("positions/pay", "POST", { from: day(-100), people: [{ agentId: "exit-gunel", pay: "1 300" }] }), {}))).status).toBe(201)
const { saveLeaveEntitlement } = await import("@/lib/mtm/leave-store")
    await tenant("exit-a", () => saveLeaveEntitlement({ organizationId: "exit-a", userId: "exit-admin", principalType: "session" }, { requestId: randomUUID(), agentId: "exit-gunel", expectedVersion: 0, baseDays: null, extraDays: 4, opening: { usedDays: 10, carryDays: 2 }, reason: "LeadDrive-dan əvvəl" }))
    const { body } = await write("exit-gunel", order({ number: "5-X", reason: "cut", noticeOn: day(-30), lastDay: day(3) })), { id } = body.data
    sheets.seen.length = 0
    expect((await PDFDocument.load((await file("exit-gunel", id, "settlement")).bytes)).getPageCount()).toBe(1)
    const text = sheets.seen[0] as SettlementText, section = (heading: string) => text.sections.find(one => one.heading.startsWith(heading))!
    expect(section("Aylıq").rows).toEqual([[expect.stringContaining(" – "), "1 300,00 AZN"]])
    // 21 and 4 of this work year, 2 left from before, 10 taken before LeadDrive.
    expect(section("Məzuniyyət").rows).toContainEqual(["Əsas + əlavə gün", "21 + 4"]); 
    // Due on the last day — a part of the year's 25, not all of it —, and the card says the same number.
    const due = (await json(await exits.GET(request("employees/exit-gunel/exit"), of("exit-gunel")))).body.data.leaveLeft as number, words = String(Math.abs(due)).replace(".", ",")
    expect(due).toBeLessThan(17); expect(section("Məzuniyyət").rows).toContainEqual(["Son iş gününə qalıq", due < 0 ? `${words} gün qabaqcadan istifadə edib` : `${words} gün`])
    expect((await json(await paySettings.PUT(request("positions/settings", "PUT", { payAdminOnly: true }), {}))).status).toBe(200)
    hr(); await file("exit-gunel", id, "settlement")
    expect(JSON.stringify(sheets.seen[1])).not.toContain("300,00")
    expect((await file("exit-gunel", id, "order")).status).toBe(200); expect((await file("exit-gunel", id, "secret")).status).toBe(404)
    // What was opened is in the journal.
    expect(await bypass(() => prisma.mtmAuditLog.count({ where: { action: "MTM_ATTENDANCE_DOCUMENT_OPENED", entityId: id } }))).toBe(3)
  })

  it("counts the final settlement from what the CRM knows, keeps it sealed, and prints the same sums on the sheet", async () => {
    admin()
    expect((await json(await paySettings.PUT(request("positions/settings", "PUT", { payAdminOnly: false }), {}))).status).toBe(200)
    expect((await json(await payRoute.POST(request("positions/pay", "POST", { from: day(-500), people: [{ agentId: "exit-nigar", pay: "1 300" }] }), {}))).status).toBe(201)
    // A bonus both have signed, paid with the last month's salary.
    const lastDay = day(3), from = (await json(await sendRoute.GET(request("employees/exit-nigar/documents"), of("exit-nigar")))).body.data.templates
    const bonus = await json(await sendRoute.POST(request("employees/exit-nigar/documents", "POST", { source: "template", templateKey: "bonus", fields: { ...from.bonus, amount: "150", month: lastDay.slice(0, 7), reason: "Yeni kampaniya" } }), of("exit-nigar")))
    expect(bonus, JSON.stringify(bonus.body)).toMatchObject({ status: 201 }); await signAll(bonus.body.data.documentId)
    // The last day itself is a day of leave.
    await bypass(() => prisma.mtmHrmRequest.create({ data: { id: randomUUID(), organizationId: "exit-a", agentId: "exit-nigar", clientRequestId: randomUUID(), type: "LEAVE", reason: "", status: "APPROVED", startDate: new Date(`${lastDay}T00:00:00Z`), endDate: new Date(`${lastDay}T00:00:00Z`), submittedAt: new Date(NOON), decidedAt: new Date(NOON),
      attendanceDetails: { version: 1, kind: "ANNUAL_LEAVE", unit: "DAYS", startTime: null, endTime: null, timezone: "Asia/Baku", dayKind: defaultAttendanceDayKinds(name => ({ az: name, ru: name, en: name })).find(one => one.key === "ANNUAL_LEAVE")!, attachmentIds: [], submissionHash: "0".repeat(64) } } }))
    const { id } = (await write("exit-nigar", order({ number: "10-X", lastDay }))).body.data
    const read = async () => json(await settlement.GET(request(`employees/exit-nigar/exit/${id}/settlement`), of("exit-nigar", id)))
    const save = async (body: unknown) => json(await settlement.POST(request(`employees/exit-nigar/exit/${id}/settlement`, "POST", body), of("exit-nigar", id)))

    hr()
    const opened = (await read()).body.data as SettlementPage
    expect(opened).toMatchObject({ currency: "AZN", saved: null, version: null, exit: { reason: "own", hiredOn: day(-800), lastDay }, draft: { salary: "1300", average: "1300", overusedDays: "", extra: [{ name: "Mükafat, əmr № 1-P", cents: "150", taxed: true }], held: [], paidOn: lastDay }, leave: { known: true } })
    // A day of it by the average is 1 300 : 30,4; by the salary — one working day of the month, if it is one.
    const working = ![0, 6].includes(new Date(`${lastDay}T00:00:00Z`).getUTCDay())
    expect(opened.last.taken).toEqual({ days: 1, cents: Math.max(4276, working ? Math.round(130_000 / Number(opened.draft.monthDays)) : 0), name: `Məzuniyyət haqqı, ${lastDay.split("-").reverse().join(".")}` })
    // It is offered, never put into the sum by itself: it may have been paid before it began.
    expect(JSON.stringify(opened.draft)).not.toContain("Məzuniyyət haqqı")
    expect(opened.draft.months).toHaveLength(12); expect(opened.draft.months.every(one => one.cents === "1300" && !one.skip)).toBe(true)
    // Two whole work years of 21 days, a day of the oldest taken on the last one, and the part of the third.
    expect(opened.draft.leave.map(one => one.from)).toEqual(opened.leave.years.map(one => one.from)); expect(opened.draft.leave.slice(0, 2).map(one => one.days)).toEqual(["20", "21"])
    expect((await json(await exits.GET(request("employees/exit-nigar/exit"), of("exit-nigar")))).body.data.leaveLeft, "the top of the card and the calculation").toBeCloseTo(opened.draft.leave.reduce((sum, one) => sum + Number(one.days.replace(",", ".")), 0), 2)
    expect(Number(opened.draft.monthDays)).toBeGreaterThanOrEqual(20); expect(Number(opened.draft.workedDays)).toBeLessThanOrEqual(Number(opened.draft.monthDays))

    // The rates of a year end with it: here the accountant writes what is withheld.
    const draft = { ...opened.draft, taxes: "hand" as const, hand: { incomeTax: "50", social: "90,10", unemployment: "5", medical: "20" }, held: [{ name: "Avans", cents: "400" }] }
    expect(await save({ draft: { ...draft, salary: "" }, version: null })).toMatchObject({ status: 400, body: { code: "MTM_ATTENDANCE_SETTLEMENT_INVALID", problem: "salary:required" } })
    const { input, problems } = readSettlementInput(draft, opened.exit, "AZN"), counted = calculateSettlement(input, opened.exit)
    expect(problems).toEqual([])
    const saved = await save({ draft, version: null })
    expect(saved, JSON.stringify(saved.body)).toMatchObject({ status: 200, body: { data: { net: counted.net } } })
    expect(counted.net).toBe(counted.gross! - 16_510 - 40_000)
    const row = await bypass(() => prisma.mtmEmploymentExit.findUniqueOrThrow({ where: { id } }))
    expect(row.settlement).toMatch(/^v2:\d+:/); expect(row.settledBy).toBe("exit-hr")
    expect(() => sql(scratch!.adminDb, `UPDATE mtm_employment_exits SET settlement = '{"net":1}' WHERE id = '${id}'`)).toThrow(/settlement_check/)
    expect(() => sql(scratch!.adminDb, `UPDATE mtm_employment_exits SET "settledBy" = NULL WHERE id = '${id}'`)).toThrow(/settled_check/)
    expect((await read()).body.data).toMatchObject({ version: saved.body.data.version, saved: { by: "Aytən Quliyeva", stale: false, result: { net: counted.net }, draft: { held: [{ name: "Avans", cents: "400" }] } } })
    expect((await page("exit-nigar")).exit!.settled).toEqual({ on: day(0), net: { cents: counted.net, currency: "AZN" } })

    // The sheet carries the same sums on one paper with the facts.
    sheets.seen.length = 0
    expect((await PDFDocument.load((await file("exit-nigar", id, "settlement")).bytes)).getPageCount()).toBeLessThanOrEqual(2)
    expect((sheets.seen[0] as SettlementText).counted!.lines.at(-1)).toMatchObject({ label: "Ödəniləcək, AZN", sum: payText(counted.net!) })
    // Somebody who has not seen it does not write over it; of two at once one is kept.
    expect(await save({ draft, version: null })).toMatchObject({ status: 409, body: { code: "MTM_ATTENDANCE_SETTLEMENT_STALE" } })
    const both = await Promise.all(["450", "500"].map(cents => save({ draft: { ...draft, held: [{ name: "Avans", cents }] }, version: saved.body.data.version })))
    expect(both.map(one => one.status).sort()).toEqual([200, 409])

    // A salary corrected afterwards: the kept sums stay as they were, and the page says they are to be counted again.
    admin()
    expect((await json(await payRoute.POST(request("positions/pay", "POST", { from: day(-500), people: [{ agentId: "exit-nigar", pay: "1 400" }] }), {}))).status).toBe(201)
    expect((await read()).body.data).toMatchObject({ draft: { salary: "1400" }, saved: { stale: true, draft: { salary: "1300" } } })
    // Who may not see salaries neither counts nor reads the sums, not on the sheet either.
    expect((await json(await paySettings.PUT(request("positions/settings", "PUT", { payAdminOnly: true }), {}))).status).toBe(200)
    hr()
    expect(await read()).toMatchObject({ status: 403, body: { code: "MTM_ATTENDANCE_PAY_FORBIDDEN" } }); expect((await save({ draft, version: null })).status).toBe(403)
    expect(await page("exit-nigar")).toMatchObject({ seesPay: false, exit: { settled: { on: day(0), net: null } } })
    sheets.seen.length = 0; await file("exit-nigar", id, "settlement"); expect((sheets.seen[0] as SettlementText).counted).toBeNull()

    admin()
    const { version } = (await read()).body.data
    expect(await save({ clear: true, version })).toMatchObject({ status: 200, body: { data: { version: null, net: null } } })
    expect((await page("exit-nigar")).exit!.settled).toBeNull()
    const journal = await bypass(() => prisma.mtmAuditLog.findMany({ where: { entityId: id, action: { startsWith: "MTM_ATTENDANCE_SETTLEMENT" } }, orderBy: { createdAt: "asc" }, select: { action: true, newData: true } }))
    expect(journal.map((one: { action: string }) => one.action.slice(26))).toEqual(["SAVED", "SAVED", "CLEARED"]); expect(withoutIds(journal)).not.toMatch(/1300|1400|net|cents/)
    expect((await act("exit-nigar", id, { action: "cancel", reason: "Qalır" })).status).toBe(200)
    expect(await save({ draft, version: null })).toMatchObject({ status: 409, body: { code: "MTM_ATTENDANCE_EXIT_CANCELLED" } })
    as("exit-foreign", "admin", "exit-b"); expect((await read()).status).toBe(404)
  })

  it("leaves the account of the CRM to its own settings, and says so", async () => {
    admin()
    expect(await page("exit-seller")).toMatchObject({ crmUser: true, editable: true })
    // The last day is over already: the order closes the card at once.
    const written = await write("exit-seller", order({ number: "6-X", lastDay: day(-1) }))
    expect(written.body.data).toMatchObject({ state: "left" })
    expect(await cardOf("exit-seller")).toEqual({ status: "INACTIVE", signIn: true })
    expect(await page("exit-seller")).toMatchObject({ dismissed: true, crmUser: true })
  })

  it("closes today's leaver without waiting for midnight, and not before the last day", async () => {
    admin()
    const early = (await page("exit-gunel")).exit!
    expect(await act("exit-gunel", early.id, { action: "close" })).toMatchObject({ status: 409, body: { code: "MTM_ATTENDANCE_EXIT_TOO_EARLY" } })
    const { id } = (await write("exit-vusal", order({ number: "7-X", lastDay: day(0) }))).body.data
    expect(await cardOf("exit-vusal")).toEqual({ status: "ACTIVE", signIn: true })
    expect((await act("exit-vusal", id, { action: "close" })).body.data).toEqual({ id, state: "left" })
    expect(await cardOf("exit-vusal")).toEqual({ status: "INACTIVE", signIn: false })
  })

  it("lets a person who came back leave again, and an old order closes nothing", async () => {
    admin()
    const actor = { organizationId: "exit-a", userId: "exit-admin", principalType: "session" as const }
    const history = (await tenant("exit-a", () => employees.readAttendanceEmployee(actor, "exit-seller"))).employee.history
    await tenant("exit-a", () => employees.recordAttendanceEmployment(actor, { clientRequestId: randomUUID(), agentId: "exit-seller", kind: "REHIRE", date: day(0), previousEventId: history.at(-1)!.id, reason: "Qayıtdı" }))
    await bypass(() => prisma.mtmAgent.update({ where: { id: "exit-seller" }, data: { status: "ACTIVE" } }))
    expect(await page("exit-seller")).toMatchObject({ dismissed: false, hiredOn: day(0), exit: null })
    // Two presses at once write one order.
    const twice = await Promise.all([write("exit-seller", order({ number: "8-X", reason: "agreed" })), write("exit-seller", order({ number: "9-X", reason: "agreed" }))])
    expect(twice.map(one => one.status).sort()).toEqual([201, 409])
    expect(twice.find(one => one.status === 409)!.body.code).toBe("MTM_ATTENDANCE_EXIT_OPEN")
  })

  it("shows nothing to another organization, and goes with the company", async () => {
    as("exit-foreign", "admin", "exit-b")
    expect((await exits.GET(request("employees/exit-elcin/exit"), of("exit-elcin"))).status).toBe(404)
    expect(await tenant("exit-b", () => prisma.mtmEmploymentExit.count())).toBe(0)
    await bypass(async () => { await prisma.$executeRaw`SELECT set_config('app.work_history_purge', 'on', false)`; expect(await prisma.mtmEmploymentExit.count({ where: { organizationId: "exit-a" } })).toBeGreaterThan(5) })
    const keys = await bypass(() => prisma.$queryRaw<Array<{ rule: string }>>`SELECT confdeltype::text AS rule FROM pg_constraint WHERE conrelid = 'mtm_employment_exits'::regclass AND contype = 'f'`)
    expect(keys.map(key => key.rule)).toEqual(["c", "c"])
  })
})
