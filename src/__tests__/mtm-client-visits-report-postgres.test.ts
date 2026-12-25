/**
 * «Müştəri üzrə vizitlər» (src/lib/mtm/client-visits-report-model.ts) on a real
 * Postgres, through the real handler, under the tenant policy: one row per
 * client with each agent's count and the days, the clients nobody came to, the
 * client's own filters, the joint visit and the zone, the Excel file — and who
 * sees what: an admin the whole organization, a manager his own line only,
 * another organization nothing of this one.
 *
 *   docker run --rm -d -e POSTGRES_PASSWORD=postgres -p 127.0.0.1:55534:5432 postgres:16
 *   MTM_CLIENT_VISITS_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:55534/postgres
 * CI runs it in `static-checks` and in the deploy («MTM planogram database
 * gate»); MTM_CLIENT_VISITS_DB_GATE=required turns a missing URL into a failure.
 */
import { spawnSync } from "node:child_process"
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { createRequire } from "node:module"
import { tmpdir } from "node:os"
import path from "node:path"
import ExcelJS from "exceljs"
import { NextRequest } from "next/server"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"

const adminUrl = process.env.MTM_CLIENT_VISITS_TEST_DATABASE_URL
if (!adminUrl && process.env.MTM_CLIENT_VISITS_DB_GATE === "required") {
  throw new Error("MTM_CLIENT_VISITS_TEST_DATABASE_URL is required by the client visits report database gate")
}

const scratch = vi.hoisted(() => {
  process.env.TENANT_PII_MASTER_KEY = "7".repeat(64)
  const admin = process.env.MTM_CLIENT_VISITS_TEST_DATABASE_URL
  if (!admin) return null
  const name = `mtm_client_visits_${process.pid}`
  const role = `mtm_client_visits_app_${process.pid}`
  const adminDb = new URL(admin)
  adminDb.pathname = `/${name}`
  const app = new URL(adminDb)
  app.username = role
  app.password = "client-visits-fixture-only"
  process.env.DATABASE_URL = app.toString()
  return { name, role, adminDb: adminDb.toString() }
})

const browser = vi.hoisted(() => ({ current: null as Record<string, unknown> | null }))
vi.mock("@/lib/api-auth", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/api-auth")>(),
  getOrgId: vi.fn(async () => browser.current?.orgId ?? null),
  getSession: vi.fn(async () => browser.current),
  requireAuth: vi.fn(async () => browser.current ?? new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401 })),
  isAuthError: (value: unknown) => value instanceof Response,
}))

const ROOT = process.cwd()
const PRISMA_CLI = createRequire(import.meta.url).resolve("prisma/build/index.js")
const ORG = "org-client-visits"
const OTHER = "org-client-visits-other"
const LEAD = "cv-lead"
const ELNUR = "cv-elnur"
const NIGAR = "cv-nigar"
const STRANGER = "cv-stranger"

function cli(args: string[], env: NodeJS.ProcessEnv, input?: string) {
  const result = spawnSync(process.execPath, [PRISMA_CLI, ...args], { input, encoding: "utf8", env })
  if (result.status !== 0) throw new Error(`prisma ${args.join(" ")} failed\n${result.error ?? ""}\n${result.stdout}\n${result.stderr}`)
}
const sql = (url: string, text: string) => cli(["db", "execute", "--url", url, "--stdin"], process.env, text)

