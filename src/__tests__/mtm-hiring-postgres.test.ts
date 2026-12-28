/**
 * Personnel → «Vakansiyalar» on a real Postgres (owner 2026-12-28, mock docs/mockups/personnel-hiring — «Давай, строй подбор»):
 * the routes the page calls and the ten-minute tick, connected as an application role without BYPASSRLS, the tables made by
 * their own migration — only the session, the push and the mail are stood in.
 *
 *  - HR open a vacancy; a manager sees the one they lead and nothing else; another company sees none; an API key opens nothing.
 *  - A name, a number, a note and a file's name lie sealed, and neither the journal nor a notice says who the candidate is.
 *  - One number applies to one vacancy once, two people pressing at once make one step, and a stale card changes nothing.
 *  - Taking on makes the employee's card, or ties the candidate to the card that has this number already.
 *  - A meeting is told of once an hour before; six months after closing the candidates go with their files, their number stays.
 *  - The candidates' own page is shut until it is opened in the code; when it is, a number that applied before is not told of it.
 *
 * People and numbers are invented. Runs with MTM_ATTENDANCE_TEST_DATABASE_URL («MTM attendance database gate»).
 */
import { spawnSync } from "node:child_process"
import { createRequire } from "node:module"
import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { tmpdir } from "node:os"
import { NextRequest } from "next/server"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"
import { organizationForeignKeys } from "./helpers/organization-foreign-keys"
import { withoutIds } from "./helpers/without-ids"

const adminUrl = process.env.MTM_ATTENDANCE_TEST_DATABASE_URL
if (!adminUrl && process.env.MTM_ATTENDANCE_DB_GATE === "required") throw new Error("MTM_ATTENDANCE_TEST_DATABASE_URL is required")
const scratch = vi.hoisted(() => {
  const admin = process.env.MTM_ATTENDANCE_TEST_DATABASE_URL
  if (!admin) return null
  const name = `mtm_hiring_${process.pid}_${Date.now()}`, role = `${name}_app`
  const db = new URL(admin); db.pathname = `/${name}`
  const app = new URL(db); app.username = role; app.password = "hiring-fixture-only"
  process.env.DATABASE_URL = app.toString()
  process.env.TENANT_PII_MASTER_KEY = "0123456789abcdef".repeat(4) // gitleaks:allow — synthetic test key
  process.env.NEXTAUTH_SECRET = "hiring-link-secret-fixture-only-0123456789" // gitleaks:allow — synthetic
  return { name, role, adminDb: db.toString() }
})
const caller = vi.hoisted(() => ({ orgId: "hir-a", userId: "hir-hr", role: "manager", principalType: "session" as "session" | "api_key" }))
vi.mock("@/lib/api-auth", () => ({ getOrgId: vi.fn(async () => caller.orgId), getSession: vi.fn(async () => ({ ...caller, email: "fixture@example.test", name: "Fixture" })), requireSessionAuth: vi.fn(),
  getOrgModuleContext: async () => ({ plan: "starter", addons: [], modules: { personnel: true } }),
  requireAuth: async () => ({ ...caller, email: "fixture@example.test", name: "Fixture" }), isAuthError: (value: unknown) => value instanceof Response }))
vi.mock("@/lib/tenant-capability-access", async original => ({ ...await original<typeof import("@/lib/tenant-capability-access")>(),
  requireTenantCapabilityAccessResponse: async () => null, getTenantCapabilityAccess: async () => ({ allowed: true }) }))
const uploads = vi.hoisted(() => ({ root: "" }))
vi.mock("@/lib/runtime-paths", async original => {
  const actual = await original<typeof import("@/lib/runtime-paths")>()
  const nodePath = await import("node:path")
  return { ...actual, runtimePrivateUploadDirectory: (subdir: string) => nodePath.join(uploads.root, subdir) }
})
/** The candidates' page as it stands in the code, until a case opens it. */
const page = vi.hoisted(() => ({ open: false }))
vi.mock("@/lib/mtm/hiring-link", async original => { const actual = await original<typeof import("@/lib/mtm/hiring-link")>(); return { ...actual, hiringPageOpen: () => page.open || actual.hiringPageOpen() } })
vi.mock("@/lib/email", () => ({ sendEmail: vi.fn(async () => ({ success: true })) }))
const pushed = vi.hoisted(() => ({ said: [] as string[] }))
vi.mock("@/lib/push-send", async original => ({ ...await original<typeof import("@/lib/push-send")>(), sendPushToUser: vi.fn(async (_user: string, payload: { title?: string; body?: string }) => { pushed.said.push(`${payload.title} ${payload.body}`); return { sent: 1, removed: 0 } }) }))

