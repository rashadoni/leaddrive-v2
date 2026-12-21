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
vi.mock("@/lib/push-send", async original => ({ ...await original<typeof import("@/lib/push-send")>(), sendPushToUser: vi.fn(async () => ({ sent: 0, removed: 0 })) }))

function sql(url: string, statement: string) {
  const file = createRequire(import.meta.url).resolve("prisma/build/index.js")
  const result = spawnSync(process.execPath, [file, "db", "execute", "--url", url, "--stdin"], { input: statement, encoding: "utf8", timeout: 180_000, maxBuffer: 1024 * 1024 })
  if (result.status !== 0) throw new Error(`Kabinet fixture SQL failed: ${String(result.stderr || result.stdout).replace(/postgres(?:ql)?:\/\/[^\s]+/g, "[test database]")}`)
}
const pgDescribe = adminUrl ? describe : describe.skip
const KAB = "http://localhost/api/v1/public/kabinet"
const HR = "http://localhost/api/v1/mtm/attendance"
const PASSWORD = "Fictional-Kabinet-2026!"
const json = async (response: Response) => ({ status: response.status, body: await response.json() })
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
    sql(scratch!.adminDb, "DROP TABLE mtm_employee_sign_documents; DROP TABLE mtm_employee_files; DROP TABLE mtm_employee_doc_templates;")
    for (const migration of ["20260806120000_mtm_rls_coverage_completion", "20260806160000_mtm_rls_bypass_clause_normalization", "20270225090000_mtm_employee_documents", "20270226090000_mtm_employee_document_templates"]) sql(scratch!.adminDb, readFileSync(`prisma/migrations/${migration}/migration.sql`, "utf8"))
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
    const hash = await bcrypt.hash(PASSWORD, 10)
    await bypass(async () => {
      // A company with Personnel only — no routes, the usual office — and one with routes, where a field agent works.
      await prisma.organization.create({ data: { id: "kab-a", name: "Nümunə MMC", slug: "kab-a", modules: { personnel: true }, settings: { timezone: "Asia/Baku", language: "az" } } })
      await prisma.organization.create({ data: { id: "kab-b", name: "Başqa Şirkət MMC", slug: "kab-b", modules: { "route-field": true, personnel: true }, settings: { timezone: "Asia/Baku", language: "az" } } })
      for (const id of ["kab-a", "kab-b"]) await prisma.mtmSetting.create({ data: { organizationId: id, key: "attendanceEnabled", value: true } })
      // HR is the administrator; each office employee has the CRM user Personnel gives — no module, no CRM password.
      for (const [id, org, role, name] of [["kab-admin", "kab-a", "admin", "Elçin Quliyev"], ["kab-aynur-user", "kab-a", "viewer", "Aynur Məmmədova"],
        ["kab-rauf-user", "kab-a", "viewer", "Rauf Əliyev"], ["kab-other-user", "kab-b", "viewer", "Günel Rzayeva"]] as const)
        await prisma.user.create({ data: { id, organizationId: org, email: id === "kab-admin" ? "director@example.test" : `${id}@invalid.local`, name, role, passwordHash: "!personnel:sign-in-by-whatsapp-code" } })
      const office = { attendanceParticipant: true, status: "ACTIVE" as const, role: "EMPLOYEE" as const, passwordHash: hash }
      await prisma.mtmAgent.createMany({ data: [
        { ...office, id: "kab-aynur", organizationId: "kab-a", userId: "kab-aynur-user", name: "Aynur Məmmədova", phone: "+994501234567", email: "aynur@example.test", position: "Marketinq mütəxəssisi" },
        { ...office, id: "kab-rauf", organizationId: "kab-a", userId: "kab-rauf-user", name: "Rauf Əliyev", phone: "+994551112233", email: "rauf@example.test" },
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
    // The day she marked in Time.
    await bypass(() => prisma.mtmAgentWorkday.create({ data: { organizationId: "kab-a", agentId: "kab-aynur", workDate: new Date(`${drawn.body.data.today.date}T00:00:00.000Z`),
      status: "STARTED", startedAt: new Date(Date.now() - 2 * 3600_000) } }))
    const marked = await json(await days.GET(kab("/days", { cookie: cookie.value })))
    expect(marked.body.data.days[0]).toMatchObject({ date: drawn.body.data.today.date, status: "STARTED", completedAt: null })
    expect(marked.body.data.days[0].workedSeconds).toBeGreaterThan(7000)

    const sent = await json(await requests.POST(kab("/requests", { method: "POST", cookie: cookie.value, body: {
      clientRequestId: randomUUID(), kind: "SICK_LEAVE", unit: "DAYS", startDate: "2027-02-01", endDate: "2027-02-02", reason: "Həkim tövsiyəsi", attachmentIds: [] } })))
    expect(sent, JSON.stringify(sent.body)).toMatchObject({ status: 201, body: { data: { request: { status: "PENDING", startDate: "2027-02-01" } } } })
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
      clientRequestId: randomUUID(), kind: "SICK_LEAVE", unit: "DAYS", startDate: "2027-03-01", endDate: "2027-03-01", reason: "Başqa sayt", attachmentIds: [] } }))).status).toBe(403)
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
