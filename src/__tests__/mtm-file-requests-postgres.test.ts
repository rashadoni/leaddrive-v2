/**
 * Personnel → «Şəxsi işlər» on a real Postgres (owner 2026-12-29, mock docs/mockups/personnel-self-file): the routes HR's page
 * calls and the very functions «Kabinetim» and Time call for the person, connected as an application role without BYPASSRLS,
 * the table made by its own migration — only the browser session, pushes and mail are stood in.
 *
 *  - HR are told who lacks what; asking skips whoever cannot answer, has nothing to answer or is asked already.
 *  - The person answers one question at a time; a wrong answer is refused at its field; a secret comes back as a mask and lies sealed.
 *  - Nothing of the file changes until HR let it in; what is wrong goes back alone, with the reason; then the request forgets everything.
 *  - An account goes to the payroll, and only from somebody who sees it.
 *  - A reminder goes once; who left is asked no more; a photograph nobody needs leaves the disk.
 *
 * People and numbers are invented. Runs with MTM_ATTENDANCE_TEST_DATABASE_URL («MTM attendance database gate»).
 */
import { spawnSync } from "node:child_process"
import { createRequire } from "node:module"
import { existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { tmpdir } from "node:os"
import { NextRequest } from "next/server"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"
import { organizationForeignKeys } from "./helpers/organization-foreign-keys"
import type { FileRequestDetail, FileRequestsPage, OwnFileQuestions, OwnFileRequest } from "@/lib/mtm/file-requests-store"
import type { EmployeeDossier } from "@/lib/mtm/employee-dossier"

const adminUrl = process.env.MTM_ATTENDANCE_TEST_DATABASE_URL
if (!adminUrl && process.env.MTM_ATTENDANCE_DB_GATE === "required") throw new Error("MTM_ATTENDANCE_TEST_DATABASE_URL is required")
const scratch = vi.hoisted(() => {
  const admin = process.env.MTM_ATTENDANCE_TEST_DATABASE_URL
  if (!admin) return null
  const name = `mtm_files_${process.pid}_${Date.now()}`, role = `${name}_app`
  const db = new URL(admin); db.pathname = `/${name}`
  const app = new URL(db); app.username = role; app.password = "files-fixture-only"
  process.env.DATABASE_URL = app.toString()
  process.env.TENANT_PII_MASTER_KEY = "0123456789abcdef".repeat(4) // gitleaks:allow — synthetic test key
  return { name, role, adminDb: db.toString() }
})
const caller = vi.hoisted(() => ({ orgId: "fil-a", userId: "fil-admin", role: "admin", principalType: "session" as "session" | "api_key" }))
vi.mock("@/lib/api-auth", () => ({ getOrgId: vi.fn(async () => caller.orgId), getSession: vi.fn(async () => ({ ...caller, email: "fixture@example.test", name: "Fixture" })), requireSessionAuth: vi.fn(),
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
vi.mock("@/lib/email", () => ({ sendEmail: vi.fn(async () => ({ success: true })) }))
vi.mock("@/lib/push-send", async original => ({ ...await original<typeof import("@/lib/push-send")>(), sendPushToUser: vi.fn(async () => ({ sent: 0, removed: 0 })) }))
const pushed = vi.hoisted(() => ({ sent: [] as Array<{ agentIds: string[]; title: string; body: string; data: Record<string, string> }> }))
vi.mock("@/lib/mtm/push-notify", async original => ({ ...await original<typeof import("@/lib/mtm/push-notify")>(), notifyAgents: vi.fn(async (push: (typeof pushed.sent)[number]) => { pushed.sent.push(push); return { sent: push.agentIds.length } }) }))
vi.mock("@/lib/public-abuse-guard", async original => ({ ...await original<typeof import("@/lib/public-abuse-guard")>(), consumePublicRateLimitBatch: vi.fn(async () => ({ allowed: true, unavailable: false })),
  acquirePublicConcurrencySlot: vi.fn(async () => ({ allowed: true, unavailable: false })), releasePublicConcurrencySlot: vi.fn(async () => {}) }))

function sql(url: string, statement: string) {
  const file = createRequire(import.meta.url).resolve("prisma/build/index.js")
  const result = spawnSync(process.execPath, [file, "db", "execute", "--url", url, "--stdin"], { input: statement, encoding: "utf8", timeout: 180_000, maxBuffer: 1024 * 1024 })
  if (result.status !== 0) throw new Error(`File requests fixture SQL failed: ${String(result.stderr || result.stdout).replace(/postgres(?:ql)?:\/\/[^\s]+/g, "[test database]")}`)
}
const BASE = "http://localhost/api/v1/mtm/attendance"
const as = (userId: string, role: string, orgId = "fil-a") => { Object.assign(caller, { userId, role, orgId, principalType: "session" }) }
const admin = () => as("fil-admin", "admin"), hr = () => as("fil-hr", "manager")
const json = async (response: Response) => ({ status: response.status, body: await response.json() })
const pgDescribe = adminUrl ? describe : describe.skip
/** Ten in the morning in Baku of the day the run began: midnight may pass meanwhile, the routes still read this day. */
const TEN = Date.parse(`${new Date(Date.now() + 4 * 3_600_000).toISOString().slice(0, 10)}T06:00:00Z`)
const day = (offset: number) => new Date(TEN + offset * 86_400_000).toISOString().slice(0, 10)
const at = (offset: number, hours = 0) => new Date(TEN + offset * 86_400_000 + hours * 3_600_000)
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64")
const IBAN = "AZ21NABZ00000000137010001944", FIN = "7TEST4P"

pgDescribe("Personnel → the employee's own questions on real PostgreSQL", () => {
  let prisma: typeof import("@/lib/prisma").prisma
  let bypass: typeof import("@/lib/rls-context").runWithRlsBypass
  let tenant: typeof import("@/lib/rls-context").runWithTenant
  let store: typeof import("@/lib/mtm/file-requests-store")
  let http: typeof import("@/lib/mtm/file-requests-http")
  let facts: typeof import("@/lib/mtm/payroll-facts")
  let files: typeof import("@/lib/mtm/employee-dossier-store")
  let routes: Record<string, { GET?: any; POST?: any; PUT?: any; DELETE?: any }>
  let createdRole = false, createdDb = false
  const params = (value: Record<string, string>) => ({ params: Promise.resolve(value) })
  const request = (path: string, method = "GET", body?: unknown) => new NextRequest(`${BASE}/${path}`, { method, ...(body === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }) })
  const page = async () => (await json(await routes.all.GET(request("file-requests"), params({})))).body.data as FileRequestsPage
  const ask = async (body: unknown) => json(await routes.all.POST(request("file-requests", "POST", body), params({})))
  const look = async (id: string) => json(await routes.one.GET(request(`file-requests/${id}`), params({ id })))
  const decide = async (id: string, body: unknown) => json(await routes.one.POST(request(`file-requests/${id}`, "POST", body), params({ id })))
  const dossier = async (agentId: string) => (await json(await routes.dossier.GET(request(`employees/${agentId}/dossier`), params({ agentId })))).body.data.dossier as EmployeeDossier
  const bell = async () => ((await json(await routes.bell.GET(new NextRequest("http://localhost/api/v1/notifications"), params({})))).body.data?.notifications ?? []) as Array<{ entityType: string; entityId: string; title: string; message: string; url: string | null }>
  const self = (agentId: string, organizationId = "fil-a") => ({ organizationId, agentId, role: "EMPLOYEE" })
  /** The person's side: what the kabinet's and Time's routes do with a request, inside the tenant. */
  const person = (agentId: string) => {
    const say = async <T,>(run: () => Promise<T>): Promise<T | { code: string; problem: string | null; status: number }> => {
      try { return await tenant("fil-a", run) } catch (error) { const e = error as { code: string; problem?: string | null; status: number }; if (!e.code) throw error; return { code: e.code, problem: e.problem ?? null, status: e.status } }
    }
    const send = (method: string, body: unknown) => new NextRequest("http://localhost/file-request", { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) })
    return {
      read: () => say(() => store.readOwnFileQuestions(self(agentId))) as Promise<OwnFileQuestions>,
      answer: (question: string, value: unknown) => say(() => http.putOwnAnswer(self(agentId), send("PUT", { question, value }))) as Promise<OwnFileRequest & { problem?: string; code?: string }>,
      act: (body: unknown) => say(() => http.postOwnFile(self(agentId), send("POST", body))) as Promise<OwnFileRequest & { problem?: string; code?: string }>,
      photo: (side: string, bytes: Buffer = PNG) => {
        const form = new FormData(); form.set("side", side); form.set("file", new File([new Uint8Array(bytes)], "photo.png", { type: "image/png" }))
        return say(() => http.postOwnPhoto(self(agentId), new NextRequest("http://localhost/file-request/photo", { method: "POST", body: form }))) as Promise<OwnFileRequest & { problem?: string; code?: string }>
      },
    }
  }
  const row = (agentId: string, open = true) => bypass(() => prisma.mtmFileRequest.findFirst({ where: { agentId, ...(open ? { closedAt: null } : {}) }, orderBy: { createdAt: "desc" } }))
  const onDisk = () => { const folder = join(uploads.root, "employee-files", "fil-a"); return existsSync(folder) ? readdirSync(folder) : [] }
  const journal = () => bypass(() => prisma.mtmAuditLog.findMany({ where: { metadataKind: "mtm_attendance_file_requests" }, orderBy: { createdAt: "asc" } }))

  beforeAll(async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: TEN })
    uploads.root = mkdtempSync(join(tmpdir(), "file-requests-"))
    sql(adminUrl!, `CREATE ROLE "${scratch!.role}" LOGIN PASSWORD 'files-fixture-only' NOSUPERUSER NOBYPASSRLS`); createdRole = true
    sql(adminUrl!, `CREATE DATABASE "${scratch!.name}"`); createdDb = true
    const schemaFile = join(mkdtempSync(join(tmpdir(), "file-requests-schema-")), "schema.prisma")
    writeFileSync(schemaFile, readFileSync("prisma/schema.prisma", "utf8").split("\n").filter(line => !/Unsupported\("vector/.test(line)).join("\n"))
    const cli = createRequire(import.meta.url).resolve("prisma/build/index.js")
    const done = spawnSync(process.execPath, [cli, "db", "push", "--schema", schemaFile, "--skip-generate"], { env: { ...process.env, DATABASE_URL: scratch!.adminDb }, encoding: "utf8", timeout: 180_000, maxBuffer: 1024 * 1024 })
    if (done.status !== 0) throw new Error(`File requests fixture schema push failed: ${String(done.stderr).slice(-600)}`)
    sql(scratch!.adminDb, `DROP TABLE mtm_file_requests;`)
    for (const name of ["20260806120000_mtm_rls_coverage_completion", "20260806160000_mtm_rls_bypass_clause_normalization", "20270505090000_personnel_file_requests"]) sql(scratch!.adminDb, readFileSync(`prisma/migrations/${name}/migration.sql`, "utf8"))
    // The tables beside it, closed as their own migrations close them.
    sql(scratch!.adminDb, ["mtm_employee_dossiers", "mtm_employee_files", "mtm_payroll_persons"].map((table) => `ALTER TABLE ${table} ENABLE ROW LEVEL SECURITY; ALTER TABLE ${table} FORCE ROW LEVEL SECURITY; DROP POLICY IF EXISTS tenant_isolation ON ${table};
      CREATE POLICY tenant_isolation ON ${table} USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on') WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');`).join("\n"))
    sql(scratch!.adminDb, readFileSync("scripts/rls/enable-batch-5.sql", "utf8"))
    sql(scratch!.adminDb, organizationForeignKeys())
    sql(scratch!.adminDb, `GRANT USAGE ON SCHEMA public TO "${scratch!.role}"; GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO "${scratch!.role}";`)
    prisma = (await import("@/lib/prisma")).prisma
    ;({ runWithRlsBypass: bypass, runWithTenant: tenant } = await import("@/lib/rls-context"))
    store = await import("@/lib/mtm/file-requests-store")
    http = await import("@/lib/mtm/file-requests-http")
    facts = await import("@/lib/mtm/payroll-facts")
    files = await import("@/lib/mtm/employee-dossier-store")
    routes = {
      all: await import("@/app/api/v1/mtm/attendance/file-requests/route"), one: await import("@/app/api/v1/mtm/attendance/file-requests/[id]/route"), photo: await import("@/app/api/v1/mtm/attendance/file-requests/[id]/photo/route"), remind: await import("@/app/api/v1/mtm/attendance/file-requests/[id]/remind/route"),
      dossier: await import("@/app/api/v1/mtm/attendance/employees/[agentId]/dossier/route"), bell: await import("@/app/api/v1/notifications/route"),
    }
    const { USER_HIDEABLE_MODULE_IDS } = await import("@/lib/user-module-access")
    await bypass(async () => {
      for (const orgId of ["fil-a", "fil-b"]) {
        await prisma.organization.create({ data: { id: orgId, name: `Nümunə ${orgId} MMC`, slug: orgId, modules: { "route-field": true, personnel: true }, features: ["personnel"], settings: { timezone: "Asia/Baku", language: "az" } } })
        await prisma.mtmSetting.create({ data: { organizationId: orgId, key: "attendanceEnabled", value: true } })
      }
      const user = (id: string, role: string, over: Record<string, unknown> = {}, organizationId = "fil-a") => prisma.user.create({ data: { id, organizationId, email: `${id}@example.test`, name: id, role, passwordHash: "unusable-fixture-hash", ...over } })
      await user("fil-admin", "admin"); await user("fil-hr", "manager", { mtmAttendanceAll: true }); await user("fil-sales", "sales"); await user("fil-foreign", "admin", {}, "fil-b")
      await user("fil-leyla-user", "viewer", { hiddenModules: [...USER_HIDEABLE_MODULE_IDS] })
      const base = { organizationId: "fil-a", attendanceParticipant: true, status: "ACTIVE" as const, role: "EMPLOYEE" as const, createdAt: at(-900) }
      await prisma.mtmAgent.createMany({ data: [
        { ...base, id: "fil-leyla", name: "Leyla Əliyeva", position: "Satış meneceri", userId: "fil-leyla-user", phone: "+994500000001", appLanguage: "ru" },
        { ...base, id: "fil-murad", name: "Murad Quliyev", position: "Anbardar", phone: "+994500000002" },
        { ...base, id: "fil-nigar", name: "Nigar Məmmədova", phone: null },
        { ...base, id: "fil-orxan", name: "Orxan Kərimov", phone: "+994500000004" },
        { ...base, id: "fil-hr-card", name: "Aytən Quliyeva", position: "Kadrlar", userId: "fil-hr", phone: "+994500000005" },
        { ...base, id: "fil-foreign-card", organizationId: "fil-b", name: "Başqa Şirkət", phone: "+994500000006" },
      ] })
      await prisma.mtmDeviceToken.create({ data: { organizationId: "fil-a", agentId: "fil-leyla", token: "fixture-token-leyla", platform: "android" } as never })
    })
  }, 240_000)
  afterAll(async () => {
    vi.useRealTimers()
    await prisma?.$disconnect()
    if (createdDb) sql(adminUrl!, `DROP DATABASE "${scratch!.name}" WITH (FORCE)`)
    if (createdRole) sql(adminUrl!, `DROP ROLE "${scratch!.role}"`)
  })

  it("tells HR who lacks what, and asks only those who can answer", async () => {
    hr()
    const before = await page()
    expect(before).toMatchObject({ companySlug: "fil-a", seesPay: true, requests: [] })
    expect(before.people.map((one) => [one.id, one.reach, one.own])).toEqual([["fil-hr-card", "link", true], ["fil-leyla", "time", false], ["fil-murad", "link", false], ["fil-nigar", "none", false], ["fil-orxan", "link", false]])
    expect(before.people.find((one) => one.id === "fil-leyla")!).toMatchObject({ missing: ["document", "address", "emergency", "family", "education", "account"], incomplete: true })
    expect(before.people.some((one) => one.id === "fil-foreign-card")).toBe(false)

    for (const [body, problem] of [[{ topics: ["document"], agentIds: [] }, "people:required"], [{ topics: ["salary"], agentIds: ["fil-leyla"] }, "topics:required"], [{ topics: ["address"], agentIds: ["fil-leyla"], days: 90 }, "days:range"]] as const)
      expect(await ask(body)).toMatchObject({ status: 400, body: { code: "MTM_ATTENDANCE_FILE_REQUEST_INVALID", problem } })

    const made = await ask({ topics: ["document", "address", "account"], agentIds: ["fil-leyla", "fil-murad", "fil-nigar", "fil-hr-card"], days: 7 })
    expect(made.status).toBe(201)
    expect(made.body.data.asked.map((one: { id: string; reach: string; phone: string }) => [one.id, one.reach, one.phone])).toEqual([["fil-leyla", "time", "+994500000001"], ["fil-murad", "link", "+994500000002"]])
    expect(made.body.data.skipped.map((one: { id: string; why: string }) => [one.id, one.why])).toEqual([["fil-hr-card", "own"], ["fil-nigar", "unreachable"]])
    // In the person's own language, and it opens their own data; nothing of what is asked is in it.
    expect(pushed.sent.map((one) => [one.agentIds, one.title, one.data])).toEqual([[["fil-murad"], "Kadrlar şöbəsi məlumatlarınızı soruşur", expect.objectContaining({ target: "OwnKabinet", section: "me" })], [["fil-leyla"], "Кадры просят ваши данные", expect.objectContaining({ target: "OwnKabinet", section: "me" })]])

    // Asked again, both at once: the request they have stays the only one.
    const twice = await Promise.all([ask({ topics: ["family"], agentIds: ["fil-leyla"] }), ask({ topics: ["family"], agentIds: ["fil-leyla"] })])
    for (const one of twice) expect(one.body.data).toMatchObject({ asked: [], skipped: [{ id: "fil-leyla", why: "open" }] })
    expect(await bypass(() => prisma.mtmFileRequest.count({ where: { organizationId: "fil-a" } }))).toBe(2)
    expect((await page()).requests.map((one) => [one.employee.id, one.state, one.answered, one.questions, one.dueOn, one.opened])).toEqual(expect.arrayContaining([["fil-leyla", "asked", 0, ["photos", "name", "numbers", "address", "account"], day(7), false]]))

    as("fil-sales", "sales"); expect((await ask({ topics: ["address"], agentIds: ["fil-orxan"] })).status).toBe(403)
    admin(); caller.principalType = "api_key"; expect((await json(await routes.all.GET(request("file-requests"), params({})))).status).toBe(403)
  })

  it("takes one answer at a time, refuses a wrong one at its field and never says a secret back", async () => {
    const leyla = person("fil-leyla")
    expect(await leyla.read()).toMatchObject({ changeable: [], request: { state: "asked", origin: "hr", dueOn: day(7), questions: ["photos", "name", "numbers", "address", "account"], answered: [], masked: { fin: null }, photos: { front: false, back: false } } })
    expect((await row("fil-leyla"))!.openedAt).toEqual(at(0))

    // The photograph first: the answer needs both sides of an id card.
    expect(await leyla.answer("photos", { docKind: "id_card" })).toMatchObject({ code: "MTM_ATTENDANCE_FILE_REQUEST_INVALID", problem: "photos.front:PHOTO" })
    expect(await leyla.photo("front", Buffer.from("not a picture"))).toMatchObject({ code: "MTM_ATTENDANCE_FILE_INVALID", problem: "TYPE" })
    expect(await leyla.photo("front", Buffer.from("%PDF-1.7 scan"))).toMatchObject({ code: "MTM_ATTENDANCE_FILE_INVALID", problem: "TYPE" })
    await leyla.photo("front"); const first = onDisk()
    expect(await leyla.photo("front")).toMatchObject({ photos: { front: true, back: false }, answered: [] })
    // Taken again: the first one is gone, and what is on the disk is not the picture itself.
    expect(onDisk()).toHaveLength(1); expect(onDisk()).not.toEqual(first)
    expect(readFileSync(join(uploads.root, "employee-files", "fil-a", onDisk()[0])).includes(PNG)).toBe(false)
    await leyla.photo("back")
    expect(await leyla.answer("photos", { docKind: "id_card" })).toMatchObject({ answered: ["photos"] })

    expect(await leyla.answer("name", { legalName: "", birthDate: "1994-05-02" })).toMatchObject({ problem: "name.legalName:REQUIRED" })
    expect(await leyla.answer("name", { legalName: "Əliyeva Leyla Kamran qızı", birthDate: day(1) })).toMatchObject({ problem: "name.birthDate:IN_FUTURE" })
    await leyla.answer("name", { legalName: "Əliyeva Leyla Kamran qızı", birthDate: "1994-05-02" })
    expect(await leyla.answer("numbers", { fin: "7TES", docNumber: "AA0000001", docExpiresOn: day(900) })).toMatchObject({ problem: "numbers.fin:FIN_INVALID" })
    expect(await leyla.answer("numbers", { fin: FIN, docNumber: "AA0000001", docExpiresOn: day(-1) })).toMatchObject({ problem: "numbers.docExpiresOn:EXPIRED" })
    const numbers = await leyla.answer("numbers", { fin: FIN, docNumber: "AA0000001", docExpiresOn: day(900) })
    expect(numbers.masked).toEqual({ fin: `••••${FIN.slice(-3)}`, docNumber: "••••001", iban: null })
    expect(JSON.stringify(numbers)).not.toContain(FIN)
    // Only the day is put right; the numbers left alone stay as they were typed.
    expect(await leyla.answer("numbers", { docExpiresOn: day(901) })).toMatchObject({ masked: { fin: expect.stringContaining(FIN.slice(-3)) }, values: { numbers: { docExpiresOn: day(901) } } })
    expect(await leyla.answer("family", { maritalStatus: "single" })).toMatchObject({ problem: "question:unknown", status: 409 })

    expect(await leyla.act({ action: "send" })).toMatchObject({ problem: "address:unanswered", status: 409 })
    await leyla.answer("address", { registered: "Bakı şəhəri, Nümunə küçəsi 1", same: false, living: "Bakı şəhəri, Sınaq küçəsi 2" })
    expect(await leyla.answer("account", { iban: "AZ21NABZ00000000137010001945", bank: "" })).toMatchObject({ problem: "account.iban:IBAN_INVALID" })
    expect(await leyla.answer("account", { iban: "az21 nabz 0000 0000 1370 1000 1944", bank: "Nümunə Bank" })).toMatchObject({ answered: ["photos", "name", "numbers", "address", "account"], masked: { iban: "•••• 1944" } })

    // Sealed: neither the name nor a number is anywhere in the row or the journal.
    const kept = JSON.stringify([await row("fil-leyla"), await journal()])
    for (const word of ["Leyla Kamran", FIN, "AA0000001", "Nümunə küçəsi", "137010001944"]) expect(kept).not.toContain(word)
    // Nothing of the file has changed yet.
    hr(); expect((await dossier("fil-leyla")).person.legalName).toBeNull()

    expect(await leyla.act({ action: "send" })).toMatchObject({ state: "sent", answered: ["photos", "name", "numbers", "address", "account"] })
    for (const who of [admin, hr]) { who(); expect((await bell()).filter((one) => one.entityType === "mtm_attendance_file_request")).toEqual([expect.objectContaining({ title: "Anketi doldurub", message: "Leyla Əliyeva cavablarını göndərib, yoxlamaq qalıb", url: `/mtm/attendance/people?tab=files&request=${(await row("fil-leyla"))!.id}` })]) }
    as("fil-sales", "sales"); expect((await bell()).some((one) => one.entityType === "mtm_attendance_file_request")).toBe(false)
  })

  it("lets in what is right and sends back the one that is not, with the reason", async () => {
    hr(); pushed.sent.length = 0
    const id = (await row("fil-leyla"))!.id, shown = (await look(id)).body.data as FileRequestDetail
    expect(shown).toMatchObject({ state: "sent", own: false, needsPay: false, employee: { name: "Leyla Əliyeva" }, photos: [{ side: "front", mime: "image/png" }, { side: "back", mime: "image/png" }] })
    // Whole, to be compared with the picture; and the journal says who looked.
    expect(shown.answers.find((one) => one.question === "numbers")!.lines).toEqual([{ field: "fin", value: FIN }, { field: "docNumber", value: "AA0000001" }, { field: "docExpiresOn", value: day(901), as: "day" }])
    expect(shown.answers.find((one) => one.question === "account")!.lines[0]).toEqual({ field: "iban", value: "AZ21 NABZ 0000 0000 1370 1000 1944" })
    expect((await journal()).filter((one) => one.action === "MTM_ATTENDANCE_FILE_REQUEST_OPENED").map((one) => one.actorUserId)).toEqual(["fil-hr"])
    const photo = await routes.photo.GET(request(`file-requests/${id}/photo?side=back`), params({ id })) as Response
    expect([photo.status, photo.headers.get("content-type"), photo.headers.get("cache-control")]).toEqual([200, "image/png", expect.stringContaining("no-store")])
    expect(Buffer.from(await photo.arrayBuffer()).equals(PNG)).toBe(true)

    // The person puts one thing right meanwhile: what HR looked at is not what they would let in.
    const leyla = person("fil-leyla")
    await leyla.answer("address", { registered: "Bakı şəhəri, Nümunə küçəsi 1", same: true })
    expect(await decide(id, { sentAt: shown.sentAt, returned: [] })).toMatchObject({ status: 409, body: { code: "MTM_ATTENDANCE_FILE_REQUEST_CHANGED" } })
    vi.setSystemTime(at(0, 1)); await leyla.act({ action: "send" })
    // The bell has an unread line about it already: not a second one.
    expect((await bell()).filter((one) => one.entityType === "mtm_attendance_file_request")).toHaveLength(1)
    const again = (await look(id)).body.data as FileRequestDetail
    expect(again.sentAt).not.toBe(shown.sentAt)

    expect(await decide(id, { sentAt: again.sentAt, returned: [{ question: "photos", reason: "other", note: " " }] })).toMatchObject({ status: 400, body: { problem: "photos:note" } })
    const decided = await decide(id, { sentAt: again.sentAt, returned: [{ question: "photos", reason: "blurred" }, { question: "numbers", reason: "other", note: "Nömrə vəsiqədəki kimi deyil" }] })
    expect(decided).toMatchObject({ status: 200, body: { data: { accepted: 3, returned: 2 } } })
    expect(pushed.sent.map((one) => [one.agentIds, one.title])).toEqual([[["fil-leyla"], "Один ответ надо поправить"]])
    expect((await dossier("fil-leyla")).person).toMatchObject({ legalName: "Əliyeva Leyla Kamran qızı", birthDate: "1994-05-02", registeredAddress: "Bakı şəhəri, Nümunə küçəsi 1", docNumber: null })
    expect((await bypass(() => prisma.mtmEmployeeDossier.findFirstOrThrow({ where: { agentId: "fil-leyla" } }))).birthday).toBe("05-02")
    expect((await tenant("fil-a", () => prisma.$transaction((tx: Parameters<typeof facts.readStandings>[0]) => facts.readStandings(tx, "fil-a", ["fil-leyla"])))).get("fil-leyla")).toMatchObject({ account: IBAN, bank: "Nümunə Bank", held: [] })

    // Only what was sent back is asked now, with the reason beside it.
    expect((await leyla.read()).request).toMatchObject({ state: "returned", questions: ["photos", "numbers"], answered: [], returned: { photos: { reason: "blurred", note: null }, numbers: { reason: "other", note: "Nömrə vəsiqədəki kimi deyil" } }, photos: { front: true, back: true } })
    expect(await leyla.act({ action: "send" })).toMatchObject({ problem: "photos:unanswered" })
    await leyla.photo("front"); await leyla.answer("photos", { docKind: "id_card" })
    await leyla.answer("numbers", { fin: FIN, docNumber: "AA0000002", docExpiresOn: day(901) })
    vi.setSystemTime(at(0, 2)); expect(await leyla.act({ action: "send" })).toMatchObject({ state: "sent" })

    const last = (await look(id)).body.data as FileRequestDetail
    expect(await decide(id, { sentAt: last.sentAt, returned: [] })).toMatchObject({ body: { data: { accepted: 2, returned: 0 } } })
    expect((await dossier("fil-leyla")).person).toMatchObject({ docExpiresOn: day(901), docKind: "id_card" })
    expect((await tenant("fil-a", () => prisma.$transaction((tx: Parameters<typeof files.readEmployeeDossierFile>[0]) => files.readEmployeeDossierFile(tx, "fil-a", "fil-leyla")))).person).toMatchObject({ fin: FIN, docNumber: "AA0000002" })
    // The photographs are files of the card; the request remembers only that it was.
    expect((await bypass(() => prisma.mtmEmployeeFile.findMany({ where: { agentId: "fil-leyla" }, orderBy: { title: "asc" } }))).map((one) => [one.title, one.uploadedBy])).toEqual([["Şəxsiyyət vəsiqəsi (arxa tərəfi)", null], ["Şəxsiyyət vəsiqəsi (üz tərəfi)", null]])
    expect(await row("fil-leyla", false)).toMatchObject({ outcome: "accepted", closedBy: "fil-hr", questions: [], answers: null, frontKey: null, backKey: null })
    expect(onDisk()).toHaveLength(2)
    expect((await look(id)).status).toBe(404)
    expect((await page()).people.find((one) => one.id === "fil-leyla")!).toMatchObject({ missing: ["emergency", "family", "education"], requestId: null })
    vi.setSystemTime(at(0))
  })

  it("lets a person report a change themselves, and shows HR what was before", async () => {
    const leyla = person("fil-leyla")
    expect(await leyla.read()).toMatchObject({ request: null, changeable: ["address", "family", "document", "emergency", "account"] })
    expect(await leyla.act({ action: "change", topic: "education" })).toMatchObject({ problem: "topic:unknown" })
    const both = await Promise.all([leyla.act({ action: "change", topic: "address" }), leyla.act({ action: "change", topic: "address" })])
    expect(both.map((one) => one.code ?? "started").sort()).toEqual(["MTM_ATTENDANCE_FILE_REQUEST_OPEN", "started"])
    // What the file has stands in the field already.
    expect((await leyla.read()).request).toMatchObject({ origin: "self", questions: ["address"], values: { address: { registered: "Bakı şəhəri, Nümunə küçəsi 1", same: true } } })
    await leyla.answer("address", { registered: "Sumqayıt şəhəri, Yeni küçə 5", same: true })
    vi.setSystemTime(at(0, 3)); await leyla.act({ action: "send" })
    hr()
    const id = (await row("fil-leyla"))!.id, shown = (await look(id)).body.data as FileRequestDetail
    expect(shown).toMatchObject({ origin: "self", answers: [{ question: "address", changes: true, before: [{ field: "registeredAddress", value: "Bakı şəhəri, Nümunə küçəsi 1" }, { field: "sameAddress", value: "" }], lines: [{ field: "registeredAddress", value: "Sumqayıt şəhəri, Yeni küçə 5" }, { field: "sameAddress", value: "" }] }] })
    await decide(id, { sentAt: shown.sentAt, returned: [] })
    expect((await dossier("fil-leyla")).person).toMatchObject({ registeredAddress: "Sumqayıt şəhəri, Yeni küçə 5", legalName: "Əliyeva Leyla Kamran qızı" })

    // Another account: what stands for them in the payroll otherwise stays, and HR who do not see the payroll do not see it here.
    await tenant("fil-a", () => prisma.$transaction(async (tx: Parameters<typeof facts.readStandings>[0]) => {
      const standing = (await facts.readStandings(tx, "fil-a", ["fil-leyla"])).get("fil-leyla")!
      await tx.mtmPayrollPerson.update({ where: { organizationId_agentId: { organizationId: "fil-a", agentId: "fil-leyla" } }, data: { details: facts.sealStanding("fil-a", { ...standing, held: [{ id: "h1", kind: "alimony", name: "Aliment", cents: null, percent: 25 }] as never }) } })
    }))
    await leyla.act({ action: "change", topic: "account" }); await leyla.answer("account", { iban: "AZ96AZEJ00000000001234567890", bank: "" })
    vi.setSystemTime(at(0, 4)); await leyla.act({ action: "send" })
    const pay = (await row("fil-leyla"))!.id
    await bypass(() => prisma.mtmSetting.create({ data: { organizationId: "fil-a", key: "personnelPayAdminOnly", value: true } }))
    hr()
    const hidden = (await look(pay)).body.data as FileRequestDetail
    expect(hidden).toMatchObject({ needsPay: true, answers: [{ question: "account", lines: [], before: [] }] })
    expect((await page()).people.every((one) => !one.missing.includes("account"))).toBe(true)
    expect((await decide(pay, { sentAt: hidden.sentAt, returned: [] })).status).toBe(403)
    expect((await ask({ topics: ["account"], agentIds: ["fil-orxan"] })).status).toBe(403)
    admin()
    const seen = (await look(pay)).body.data as FileRequestDetail
    expect(seen.answers[0]).toMatchObject({ before: [{ field: "iban", value: "•••• 1944" }, { field: "bank", value: "Nümunə Bank" }], changes: true })
    expect((await decide(pay, { sentAt: seen.sentAt, returned: [] })).status).toBe(200)
    expect((await tenant("fil-a", () => prisma.$transaction((tx: Parameters<typeof facts.readStandings>[0]) => facts.readStandings(tx, "fil-a", ["fil-leyla"])))).get("fil-leyla")).toMatchObject({ account: "AZ96AZEJ00000000001234567890", bank: null, held: [{ percent: 25 }] })
    await bypass(() => prisma.mtmSetting.deleteMany({ where: { key: "personnelPayAdminOnly" } }))

    // Changed their mind: gone, with its photograph.
    const files = onDisk().length
    await leyla.act({ action: "change", topic: "document" }); expect((await leyla.read()).request!.questions).toEqual(["photos", "numbers"])
    await leyla.photo("front"); expect(onDisk()).toHaveLength(files + 1)
    expect(await leyla.act({ action: "withdraw" })).toEqual({ withdrawn: true }); expect(onDisk()).toHaveLength(files)
    // What HR asked is not theirs to take away.
    expect(await person("fil-murad").act({ action: "withdraw" })).toMatchObject({ code: "MTM_ATTENDANCE_FILE_REQUEST_ASKED", status: 403 })
    vi.setSystemTime(at(0))
  })

  it("reminds once, stops asking who left, and keeps every company to itself", async () => {
    hr(); pushed.sent.length = 0
    const id = (await row("fil-murad"))!.id, remind = async () => json(await routes.remind.POST(request(`file-requests/${id}/remind`, "POST"), params({ id })))
    // A day before the last day, in the morning, and only once however many ticks there are.
    const tick = (now: Date) => store.runFileRequests(now)
    expect(await tick(at(5))).toEqual({ reminded: 0, closed: 0 })
    expect(await tick(at(6, 8))).toEqual({ reminded: 0, closed: 0 })
    const ticks = await Promise.all([tick(at(6)), tick(at(6))])
    expect(ticks.reduce((sum, one) => sum + one.reminded, 0)).toBe(1)
    expect(await tick(at(7))).toEqual({ reminded: 0, closed: 0 })
    expect(pushed.sent.map((one) => [one.agentIds, one.title])).toEqual([[["fil-murad"], "Məlumatlarınız hələ gözlənilir"]])
    // By hand: not again within the day.
    vi.setSystemTime(at(8)); expect((await remind()).status).toBe(200); expect(await remind()).toMatchObject({ status: 409, body: { code: "MTM_ATTENDANCE_FILE_REQUEST_REMINDED" } }); vi.setSystemTime(at(0))

    // Another company neither sees nor touches it.
    as("fil-foreign", "admin", "fil-b")
    expect((await page()).people.map((one) => one.id)).toEqual(["fil-foreign-card"])
    expect((await look(id)).status).toBe(404); expect((await decide(id, { sentAt: null, returned: [] })).status).toBe(404)
    expect((await json(await routes.one.DELETE(request(`file-requests/${id}`, "DELETE"), params({ id })))).status).toBe(404)
    expect((await ask({ topics: ["address"], agentIds: ["fil-orxan"] })).status).toBe(404)

    // HR do not let in their own.
    await person("fil-hr-card").act({ action: "change", topic: "emergency" }); await person("fil-hr-card").answer("emergency", { name: "Rauf", relation: "qardaş", phone: "+994 50 000 00 09" }); await person("fil-hr-card").act({ action: "send" })
    hr(); const own = (await row("fil-hr-card"))!.id, mine = (await look(own)).body.data as FileRequestDetail
    expect(mine.own).toBe(true); expect((await decide(own, { sentAt: mine.sentAt, returned: [] })).status).toBe(403)
    admin(); expect((await decide(own, { sentAt: mine.sentAt, returned: [] })).status).toBe(200)

    // Left: the question is taken back by itself, with whatever was photographed.
    const files = onDisk().length
    await person("fil-murad").photo("front")
    await bypass(() => prisma.mtmAgent.update({ where: { id: "fil-murad" }, data: { status: "INACTIVE" } }))
    expect(await tick(at(1))).toEqual({ reminded: 0, closed: 1 })
    expect(await row("fil-murad", false)).toMatchObject({ outcome: "left", frontKey: null, answers: null }); expect(onDisk()).toHaveLength(files)
    expect(await person("fil-murad").read()).toMatchObject({ status: 403 })

    // Taken back by HR.
    await ask({ topics: ["address"], agentIds: ["fil-orxan"] })
    const orxan = (await row("fil-orxan"))!.id
    expect((await json(await routes.one.DELETE(request(`file-requests/${orxan}`, "DELETE"), params({ id: orxan })))).status).toBe(200)
    expect(await row("fil-orxan", false)).toMatchObject({ outcome: "cancelled", closedBy: "fil-admin" })
  })

  it("holds its own rules in the database, and goes with the company", async () => {
    const insert = (data: Record<string, unknown>) => bypass(() => prisma.mtmFileRequest.create({ data: { organizationId: "fil-a", agentId: "fil-orxan", origin: "hr", createdBy: "fil-admin", asked: ["address"], questions: ["address"], ...data } as never }))
    await expect(insert({ asked: ["salary"], questions: ["salary"] })).rejects.toThrow(/mtm_file_requests_asked_check/)
    await expect(insert({ questions: ["name"] })).rejects.toThrow(/mtm_file_requests_questions_check/)
    await expect(insert({ answers: '{"address":{}}' })).rejects.toThrow(/mtm_file_requests_answers_check/)
    await expect(insert({ frontKey: "../../etc/passwd", frontMime: "image/png", frontSize: 1 })).rejects.toThrow(/mtm_file_requests_front_check/)
    await expect(insert({ closedAt: at(0), outcome: "accepted", answers: "v2:1:sealed" })).rejects.toThrow(/mtm_file_requests_forgotten_check/)
    await insert({}); await expect(insert({})).rejects.toThrow(/Unique constraint/)
    await bypass(() => prisma.mtmFileRequest.create({ data: { organizationId: "fil-b", agentId: "fil-foreign-card", origin: "hr", createdBy: "fil-foreign", asked: ["address"], questions: ["address"] } }))
    expect(await tenant("fil-b", () => prisma.mtmFileRequest.count())).toBe(1)
    await bypass(() => prisma.$executeRaw`DELETE FROM organizations WHERE id = 'fil-b'`)
    expect(await bypass(() => prisma.mtmFileRequest.count({ where: { organizationId: "fil-b" } }))).toBe(0)
  })
})