function schemaWithoutEmbeddings(): string {
  const schema = readFileSync(path.join(ROOT, "prisma/schema.prisma"), "utf8")
  const file = path.join(mkdtempSync(path.join(tmpdir(), "mtm-client-visits-schema-")), "schema.prisma")
  writeFileSync(file, schema.split("\n").filter((text) => !/Unsupported\("vector/.test(text)).join("\n"))
  return file
}
const tenantPolicy = (table: string) => `ALTER TABLE "${table}" ENABLE ROW LEVEL SECURITY; ALTER TABLE "${table}" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "${table}" USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')
WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');`
const TENANT_TABLES = ["mtm_agents", "mtm_visits", "mtm_customers", "mtm_contacts", "mtm_contact_workplaces", "mtm_contact_agent_assignments",
  "mtm_visit_participants", "mtm_joint_field_sessions", "mtm_settings", "mtm_coverage_policies", "mtm_coverage_snapshots", "mtm_coverage_snapshot_rows"]

type Json = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any -- a handler's answer, read field by field
const pgDescribe = scratch ? describe : describe.skip

// A month named by the test, read by its own «from — to»: the suite does not
// depend on the day it runs on (CLAUDE.md, «дата в фикстуре рядом с часами»).
const MONTH = "from=2026-11-01&to=2026-11-30"
const monthDay = (day: number, hour = 9) => new Date(Date.UTC(2026, 10, day, hour, 0, 0))

pgDescribe("«Müştəri üzrə vizitlər» on a real Postgres, under the tenant policy", () => {
  let prisma!: typeof import("@/lib/prisma").prisma
  let bypass!: typeof import("@/lib/rls-context").runWithRlsBypass
  const route = () => import("@/app/api/v1/mtm/client-visits-report/route")

  beforeAll(async () => {
    sql(adminUrl!, `CREATE ROLE "${scratch!.role}" LOGIN PASSWORD 'client-visits-fixture-only' NOSUPERUSER NOBYPASSRLS`)
    sql(adminUrl!, `CREATE DATABASE "${scratch!.name}"`)
    cli(["db", "push", "--schema", schemaWithoutEmbeddings(), "--skip-generate", "--accept-data-loss"], { ...process.env, DATABASE_URL: scratch!.adminDb })
    sql(scratch!.adminDb, TENANT_TABLES.map(tenantPolicy).join("\n"))
    sql(scratch!.adminDb, `GRANT USAGE ON SCHEMA public TO "${scratch!.role}"; GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO "${scratch!.role}"`)
    prisma = (await import("@/lib/prisma")).prisma
    bypass = (await import("@/lib/rls-context")).runWithRlsBypass

    await bypass(async () => {
      for (const id of [ORG, OTHER]) {
        await prisma.organization.create({ data: { id, name: id, slug: id, modules: { mtm: true, "route-field": true, core: true }, settings: { language: "az" } } })
        await prisma.user.create({ data: { id: `admin-${id}`, organizationId: id, email: `admin@${id}.test`, name: "Admin", passwordHash: "-", role: "admin" } })
        await prisma.mtmSetting.create({ data: { organizationId: id, key: "timezone", value: "Asia/Baku" } })
      }
      await prisma.user.create({ data: { id: "user-lead", organizationId: ORG, email: "lead@example.test", name: "Rəşad", passwordHash: "-", role: "manager" } })
      await prisma.mtmAgent.create({ data: { id: LEAD, organizationId: ORG, name: "Rəşad", role: "MANAGER", userId: "user-lead" } })
      await prisma.mtmAgent.create({ data: { id: ELNUR, organizationId: ORG, name: "Elnur", managerId: LEAD } })
      await prisma.mtmAgent.create({ data: { id: NIGAR, organizationId: ORG, name: "Nigar" } })
      await prisma.mtmAgent.create({ data: { id: STRANGER, organizationId: OTHER, name: "Kənar" } })

      await prisma.mtmCustomer.create({ data: { id: "cv-clinic", organizationId: ORG, name: "6 saylı poliklinika", objectType: "CLINIC", latitude: 40.4, longitude: 49.85, district: "Yasamal" } })
      await prisma.mtmCustomer.create({ data: { id: "cv-pharmacy", organizationId: ORG, name: "Zəfər aptek", objectType: "PHARMACY", category: "A", district: "Xətai" } })
      await prisma.mtmCustomer.create({ data: { id: "cv-elsewhere", organizationId: OTHER, name: "Kənar klinika" } })
      const doctor = (id: string, displayName: string, category: string, specialtyName: string, orgId = ORG) =>
        prisma.mtmContact.create({ data: { id, organizationId: orgId, firstName: displayName.split(" ")[0], lastName: displayName.split(" ")[1] ?? "-", displayName, category: category as never, specialtyName } })
      await doctor("cv-aysel", "Aysel Məmmədova", "VIP", "Kardioloq")
      await doctor("cv-rauf", "Rauf Əliyev", "A", "Terapevt")
      await doctor("cv-tural", "Tural Babayev", "A", "Pediatr")
      await doctor("cv-kenar", "Kənar Həkim", "B", "Terapevt", OTHER)
      for (const contactId of ["cv-aysel", "cv-rauf", "cv-tural"]) {
        await prisma.mtmContactWorkplace.create({ data: { organizationId: ORG, contactId, customerId: "cv-clinic", isPrimary: true } })
      }
      await prisma.mtmContactAgentAssignment.create({ data: { organizationId: ORG, contactId: "cv-tural", agentId: ELNUR, effectiveFrom: new Date("2026-01-01") } })
      await prisma.mtmContactAgentAssignment.create({ data: { organizationId: ORG, contactId: "cv-aysel", agentId: ELNUR, effectiveFrom: new Date("2026-01-01") } })

      const visit = (id: string, agentId: string, contactId: string | null, checkInAt: Date, over: Json = {}) => prisma.mtmVisit.create({ data: {
        id, organizationId: ORG, agentId, customerId: contactId ? "cv-clinic" : "cv-pharmacy", contactId, checkInAt, status: "CHECKED_OUT",
        checkOutAt: new Date(checkInAt.getTime() + 20 * 60_000), duration: 20, ...over } })
      // At the pin (in the zone); a forgotten one; far away; no position.
      await visit("cv-v1", ELNUR, "cv-aysel", monthDay(1), { checkInLat: 40.4, checkInLng: 49.85, checkInCustomerLat: 40.4, checkInCustomerLng: 49.85, checkInGeofenceRadius: 100 })
      await visit("cv-v2", ELNUR, "cv-aysel", monthDay(2), { duration: 600, checkInLat: 40.43, checkInLng: 49.85, checkInCustomerLat: 40.4, checkInCustomerLng: 49.85, checkInGeofenceRadius: 100 })
      await visit("cv-v3", NIGAR, "cv-aysel", monthDay(1, 12))
      await visit("cv-v4", NIGAR, "cv-rauf", monthDay(1, 10))
      await visit("cv-v5", ELNUR, null, monthDay(2, 11))
      // A cancelled visit is not a visit.
      await visit("cv-v6", ELNUR, "cv-rauf", monthDay(1, 15), { status: "CANCELLED" })
      await prisma.mtmJointFieldSession.create({ data: { id: "cv-joint", organizationId: ORG, managerAgentId: LEAD, agentId: ELNUR } })
      await prisma.mtmVisitParticipant.create({ data: { organizationId: ORG, visitId: "cv-v1", agentId: LEAD, role: "OBSERVER", jointSessionId: "cv-joint" } })
      await prisma.mtmVisit.create({ data: { id: "cv-other", organizationId: OTHER, agentId: STRANGER, customerId: "cv-elsewhere", contactId: "cv-kenar", checkInAt: monthDay(1), status: "CHECKED_OUT", duration: 15 } })
    })
  }, 300_000)

  afterAll(async () => {
    await prisma?.$disconnect()
    if (!scratch) return
    sql(adminUrl!, `DROP DATABASE IF EXISTS "${scratch.name}" WITH (FORCE)`)
    sql(adminUrl!, `DROP ROLE IF EXISTS "${scratch.role}"`)
  }, 60_000)

  function asUser(userId: string, role: string, orgId = ORG) {
    browser.current = { orgId, userId, role, email: `${userId}@example.test`, name: userId, principalType: "session" }
  }
  async function get(query: string): Promise<{ status: number; body: Json; response: Response }> {
    const handler = (await route()).GET as (req: NextRequest, ctx?: unknown) => Promise<Response>
    const response = await handler(new NextRequest(`http://localhost:3000/api/v1/mtm/client-visits-report?${query}`), { params: Promise.resolve({}) })
    const body = response.headers.get("content-type")?.includes("json") ? await response.clone().json() as Json : {}
    return { status: response.status, body, response }
  }
  const report = async (extra = "") => {
    const answer = await get(`type=client_visits&${MONTH}${extra}`)
    expect(answer.status, JSON.stringify(answer.body)).toBe(200)
    return answer.body.data as Json
  }
  const row = (data: Json, key: string) => data.rows.find((item: Json) => item.key === key)

  it("gives the admin one row per client: each agent's count, the days, the last visit", async () => {
    asUser(`admin-${ORG}`, "admin")
    const data = await report()
    expect(data.rows.map((item: Json) => item.key).sort()).toEqual(["contact:cv-aysel", "contact:cv-rauf", "customer:cv-pharmacy"])
    const aysel = row(data, "contact:cv-aysel")
    expect(aysel).toMatchObject({ name: "Aysel Məmmədova", category: "VIP", specialty: "Kardioloq", district: "Yasamal", place: "6 saylı poliklinika", visits: 3, joint: 1 })
    expect(aysel.agents).toEqual([{ id: ELNUR, name: "Elnur", visits: 2 }, { id: NIGAR, name: "Nigar", visits: 1 }])
    expect(aysel.dates).toHaveLength(3)
    expect(aysel.lastVisit).toBe(monthDay(2).toISOString())
    // The forgotten visit (600 min) is not in the average; only measured check-ins count for the zone.
    expect(aysel.avgMinutes).toBe(20)
    expect([aysel.inZone, aysel.measured]).toEqual([1, 2])
    expect(aysel.lines.find((line: Json) => line.id === "cv-v1").joint).toEqual(["Rəşad"])
    expect(row(data, "customer:cv-pharmacy")).toMatchObject({ name: "Zəfər aptek", kind: "customer", district: "Xətai", visits: 1 })
    // The cancelled visit to Rauf is not counted.
    expect(row(data, "contact:cv-rauf").visits).toBe(1)
    expect(data.summary).toMatchObject({ clients: 3, visits: 5, notVisited: 1, joint: 1 })
    expect(data.options).toMatchObject({ categories: ["VIP", "A"], specialties: ["Kardioloq", "Pediatr", "Terapevt"] })
    // No signed norm in this organization: the screen says why there is no column.
    expect([data.hasNorms, data.normMonth]).toEqual([false, "2026-11"])
  })

  it("adds the clients nobody came to, and filters by the client's own fields", async () => {
    asUser(`admin-${ORG}`, "admin")
    const all = await report("&withoutVisits=1")
    const tural = row(all, "contact:cv-tural")
    expect(tural).toMatchObject({ visits: 0, lastVisit: null, responsible: ["Elnur"] })
    expect(all.rows[0].key).toBe("contact:cv-tural")
    expect((await report("&category=VIP")).rows.map((item: Json) => item.key)).toEqual(["contact:cv-aysel"])
    expect((await report("&specialty=Terapevt")).rows.map((item: Json) => item.key)).toEqual(["contact:cv-rauf"])
    expect((await report("&district=X%C9%99tai")).rows.map((item: Json) => item.key)).toEqual(["customer:cv-pharmacy"])
    expect((await report("&q=memmedova")).rows.map((item: Json) => item.key)).toEqual(["contact:cv-aysel"])
    expect((await report(`&agentId=${NIGAR}`)).rows.map((item: Json) => item.key).sort()).toEqual(["contact:cv-aysel", "contact:cv-rauf"])
  })

  it("shows a manager only his own line's visits", async () => {
    asUser("user-lead", "manager")
    const data = await report("&withoutVisits=1")
    expect(data.rows.map((item: Json) => item.key).sort()).toEqual(["contact:cv-aysel", "contact:cv-tural", "customer:cv-pharmacy"])
    const aysel = row(data, "contact:cv-aysel")
    // Nigar is not in his line: her visit is neither shown nor counted, nor her «last visit».
    expect(aysel.agents).toEqual([{ id: ELNUR, name: "Elnur", visits: 2 }])
    expect(aysel.visits).toBe(2)
    expect(data.summary).toMatchObject({ clients: 2, visits: 3 })
    // Naming another line's agent finds nothing.
    expect((await report(`&agentId=${NIGAR}`)).rows).toEqual([])
  })

  it("shows another organization nothing of this one", async () => {
    asUser(`admin-${OTHER}`, "admin", OTHER)
    const data = await report("&withoutVisits=1")
    expect(data.rows.map((item: Json) => item.key)).toEqual(["contact:cv-kenar"])
    expect(JSON.stringify(data)).not.toMatch(/Aysel|Elnur|Zəfər/)
  })

  it("counts for the report list and writes the whole report to Excel", async () => {
    asUser(`admin-${ORG}`, "admin")
    expect((await get(MONTH)).body.data.counts).toEqual({ client_visits: 3 })
    const file = await get(`type=client_visits&${MONTH}&withoutVisits=1&format=xlsx&lang=az`)
    expect(file.status).toBe(200)
    expect(file.response.headers.get("content-type")).toContain("spreadsheetml")
    const workbook = new ExcelJS.Workbook()
    await workbook.xlsx.load(Buffer.from(await file.response.arrayBuffer()) as never)
    expect(workbook.worksheets.map((sheet) => sheet.name)).toEqual(["Müştərilər", "Vizitlər", "Yekun"])
    const clients = workbook.getWorksheet("Müştərilər")!
    expect(clients.rowCount).toBe(1 + 4)
    const ayselRow = clients.getRows(2, 4)!.find((line) => line.getCell(1).value === "Aysel Məmmədova")!
    expect(ayselRow.getCell(6).value).toBe("Elnur ×2, Nigar ×1")
    expect(workbook.getWorksheet("Vizitlər")!.rowCount).toBe(1 + 5)
  })
})
