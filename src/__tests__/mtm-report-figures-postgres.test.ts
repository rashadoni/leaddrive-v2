/**
 * The figures of the older MTM reports, on a real Postgres, through the real
 * handlers, under the tenant policy (audit 2026-12-25, owner: «исправь все»):
 *
 * - «Agent performansı» does not count a cancelled visit as the agent's;
 * - «Vizitlər jurnalı» leaves a visit left open for hours out of the average
 *   and names the doctor of each visit, not the clinic only;
 * - «Marşrut planı və icra» plans nothing with a draft or a cancelled route;
 * - «Açıq öhdəliklər» is kept only by a later, made visit to the same doctor
 *   by somebody of the reader's own scope, and the list's number is the rows;
 * - «Məcburi hərəkətlər» does not hold a cancelled visit's actions due;
 * - «Şübhəli vizitlər» checks a visit made before the pin was kept on it.
 *
 *   docker run --rm -d -e POSTGRES_PASSWORD=postgres -p 127.0.0.1:55535:5432 postgres:16
 *   MTM_REPORT_FIGURES_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:55535/postgres
 * CI runs it in `static-checks` and in the deploy («MTM planogram database
 * gate»); MTM_REPORT_FIGURES_DB_GATE=required turns a missing URL into a failure.
 */
import { spawnSync } from "node:child_process"
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { createRequire } from "node:module"
import { tmpdir } from "node:os"
import path from "node:path"
import { NextRequest } from "next/server"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"

const adminUrl = process.env.MTM_REPORT_FIGURES_TEST_DATABASE_URL
if (!adminUrl && process.env.MTM_REPORT_FIGURES_DB_GATE === "required") {
  throw new Error("MTM_REPORT_FIGURES_TEST_DATABASE_URL is required by the report figures database gate")
}

