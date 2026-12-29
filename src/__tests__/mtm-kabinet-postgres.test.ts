/**
 * «Kabinetim» — the employee's own page from a computer — on a real Postgres (owner 2026-12-20, step 3 of the mock
 * «Панель, карточка сотрудника, SİMA»: «Начинай шаг 3»). The kabinet routes, Time's own sign-in handler behind them
 * and HR's document route, connected as an application role without BYPASSRLS; only HR's browser session, the mail
 * and the rate limiter are stood in.
 *
 *  - The person signs in with Time's number and password. The token goes into an httpOnly, SameSite=Strict cookie
 *    sent only to the kabinet's routes — never into the answer the page reads. A wrong password is refused by Time's
 *    own check; a field agent gets nothing; a write from another site writes nothing.
 *  - The panel says who the person is, their day, what waits for them; a request sent from it is Time's request,
 *    seen in the list and taken back.
 *  - A document HR sent waits in «İmzala» when it is the person's turn: the kabinet mints a fresh signing link for
 *    their own signer row (the WhatsApp one stops working), and refuses while somebody from the company signs first.
 *    A signed one gives the «download my copy» link. Another person's or another company's document is not found.
 *  - The file is shown read-only, the numbers masked.
 *  - A password changed elsewhere ends the kabinet on the next request, and clears the cookie.
 *  - Step 3b: «Tabelim» gives the month HR's own employee page counts; «Əməkdaşlar» lists the company with the work
 *    phone HR wrote on the card and never the sign-in number; «Komandanın təqvimi» shows the department's approved
 *    leave and nothing else; «Rəhbərlər üçün» is a manager's only as far as the CRM lets them — their line's
 *    requests to decide (by the Time app's own rule: a note to refuse, a stale screen refused, never one's own or
 *    another line's) and their people today. An employee has no such block and gets 403 on its routes.
 *
 * People and numbers are invented. Runs with MTM_ATTENDANCE_TEST_DATABASE_URL (an admin connection); CI runs it in
 * `static-checks` and in the deploy with the other Personnel database tests («MTM attendance database gate»).
 */
import { spawnSync } from "node:child_process"
import { createRequire } from "node:module"
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { tmpdir } from "node:os"
import { randomUUID } from "node:crypto"
import bcrypt from "bcryptjs"
import { NextRequest } from "next/server"
import { PDFDocument } from "pdf-lib"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"
import { dossierBody, emptyDossier } from "@/lib/mtm/employee-dossier"

const adminUrl = process.env.MTM_ATTENDANCE_TEST_DATABASE_URL
if (!adminUrl && process.env.MTM_ATTENDANCE_DB_GATE === "required") throw new Error("MTM_ATTENDANCE_TEST_DATABASE_URL is required")
const scratch = vi.hoisted(() => {
  const admin = process.env.MTM_ATTENDANCE_TEST_DATABASE_URL
  if (!admin) return null
  const name = `mtm_kabinet_${process.pid}_${Date.now()}`, role = `${name}_app`
  const db = new URL(admin); db.pathname = `/${name}`
  const app = new URL(db); app.username = role; app.password = "kabinet-fixture-only"
  process.env.DATABASE_URL = app.toString()
  process.env.TENANT_PII_MASTER_KEY = "0123456789abcdef".repeat(4) // gitleaks:allow — synthetic test key
  process.env.ESIGN_SECRET = "kabinet-esign-secret-fixture-only-0123456789" // gitleaks:allow — synthetic
  process.env.NEXTAUTH_SECRET ||= "kabinet-nextauth-secret-fixture-only-0123456789" // gitleaks:allow — synthetic
  process.env.NEXT_PUBLIC_BASE_URL = "https://app.example.test"
  return { name, role, adminDb: db.toString() }
})
// HR's browser session, for sending the documents the kabinet then shows.
const caller = vi.hoisted(() => ({ orgId: "kab-a", userId: "kab-admin", role: "admin", principalType: "session" as const }))
vi.mock("@/lib/api-auth", async original => ({ ...await original<typeof import("@/lib/api-auth")>(),
  getSession: vi.fn(), requireSessionAuth: vi.fn(),
  requireAuth: async () => ({ ...caller, email: "fixture@example.test", name: "Fixture" }) }))
vi.mock("@/lib/tenant-capability-access", async original => ({ ...await original<typeof import("@/lib/tenant-capability-access")>(),
  requireTenantCapabilityAccessResponse: async () => null, getTenantCapabilityAccess: async () => ({ allowed: true }) }))
// Limits are not what is tested here; every request is let through.
vi.mock("@/lib/public-abuse-guard", async original => ({ ...await original<typeof import("@/lib/public-abuse-guard")>(),
  consumePublicRateLimit: async () => ({ allowed: true, retryAfterSeconds: 0, unavailable: false }) }))
const uploads = vi.hoisted(() => ({ root: "" }))
vi.mock("@/lib/runtime-paths", async original => {
  const actual = await original<typeof import("@/lib/runtime-paths")>()
  const nodePath = await import("node:path")
  return { ...actual, runtimePrivateUploadDirectory: (subdir: string) => nodePath.join(uploads.root, subdir) }
})
// No WhatsApp number on this host: signing links go by e-mail, without a code.
vi.mock("@/lib/mtm/whatsapp-login-code", async original => ({ ...await original<typeof import("@/lib/mtm/whatsapp-login-code")>(), loginCodeSender: vi.fn(async () => null) }))
vi.mock("@/lib/email", () => ({ sendEmail: vi.fn(async () => ({ success: true })) }))
// What Time would be told, kept to look at: no push service here.
const pushes = vi.hoisted(() => [] as Array<{ organizationId: string; agentIds: readonly string[]; title: string; body: string; data?: Record<string, string> }>)
vi.mock("@/lib/mtm/push-notify", async original => ({ ...await original<typeof import("@/lib/mtm/push-notify")>(),
  notifyAgents: vi.fn(async (input: { organizationId: string; agentIds: readonly string[]; title: string; body: string; data?: Record<string, string> }) => {
    pushes.push({ organizationId: input.organizationId, agentIds: [...input.agentIds].sort(), title: input.title, body: input.body, data: input.data })
    return { sent: input.agentIds.length, failed: 0, retired: 0 }
  }) }))
vi.mock("@/lib/push-send", async original => ({ ...await original<typeof import("@/lib/push-send")>(), sendPushToUser: vi.fn(async () => ({ sent: 0, removed: 0 })) }))

function sql(url: string, statement: string) {
  const file = createRequire(import.meta.url).resolve("prisma/build/index.js")
  const result = spawnSync(process.execPath, [file, "db", "execute", "--url", url, "--stdin"], { input: statement, encoding: "utf8", timeout: 180_000, maxBuffer: 1024 * 1024 })
  if (result.status !== 0) throw new Error(`Kabinet fixture SQL failed: ${String(result.stderr || result.stdout).replace(/postgres(?:ql)?:\/\/[^\s]+/g, "[test database]")}`)
}
const pgDescribe = adminUrl ? describe : describe.skip
const KAB = "http://localhost/api/v1/public/kabinet"
const HR = "http://localhost/api/v1/mtm/attendance"
const TIME = "http://localhost/api/v2/mtm/mobile/route-field/attendance"
const PASSWORD = "Fictional-Kabinet-2026!"
const json = async (response: Response) => ({ status: response.status, body: await response.json() })
/**
 * A day counted from today in Baku, «YYYY-MM-DD» — the server's own today for these companies. The requests below
 * are dated by it and not by the calendar: an employee may not ask for days that touch a request of theirs already
 * waiting or approved, and Kamran's leave (today … +4) and his sick days (+30, +31) are counted from today. A request
 * on written days (5–6 April 2027) met them on 5–7 March and on 1–6 April 2027 and was refused, with no code changed.
 */
const fromToday = (days: number) => new Date(Date.now() + 4 * 3_600_000 + days * 86_400_000).toISOString().slice(0, 10)
const pdfOf = async () => { const made = await PDFDocument.create(); made.addPage([595.28, 841.89]); return Buffer.from(await made.save()) }