function sql(url: string, statement: string) {
  const file = createRequire(import.meta.url).resolve("prisma/build/index.js")
  const result = spawnSync(process.execPath, [file, "db", "execute", "--url", url, "--stdin"], { input: statement, encoding: "utf8", timeout: 180_000, maxBuffer: 1024 * 1024 })
  if (result.status !== 0) throw new Error(`Hiring fixture SQL failed: ${String(result.stderr || result.stdout).replace(/postgres(?:ql)?:\/\/[^\s]+/g, "[test database]")}`)
}
const BASE = "http://localhost/api/v1/mtm/attendance/hiring"
const as = (userId: string, role: string, orgId = "hir-a", principalType: "session" | "api_key" = "session") => { Object.assign(caller, { userId, role, orgId, principalType }) }
const hr = () => as("hir-hr", "manager"), lead = () => as("hir-lead", "manager"), admin = () => as("hir-admin", "admin")
type Answer = { status: number; body: { data?: never; code?: string; problem?: string; detail?: { candidateId?: string } } }
const json = async (response: Response) => ({ status: response.status, body: await response.json() }) as Answer
const SEALED = /^v2:\d+:[A-Za-z0-9+/]+=*$/
const pgDescribe = adminUrl ? describe : describe.skip
const DAY = 86_400_000
/** A day of Baku, counted from today: the routes read the real clock. */
const day = (offset: number) => new Date(Date.now() + 4 * 3_600_000 + offset * DAY).toISOString().slice(0, 10)
const PDF = Buffer.from("%PDF-1.7\n1 0 obj << /Type /Catalog >> endobj\n%%EOF\n")

type Board = import("@/lib/mtm/hiring-store").VacancyBoard
type Card = import("@/lib/mtm/hiring-store").CandidateCard
type Home = import("@/lib/mtm/hiring-store").HiringPage