const scratch = vi.hoisted(() => {
  process.env.TENANT_PII_MASTER_KEY = "7".repeat(64)
  const admin = process.env.MTM_REPORT_FIGURES_TEST_DATABASE_URL
  if (!admin) return null
  const name = `mtm_report_figures_${process.pid}`
  const role = `mtm_report_figures_app_${process.pid}`
  const adminDb = new URL(admin)
  adminDb.pathname = `/${name}`
  const app = new URL(adminDb)
  app.username = role
  app.password = "report-figures-fixture-only"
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
const ORG = "org-report-figures"
const LEAD = "rf-lead"
const ELNUR = "rf-elnur"
const NIGAR = "rf-nigar"

function cli(args: string[], env: NodeJS.ProcessEnv, input?: string) {
  const result = spawnSync(process.execPath, [PRISMA_CLI, ...args], { input, encoding: "utf8", env })
  if (result.status !== 0) throw new Error(`prisma ${args.join(" ")} failed\n${result.error ?? ""}\n${result.stdout}\n${result.stderr}`)
}
const sql = (url: string, text: string) => cli(["db", "execute", "--url", url, "--stdin"], process.env, text)

function schemaWithoutEmbeddings(): string {
  const schema = readFileSync(path.join(ROOT, "prisma/schema.prisma"), "utf8")
  const file = path.join(mkdtempSync(path.join(tmpdir(), "mtm-report-figures-schema-")), "schema.prisma")
  writeFileSync(file, schema.split("\n").filter((text) => !/Unsupported\("vector/.test(text)).join("\n"))
  return file
}
const tenantPolicy = (table: string) => `ALTER TABLE "${table}" ENABLE ROW LEVEL SECURITY; ALTER TABLE "${table}" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "${table}" USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')
WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');`
const TENANT_TABLES = ["mtm_agents", "mtm_visits", "mtm_customers", "mtm_contacts", "mtm_routes", "mtm_settings", "mtm_tasks", "mtm_photos",
  "mtm_visit_requirement_snapshots", "mtm_visit_requirements", "mtm_visit_action_results"]

type Json = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any -- a handler's answer, read field by field
const pgDescribe = scratch ? describe : describe.skip

// A month named by the test, read by its own «from — to»: nothing depends on the day the suite runs.
const MONTH = "from=2026-11-01&to=2026-11-30"
const day = (date: number, hour = 9) => new Date(Date.UTC(2026, 10, date, hour, 0, 0))

pgDescribe("the figures of the older MTM reports on a real Postgres", () => {
  let prisma!: typeof import("@/lib/prisma").prisma
  let bypass!: typeof import("@/lib/rls-context").runWithRlsBypass
  const routes = {
    reports: () => import("@/app/api/v1/mtm/reports/route"),
    management: () => import("@/app/api/v1/mtm/management-reports/route"),
    field: () => import("@/app/api/v1/mtm/field-reports/route"),
  }

  beforeAll(async () => {
    sql(adminUrl!, `CREATE ROLE "${scratch!.role}" LOGIN PASSWORD 'report-figures-fixture-only' NOSUPERUSER NOBYPASSRLS`)
    sql(adminUrl!, `CREATE DATABASE "${scratch!.name}"`)
    cli(["db", "push", "--schema", schemaWithoutEmbeddings(), "--skip-generate", "--accept-data-loss"], { ...process.env, DATABASE_URL: scratch!.adminDb })
    sql(scratch!.adminDb, TENANT_TABLES.map(tenantPolicy).join("\n"))
    sql(scratch!.adminDb, `GRANT USAGE ON SCHEMA public TO "${scratch!.role}"; GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO "${scratch!.role}"`)
    prisma = (await import("@/lib/prisma")).prisma
    bypass = (await import("@/lib/rls-context")).runWithRlsBypass

    await bypass(async () => {
      await prisma.organization.create({ data: { id: ORG, name: ORG, slug: ORG, modules: { mtm: true, "route-field": true, core: true }, settings: { language: "az" } } })
      await prisma.user.create({ data: { id: "rf-admin", organizationId: ORG, email: "admin@rf.test", name: "Admin", passwordHash: "-", role: "admin" } })
      await prisma.user.create({ data: { id: "rf-user-lead", organizationId: ORG, email: "lead@rf.test", name: "Rəşad", passwordHash: "-", role: "manager" } })
      await prisma.mtmSetting.create({ data: { organizationId: ORG, key: "timezone", value: "Asia/Baku" } })
      await prisma.mtmAgent.create({ data: { id: LEAD, organizationId: ORG, name: "Rəşad", role: "MANAGER", userId: "rf-user-lead" } })
      await prisma.mtmAgent.create({ data: { id: ELNUR, organizationId: ORG, name: "Elnur", managerId: LEAD } })
      await prisma.mtmAgent.create({ data: { id: NIGAR, organizationId: ORG, name: "Nigar" } })
      await prisma.mtmCustomer.create({ data: { id: "rf-clinic", organizationId: ORG, name: "6 saylı poliklinika", objectType: "CLINIC", latitude: 40.4, longitude: 49.85 } })
      for (const [id, name] of [["rf-aysel", "Aysel Məmmədova"], ["rf-rauf", "Rauf Əliyev"]]) {
        await prisma.mtmContact.create({ data: { id, organizationId: ORG, firstName: name.split(" ")[0], lastName: name.split(" ")[1], displayName: name } })
      }
      const visit = (id: string, agentId: string, contactId: string | null, checkInAt: Date, over: Json = {}) => prisma.mtmVisit.create({ data: {
        id, organizationId: ORG, agentId, customerId: "rf-clinic", contactId, checkInAt, status: "CHECKED_OUT", duration: 20,
        checkInLat: 40.4, checkInLng: 49.85, checkInCustomerLat: 40.4, checkInCustomerLng: 49.85, checkInGeofenceRadius: 100, ...over } })
      // Elnur: a visit, a visit left open for 10 hours, a cancelled one.
      await visit("rf-v1", ELNUR, "rf-aysel", day(2))
      await visit("rf-v2", ELNUR, "rf-aysel", day(3), { duration: 600 })
      await visit("rf-cancelled", ELNUR, "rf-aysel", day(4), { status: "CANCELLED", duration: null })
      // A visit made before the pin was kept on visits, 3 km from the clinic.
      await visit("rf-old-far", NIGAR, "rf-rauf", day(5), { checkInLat: 40.43, checkInCustomerLat: null, checkInCustomerLng: null, checkInGeofenceRadius: null })

      // Promises to Aysel (by Elnur) and to Rauf (by Nigar).
      await visit("rf-promise-aysel", ELNUR, "rf-aysel", day(10), { nextActionDueAt: day(15) })
      await visit("rf-promise-rauf", NIGAR, "rf-rauf", day(10, 10), { nextActionDueAt: day(15) })
      // Afterwards: another doctor of the same clinic, and a cancelled visit to Aysel — neither keeps her promise.
      await visit("rf-after-other-doctor", ELNUR, "rf-rauf", day(12))
      await visit("rf-after-cancelled", ELNUR, "rf-aysel", day(13), { status: "CANCELLED" })

      // Routes: a done one, a draft, a cancelled one.
      await prisma.mtmRoute.create({ data: { id: "rf-route-done", organizationId: ORG, agentId: ELNUR, date: new Date("2026-11-02"), status: "COMPLETED", totalPoints: 4, visitedPoints: 4 } })
      await prisma.mtmRoute.create({ data: { id: "rf-route-draft", organizationId: ORG, agentId: ELNUR, date: new Date("2026-11-03"), status: "DRAFT", totalPoints: 6, visitedPoints: 0 } })
      await prisma.mtmRoute.create({ data: { id: "rf-route-cancelled", organizationId: ORG, agentId: ELNUR, date: new Date("2026-11-04"), status: "CANCELLED", totalPoints: 5, visitedPoints: 0 } })

      // Required photo: done on the made visit, «due» on the cancelled one.
      for (const visitId of ["rf-v1", "rf-cancelled"]) {
        const snapshot = await prisma.mtmVisitRequirementSnapshot.create({ data: { organizationId: ORG, visitId } })
        const requirement = await prisma.mtmVisitRequirement.create({ data: { organizationId: ORG, snapshotId: snapshot.id, actionKey: "PHOTO", mode: "REQUIRED" } })
        if (visitId === "rf-v1") await prisma.mtmVisitActionResult.create({ data: { organizationId: ORG, visitId, requirementId: requirement.id, actionKey: "PHOTO", status: "COMPLETED" } })
      }
    })
  }, 300_000)

  afterAll(async () => {
    await prisma?.$disconnect()
    if (!scratch) return
    sql(adminUrl!, `DROP DATABASE IF EXISTS "${scratch.name}" WITH (FORCE)`)
    sql(adminUrl!, `DROP ROLE IF EXISTS "${scratch.role}"`)
  }, 60_000)

  function asUser(userId: string, role: string) {
    browser.current = { orgId: ORG, userId, role, email: `${userId}@rf.test`, name: userId, principalType: "session" }
  }
  async function get(load: () => Promise<unknown>, pathname: string, query: string): Promise<Json> {
    const handler = ((await load()) as { GET: (req: NextRequest, ctx?: unknown) => Promise<Response> }).GET
    const response = await handler(new NextRequest(`http://localhost:3000/api/v1/mtm/${pathname}?${query}&${MONTH}`), { params: Promise.resolve({}) })
    const body = await response.json() as Json
    expect(response.status, JSON.stringify(body)).toBe(200)
    return body.data
  }
  const summaryOf = (data: Json) => Object.fromEntries(data.summary.map((item: Json) => [item.labelKey, item.value]))

  it("does not count a cancelled visit as the agent's", async () => {
    asUser("rf-admin", "admin")
    const data = await get(routes.reports, "reports", "type=agent")
    const elnur = data.reportData.find((row: Json) => row.id === ELNUR)
    // rf-v1, rf-v2, two promise/after visits to Aysel and Rauf — not rf-cancelled, not rf-after-cancelled.
    expect(elnur.visits).toBe(4)
    // The chart is every field agent's made visits: Elnur's four and Nigar's two.
    expect(data.series.reduce((sum: number, point: Json) => sum + point.count, 0)).toBe(6)
  })

  it("leaves a visit left open for hours out of the visit log's average, and names the doctor", async () => {
    asUser("rf-admin", "admin")
    const data = await get(routes.reports, "reports", "type=visit")
    expect(summaryOf(data)["sum.avgDuration"]).toBe(20)
    const row = data.reportData.find((item: Json) => item.id === "rf-v1")
    expect([row.contact, row.customer]).toEqual(["Aysel Məmmədova", "6 saylı poliklinika"])
  })

  it("plans nothing with a draft or a cancelled route", async () => {
    asUser("rf-admin", "admin")
    const data = await get(routes.management, "management-reports", "type=route_execution")
    expect(data.reportData.map((row: Json) => row.id)).toEqual(["rf-route-done"])
    expect(summaryOf(data)).toMatchObject({ "sum.plannedStops": 4, "sum.completedStops": 4, "sum.compliance": 100 })
    expect((await get(routes.management, "management-reports", "")).counts.route_execution).toBe(1)
  })

  it("keeps a promise only by a later, made visit to the same doctor within the reader's scope", async () => {
    asUser("rf-admin", "admin")
    const data = await get(routes.management, "management-reports", "type=promises")
    const status = Object.fromEntries(data.reportData.map((row: Json) => [row.id, row.status]))
    // Aysel: afterwards only another doctor and a cancelled visit — not kept.
    expect(status["rf-promise-aysel"]).not.toBe("DONE")
    // Rauf: Elnur came back to Rauf himself on the 12th — kept, for the admin.
    expect(status["rf-promise-rauf"]).toBe("DONE")
    expect(data.reportData.find((row: Json) => row.id === "rf-promise-aysel").contact).toBe("Aysel Məmmədova")
    expect((await get(routes.management, "management-reports", "")).counts.promises).toBe(data.reportData.length)

    // The manager's line is Elnur only: Nigar's promise to Rauf is not his to see.
    asUser("rf-user-lead", "manager")
    const own = await get(routes.management, "management-reports", "type=promises")
    expect(own.reportData.map((row: Json) => row.id)).toEqual(["rf-promise-aysel"])
  })

  it("does not hold a cancelled visit's required actions due", async () => {
    asUser("rf-admin", "admin")
    const data = await get(routes.management, "management-reports", "type=action_compliance")
    expect(summaryOf(data)).toMatchObject({ "sum.requiredActions": 1, "sum.compliantActions": 1, "sum.compliance": 100 })
    expect((await get(routes.management, "management-reports", "")).counts.action_compliance).toBe(1)
  })

  it("checks a visit made before the pin was kept on it", async () => {
    asUser("rf-admin", "admin")
    const data = await get(routes.field, "field-reports", "type=suspicious")
    const old = data.reportData.find((row: Json) => row.id === "rf-old-far")
    expect(old?.reasons).toBe("FAR")
    expect(old.distance).toBeGreaterThan(3000)
    // A visit at the kept pin is not suspicious.
    expect(data.reportData.some((row: Json) => row.id === "rf-v1")).toBe(false)
  })
})