pgDescribe("«Kabinetim» on real PostgreSQL", () => {
  let prisma: typeof import("@/lib/prisma").prisma
  let bypass: typeof import("@/lib/rls-context").runWithRlsBypass
  let session: typeof import("@/app/api/v1/public/kabinet/session/route")
  let code: typeof import("@/app/api/v1/public/kabinet/code/route")
  let panel: typeof import("@/app/api/v1/public/kabinet/panel/route")
  let days: typeof import("@/app/api/v1/public/kabinet/days/route")
  let requests: typeof import("@/app/api/v1/public/kabinet/requests/route")
  let oneRequest: typeof import("@/app/api/v1/public/kabinet/requests/[id]/route")
  let documents: typeof import("@/app/api/v1/public/kabinet/documents/route")
  let sign: typeof import("@/app/api/v1/public/kabinet/documents/[id]/sign/route")
  let copy: typeof import("@/app/api/v1/public/kabinet/documents/[id]/copy/route")
  let myData: typeof import("@/app/api/v1/public/kabinet/my-data/route")
  let language: typeof import("@/app/api/v1/public/kabinet/language/route")
  let employeeDocs: typeof import("@/app/api/v1/mtm/attendance/employees/[agentId]/documents/route")
  let dossierRoute: typeof import("@/app/api/v1/mtm/attendance/employees/[agentId]/dossier/route")
  let month: typeof import("@/app/api/v1/public/kabinet/month/route")
  let colleagues: typeof import("@/app/api/v1/public/kabinet/colleagues/route")
  let teamLeave: typeof import("@/app/api/v1/public/kabinet/team-leave/route")
  let teamToday: typeof import("@/app/api/v1/public/kabinet/team/today/route")
  let approvals: typeof import("@/app/api/v1/public/kabinet/team/approvals/route")
  let decideRoute: typeof import("@/app/api/v1/public/kabinet/team/approvals/[id]/route")
  let employeeRoute: typeof import("@/app/api/v1/mtm/attendance/employees/[agentId]/route")
  let hrDecision: typeof import("@/app/api/v1/mtm/attendance/requests/[id]/decision/route")
  // «Kabinetim» in the Time app (step 4): the same stores, read with the Time token.
  let tPanel: typeof import("@/app/api/v2/mtm/mobile/route-field/attendance/panel/route")
  let tDocuments: typeof import("@/app/api/v2/mtm/mobile/route-field/attendance/documents/route")
  let tSign: typeof import("@/app/api/v2/mtm/mobile/route-field/attendance/documents/[id]/sign/route")
  let tCopy: typeof import("@/app/api/v2/mtm/mobile/route-field/attendance/documents/[id]/copy/route")
  let tMyData: typeof import("@/app/api/v2/mtm/mobile/route-field/attendance/my-data/route")
  let tMonth: typeof import("@/app/api/v2/mtm/mobile/route-field/attendance/month/route")
  let tColleagues: typeof import("@/app/api/v2/mtm/mobile/route-field/attendance/colleagues/route")
  let tTeamLeave: typeof import("@/app/api/v2/mtm/mobile/route-field/attendance/team-leave/route")
  let tTeamToday: typeof import("@/app/api/v2/mtm/mobile/route-field/attendance/team-today/route")
  let tApprovals: typeof import("@/app/api/v2/mtm/mobile/route-field/attendance/team-approvals/route")
  let tDecide: typeof import("@/app/api/v2/mtm/mobile/route-field/attendance/team-approvals/[id]/route")
  // «Elanlar və ad günləri» (step 6).
  let hrAnnouncements: typeof import("@/app/api/v1/mtm/attendance/announcements/route")
  let hrAnnouncement: typeof import("@/app/api/v1/mtm/attendance/announcements/[id]/route")
  let hrPolicy: typeof import("@/app/api/v1/mtm/attendance/policy/route")
  let kAnnouncements: typeof import("@/app/api/v1/public/kabinet/announcements/route")
  let kBirthday: typeof import("@/app/api/v1/public/kabinet/birthday/route")
  let tAnnouncements: typeof import("@/app/api/v2/mtm/mobile/route-field/attendance/announcements/route")
  let tBirthday: typeof import("@/app/api/v2/mtm/mobile/route-field/attendance/birthday/route")
  let createdRole = false, createdDb = false

  /** A request from the kabinet's own page: same site, and the cookie when there is one. */
  const kab = (path: string, init: { method?: string; body?: unknown; cookie?: string | null; origin?: string } = {}) => {
    const headers: Record<string, string> = { host: "localhost", origin: init.origin ?? "http://localhost", "sec-fetch-site": init.origin ? "cross-site" : "same-origin", "x-real-ip": "198.51.100.7" }
    if (init.cookie) headers.cookie = `ld_kabinet=${init.cookie}`
    if (init.body !== undefined) headers["content-type"] = "application/json"
    return new NextRequest(`${KAB}${path}`, { method: init.method ?? "GET", headers, body: init.body === undefined ? undefined : JSON.stringify(init.body) })
  }
  const cookieOf = (response: Response) => {
    const header = response.headers.get("set-cookie") ?? ""
    return { header, value: /ld_kabinet=([^;]*)/.exec(header)?.[1] ?? null }
  }
  const signIn = async (phone: string, password: string, company = "kab-a") => {
    const response = await session.POST(kab("/session", { method: "POST", body: { company, phone, password } }))
    return { status: response.status, body: await response.json(), cookie: cookieOf(response) }
  }
  /** A request from the Time app: its own token as a bearer, no cookie, no page. */
  const time = (path: string, init: { method?: string; token?: string | null; body?: unknown } = {}) => new NextRequest(`${TIME}${path}`, {
    method: init.method ?? "GET", headers: { host: "localhost", "x-real-ip": "198.51.100.8", ...(init.token ? { authorization: `Bearer ${init.token}` } : {}), ...(init.body === undefined ? {} : { "content-type": "application/json" }) },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  })
  const byId = (id: string) => ({ params: Promise.resolve({ id }) })
  const card = (agentId: string) => ({ params: Promise.resolve({ agentId }) })
  const sendPdf = async (agentId: string, input: unknown) => {
    const form = new FormData(); form.set("file", new File([new Uint8Array(await pdfOf())], "Qaydalar.pdf")); form.set("input", JSON.stringify(input))
    return json(await employeeDocs.POST(new NextRequest(`${HR}/employees/${agentId}/documents`, { method: "POST", body: form }), card(agentId)))
  }

  beforeAll(async () => {
    uploads.root = mkdtempSync(join(tmpdir(), "kabinet-"))
    sql(adminUrl!, `CREATE ROLE "${scratch!.role}" LOGIN PASSWORD 'kabinet-fixture-only' NOSUPERUSER NOBYPASSRLS`); createdRole = true
    sql(adminUrl!, `CREATE DATABASE "${scratch!.name}"`); createdDb = true
    const schemaFile = join(mkdtempSync(join(tmpdir(), "kabinet-schema-")), "schema.prisma")
    writeFileSync(schemaFile, readFileSync("prisma/schema.prisma", "utf8").split("\n").filter(line => !/Unsupported\("vector/.test(line)).join("\n"))
    const cli = createRequire(import.meta.url).resolve("prisma/build/index.js")
    const pushed = spawnSync(process.execPath, [cli, "db", "push", "--schema", schemaFile, "--skip-generate"], { env: { ...process.env, DATABASE_URL: scratch!.adminDb }, encoding: "utf8", timeout: 180_000, maxBuffer: 1024 * 1024 })
    if (pushed.status !== 0) throw new Error(`Kabinet fixture schema push failed: ${String(pushed.stderr).slice(-600)}`)
    // The documents' tables as their own migrations make them: the checks, the keys and the tenant policy.
    sql(scratch!.adminDb, "DROP TABLE mtm_file_requests; DROP TABLE mtm_certificates; DROP TABLE mtm_employee_property; DROP TABLE mtm_personnel_deadlines; DROP TABLE mtm_employee_sign_documents; DROP TABLE mtm_employee_files; DROP TABLE mtm_employee_doc_templates; DROP TABLE mtm_employment_exits; DROP TABLE mtm_employment_changes; DROP TABLE mtm_position_instructions; DROP TABLE mtm_positions;")
    for (const migration of ["20260806120000_mtm_rls_coverage_completion", "20260806160000_mtm_rls_bypass_clause_normalization", "20270225090000_mtm_employee_documents", "20270226090000_mtm_employee_document_templates", "20270319090000_mtm_positions_and_changes", "20270321090000_mtm_employment_exits", "20270326090000_mtm_personnel_papers_property_deadlines", "20270330090000_mtm_exit_settlement", "20270505090000_personnel_file_requests"]) sql(scratch!.adminDb, readFileSync(`prisma/migrations/${migration}/migration.sql`, "utf8"))
    // The announcements and the birthday beside the file as their migration makes them: checks and the tenant policy.
    sql(scratch!.adminDb, 'DROP TABLE mtm_announcements; ALTER TABLE mtm_employee_dossiers DROP COLUMN "birthday", DROP COLUMN "birthdayRead", DROP COLUMN "birthdayHidden";')
    sql(scratch!.adminDb, readFileSync("prisma/migrations/20270302090000_mtm_announcements_birthdays/migration.sql", "utf8"))
    // The work phone as its migration makes it, with its check.
    sql(scratch!.adminDb, 'ALTER TABLE mtm_agents DROP COLUMN "workPhone";')
    sql(scratch!.adminDb, readFileSync("prisma/migrations/20270301090000_mtm_agent_work_phone/migration.sql", "utf8"))
    sql(scratch!.adminDb, readFileSync("scripts/rls/enable-batch-5.sql", "utf8"))
    sql(scratch!.adminDb, `GRANT USAGE ON SCHEMA public TO "${scratch!.role}"; GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO "${scratch!.role}";`)
    prisma = (await import("@/lib/prisma")).prisma
    ;({ runWithRlsBypass: bypass } = await import("@/lib/rls-context"))
    session = await import("@/app/api/v1/public/kabinet/session/route")
    code = await import("@/app/api/v1/public/kabinet/code/route")
    panel = await import("@/app/api/v1/public/kabinet/panel/route")
    days = await import("@/app/api/v1/public/kabinet/days/route")
    requests = await import("@/app/api/v1/public/kabinet/requests/route")
    oneRequest = await import("@/app/api/v1/public/kabinet/requests/[id]/route")
    documents = await import("@/app/api/v1/public/kabinet/documents/route")
    sign = await import("@/app/api/v1/public/kabinet/documents/[id]/sign/route")
    copy = await import("@/app/api/v1/public/kabinet/documents/[id]/copy/route")
    myData = await import("@/app/api/v1/public/kabinet/my-data/route")
    language = await import("@/app/api/v1/public/kabinet/language/route")
    employeeDocs = await import("@/app/api/v1/mtm/attendance/employees/[agentId]/documents/route")
    dossierRoute = await import("@/app/api/v1/mtm/attendance/employees/[agentId]/dossier/route")
    month = await import("@/app/api/v1/public/kabinet/month/route")
    colleagues = await import("@/app/api/v1/public/kabinet/colleagues/route")
    teamLeave = await import("@/app/api/v1/public/kabinet/team-leave/route")
    teamToday = await import("@/app/api/v1/public/kabinet/team/today/route")
    approvals = await import("@/app/api/v1/public/kabinet/team/approvals/route")
    decideRoute = await import("@/app/api/v1/public/kabinet/team/approvals/[id]/route")
    employeeRoute = await import("@/app/api/v1/mtm/attendance/employees/[agentId]/route")
    hrDecision = await import("@/app/api/v1/mtm/attendance/requests/[id]/decision/route")
    tPanel = await import("@/app/api/v2/mtm/mobile/route-field/attendance/panel/route")
    tDocuments = await import("@/app/api/v2/mtm/mobile/route-field/attendance/documents/route")
    tSign = await import("@/app/api/v2/mtm/mobile/route-field/attendance/documents/[id]/sign/route")
    tCopy = await import("@/app/api/v2/mtm/mobile/route-field/attendance/documents/[id]/copy/route")
    tMyData = await import("@/app/api/v2/mtm/mobile/route-field/attendance/my-data/route")
    tMonth = await import("@/app/api/v2/mtm/mobile/route-field/attendance/month/route")
    tColleagues = await import("@/app/api/v2/mtm/mobile/route-field/attendance/colleagues/route")
    tTeamLeave = await import("@/app/api/v2/mtm/mobile/route-field/attendance/team-leave/route")
    tTeamToday = await import("@/app/api/v2/mtm/mobile/route-field/attendance/team-today/route")
    tApprovals = await import("@/app/api/v2/mtm/mobile/route-field/attendance/team-approvals/route")
    tDecide = await import("@/app/api/v2/mtm/mobile/route-field/attendance/team-approvals/[id]/route")
    hrAnnouncements = await import("@/app/api/v1/mtm/attendance/announcements/route")
    hrAnnouncement = await import("@/app/api/v1/mtm/attendance/announcements/[id]/route")
    hrPolicy = await import("@/app/api/v1/mtm/attendance/policy/route")
    kAnnouncements = await import("@/app/api/v1/public/kabinet/announcements/route")
    kBirthday = await import("@/app/api/v1/public/kabinet/birthday/route")
    tAnnouncements = await import("@/app/api/v2/mtm/mobile/route-field/attendance/announcements/route")
    tBirthday = await import("@/app/api/v2/mtm/mobile/route-field/attendance/birthday/route")
    const hash = await bcrypt.hash(PASSWORD, 10)
    await bypass(async () => {
      // A company with Personnel only — no routes, the usual office — and one with routes, where a field agent works.
      await prisma.organization.create({ data: { id: "kab-a", name: "Nümunə MMC", slug: "kab-a", modules: { personnel: true }, settings: { timezone: "Asia/Baku", language: "az" } } })
      await prisma.organization.create({ data: { id: "kab-b", name: "Başqa Şirkət MMC", slug: "kab-b", modules: { "route-field": true, personnel: true }, settings: { timezone: "Asia/Baku", language: "az" } } })
      for (const id of ["kab-a", "kab-b"]) await prisma.mtmSetting.create({ data: { organizationId: id, key: "attendanceEnabled", value: true } })
      // HR is the administrator; each office employee has the CRM user Personnel gives — no module, no CRM password.
      for (const [id, org, role, name] of [["kab-admin", "kab-a", "admin", "Elçin Quliyev"], ["kab-aynur-user", "kab-a", "viewer", "Aynur Məmmədova"],
        ["kab-rauf-user", "kab-a", "viewer", "Rauf Əliyev"], ["kab-other-user", "kab-b", "viewer", "Günel Rzayeva"],
        // The head of marketing: a manager's card and a CRM login that may review Personnel requests.
        ["kab-kamran-user", "kab-a", "manager", "Kamran Hüseynov"]] as const)
        await prisma.user.create({ data: { id, organizationId: org, email: id === "kab-admin" ? "director@example.test" : `${id}@invalid.local`, name, role, passwordHash: "!personnel:sign-in-by-whatsapp-code" } })
      const office = { attendanceParticipant: true, status: "ACTIVE" as const, role: "EMPLOYEE" as const, passwordHash: hash }
      await prisma.mtmDepartment.createMany({ data: [{ id: "kab-dep-mkt", organizationId: "kab-a", name: "Marketinq" }, { id: "kab-dep-sales", organizationId: "kab-a", name: "Satış" }] })
      await prisma.mtmAgent.create({ data: { ...office, role: "MANAGER", id: "kab-kamran", organizationId: "kab-a", userId: "kab-kamran-user", name: "Kamran Hüseynov", phone: "+994553334455",
        email: "kamran@example.test", position: "Marketinq rəhbəri", departmentId: "kab-dep-mkt", workPhone: "+994 12 555 10 10, daxili 105" } })
      await prisma.mtmAgent.createMany({ data: [
        { ...office, id: "kab-aynur", organizationId: "kab-a", userId: "kab-aynur-user", name: "Aynur Məmmədova", phone: "+994501234567", email: "aynur@example.test", position: "Marketinq mütəxəssisi",
          departmentId: "kab-dep-mkt", managerId: "kab-kamran" },
        { ...office, id: "kab-rauf", organizationId: "kab-a", userId: "kab-rauf-user", name: "Rauf Əliyev", phone: "+994551112233", email: "rauf@example.test", departmentId: "kab-dep-sales" },
        { ...office, id: "kab-other", organizationId: "kab-b", userId: "kab-other-user", name: "Günel Rzayeva", phone: "+994701112233", email: "gunel@example.test" },
        { id: "kab-field", organizationId: "kab-b", role: "AGENT", status: "ACTIVE", passwordHash: hash, name: "Vüsal Əliyev", phone: "+994771112233", email: "vusal@example.test" },
      ] })
    })
  }, 240_000)
  afterAll(async () => {
    await prisma?.$disconnect()
    if (createdDb) sql(adminUrl!, `DROP DATABASE "${scratch!.name}" WITH (FORCE)`)
    if (createdRole) sql(adminUrl!, `DROP ROLE "${scratch!.role}"`)
  })

  it("signs in with Time's number and password, and keeps the token where the page cannot read it", async () => {
    expect(await signIn("+994 50 123 45 67", "not-the-password")).toMatchObject({ status: 401, body: { code: "KABINET_WRONG_PASSWORD" }, cookie: { value: null } })
    // A field agent is not an office employee: Time itself refuses them.
    expect((await signIn("+994771112233", PASSWORD, "kab-b")).status).toBe(401)
    // A sign-in posted from another site writes nothing.
    const crossSite = await session.POST(kab("/session", { method: "POST", origin: "https://evil.example", body: { company: "kab-a", phone: "+994501234567", password: PASSWORD } }))
    expect(crossSite.status).toBe(403)
    expect(cookieOf(crossSite).value).toBeNull()

    const signed = await signIn("+994 (50) 123-45-67", PASSWORD)
    expect(signed.status, JSON.stringify(signed.body)).toBe(200)
    expect(signed.body).toEqual({ success: true })
    expect(signed.cookie.value).toMatch(/^[A-Za-z0-9._-]{40,}$/)
    expect(signed.cookie.header).toMatch(/HttpOnly/i)
    expect(signed.cookie.header).toMatch(/Secure/i)
    expect(signed.cookie.header).toMatch(/SameSite=Strict/i)
    expect(signed.cookie.header).toMatch(/Path=\/api\/v1\/public\/kabinet/i)
    expect(JSON.stringify(signed.body)).not.toContain(signed.cookie.value)
    expect((await session.GET(kab("/session", { cookie: signed.cookie.value }))).status).toBe(200)
    // No cookie, no kabinet.
    expect((await panel.GET(kab("/panel"))).status).toBe(401)
    // A code for a company that is not there is Time's own answer.
    expect(await json(await code.POST(kab("/code", { method: "POST", body: { company: "no-such-company", phone: "+994501234567" } }))))
      .toMatchObject({ status: 404, body: { code: "MTM_COMPANY_NOT_FOUND" } })
  })

  it("draws the panel, sends a request through Time's own store and takes it back", async () => {
    const { cookie } = await signIn("+994501234567", PASSWORD)
    const drawn = await json(await panel.GET(kab("/panel", { cookie: cookie.value })))
    expect(drawn, JSON.stringify(drawn.body)).toMatchObject({ status: 200, body: { data: {
      person: { name: "Aynur Məmmədova", position: "Marketinq mütəxəssisi", role: "EMPLOYEE" },
      company: { name: "Nümunə MMC", slug: "kab-a" },
      today: { status: "NONE" }, documents: { turn: 0 }, requests: { pending: 0 },
    } } })
    // The day she marked in Time, with its journal (START), as Time writes it.
    await bypass(async () => {
      const startedAt = new Date(Date.now() - 2 * 3600_000)
      const day = await prisma.mtmAgentWorkday.create({ data: { organizationId: "kab-a", agentId: "kab-aynur", workDate: new Date(`${drawn.body.data.today.date}T00:00:00.000Z`), status: "STARTED", startedAt } })
      await prisma.mtmAgentWorkdayEvent.create({ data: { organizationId: "kab-a", agentId: "kab-aynur", workdayId: day.id, clientEventId: randomUUID(), type: "START",
        occurredAt: startedAt, appliedAt: startedAt, claimedAt: startedAt, serverReceivedAt: startedAt } })
    })
    const marked = await json(await days.GET(kab("/days", { cookie: cookie.value })))
    expect(marked.body.data.days[0]).toMatchObject({ date: drawn.body.data.today.date, status: "STARTED", completedAt: null })
    expect(marked.body.data.days[0].workedSeconds).toBeGreaterThan(7000)

    const sickFrom = fromToday(41), sickTo = fromToday(42)
    const sent = await json(await requests.POST(kab("/requests", { method: "POST", cookie: cookie.value, body: {
      clientRequestId: randomUUID(), kind: "SICK_LEAVE", unit: "DAYS", startDate: sickFrom, endDate: sickTo, reason: "Həkim tövsiyəsi", attachmentIds: [] } })))
    expect(sent, JSON.stringify(sent.body)).toMatchObject({ status: 201, body: { data: { request: { status: "PENDING", startDate: sickFrom } } } })
    const listed = await json(await requests.GET(kab("/requests", { cookie: cookie.value })))
    expect(listed.body.data.items.map((item: { id: string }) => item.id)).toContain(sent.body.data.request.id)
    expect((await json(await panel.GET(kab("/panel", { cookie: cookie.value })))).body.data.requests.pending).toBe(1)
    // The request is Rauf's? No — Rauf sees none of it.
    const rauf = await signIn("+994551112233", PASSWORD)
    expect((await json(await requests.GET(kab("/requests", { cookie: rauf.cookie.value })))).body.data.items).toEqual([])
    expect((await oneRequest.DELETE(kab(`/requests/${sent.body.data.request.id}`, { method: "DELETE", cookie: rauf.cookie.value }), byId(sent.body.data.request.id))).status).toBe(404)
    const withdrawn = await json(await oneRequest.DELETE(kab(`/requests/${sent.body.data.request.id}`, { method: "DELETE", cookie: cookie.value }), byId(sent.body.data.request.id)))
    expect(withdrawn).toMatchObject({ status: 200, body: { data: { request: { status: "CANCELLED" } } } })
    // A write from another site, with the cookie the browser would send, writes nothing.
    expect((await requests.POST(kab("/requests", { method: "POST", cookie: cookie.value, origin: "https://evil.example", body: {
      clientRequestId: randomUUID(), kind: "SICK_LEAVE", unit: "DAYS", startDate: fromToday(69), endDate: fromToday(69), reason: "Başqa sayt", attachmentIds: [] } }))).status).toBe(403)
  })

  it("opens the person's own turn to sign with a fresh link, and the signed copy after", async () => {
    // HR sends two: one she signs alone, one the director signs first.
    const alone = await sendPdf("kab-aynur", { source: "file", title: "Daxili qaydalar ilə tanışlıq" })
    expect(alone, JSON.stringify(alone.body)).toMatchObject({ status: 201 })
    const afterDirector = await sendPdf("kab-aynur", { source: "file", title: "Əmək müqaviləsinə əlavə", companySignerId: "kab-admin" })
    expect(afterDirector.status).toBe(201)
    const foreign = await sendPdf("kab-rauf", { source: "file", title: "Raufun sənədi" })
    const aloneId = alone.body.data.documentId as string, directorId = afterDirector.body.data.documentId as string, raufId = foreign.body.data.documentId as string

    const { cookie } = await signIn("+994501234567", PASSWORD)
    const listed = await json(await documents.GET(kab("/documents", { cookie: cookie.value })))
    expect(listed.body.data.toSign).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: aloneId, state: "turn", title: "Daxili qaydalar ilə tanışlıq" }),
      expect.objectContaining({ id: directorId, state: "after_company" }),
    ]))
    expect(JSON.stringify(listed.body)).not.toContain(raufId)
    expect((await json(await panel.GET(kab("/panel", { cookie: cookie.value })))).body.data.documents).toMatchObject({ turn: 1, first: { id: aloneId } })

    const before = await bypass(() => prisma.esignSigner.findFirst({ where: { envelope: { signDocumentId: aloneId }, role: "signer" }, orderBy: { order: "desc" }, select: { id: true, tokenHash: true } }))
    const opened = await json(await sign.POST(kab(`/documents/${aloneId}/sign`, { method: "POST", cookie: cookie.value }), byId(aloneId)))
    expect(opened, JSON.stringify(opened.body)).toMatchObject({ status: 200 })
    expect(opened.body.data.url).toMatch(/^https:\/\/app\.example\.test\/sign\/.+/)
    const { verifySigningLink } = await import("@/lib/esign/signing-session")
    const verified = await bypass(() => verifySigningLink(opened.body.data.url.split("/sign/")[1]))
    expect(verified).toMatchObject({ ok: true })
    const after = await bypass(() => prisma.esignSigner.findUnique({ where: { id: before!.id }, select: { tokenHash: true } }))
    expect(after!.tokenHash).not.toBe(before!.tokenHash)
    const audit = await bypass(() => prisma.esignAuditEvent.findFirst({ where: { signerId: before!.id, eventType: "signer_reminded" }, orderBy: { createdAt: "desc" }, select: { actorType: true, metadata: true } }))
    expect(audit).toMatchObject({ actorType: "signer", metadata: { by: "kabinet" } })

    // The director has not signed yet: not her turn. Another person's document is not found.
    expect(await json(await sign.POST(kab(`/documents/${directorId}/sign`, { method: "POST", cookie: cookie.value }), byId(directorId))))
      .toMatchObject({ status: 409, body: { code: "KABINET_DOCUMENT_NOT_YOUR_TURN" } })
    expect((await sign.POST(kab(`/documents/${raufId}/sign`, { method: "POST", cookie: cookie.value }), byId(raufId))).status).toBe(404)
    expect((await copy.POST(kab(`/documents/${aloneId}/copy`, { method: "POST", cookie: cookie.value }), byId(aloneId))).status).toBe(409)

    // She signs (the signing page's own work, not the kabinet's): the copy link is hers.
    await bypass(async () => {
      await prisma.esignSigner.update({ where: { id: before!.id }, data: { status: "signed", signedAt: new Date() } })
      await prisma.esignEnvelope.updateMany({ where: { signDocumentId: aloneId }, data: { status: "completed", completedAt: new Date() } })
    })
    const copied = await json(await copy.POST(kab(`/documents/${aloneId}/copy`, { method: "POST", cookie: cookie.value }), byId(aloneId)))
    expect(copied.body.data.url).toMatch(/^\/api\/v1\/sign\/copy\/.+/)
    const { verifyCopyToken } = await import("@/lib/esign/copy-token")
    expect(verifyCopyToken(process.env.ESIGN_SECRET!, copied.body.data.url.split("/copy/")[1])).toMatchObject({ ok: true, sid: before!.id })
    const now = await json(await documents.GET(kab("/documents", { cookie: cookie.value })))
    expect(now.body.data.documents).toEqual(expect.arrayContaining([expect.objectContaining({ id: aloneId, state: "signed" })]))
    // Another company's employee finds none of it.
    const other = await signIn("+994701112233", PASSWORD, "kab-b")
    expect(other.status).toBe(200)
    expect((await sign.POST(kab(`/documents/${directorId}/sign`, { method: "POST", cookie: other.cookie.value }), byId(directorId))).status).toBe(404)
    expect((await json(await documents.GET(kab("/documents", { cookie: other.cookie.value })))).body.data).toEqual({ toSign: [], documents: [] })
  })

  it("«Tabelim» gives the month HR's own employee page counts, and only the last twelve months", async () => {
    const { cookie } = await signIn("+994501234567", PASSWORD)
    const read = await json(await month.GET(kab("/month", { cookie: cookie.value })))
    expect(read.status, JSON.stringify(read.body)).toBe(200)
    const view = read.body.data
    expect(view.months).toHaveLength(12)
    expect(view.month).toBe(view.today.slice(0, 7))
    expect(view.closed).toBe(false)
    // Every day of the month, today as the workday she started in Time (the second case).
    const [year, number] = view.month.split("-").map(Number)
    expect(view.days).toHaveLength(new Date(Date.UTC(year, number, 0)).getUTCDate())
    expect(view.days.find((day: { date: string }) => day.date === view.today)).toMatchObject({ kind: "OPEN", completedAt: null })
    expect(view.days.find((day: { date: string }) => day.date === view.today).startedAt).toEqual(expect.any(String))
    expect(view.totals.workedDays).toBeGreaterThanOrEqual(1)
    // The same figures as HR's page of this employee — one projection, not two counts.
    const hr = await json(await employeeRoute.GET(new NextRequest(`${HR}/employees/kab-aynur`), card("kab-aynur")))
    expect(hr.status, JSON.stringify(hr.body)).toBe(200)
    expect(view.totals).toMatchObject({ workedDays: hr.body.data.month.workedDays, lateCount: hr.body.data.month.lateCount,
      absentCount: hr.body.data.month.absentCount, leaveDays: hr.body.data.month.leaveDays, sickDays: hr.body.data.month.sickDays })
    // Today is still open: its hours grow between the two reads, so the seconds agree within the seconds between them.
    expect(Math.abs(view.totals.workedSeconds - hr.body.data.month.workedSeconds)).toBeLessThanOrEqual(120)
    expect((await json(await panel.GET(kab("/panel", { cookie: cookie.value })))).body.data.month).toEqual({ workedDays: view.totals.workedDays, lateCount: view.totals.lateCount })

    const oldest = view.months.at(-1)
    expect((await json(await month.GET(kab(`/month?month=${oldest}`, { cookie: cookie.value })))).status).toBe(200)
    const [oy, om] = oldest.split("-").map(Number)
    const tooOld = new Date(Date.UTC(oy, om - 2, 1)).toISOString().slice(0, 7)
    const ahead = new Date(Date.UTC(year, number, 1)).toISOString().slice(0, 7)
    for (const refused of [tooOld, ahead]) expect(await json(await month.GET(kab(`/month?month=${refused}`, { cookie: cookie.value })))).toMatchObject({ status: 400, body: { code: "KABINET_MONTH_INVALID" } })
    expect(await json(await month.GET(kab("/month?month=2026-13", { cookie: cookie.value })))).toMatchObject({ status: 400, body: { code: "KABINET_MONTH_INVALID" } })
  })

  it("«Əməkdaşlar» shows the work phone HR wrote and never the sign-in number; the team calendar shows only leave", async () => {
    // HR writes Aynur's work phone on her card — the very save of the employee page.
    const saveCard = (workPhone: unknown) => employeeRoute.POST(new NextRequest(`${HR}/employees/kab-aynur`, { method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "Aynur Məmmədova", position: "Marketinq mütəxəssisi", departmentId: "kab-dep-mkt", teamId: null, managerId: "kab-kamran", workPhone }) }), card("kab-aynur"))
    expect(await json(await saveCard("no digits here"))).toMatchObject({ status: 400, body: { code: "MTM_ATTENDANCE_EMPLOYEE_WORK_PHONE_INVALID" } })
    const saved = await saveCard("  +994 12 555 10 11  ")
    expect(saved.status, await saved.clone().text()).toBe(200)
    expect(await bypass(() => prisma.mtmAgent.findUnique({ where: { id: "kab-aynur" }, select: { workPhone: true, phone: true } })))
      .toEqual({ workPhone: "+994 12 555 10 11", phone: "+994501234567" })
    // A tab opened before the field sends none: the number stays.
    const keep = await employeeRoute.POST(new NextRequest(`${HR}/employees/kab-aynur`, { method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "Aynur Məmmədova", position: "Marketinq mütəxəssisi", departmentId: "kab-dep-mkt", teamId: null, managerId: "kab-kamran" }) }), card("kab-aynur"))
    expect(keep.status).toBe(200)
    expect((await bypass(() => prisma.mtmAgent.findUnique({ where: { id: "kab-aynur" }, select: { workPhone: true } })))!.workPhone).toBe("+994 12 555 10 11")
    const audit = await bypass(() => prisma.mtmAuditLog.findFirst({ where: { organizationId: "kab-a", agentId: "kab-aynur", action: "MTM_ATTENDANCE_EMPLOYEE_UPDATED" }, orderBy: { createdAt: "asc" }, select: { oldData: true, newData: true } }))
    expect(audit).toMatchObject({ oldData: { workPhone: null }, newData: { workPhone: "+994 12 555 10 11" } })
    // The database itself keeps a number a number.
    expect(await bypass(() => prisma.mtmAgent.update({ where: { id: "kab-rauf" }, data: { workPhone: "zəng etməyin" } })).then(() => "written", () => "refused")).toBe("refused")

    // Kamran's leave starts today; his sick leave next month is his own business.
    const kamran = await signIn("+994553334455", PASSWORD)
    expect(kamran.status, JSON.stringify(kamran.body)).toBe(200)
    const today = (await json(await panel.GET(kab("/panel", { cookie: kamran.cookie.value })))).body.data.today.date as string
    const plus = (days: number) => new Date(Date.parse(`${today}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10)
    const ask = async (kind: string, startDate: string, endDate: string) => {
      const sent = await json(await requests.POST(kab("/requests", { method: "POST", cookie: kamran.cookie.value, body: { clientRequestId: randomUUID(), kind, unit: "DAYS", startDate, endDate, reason: "Uydurma səbəb", attachmentIds: [] } })))
      expect(sent.status, JSON.stringify(sent.body)).toBe(201)
      const request = sent.body.data.request as { id: string; version: string }
      const decided = await json(await hrDecision.POST(new NextRequest(`${HR}/requests/${request.id}/decision`, { method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ decision: "APPROVED", version: request.version, note: null }) }), byId(request.id)))
      expect(decided.status, JSON.stringify(decided.body)).toBe(200)
      return request.id
    }
    const leaveId = await ask("ANNUAL_LEAVE", today, plus(4))
    const sickId = await ask("SICK_LEAVE", plus(30), plus(31))

    const rauf = await signIn("+994551112233", PASSWORD)
    const listed = await json(await colleagues.GET(kab("/colleagues", { cookie: rauf.cookie.value })))
    expect(listed.status, JSON.stringify(listed.body)).toBe(200)
    expect(listed.body.data.people.map((person: { name: string }) => person.name).sort()).toEqual(["Aynur Məmmədova", "Kamran Hüseynov", "Rauf Əliyev"])
    expect(listed.body.data.people).toEqual(expect.arrayContaining([
      expect.objectContaining({ name: "Aynur Məmmədova", department: "Marketinq", workPhone: "+994 12 555 10 11", onLeaveUntil: null, me: false }),
      expect.objectContaining({ name: "Kamran Hüseynov", workPhone: "+994 12 555 10 10, daxili 105", onLeaveUntil: plus(4) }),
      expect.objectContaining({ name: "Rauf Əliyev", department: "Satış", workPhone: null, me: true }),
    ]))
    // Nobody's sign-in number, no e-mail, nobody of another company, no field agent.
    for (const secret of ["+994501234567", "+994553334455", "+994551112233", "aynur@example.test", "Günel", "Vüsal"]) expect(JSON.stringify(listed.body)).not.toContain(secret)
    expect((await json(await panel.GET(kab("/panel", { cookie: rauf.cookie.value })))).body.data.colleagues).toBe(3)

    // Aynur's department is marketing: she sees Kamran's leave, not his sick days; Rauf (sales) sees neither.
    const aynur = await signIn("+994501234567", PASSWORD)
    const calendar = await json(await teamLeave.GET(kab("/team-leave", { cookie: aynur.cookie.value })))
    expect(calendar.status, JSON.stringify(calendar.body)).toBe(200)
    expect(calendar.body.data).toMatchObject({ unit: { kind: "department", name: "Marketinq" }, spans: [{ id: leaveId, name: "Kamran Hüseynov", from: today, to: plus(4), days: 5, me: false }] })
    expect(JSON.stringify(calendar.body)).not.toContain(sickId)
    expect((await json(await teamLeave.GET(kab("/team-leave", { cookie: rauf.cookie.value })))).body.data).toMatchObject({ unit: { kind: "department", name: "Satış" }, spans: [] })
  })

  it("«Rəhbərlər üçün» is a manager's only as far as the CRM lets them, and decides by the Time app's rule", async () => {
    const aynur = await signIn("+994501234567", PASSWORD), rauf = await signIn("+994551112233", PASSWORD), kamran = await signIn("+994553334455", PASSWORD)
    // An employee has no such block, and its routes refuse her.
    expect((await json(await panel.GET(kab("/panel", { cookie: aynur.cookie.value })))).body.data.lead).toBeNull()
    expect(await json(await approvals.GET(kab("/team/approvals", { cookie: aynur.cookie.value })))).toMatchObject({ status: 403, body: { code: "KABINET_NOT_A_LEAD" } })
    expect(await json(await teamToday.GET(kab("/team/today", { cookie: aynur.cookie.value })))).toMatchObject({ status: 403, body: { code: "KABINET_NOT_A_LEAD" } })

    // Far enough from today to touch nobody's earlier request: Kamran's leave and sick days stand from the case above.
    const askedFrom = fromToday(104), askedTo = fromToday(105)
    const askAs = async (cookie: string | null, reason: string) => {
      const sent = await json(await requests.POST(kab("/requests", { method: "POST", cookie, body: { clientRequestId: randomUUID(), kind: "SICK_LEAVE", unit: "DAYS", startDate: askedFrom, endDate: askedTo, reason, attachmentIds: [] } })))
      expect(sent.status, JSON.stringify(sent.body)).toBe(201)
      return sent.body.data.request.id as string
    }
    const hers = await askAs(aynur.cookie.value, "Uydurma xəstəlik")
    const raufs = await askAs(rauf.cookie.value, "Raufun səbəbi")
    const own = await askAs(kamran.cookie.value, "Rəhbərin öz müraciəti")

    // His line is Aynur: Rauf's request and his own are not his to decide, and do not show.
    const figures = (await json(await panel.GET(kab("/panel", { cookie: kamran.cookie.value })))).body.data.lead
    expect(figures).toMatchObject({ pending: 1 })
    const queue = await json(await approvals.GET(kab("/team/approvals", { cookie: kamran.cookie.value })))
    expect(queue.status, JSON.stringify(queue.body)).toBe(200)
    expect(queue.body.data.items).toEqual([expect.objectContaining({ id: hers, employeeName: "Aynur Məmmədova", kind: "SICK_LEAVE", reason: "Uydurma xəstəlik", passesToHr: false })])
    const version = queue.body.data.items[0].version as string
    const decide = (id: string, body: unknown, cookie = kamran.cookie.value) => decideRoute.POST(kab(`/team/approvals/${id}`, { method: "POST", cookie, body }), byId(id))
    expect((await json(await decide(raufs, { decision: "APPROVED", version, note: null }))).status).toBe(403)
    expect(await json(await decide(own, { decision: "APPROVED", version, note: null }))).toMatchObject({ status: 403 })
    // Refusing needs a reason; a screen read before a change is refused; an employee cannot decide at all.
    expect(await json(await decide(hers, { decision: "REJECTED", version, note: "" }))).toMatchObject({ status: 400, body: { code: "MTM_ATTENDANCE_DECISION_INVALID" } })
    expect(await json(await decide(hers, { decision: "APPROVED", version: new Date(Date.parse(version) - 60_000).toISOString(), note: null }))).toMatchObject({ status: 409, body: { code: "MTM_ATTENDANCE_REQUEST_CHANGED" } })
    expect(await json(await decide(hers, { decision: "APPROVED", version, note: null }, aynur.cookie.value))).toMatchObject({ status: 403, body: { code: "KABINET_NOT_A_LEAD" } })
    // A decision from another site writes nothing.
    expect((await decideRoute.POST(kab(`/team/approvals/${hers}`, { method: "POST", cookie: kamran.cookie.value, origin: "https://evil.example", body: { decision: "APPROVED", version, note: null } }), byId(hers))).status).toBe(403)

    const approved = await json(await decide(hers, { decision: "APPROVED", version, note: null }))
    expect(approved, JSON.stringify(approved.body)).toMatchObject({ status: 200, body: { data: { status: "APPROVED", passedToHr: false } } })
    const row = await bypass(() => prisma.mtmHrmRequest.findUnique({ where: { id: hers }, select: { status: true, decidedByUserId: true } }))
    expect(row).toEqual({ status: "APPROVED", decidedByUserId: "kab-kamran-user" })
    expect(await bypass(() => prisma.mtmNotification.count({ where: { organizationId: "kab-a", agentId: "kab-aynur", metadata: { path: ["attendanceRequestId"], equals: hers } } }))).toBe(1)
    expect((await json(await approvals.GET(kab("/team/approvals", { cookie: kamran.cookie.value })))).body.data.items).toEqual([])

    // His people today: Aynur, at work since the second case; not Rauf, not himself.
    const board = await json(await teamToday.GET(kab("/team/today", { cookie: kamran.cookie.value })))
    expect(board.status, JSON.stringify(board.body)).toBe(200)
    expect(board.body.data.people.map((person: { name: string }) => person.name)).toEqual(["Aynur Məmmədova"])
    expect(board.body.data.people[0]).toMatchObject({ status: "working", department: "Marketinq" })
    expect(board.body.data).toMatchObject({ arrived: 1 })

    // The CRM makes his login read-only: he may still read his people (the CRM shows them), no longer decide.
    await bypass(() => prisma.user.update({ where: { id: "kab-kamran-user" }, data: { role: "viewer" } }))
    expect((await json(await panel.GET(kab("/panel", { cookie: kamran.cookie.value })))).body.data.lead).toEqual({ pending: null, arrived: 1, expected: board.body.data.expected })
    expect(await json(await approvals.GET(kab("/team/approvals", { cookie: kamran.cookie.value })))).toMatchObject({ status: 403, body: { code: "KABINET_NOT_A_LEAD" } })
    // And with Personnel hidden from his login, the whole block goes.
    await bypass(() => prisma.user.update({ where: { id: "kab-kamran-user" }, data: { role: "manager", hiddenModules: ["personnel"] } }))
    expect((await json(await panel.GET(kab("/panel", { cookie: kamran.cookie.value })))).body.data.lead).toBeNull()
    expect((await json(await teamToday.GET(kab("/team/today", { cookie: kamran.cookie.value })))).status).toBe(403)
    await bypass(() => prisma.user.update({ where: { id: "kab-kamran-user" }, data: { hiddenModules: [] } }))
  })

  it("the Time app reads the same stores with its own token: one panel, one list of documents, one file, one month", async () => {
    const aynur = await signIn("+994501234567", PASSWORD), kamran = await signIn("+994553334455", PASSWORD)
    // The kabinet's cookie holds Time's own token: the app sends it as a bearer.
    const token = aynur.cookie.value!
    expect((await tPanel.GET(time("/panel"))).status).toBe(401)
    expect((await tPanel.GET(time("/panel", { token: "not-a-token" }))).status).toBe(401)

    // The working seconds of today tick between two reads; every other figure is the same answer.
    const steady = ({ today, ...rest }: { today: { date: string; status: string } }) => ({ ...rest, today: { date: today.date, status: today.status } })
    const inTime = await json(await tPanel.GET(time("/panel", { token })))
    expect(inTime.status, JSON.stringify(inTime.body)).toBe(200)
    expect(steady(inTime.body.data)).toEqual(steady((await json(await panel.GET(kab("/panel", { cookie: token })))).body.data))
    expect((await json(await tDocuments.GET(time("/documents", { token })))).body.data).toEqual((await json(await documents.GET(kab("/documents", { cookie: token })))).body.data)
    expect((await json(await tMyData.GET(time("/my-data", { token })))).body.data).toEqual((await json(await myData.GET(kab("/my-data", { cookie: token })))).body.data)
    // Today's open day keeps counting between the two reads: its seconds may differ by the time between them.
    type MonthView = { days: { kind: string; workedSeconds: number }[]; totals: { workedSeconds: number } }
    const steadyMonth = (view: MonthView) => ({
      ...view,
      days: view.days.map((day) => (day.kind === "OPEN" ? { ...day, workedSeconds: 0 } : day)),
      totals: { ...view.totals, workedSeconds: 0 },
    })
    const thisMonth: MonthView = (await json(await tMonth.GET(time("/month", { token })))).body.data
    const kabinetMonth: MonthView = (await json(await month.GET(kab("/month", { cookie: token })))).body.data
    expect(steadyMonth(thisMonth)).toEqual(steadyMonth(kabinetMonth))
    expect(Math.abs(thisMonth.totals.workedSeconds - kabinetMonth.totals.workedSeconds)).toBeLessThanOrEqual(60)
    expect(await json(await tMonth.GET(time("/month?month=2026-13", { token })))).toMatchObject({ status: 400, body: { code: "KABINET_MONTH_INVALID" } })
    expect((await json(await tColleagues.GET(time("/colleagues", { token })))).body.data).toEqual((await json(await colleagues.GET(kab("/colleagues", { cookie: token })))).body.data)
    expect((await json(await tTeamLeave.GET(time("/team-leave", { token })))).body.data).toEqual((await json(await teamLeave.GET(kab("/team-leave", { cookie: token })))).body.data)
    // «Komandam bu gün» is a manager's, as far as his CRM login reads: an employee gets the kabinet's refusal.
    expect(await json(await tTeamToday.GET(time("/team-today", { token })))).toMatchObject({ status: 403, body: { code: "KABINET_NOT_A_LEAD" } })
    const board = await json(await tTeamToday.GET(time("/team-today", { token: kamran.cookie.value })))
    expect(board.status, JSON.stringify(board.body)).toBe(200)
    expect(board.body.data.people.map((person: { name: string }) => person.name)).toEqual(["Aynur Məmmədova"])
    // «Təsdiq gözləyənlər» from the phone: the kabinet's queue, decided by the same rule.
    expect(await json(await tApprovals.GET(time("/team-approvals", { token })))).toMatchObject({ status: 403, body: { code: "KABINET_NOT_A_LEAD" } })
    const asked = await json(await requests.POST(kab("/requests", { method: "POST", cookie: token, body: { clientRequestId: randomUUID(), kind: "SICK_LEAVE", unit: "DAYS", startDate: fromToday(139), endDate: fromToday(140), reason: "Telefondan baxılan müraciət", attachmentIds: [] } })))
    expect(asked.status, JSON.stringify(asked.body)).toBe(201)
    const askedId = asked.body.data.request.id as string
    const queue = await json(await tApprovals.GET(time("/team-approvals", { token: kamran.cookie.value })))
    expect(queue.body.data).toEqual((await json(await approvals.GET(kab("/team/approvals", { cookie: kamran.cookie.value })))).body.data)
    const item = queue.body.data.items.find((entry: { id: string }) => entry.id === askedId)
    expect(item).toMatchObject({ employeeName: "Aynur Məmmədova", kind: "SICK_LEAVE" })
    const decideInTime = (body: unknown, who = kamran.cookie.value) => tDecide.POST(new NextRequest(`${TIME}/team-approvals/${askedId}`, {
      method: "POST", headers: { host: "localhost", authorization: `Bearer ${who}`, "content-type": "application/json" }, body: JSON.stringify(body) }), byId(askedId))
    expect(await json(await decideInTime({ decision: "APPROVED", version: item.version, note: null }, token))).toMatchObject({ status: 403, body: { code: "KABINET_NOT_A_LEAD" } })
    expect(await json(await decideInTime({ decision: "REJECTED", version: item.version, note: "" }))).toMatchObject({ status: 400, body: { code: "MTM_ATTENDANCE_DECISION_INVALID" } })
    const decided = await json(await decideInTime({ decision: "REJECTED", version: item.version, note: "Həmin günlər planlaşdırılıb" }))
    expect(decided, JSON.stringify(decided.body)).toMatchObject({ status: 200, body: { data: { status: "REJECTED" } } })
    expect(await bypass(() => prisma.mtmHrmRequest.findUnique({ where: { id: askedId }, select: { status: true, decidedByUserId: true } }))).toEqual({ status: "REJECTED", decidedByUserId: "kab-kamran-user" })

    // «İmzala» from the phone: the same fresh signing link, written in the journal as opened from Time.
    const sent = await sendPdf("kab-aynur", { source: "file", title: "Telefondan imzalanan sənəd" })
    expect(sent.status, JSON.stringify(sent.body)).toBe(201)
    const id = sent.body.data.documentId as string
    const raufs = (await sendPdf("kab-rauf", { source: "file", title: "Raufun ikinci sənədi" })).body.data.documentId as string
    const signer = await bypass(() => prisma.esignSigner.findFirst({ where: { envelope: { signDocumentId: id }, role: "signer" }, orderBy: { order: "desc" }, select: { id: true } }))
    const opened = await json(await tSign.POST(time(`/documents/${id}/sign`, { method: "POST", token }), byId(id)))
    expect(opened, JSON.stringify(opened.body)).toMatchObject({ status: 200 })
    expect(opened.body.data.url).toMatch(/^https:\/\/app\.example\.test\/sign\/.+/)
    const { verifySigningLink } = await import("@/lib/esign/signing-session")
    expect(await bypass(() => verifySigningLink(opened.body.data.url.split("/sign/")[1]))).toMatchObject({ ok: true })
    const audit = await bypass(() => prisma.esignAuditEvent.findFirst({ where: { signerId: signer!.id, eventType: "signer_reminded" }, orderBy: { createdAt: "desc" }, select: { actorType: true, metadata: true } }))
    expect(audit).toMatchObject({ actorType: "signer", metadata: { by: "time" } })
    // Another person's document is not found; nothing is signed yet, so there is no copy.
    expect((await tSign.POST(time(`/documents/${raufs}/sign`, { method: "POST", token }), byId(raufs))).status).toBe(404)
    expect(await json(await tCopy.POST(time(`/documents/${id}/copy`, { method: "POST", token }), byId(id)))).toMatchObject({ status: 409, body: { code: "KABINET_DOCUMENT_NOT_SIGNED" } })

    // Signed: the copy link comes whole, for the phone's browser to open.
    await bypass(async () => {
      await prisma.esignSigner.update({ where: { id: signer!.id }, data: { status: "signed", signedAt: new Date() } })
      await prisma.esignEnvelope.updateMany({ where: { signDocumentId: id }, data: { status: "completed", completedAt: new Date() } })
    })
    const copied = await json(await tCopy.POST(time(`/documents/${id}/copy`, { method: "POST", token }), byId(id)))
    expect(copied.body.data.url).toMatch(/^https:\/\/app\.example\.test\/api\/v1\/sign\/copy\/.+/)
    const { verifyCopyToken } = await import("@/lib/esign/copy-token")
    expect(verifyCopyToken(process.env.ESIGN_SECRET!, copied.body.data.url.split("/copy/")[1])).toMatchObject({ ok: true, sid: signer!.id })
    // Another company's employee finds none of it.
    const other = await signIn("+994701112233", PASSWORD, "kab-b")
    expect((await tCopy.POST(time(`/documents/${id}/copy`, { method: "POST", token: other.cookie.value }), byId(id))).status).toBe(404)
  })

  it("«Elanlar və ad günləri»: HR writes, everyone it is for reads the same in the kabinet and in Time; a birthday is the day and the month", async () => {
    const { addDateKeyDays, currentDateKey } = await import("@/lib/mtm/mobile-week")
    const today = currentDateKey(new Date(), "Asia/Baku")
    const hr = (path: string, method = "GET", body?: unknown) => new NextRequest(`${HR}${path}`, { method, headers: body === undefined ? {} : { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) })
    pushes.length = 0

    const empty = await json(await hrAnnouncements.GET(hr("/announcements")))
    expect(empty, JSON.stringify(empty.body)).toMatchObject({ status: 200, body: { data: { announcements: [], birthdaysShown: true, today } } })
    expect(empty.body.data.departments.map((one: { name: string }) => one.name)).toEqual(["Marketinq", "Satış"])
    // A refusal names the field it is about; nothing is kept.
    expect(await json(await hrAnnouncements.POST(hr("/announcements", "POST", { title: "   " })))).toMatchObject({ status: 400, body: { field: "title", problem: "EMPTY" } })
    expect(await json(await hrAnnouncements.POST(hr("/announcements", "POST", { title: "Köhnə", showUntil: addDateKeyDays(today, -1) })))).toMatchObject({ status: 400, body: { field: "showUntil", problem: "PAST" } })
    expect(await json(await hrAnnouncements.POST(hr("/announcements", "POST", { title: "Başqa şöbəyə", departmentId: "no-such-department" })))).toMatchObject({ status: 400, body: { field: "departmentId", problem: "INVALID" } })
    expect(await bypass(() => prisma.mtmAnnouncement.count())).toBe(0)

    // The whole company, pinned and told: a push to each of the company's three employees, the title only.
    const holiday = await json(await hrAnnouncements.POST(hr("/announcements", "POST", { title: "Yeni il tətili: 31 dekabr – 4 yanvar", body: "Ofis bağlıdır.\nNövbətçi: 1-ci mərtəbə.", pinned: true, notify: true })))
    expect(holiday, JSON.stringify(holiday.body)).toMatchObject({ status: 201, body: { data: { pinned: true, notified: true, department: null, author: "Elçin Quliyev" } } })
    expect(pushes).toEqual([{ organizationId: "kab-a", agentIds: ["kab-aynur", "kab-kamran", "kab-rauf"], title: "Yeni elan", body: "Yeni il tətili: 31 dekabr – 4 yanvar",
      data: { target: "OwnKabinet", channel: "team-messages", announcementId: holiday.body.data.id } }])
    // Sales only, not told; changed later, it is not told again either.
    const plan = await json(await hrAnnouncements.POST(hr("/announcements", "POST", { title: "Satış planı", departmentId: "kab-dep-sales", showUntil: addDateKeyDays(today, 10) })))
    expect(plan.status).toBe(201)
    expect(pushes).toHaveLength(1)
    const changed = await json(await hrAnnouncement.PATCH(hr(`/announcements/${plan.body.data.id}`, "PATCH", { title: "Satış planı: yanvar", departmentId: "kab-dep-sales",
      showUntil: addDateKeyDays(today, 10), expectedUpdatedAt: plan.body.data.updatedAt }), byId(plan.body.data.id)))
    expect(changed, JSON.stringify(changed.body)).toMatchObject({ status: 200, body: { data: { title: "Satış planı: yanvar", notified: false } } })
    // A form read before the change is told the announcement changed; its text is not kept.
    expect(await json(await hrAnnouncement.PATCH(hr(`/announcements/${plan.body.data.id}`, "PATCH", { title: "Köhnə forma", expectedUpdatedAt: plan.body.data.updatedAt }), byId(plan.body.data.id))))
      .toMatchObject({ status: 409, body: { code: "MTM_ATTENDANCE_ANNOUNCEMENT_STALE" } })
    expect(pushes).toHaveLength(1)
    expect(await bypass(() => prisma.mtmAuditLog.count({ where: { entity: "mtm_announcement" } }))).toBe(3)

    // A birthday in three days, written in Rauf's file; Kamran's file has none.
    const inThree = addDateKeyDays(today, 3), birth = `1992-${inThree.slice(5)}`
    const raufFile = emptyDossier(); raufFile.person.birthDate = birth
    const savedRauf = await dossierRoute.PUT(new NextRequest(`${HR}/employees/kab-rauf/dossier`, { method: "PUT", headers: { "content-type": "application/json" },
      body: JSON.stringify(dossierBody(raufFile, {}, 0)) }), card("kab-rauf"))
    expect(savedRauf.status, await savedRauf.clone().text()).toBe(200)
    // Only the day and the month lie beside the sealed file.
    expect(await bypass(() => prisma.mtmEmployeeDossier.findFirst({ where: { agentId: "kab-rauf" }, select: { birthday: true, birthdayRead: true } }))).toEqual({ birthday: inThree.slice(5), birthdayRead: true })

    // Aynur works in marketing: the company's announcement, not the sales one; the same in the kabinet, the panel and Time.
    const aynur = await signIn("+994501234567", PASSWORD)
    const hers = await json(await kAnnouncements.GET(kab("/announcements", { cookie: aynur.cookie.value })))
    expect(hers.status, JSON.stringify(hers.body)).toBe(200)
    expect(hers.body.data.announcements.map((row: { title: string }) => row.title)).toEqual(["Yeni il tətili: 31 dekabr – 4 yanvar"])
    expect(hers.body.data.announcements[0].body).toBe("Ofis bağlıdır.\nNövbətçi: 1-ci mərtəbə.")
    expect(hers.body.data.birthdays).toEqual([{ agentId: "kab-rauf", name: "Rauf Əliyev", position: null, department: "Satış", date: inThree, inDays: 3, me: false }])
    expect(JSON.stringify(hers.body)).not.toContain(birth)
    expect(hers.body.data.myBirthday).toEqual({ known: false, hidden: false })
    expect((await json(await tAnnouncements.GET(time("/announcements", { token: aynur.cookie.value })))).body.data).toEqual(hers.body.data)
    const onPanel = (await json(await panel.GET(kab("/panel", { cookie: aynur.cookie.value })))).body.data.news
    expect(onPanel).toMatchObject({ total: 1, birthdaysShown: true, birthdays: [{ name: "Rauf Əliyev", inDays: 3 }] })
    // Rauf works in sales: both, the pinned one first, and his own birthday marked as his.
    const rauf = await signIn("+994551112233", PASSWORD)
    const his = (await json(await kAnnouncements.GET(kab("/announcements", { cookie: rauf.cookie.value })))).body.data
    expect(his.announcements.map((row: { title: string }) => row.title)).toEqual(["Yeni il tətili: 31 dekabr – 4 yanvar", "Satış planı: yanvar"])
    expect(his.birthdays).toMatchObject([{ agentId: "kab-rauf", me: true }])
    expect(his.myBirthday).toEqual({ known: true, hidden: false })

    // A file kept before the birthday column is read once and its day put beside it — the file's «saved at» untouched.
    const before = await bypass(() => prisma.mtmEmployeeDossier.findFirstOrThrow({ where: { agentId: "kab-rauf" }, select: { updatedAt: true } }))
    sql(scratch!.adminDb, `UPDATE mtm_employee_dossiers SET "birthday" = NULL, "birthdayRead" = false WHERE "agentId" = 'kab-rauf';`)
    expect((await json(await kAnnouncements.GET(kab("/announcements", { cookie: aynur.cookie.value })))).body.data.birthdays).toMatchObject([{ agentId: "kab-rauf", inDays: 3 }])
    expect(await bypass(() => prisma.mtmEmployeeDossier.findFirstOrThrow({ where: { agentId: "kab-rauf" }, select: { birthday: true, birthdayRead: true, updatedAt: true } })))
      .toEqual({ birthday: inThree.slice(5), birthdayRead: true, updatedAt: before.updatedAt })

    // Rauf hides his birthday from Time: nobody sees it, HR still does; Aynur has no birthday on file to hide.
    expect(await json(await tBirthday.POST(new NextRequest(`${TIME}/birthday`, { method: "POST", headers: { host: "localhost", "x-real-ip": "198.51.100.8", authorization: `Bearer ${rauf.cookie.value}`,
      "content-type": "application/json" }, body: JSON.stringify({ hidden: true }) })))).toMatchObject({ status: 200, body: { data: { hidden: true } } })
    expect((await json(await kAnnouncements.GET(kab("/announcements", { cookie: aynur.cookie.value })))).body.data.birthdays).toEqual([])
    expect((await json(await kAnnouncements.GET(kab("/announcements", { cookie: rauf.cookie.value })))).body.data.myBirthday).toEqual({ known: true, hidden: true })
    expect((await json(await hrAnnouncements.GET(hr("/announcements")))).body.data.birthdays).toEqual([])
    expect(await json(await kBirthday.POST(kab("/birthday", { method: "POST", cookie: aynur.cookie.value, body: { hidden: true } }))))
      .toMatchObject({ status: 409, body: { code: "MTM_ATTENDANCE_BIRTHDAY_UNKNOWN" } })
    expect(await json(await kBirthday.POST(kab("/birthday", { method: "POST", cookie: rauf.cookie.value, body: { hidden: "no" } })))).toMatchObject({ status: 400 })
    expect(await json(await kBirthday.POST(kab("/birthday", { method: "POST", cookie: rauf.cookie.value, body: { hidden: false } })))).toMatchObject({ status: 200, body: { data: { hidden: false } } })

    // The company turns birthdays off: none in the kabinet, none in Time; HR's page still lists the month's.
    expect((await hrPolicy.PUT(hr("/policy", "PUT", { attendanceBirthdaysShown: false }))).status).toBe(200)
    const off = (await json(await tAnnouncements.GET(time("/announcements", { token: aynur.cookie.value })))).body.data
    expect(off).toMatchObject({ birthdaysShown: false, birthdays: [] })
    expect((await json(await hrAnnouncements.GET(hr("/announcements")))).body.data).toMatchObject({ birthdaysShown: false, birthdays: [{ agentId: "kab-rauf" }] })
    expect((await hrPolicy.PUT(hr("/policy", "PUT", { attendanceBirthdaysShown: true }))).status).toBe(200)

    // Another company reads none of it; deleting takes it away for everyone.
    const other = await signIn("+994701112233", PASSWORD, "kab-b")
    expect((await json(await kAnnouncements.GET(kab("/announcements", { cookie: other.cookie.value })))).body.data).toMatchObject({ announcements: [], total: 0, birthdays: [] })
    expect((await hrAnnouncement.DELETE(hr(`/announcements/${holiday.body.data.id}`, "DELETE"), byId(holiday.body.data.id))).status).toBe(200)
    expect((await hrAnnouncement.DELETE(hr(`/announcements/${holiday.body.data.id}`, "DELETE"), byId(holiday.body.data.id))).status).toBe(404)
    expect((await json(await kAnnouncements.GET(kab("/announcements", { cookie: rauf.cookie.value })))).body.data.announcements.map((row: { title: string }) => row.title)).toEqual(["Satış planı: yanvar"])
  })

  it("«Arayışlar»: a person asks in the kabinet or in Time, both show one list, and only they and HR touch it", async () => {
    const kCerts = await import("@/app/api/v1/public/kabinet/certificates/route"), kCert = await import("@/app/api/v1/public/kabinet/certificates/[id]/route"), kFile = await import("@/app/api/v1/public/kabinet/certificates/[id]/file/route")
    const tCerts = await import("@/app/api/v2/mtm/mobile/route-field/attendance/certificates/route"), tCert = await import("@/app/api/v2/mtm/mobile/route-field/attendance/certificates/[id]/route")
    const hrCert = await import("@/app/api/v1/mtm/attendance/certificates/[id]/route")
    const cookie = (await signIn("+994501234567", PASSWORD)).cookie.value!, rauf = (await signIn("+994551112233", PASSWORD)).cookie.value!
    expect((await kCerts.GET(kab("/certificates"))).status).toBe(401); expect((await tCerts.GET(time("/certificates"))).status).toBe(401)
    expect((await kCerts.POST(kab("/certificates", { method: "POST", cookie, body: { kind: "work" }, origin: "https://elsewhere.example" }))).status, "another site's page").toBe(403)

    const pay = await json(await kCerts.POST(kab("/certificates", { method: "POST", cookie, body: { kind: "pay", addressee: "Nümunə Bank", note: "Kredit üçün" } })))
    expect(pay, JSON.stringify(pay.body)).toMatchObject({ status: 201, body: { data: { kind: "pay", state: "asked", addressee: "Nümunə Bank" } } })
    const work = await json(await tCerts.POST(time("/certificates", { method: "POST", token: cookie, body: { kind: "work" } })))
    expect(work.status, JSON.stringify(work.body)).toBe(201)
    const listed = (await json(await kCerts.GET(kab("/certificates", { cookie })))).body.data
    expect((await json(await tCerts.GET(time("/certificates", { token: cookie })))).body.data).toEqual(listed)
    expect(listed.certificates.map((row: { kind: string; state: string }) => [row.kind, row.state]).sort()).toEqual([["pay", "asked"], ["work", "asked"]])
    expect((await json(await panel.GET(kab("/panel", { cookie })))).body.data.certificates).toEqual({ waiting: 2, ready: 0 })

    // A colleague sees none of it, opens none of it and takes none of it back.
    const id = pay.body.data.id as string
    expect((await json(await kCerts.GET(kab("/certificates", { cookie: rauf })))).body.data.certificates).toEqual([])
    expect((await kCert.DELETE(kab(`/certificates/${id}`, { method: "DELETE", cookie: rauf }), byId(id))).status, "the same answer as for one that is not there").toBe(409)
    expect((await kCert.DELETE(kab("/certificates/cmy21eiat002p7dymkxoaimyx", { method: "DELETE", cookie: rauf }), byId("cmy21eiat002p7dymkxoaimyx"))).status).toBe(409)
    expect((await bypass(() => prisma.mtmCertificate.findFirst({ where: { id }, select: { withdrawnAt: true } }))).withdrawnAt).toBeNull()
    expect((await kFile.GET(kab(`/certificates/${id}/file`, { cookie: rauf }), byId(id))).status).toBe(404)
    // Not made yet: there is no file for its owner either.
    expect((await kFile.GET(kab(`/certificates/${id}/file`, { cookie }), byId(id))).status).toBeGreaterThanOrEqual(404)

    expect((await json(await tCert.DELETE(time(`/certificates/${work.body.data.id}`, { method: "DELETE", token: cookie }), byId(work.body.data.id)))).status).toBe(200)
    const declined = await json(await hrCert.POST(new NextRequest(`${HR}/certificates/${id}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "decline", reason: "Maaş hələ yazılmayıb" }) }), byId(id)))
    expect(declined.status, JSON.stringify(declined.body)).toBe(200)
    const after = (await json(await kCerts.GET(kab("/certificates", { cookie })))).body.data.certificates as Array<{ id: string; state: string; declineReason: string | null }>
    expect(after.find((row) => row.id === id)).toMatchObject({ state: "declined", declineReason: "Maaş hələ yazılmayıb" })
    expect((await json(await panel.GET(kab("/panel", { cookie })))).body.data.certificates).toEqual({ waiting: 0, ready: 0 })
    expect((await kCert.DELETE(kab(`/certificates/${id}`, { method: "DELETE", cookie }), byId(id))).status, "HR already answered").toBe(409)
  })

  it("«Şəxsi məlumatlarım»: what HR ask is answered in the kabinet or in Time, one set of answers, and only by its owner", async () => {
    const kFile = await import("@/app/api/v1/public/kabinet/file-request/route"), kPhoto = await import("@/app/api/v1/public/kabinet/file-request/photo/route")
    const tFile = await import("@/app/api/v2/mtm/mobile/route-field/attendance/file-request/route"), tPhoto = await import("@/app/api/v2/mtm/mobile/route-field/attendance/file-request/photo/route"), hrAsk = await import("@/app/api/v1/mtm/attendance/file-requests/route")
    const cookie = (await signIn("+994501234567", PASSWORD)).cookie.value!, rauf = (await signIn("+994551112233", PASSWORD)).cookie.value!
    expect((await kFile.GET(kab("/file-request"))).status).toBe(401); expect((await tFile.GET(time("/file-request"))).status).toBe(401)
    const asked = await json(await hrAsk.POST(new NextRequest(`${HR}/file-requests`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ topics: ["document", "address"], agentIds: ["kab-aynur"], days: 7 }) }), {} as never))
    expect(asked.status, JSON.stringify(asked.body)).toBe(201)
    expect((await json(await panel.GET(kab("/panel", { cookie })))).body.data.fileRequest).toMatchObject({ state: "asked", origin: "hr", questions: 4, answered: 0 })
    expect((await json(await panel.GET(kab("/panel", { cookie: rauf })))).body.data.fileRequest).toBeNull()

    // One answer from the kabinet, one from Time: both see both. A refusal names the field in either.
    expect((await kFile.PUT(kab("/file-request", { method: "PUT", cookie, body: { question: "address", value: { registered: "Bakı 1" } }, origin: "https://elsewhere.example" }))).status, "another site's page").toBe(403)
    expect(await json(await kFile.PUT(kab("/file-request", { method: "PUT", cookie, body: { question: "numbers", value: { fin: "7TEST", docNumber: "AA1" } } })))).toMatchObject({ status: 400, body: { success: false, code: "MTM_ATTENDANCE_FILE_REQUEST_INVALID", problem: "numbers.fin:FIN_INVALID" } })
    expect((await json(await kFile.PUT(kab("/file-request", { method: "PUT", cookie, body: { question: "address", value: { registered: "Bakı, Nümunə küçəsi 1", same: true } } })))).body.data.answered).toEqual(["address"])
    expect((await json(await tFile.PUT(time("/file-request", { method: "PUT", token: cookie, body: { question: "numbers", value: { fin: "7TEST4P", docNumber: "AA1" } } })))).body.data.answered).toEqual(["numbers", "address"])
    expect((await json(await tFile.GET(time("/file-request", { token: cookie })))).body.data).toEqual((await json(await kFile.GET(kab("/file-request", { cookie })))).body.data)
    expect(await json(await tFile.POST(time("/file-request", { method: "POST", token: cookie, body: { action: "send" } })))).toMatchObject({ status: 409, body: { problem: "photos:unanswered" } })

    // The photograph is its owner's: a colleague has no request to look at, and a page of another site puts nothing.
    const picture = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64")
    const form = () => { const body = new FormData(); body.set("side", "front"); body.set("file", new File([new Uint8Array(picture)], "a.png", { type: "image/png" })); return body }
    const put = await json(await tPhoto.POST(new NextRequest(time("/file-request/photo", { method: "GET", token: cookie }).url, { method: "POST", headers: { authorization: `Bearer ${cookie}` }, body: form() })))
    expect(put.body.data, JSON.stringify(put.body)).toMatchObject({ photos: { front: true, back: false } })
    const seen = await kPhoto.GET(kab("/file-request/photo?side=front", { cookie })) as Response
    expect([seen.status, seen.headers.get("content-type")]).toEqual([200, "image/png"]); expect(Buffer.from(await seen.arrayBuffer()).equals(picture)).toBe(true)
    expect((await kPhoto.GET(kab("/file-request/photo?side=front", { cookie: rauf }))).status).toBe(404)
    expect((await json(await kFile.GET(kab("/file-request", { cookie: rauf })))).body.data).toMatchObject({ request: null, changeable: expect.arrayContaining(["address", "account"]) })
    await bypass(() => prisma.mtmFileRequest.deleteMany({}))
  })

  it("shows the person's file read-only, saves the language, and closes when the password changes elsewhere", async () => {
    // HR fills in the file.
    const file = emptyDossier()
    file.person.legalName = "Məmmədova Aynur Rəşid qızı"
    file.person.docKind = "id_card"
    const saved = await dossierRoute.PUT(new NextRequest(`${HR}/employees/kab-aynur/dossier`, { method: "PUT", headers: { "content-type": "application/json" },
      body: JSON.stringify(dossierBody(file, { fin: "5ABCD7Q", docNumber: "AA1234567" }, 0)) }), card("kab-aynur"))
    expect(saved.status, await saved.clone().text()).toBe(200)

    const { cookie } = await signIn("+994501234567", PASSWORD)
    const mine = await json(await myData.GET(kab("/my-data", { cookie: cookie.value })))
    expect(mine).toMatchObject({ status: 200, body: { data: { editable: false, dossier: { person: { legalName: "Məmmədova Aynur Rəşid qızı", fin: null, docNumber: null } } } } })
    expect(mine.body.data.masked.fin).toMatch(/7Q$/)
    expect(JSON.stringify(mine.body)).not.toContain("5ABCD7Q")
    expect(JSON.stringify(mine.body)).not.toContain("AA1234567")

    expect(await json(await language.PUT(kab("/language", { method: "PUT", cookie: cookie.value, body: { language: "ru" } }))))
      .toMatchObject({ status: 200, body: { data: { language: "ru" } } })
    expect(await bypass(() => prisma.mtmAgent.findUnique({ where: { id: "kab-aynur" }, select: { appLanguage: true } }))).toEqual({ appLanguage: "ru" })

    // A new password set on the phone: this kabinet's token named the old one.
    await bypass(() => prisma.mtmAgent.update({ where: { id: "kab-aynur" }, data: { passwordHash: bcrypt.hashSync("Another-Fictional-2026!", 10) } }))
    const closed = await panel.GET(kab("/panel", { cookie: cookie.value }))
    expect(closed.status).toBe(401)
    expect(cookieOf(closed).header).toMatch(/ld_kabinet=;.*Max-Age=0/i)

    // «Çıxış» clears the cookie.
    const out = await session.DELETE(kab("/session", { method: "DELETE" }))
    expect(out.status).toBe(200)
    expect(cookieOf(out).header).toMatch(/Max-Age=0/i)
  })
})