pgDescribe("Personnel → vacancies and candidates on real PostgreSQL", () => {
  let prisma: typeof import("@/lib/prisma").prisma
  let bypass: typeof import("@/lib/rls-context").runWithRlsBypass
  let store: typeof import("@/lib/mtm/hiring-store")
  let link: typeof import("@/lib/mtm/hiring-link")
  let routes: {
    home: typeof import("@/app/api/v1/mtm/attendance/hiring/route"); choices: typeof import("@/app/api/v1/mtm/attendance/hiring/choices/route"); vacancy: typeof import("@/app/api/v1/mtm/attendance/hiring/vacancies/[id]/route")
    add: typeof import("@/app/api/v1/mtm/attendance/hiring/vacancies/[id]/candidates/route"); candidate: typeof import("@/app/api/v1/mtm/attendance/hiring/candidates/[id]/route"); file: typeof import("@/app/api/v1/mtm/attendance/hiring/candidates/[id]/file/route")
    hire: typeof import("@/app/api/v1/mtm/attendance/hiring/candidates/[id]/hire/route"); bell: typeof import("@/app/api/v1/notifications/route"); policy: typeof import("@/app/api/v1/mtm/attendance/policy/route"); entry: typeof import("@/app/api/v1/mtm/attendance/route")
  }
  let createdRole = false, createdDb = false, seller = "", books = ""
  const id = (value: string) => ({ params: Promise.resolve({ id: value }) }), none = { params: Promise.resolve({}) }
  const request = (path = "", method = "GET", body?: unknown) => new NextRequest(`${BASE}${path}`, { method, ...(body === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }) })
  const form = (fields: Record<string, unknown> | null, file?: { bytes: Buffer; name: string }) => { const data = new FormData(); if (fields) data.set("input", JSON.stringify(fields)); if (file) data.set("file", new File([new Uint8Array(file.bytes)], file.name)); return new NextRequest(BASE, { method: "POST", body: data }) }
  const ADVERT = { title: "Satış meneceri", positionId: "hir-place", headcount: 2, pay: { from: "1 000", to: "1300" }, wants: ["ready:experience", "Şənbə iş günüdür"], about: "Müştəri axtarışı.\nKomanda ilə iş.", place: "Bakı", leadUserId: "hir-lead" }
  const openVacancy = async (fields: Record<string, unknown> = {}) => json(await routes.home.POST(request("", "POST", { ...ADVERT, ...fields }), none))
  const home = async () => (await json(await routes.home.GET(request(), none))).body.data as unknown as Home
  const board = async (vacancyId: string) => json(await routes.vacancy.GET(request(), id(vacancyId)))
  const boardOf = async (vacancyId: string) => (await board(vacancyId)).body.data as unknown as Board
  const add = async (vacancyId: string, fields: Record<string, unknown>) => json(await routes.add.POST(request("", "POST", { source: "wa", ...fields }), id(vacancyId)))
  const person = async (vacancyId: string, name: string, phone: string, fields: Record<string, unknown> = {}) => ((await add(vacancyId, { name, phone, ...fields })).body.data as unknown as { id: string }).id
  const card = async (candidateId: string) => json(await routes.candidate.GET(request(), id(candidateId)))
  const step = async (candidateId: string, body: Record<string, unknown>) => json(await routes.candidate.POST(request("", "POST", body), id(candidateId)))
  const change = async (candidateId: string, body: Record<string, unknown>) => json(await routes.candidate.PATCH(request("", "PATCH", body), id(candidateId)))
  const row = (candidateId: string) => bypass(() => prisma.mtmCandidate.findUniqueOrThrow({ where: { id: candidateId } }))
  const files = () => { try { return readdirSync(join(uploads.root, "candidate-files", "hir-a")) } catch { return [] } }
  const heard = async () => ((await json(await routes.bell.GET(new NextRequest("http://localhost/api/v1/notifications"), none))).body.data as unknown as { notifications: Array<{ entityType: string; entityId: string; title: string; message: string; url: string | null }> }).notifications.filter((one) => one.entityType === "mtm_attendance_hiring")

  beforeAll(async () => {
    uploads.root = mkdtempSync(join(tmpdir(), "hiring-"))
    sql(adminUrl!, `CREATE ROLE "${scratch!.role}" LOGIN PASSWORD 'hiring-fixture-only' NOSUPERUSER NOBYPASSRLS`); createdRole = true
    sql(adminUrl!, `CREATE DATABASE "${scratch!.name}"`); createdDb = true
    const schemaFile = join(mkdtempSync(join(tmpdir(), "hiring-schema-")), "schema.prisma")
    writeFileSync(schemaFile, readFileSync("prisma/schema.prisma", "utf8").split("\n").filter(line => !/Unsupported\("vector/.test(line)).join("\n"))
    const cli = createRequire(import.meta.url).resolve("prisma/build/index.js")
    const made = spawnSync(process.execPath, [cli, "db", "push", "--schema", schemaFile, "--skip-generate"], { env: { ...process.env, DATABASE_URL: scratch!.adminDb }, encoding: "utf8", timeout: 180_000, maxBuffer: 1024 * 1024 })
    if (made.status !== 0) throw new Error(`Hiring fixture schema push failed: ${String(made.stderr).slice(-600)}`)
    sql(scratch!.adminDb, "DROP TABLE mtm_candidate_events; DROP TABLE mtm_candidates; DROP TABLE mtm_vacancies;")
    for (const migration of ["20260806120000_mtm_rls_coverage_completion", "20260806160000_mtm_rls_bypass_clause_normalization", "20270420093000_personnel_hiring"]) sql(scratch!.adminDb, readFileSync(`prisma/migrations/${migration}/migration.sql`, "utf8"))
    sql(scratch!.adminDb, readFileSync("scripts/rls/enable-batch-5.sql", "utf8"))
    sql(scratch!.adminDb, organizationForeignKeys())
    sql(scratch!.adminDb, `GRANT USAGE ON SCHEMA public TO "${scratch!.role}"; GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO "${scratch!.role}";`)
    prisma = (await import("@/lib/prisma")).prisma
    ;({ runWithRlsBypass: bypass } = await import("@/lib/rls-context"))
    store = await import("@/lib/mtm/hiring-store"); link = await import("@/lib/mtm/hiring-link")
    routes = {
      home: await import("@/app/api/v1/mtm/attendance/hiring/route"), choices: await import("@/app/api/v1/mtm/attendance/hiring/choices/route"), vacancy: await import("@/app/api/v1/mtm/attendance/hiring/vacancies/[id]/route"),
      add: await import("@/app/api/v1/mtm/attendance/hiring/vacancies/[id]/candidates/route"), candidate: await import("@/app/api/v1/mtm/attendance/hiring/candidates/[id]/route"), file: await import("@/app/api/v1/mtm/attendance/hiring/candidates/[id]/file/route"),
      hire: await import("@/app/api/v1/mtm/attendance/hiring/candidates/[id]/hire/route"), bell: await import("@/app/api/v1/notifications/route"), policy: await import("@/app/api/v1/mtm/attendance/policy/route"), entry: await import("@/app/api/v1/mtm/attendance/route"),
    }
    await bypass(async () => {
      for (const orgId of ["hir-a", "hir-b"]) {
        await prisma.organization.create({ data: { id: orgId, name: `Nümunə ${orgId} MMC`, slug: orgId, modules: { personnel: true }, settings: { timezone: "Asia/Baku", language: "az", invoice: { defaultCurrency: "AZN" } } } })
        await prisma.mtmSetting.create({ data: { organizationId: orgId, key: "attendanceEnabled", value: true } })
      }
      for (const [userId, org, role, all] of [["hir-admin", "hir-a", "admin", false], ["hir-hr", "hir-a", "manager", true], ["hir-lead", "hir-a", "manager", false], ["hir-other", "hir-a", "manager", false], ["hir-foreign", "hir-b", "admin", false]] as const)
        await prisma.user.create({ data: { id: userId, organizationId: org, email: `${userId}@example.test`, name: userId === "hir-lead" ? "Zaur Demo" : userId, role, mtmAttendanceAll: all, preferredLanguage: "az", passwordHash: "unusable-fixture-hash" } })
      await prisma.mtmDepartment.create({ data: { id: "hir-sales", organizationId: "hir-a", name: "Satış" } })
      const base = { organizationId: "hir-a", attendanceParticipant: true, status: "ACTIVE" as const }
      await prisma.mtmAgent.createMany({ data: [
        { ...base, id: "hir-lead-card", name: "Zaur Demo", role: "MANAGER", userId: "hir-lead", position: "Satış rəhbəri", departmentId: "hir-sales" },
        { ...base, id: "hir-other-card", name: "Başqa Rəhbər", role: "MANAGER", userId: "hir-other", position: "Anbar rəhbəri" },
        { ...base, id: "hir-seller", name: "Orxan Nümunə", role: "EMPLOYEE", position: "Satış meneceri", departmentId: "hir-sales", phone: "+994500000001" },
      ] })
      await prisma.mtmPosition.create({ data: { id: "hir-place", organizationId: "hir-a", name: "Satış meneceri", headcount: 3, departmentId: "hir-sales" } })
    })
  }, 240_000)
  afterAll(async () => {
    await prisma?.$disconnect()
    if (createdDb) sql(adminUrl!, `DROP DATABASE "${scratch!.name}" WITH (FORCE)`)
    if (createdRole) sql(adminUrl!, `DROP ROLE "${scratch!.role}"`)
  })

  it("lets HR open a vacancy from the staffing table and says at the field what is wrong", async () => {
    hr()
    expect(await home()).toMatchObject({ manages: true, waiting: [], vacancies: [], closed: [] })
    const offered = (await json(await routes.choices.GET(request("/choices"), none))).body.data as unknown as import("@/lib/mtm/hiring-store").VacancyChoices
    // Three places, one seller: two are empty. Whoever has no card or no right to write leads nothing.
    expect(offered).toMatchObject({ positions: [{ id: "hir-place", name: "Satış meneceri", unit: "Satış", vacant: 2 }], currency: "AZN", me: "hir-hr" })
    expect(offered.leads.map((one) => one.id).sort()).toEqual(["hir-admin", "hir-hr", "hir-lead", "hir-other"])
    for (const [fields, problem] of [[{ title: " " }, "title:required"], [{ headcount: 0 }, "headcount:range"], [{ pay: { from: "1300", to: "1000" } }, "pay:order"], [{ pay: { from: "min", to: "" } }, "pay:number"], [{ wants: ["ready:unknown"] }, "wants:long"], [{ leadUserId: "hir-foreign" }, "lead:unknown"], [{ positionId: "no-such" }, "position:unknown"]] as const)
      expect(await openVacancy(fields), problem).toMatchObject({ status: 400, body: { code: "MTM_ATTENDANCE_VACANCY_INVALID", problem } })
    const opened = await openVacancy()
    expect(opened.status, JSON.stringify(opened.body)).toBe(200)
    seller = (opened.body.data as unknown as { id: string }).id
    books = ((await openVacancy({ title: "Mühasib", positionId: null, headcount: 1, pay: null, wants: [], about: "", place: "", leadUserId: null })).body.data as unknown as { id: string }).id
    expect((await boardOf(seller)).vacancy).toMatchObject({ title: "Satış meneceri", headcount: 2, left: 2, pay: { fromCents: 100_000, toCents: 130_000, currency: "AZN" }, wants: ["ready:experience", "Şənbə iş günüdür"], place: "Bakı", lead: { id: "hir-lead", name: "Zaur Demo" }, days: 0, total: 0 })
    // The page for candidates is shut: no link is offered.
    expect(await boardOf(seller)).toMatchObject({ manages: true, links: null, candidates: [], sources: [] })
    // Changed: the words are new, the people and the days stay.
    expect((await json(await routes.vacancy.PUT(request("", "PUT", { ...ADVERT, place: "Gəncə" }), id(seller)))).status).toBe(200)
    expect((await boardOf(seller)).vacancy.place).toBe("Gəncə")
  })

  it("shows a manager the vacancy they lead and nothing else, and another company none of it", async () => {
    lead()
    expect(await home()).toMatchObject({ manages: false, vacancies: [{ id: seller }] })
    expect((await board(books)).status).toBe(404)
    expect((await openVacancy()).status).toBe(403)
    expect((await json(await routes.vacancy.PUT(request("", "PUT", ADVERT), id(seller)))).status).toBe(403)
    expect((await json(await routes.vacancy.POST(request("", "POST", { action: "close" }), id(seller)))).status).toBe(403)
    as("hir-other", "manager"); expect(await home()).toMatchObject({ manages: false, vacancies: [] }); expect((await board(seller)).status).toBe(404)
    as("hir-foreign", "admin", "hir-b"); expect((await home()).vacancies).toEqual([]); expect((await board(seller)).status).toBe(404)
    as("hir-admin", "admin", "hir-a", "api_key"); expect((await json(await routes.home.GET(request(), none))).status).toBe(403)
  })

  let rena = "", kamil = ""
  it("keeps a candidate sealed, once per number, with a resume only its reader's own eyes open", async () => {
    lead()
    for (const [fields, problem] of [[{ name: "R", phone: "+994500000101" }, "name:required"], [{ name: "Rəna Demo", phone: "+994" }, "phone:required"], [{ name: "Rəna Demo", phone: "+99450000" }, "phone:number"], [{ name: "Rəna Demo", phone: "+994500000101", source: "" }, "source:required"], [{ name: "Rəna Demo", phone: "+994500000101", source: "team", referredBy: "hir-foreign" }, "referredBy:unknown"]] as const)
      expect(await add(seller, fields), problem).toMatchObject({ status: 400, body: { code: "MTM_ATTENDANCE_CANDIDATE_INVALID", problem } })
    const made = await json(await routes.add.POST(form({ name: "Rəna Demo", phone: "+994 50 000-01-01", source: "team", referredBy: "hir-seller", note: "Sabahdan başlaya bilər" }, { bytes: PDF, name: "Rəna CV.pdf" }), id(seller)))
    expect(made.status, JSON.stringify(made.body)).toBe(200)
    rena = (made.body.data as unknown as { id: string }).id
    const kept = await row(rena)
    expect(kept.details).toMatch(SEALED); expect(kept.phoneIndex).not.toContain("500000101")
    expect(files()).toHaveLength(1)
    expect(readFileSync(join(uploads.root, "candidate-files", "hir-a", kept.fileKey!)).includes("%PDF")).toBe(false)
    expect((await card(rena)).body.data).toMatchObject({ name: "Rəna Demo", phone: "+994500000101", note: "Sabahdan başlaya bilər", source: "team", referredBy: "Orxan Nümunə", stage: "new", todo: "call", own: false, file: { name: "Rəna CV.pdf", kind: "pdf", size: PDF.length }, manages: false, company: "Nümunə hir-a MMC", companySlug: "hir-a", vacancy: { id: seller, place: "Gəncə", left: 2, closed: false } })
    const opened = await routes.file.GET(new NextRequest(`${BASE}/x`), id(rena))
    expect(opened.headers.get("content-type")).toBe("application/pdf"); expect(opened.headers.get("cache-control")).toContain("no-store"); expect(Buffer.from(await opened.arrayBuffer()).equals(PDF)).toBe(true)
    // The same number, however it is written: the candidate who has it is named to whoever adds.
    expect(await add(seller, { name: "Başqa Ad", phone: "+994500000101" })).toMatchObject({ status: 409, body: { problem: "phone:taken", detail: { candidateId: rena } } })
    // Pressed twice at once: one candidate.
    const twice = await Promise.all([add(seller, { name: "Kamil Demo", phone: "+994500000102" }), add(seller, { name: "Kamil Demo", phone: "+994500000102" })])
    expect(twice.map((one) => one.status).sort()).toEqual([200, 409])
    kamil = (twice.find((one) => one.status === 200)!.body.data as unknown as { id: string }).id
    // A file is what its bytes say, and a refused one leaves nothing on the disk.
    expect(await json(await routes.file.POST(form(null, { bytes: Buffer.from("<script>alert(1)</script> not a resume"), name: "cv.pdf" }), id(kamil)))).toMatchObject({ status: 400, body: { problem: "file:type" } })
    expect(await json(await routes.file.POST(form(null, { bytes: Buffer.concat([PDF, Buffer.alloc(5 * 1024 * 1024)]), name: "cv.pdf" }), id(kamil)))).toMatchObject({ status: 413, body: { problem: "file:large" } })
    expect(files()).toHaveLength(1)
    // Put in place of the old one: the old file goes.
    expect((await json(await routes.file.POST(form(null, { bytes: Buffer.concat([PDF, Buffer.from("2")]), name: "yeni.pdf" }), id(rena)))).body.data).toMatchObject({ file: { name: "yeni.pdf" } })
    expect(files()).toHaveLength(1); expect(files()[0]).not.toBe(kept.fileKey)
    as("hir-other", "manager"); expect((await card(rena)).status).toBe(404); expect((await routes.file.GET(new NextRequest(`${BASE}/x`), id(rena))).status).toBe(404)
    as("hir-foreign", "admin", "hir-b"); expect((await card(rena)).status).toBe(404); expect((await step(rena, { action: "missed" })).status).toBe(404)
    const journal = withoutIds(await bypass(() => prisma.mtmAuditLog.findMany({ where: { metadataKind: "mtm_attendance_hiring" } })))
    expect(journal).toContain("MTM_ATTENDANCE_CANDIDATE_ADDED"); expect(journal).toContain("MTM_ATTENDANCE_CANDIDATE_FILE_OPENED"); expect(journal).not.toMatch(/Rəna|Kamil|500000101|Sabahdan|CV\.pdf/)
  })

  it("moves a candidate a step at a time, once, by the company's clock", async () => {
    lead()
    const called = (await step(rena, { action: "missed", seen: "new" })).body.data as unknown as Card
    // Tomorrow at ten in Baku.
    expect(called).toMatchObject({ stage: "call", todo: "later", nextAt: `${day(1)}T06:00:00.000Z` })
    expect(called.history.map((one) => one.kind)).toEqual(["missed", "file", "added"])
    expect(called.history[0]).toMatchObject({ by: "Zaur Demo" })
    // A card that has moved meanwhile is not moved again.
    expect(await step(rena, { action: "offer", seen: "new" })).toMatchObject({ status: 409, body: { code: "MTM_ATTENDANCE_CANDIDATE_MOVED" } })
    for (const [at, problem] of [["", "at:required"], [`${day(-1)}T11:00`, "at:past"], [`${day(200)}T11:00`, "at:far"]] as const) expect(await step(rena, { action: "meet", at }), problem).toMatchObject({ status: 400, body: { problem } })
    expect((await step(rena, { action: "move", stage: "meet" })).body.problem).toBe("at:required")
    expect((await step(rena, { action: "meet", at: `${day(2)}T11:00` })).body.data).toMatchObject({ stage: "meet", todo: "meeting", meetAt: `${day(2)}T07:00:00.000Z`, nextAt: null })
    expect((await change(rena, { stars: 4, note: "Yaxşı danışır" })).body.data).toMatchObject({ stars: 4, note: "Yaxşı danışır", name: "Rəna Demo" })
    expect((await change(rena, { stars: 6 })).body.problem).toBe("stars:range")
    expect(await change(rena, { phone: "+994500000102" })).toMatchObject({ status: 409, body: { problem: "phone:taken" } })
    // Two presses at once: one offer.
    const both = await Promise.all([step(rena, { action: "offer", seen: "meet" }), step(rena, { action: "offer", seen: "meet" })])
    expect(both.map((one) => one.status).sort()).toEqual([200, 409])
    // «Hired» is not a column to be dropped on.
    expect((await step(rena, { action: "move", stage: "hired" })).status).toBe(409)
    expect((await json(await routes.hire.POST(request("", "POST", { name: "Rəna Demo" }), id(rena)))).status).toBe(403)
    expect((await step(rena, { action: "agreed" })).body.data).toMatchObject({ stage: "offer", agreed: true, todo: "agreed" })
    // HR hear that somebody has agreed; the lead, who pressed it, does not, and nobody is named.
    expect(await heard()).toEqual([])
    hr()
    expect(await heard()).toMatchObject([{ entityId: rena, url: `/mtm/attendance/hiring?candidate=${rena}`, message: expect.stringContaining("Satış meneceri") }])
    expect(JSON.stringify([await heard(), pushed.said])).not.toMatch(/Rəna|Demo/)
    expect((await home()).waiting).toMatchObject([{ kind: "agreed", count: 1, first: { id: rena, name: "Rəna Demo", vacancy: "Satış meneceri" } }, { kind: "call", count: 1, first: { id: kamil } }])
    lead()
    expect((await home()).waiting.map((one) => one.kind)).toEqual(["call"])
    expect((await step(kamil, { action: "reject", reason: "bored" })).body.problem).toBe("reason:required")
    expect((await step(kamil, { action: "reject", reason: "pay" })).body.data).toMatchObject({ todo: "rejected", rejectReason: "pay" })
    expect(await step(kamil, { action: "offer" })).toMatchObject({ status: 409, body: { code: "MTM_ATTENDANCE_CANDIDATE_DECIDED" } })
    expect((await step(kamil, { action: "restore" })).body.data).toMatchObject({ stage: "new", todo: "call", rejectReason: null })
  })

  it("takes a candidate on: a new employee's card, or the one with this number", async () => {
    hr()
    const ready = (await json(await routes.hire.GET(request(), id(rena)))).body.data as unknown as import("@/lib/mtm/hiring-store").HireChoices
    expect(ready).toMatchObject({ name: "Rəna Demo", phone: "+994500000101", position: "Satış meneceri", departmentId: "hir-sales", hireDate: day(1) })
    const press = () => routes.hire.POST(request("", "POST", { name: ready.name, phone: ready.phone, position: ready.position, departmentId: ready.departmentId, teamId: null, hireDate: ready.hireDate }), id(rena)).then(json)
    const taken = await press()
    expect(taken.status, JSON.stringify(taken.body)).toBe(200)
    const { agentId } = taken.body.data as unknown as { agentId: string }
    expect(taken.body.data).toMatchObject({ name: "Rəna Demo", left: 1, vacancyId: seller })
    expect(await bypass(() => prisma.mtmAgent.findUniqueOrThrow({ where: { id: agentId }, select: { name: true, phone: true, role: true, position: true, departmentId: true } }))).toEqual({ name: "Rəna Demo", phone: "+994500000101", role: "EMPLOYEE", position: "Satış meneceri", departmentId: "hir-sales" })
    expect((await card(rena)).body.data).toMatchObject({ stage: "hired", hiredAgentId: agentId, vacancy: { left: 1 } })
    expect((await boardOf(seller)).vacancy).toMatchObject({ left: 1, stages: { hired: 1 } })
    expect(await press()).toMatchObject({ status: 409, body: { code: "MTM_ATTENDANCE_CANDIDATE_DECIDED" } })
    // The number of somebody who works here already: no second card; the candidate may be tied to theirs.
    const orxan = await person(seller, "Orxan Nümunə", "+994500000001")
    await step(orxan, { action: "offer" })
    expect(await json(await routes.hire.POST(request("", "POST", { name: "Orxan Nümunə", hireDate: null }), id(orxan)))).toMatchObject({ status: 409, body: { code: "MTM_ATTENDANCE_EMPLOYEE_PHONE_TAKEN" } })
    expect((await card(orxan)).body.data).toMatchObject({ stage: "offer" })
    expect((await json(await routes.hire.POST(request("", "POST", { link: true }), id(orxan)))).body.data).toMatchObject({ agentId: "hir-seller", left: 0 })
  })

  it("reminds once an hour before a meeting and when somebody is to be called again", async () => {
    hr()
    const met = await person(seller, "Leyla Demo", "+994500000103"), silent = await person(books, "Tural Demo", "+994500000104"), now = new Date()
    await bypass(() => prisma.mtmCandidate.update({ where: { id: met }, data: { stage: "meet", meetAt: new Date(now.getTime() + 50 * 60_000) } }))
    await bypass(() => prisma.mtmCandidate.update({ where: { id: silent }, data: { stage: "call", nextAt: new Date(now.getTime() - 60_000) } }))
    const ticks = await Promise.all([store.runHiring(now), store.runHiring(now)])
    expect(ticks[0].told + ticks[1].told).toBe(2)
    expect((await store.runHiring(new Date(now.getTime() + 600_000))).told).toBe(0)
    // The one who leads it, and for a vacancy nobody leads — whoever runs Personnel.
    lead(); expect((await heard()).filter((one) => one.entityId === met)).toHaveLength(1); expect((await heard()).some((one) => one.entityId === silent)).toBe(false)
    hr(); expect((await heard()).filter((one) => one.entityId === silent)).toHaveLength(1); expect((await heard()).some((one) => one.entityId === met)).toBe(false)
    // Moved to another hour: told of again.
    await step(met, { action: "meet", at: `${day(3)}T12:00` })
    expect((await store.runHiring(new Date(`${day(3)}T07:10:00Z`))).told).toBe(1)
  })

  it("is closed and opened again, and six months later forgets its people but not how many they were", async () => {
    hr()
    const act = async (action: string, vacancyId = seller) => json(await routes.vacancy.POST(request("", "POST", { action }), id(vacancyId)))
    expect((await act("close")).status).toBe(200)
    expect(await home()).toMatchObject({ vacancies: [{ id: books }], closed: [{ id: seller, total: 4 }] })
    expect(await add(seller, { name: "Gec Gələn", phone: "+994500000105" })).toMatchObject({ status: 409, body: { code: "MTM_ATTENDANCE_VACANCY_CLOSED" } })
    // Whoever is left may still be answered.
    expect(await step(kamil, { action: "missed" })).toMatchObject({ status: 409 }); expect((await step(kamil, { action: "reject", reason: "other" })).status).toBe(200)
    expect((await boardOf(seller)).eraseOn).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    const closedAt = new Date(Date.UTC(2026, 7, 31, 9))
    await bypass(() => prisma.mtmVacancy.update({ where: { id: seller }, data: { closedAt } }))
    // The last day of a shorter month, not «180 days».
    expect((await store.runHiring(new Date(Date.UTC(2027, 1, 28, 8)))).erased).toBe(0)
    expect((await act("reopen")).status).toBe(200)
    expect((await store.runHiring(new Date(Date.UTC(2027, 5, 1)))).erased).toBe(0)
    await bypass(() => prisma.mtmVacancy.update({ where: { id: seller }, data: { closedAt } }))
    expect(files()).toHaveLength(1)
    const gone = await Promise.all([store.runHiring(new Date(Date.UTC(2027, 1, 28, 10))), store.runHiring(new Date(Date.UTC(2027, 1, 28, 10)))])
    expect(gone[0].erased + gone[1].erased).toBe(4)
    expect(files()).toEqual([])
    expect(await bypass(() => prisma.mtmCandidate.count({ where: { vacancyId: seller } }))).toBe(0)
    expect(await bypass(() => prisma.mtmCandidateEvent.count({ where: { candidateId: rena } }))).toBe(0)
    expect(await boardOf(seller)).toMatchObject({ candidates: [], vacancy: { erased: true, total: 4 } })
    expect(await act("reopen")).toMatchObject({ status: 409, body: { code: "MTM_ATTENDANCE_VACANCY_ERASED" } })
    // The employee they became is an employee still.
    expect(await bypass(() => prisma.mtmAgent.count({ where: { organizationId: "hir-a", name: "Rəna Demo" } }))).toBe(1)
  })

  it("erases one candidate at once when HR are asked to", async () => {
    hr()
    const asked = ((await json(await routes.add.POST(form({ name: "Sil Məni", phone: "+994500000106", source: "hand" }, { bytes: PDF, name: "cv.pdf" }), id(books)))).body.data as unknown as { id: string }).id
    expect(files()).toHaveLength(1)
    await bypass(() => prisma.mtmVacancy.update({ where: { id: books }, data: { leadUserId: "hir-lead" } }))
    lead(); expect((await json(await routes.candidate.DELETE(request("", "DELETE"), id(asked)))).status).toBe(403)
    hr(); expect((await json(await routes.candidate.DELETE(request("", "DELETE"), id(asked)))).status).toBe(200)
    expect(files()).toEqual([]); expect((await card(asked)).status).toBe(404)
  })

  it("opens nothing to people outside until the page is opened in the code", async () => {
    hr()
    const token = link.vacancyToken("hir-a", books)!
    expect(link.HIRING_PAGE_OPEN, "the candidates' page waits for a lawyer's answer about the consent").toBe(false)
    expect(await store.readVacancyAdvert(token)).toBeNull()
    expect(await store.applyForVacancy(token, { name: "Nigar Demo", phone: "+994500000107", consent: true, source: "insta" }, null)).toEqual({ applied: false })
    expect((await boardOf(books)).links).toBeNull()
    page.open = true
    try {
      expect(await store.readVacancyAdvert(token)).toEqual({ company: "Nümunə hir-a MMC", title: "Mühasib", pay: null, wants: [], about: null, place: null })
      expect((await boardOf(books)).links).toHaveLength(5)
      for (const forged of [`${token}x`, token.replace("hir-a", "hir-b"), "", null, "a.b.c"]) expect(await store.readVacancyAdvert(forged)).toBeNull()
      await expect(store.applyForVacancy(token, { name: "Nigar Demo", phone: "+994500000107", source: "insta" }, null)).rejects.toMatchObject({ problem: "consent:required" })
      const letter = { name: "Nigar Demo", phone: "+994500000107", consent: true, source: "insta" }
      const both = await Promise.all([store.applyForVacancy(token, letter, { bytes: PDF, fileName: "cv.pdf" }), store.applyForVacancy(token, letter, { bytes: PDF, fileName: "cv.pdf" })])
      expect(both).toEqual([{ applied: true }, { applied: true }])
      // A letter that waited for another one to be written may have been sent before it: the history still starts with «applied».
      expect(await store.applyForVacancy(token, letter, null, new Date(Date.now() - 60_000))).toEqual({ applied: true })
      const [nigar, ...others] = (await boardOf(books)).candidates.filter((one) => one.name === "Nigar Demo")
      expect(others).toEqual([]); expect(nigar).toMatchObject({ source: "insta", stage: "new" }); expect(files()).toHaveLength(1)
      expect((await card(nigar.id)).body.data).toMatchObject({ own: true, history: [{ kind: "again" }, { kind: "again" }, { kind: "applied", about: "insta", by: null }] })
      lead(); expect((await heard()).filter((one) => one.entityId === nigar.id)).toHaveLength(1)
      await bypass(() => prisma.mtmVacancy.update({ where: { id: books }, data: { closedAt: new Date() } }))
      expect(await store.readVacancyAdvert(token)).toBeNull(); expect(await store.applyForVacancy(token, letter, null)).toEqual({ applied: false })
      await bypass(() => prisma.mtmVacancy.update({ where: { id: books }, data: { closedAt: null } }))
    } finally { page.open = false }
  })

  it("is switched off in Personnel's settings: the page, the reminders and the menu's answer", async () => {
    hr()
    const put = (value: unknown) => routes.policy.PUT(new NextRequest("http://localhost/api/v1/mtm/attendance/policy", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ attendanceHiringEnabled: value }) }), none).then(json)
    const entry = async () => (await json(await routes.entry.GET(new NextRequest("http://localhost/api/v1/mtm/attendance"), none))).body.data
    expect(await entry()).toMatchObject({ hiring: true })
    expect((await put("no")).status).toBe(400)
    expect((await put(false)).status).toBe(200)
    expect(await json(await routes.home.GET(request(), none))).toMatchObject({ status: 404, body: { code: "MTM_ATTENDANCE_HIRING_OFF" } })
    expect(await entry()).toMatchObject({ hiring: false })
    const silent = await bypass(() => prisma.mtmCandidate.findFirstOrThrow({ where: { vacancyId: books, stage: "call" } }))
    await bypass(() => prisma.mtmCandidate.update({ where: { id: silent.id }, data: { nextAt: new Date(Date.now() - 1000), nextToldAt: null } }))
    expect((await store.runHiring()).told).toBe(0)
    expect((await put(true)).status).toBe(200)
    expect((await home()).vacancies).toHaveLength(1)
  })

  it("refuses in the database what the program never writes, and goes with its company", async () => {
    admin()
    const write = (data: Record<string, unknown>) => bypass(() => prisma.mtmCandidate.updateMany({ where: { vacancyId: books }, data }))
    for (const [what, data] of [["a readable name", { details: '{"name":"Rəna"}' }], ["a bare number", { phoneIndex: "+994500000107" }], ["hired without a day", { stage: "hired" }], ["six stars", { stars: 6 }], ["a refusal without a reason", { rejectedAt: new Date() }]] as const) await expect(write(data), what).rejects.toThrow()
    await bypass(() => prisma.organization.delete({ where: { id: "hir-a" } }))
    for (const table of ["mtmVacancy", "mtmCandidate", "mtmCandidateEvent"] as const) expect(await bypass(() => (prisma[table] as { count: () => Promise<number> }).count()), table).toBe(0)
  })
})
