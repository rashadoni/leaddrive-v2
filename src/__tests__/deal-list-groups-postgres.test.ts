/**
 * Grouping and filters by column of the deals list on a real Postgres, connected as an application
 * role without BYPASSRLS, the tables under the standard tenant policy — the real list route; only the
 * browser session is stood in (owner 2026-12-07, mock «Шаги этапа и группировка» — «Давай»).
 *
 *  - A group counts every deal the filters match and sums them by currency, never across currencies;
 *    «not set» is a group of its own; owners and companies come with their names.
 *  - A group's deals are the list's filters AND the group's value.
 *  - An own field filters by its kind: a list by its values («not set» among them — a missing key, a
 *    null and an empty text alike), yes/no, a number and a date by range, text by «contains».
 *  - A column the role cannot see neither filters nor sums; another organisation's deals never count.
 *
 * Shares the database gate of src/__tests__/deal-code-name-postgres.test.ts: set
 * DEAL_CODE_NAME_TEST_DATABASE_URL to an admin connection, e.g.
 *   docker run --rm -e POSTGRES_PASSWORD=postgres -p 127.0.0.1:55513:5432 postgres:16
 *   DEAL_CODE_NAME_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:55513/postgres
 * Without it the suite is skipped; CI runs it in `static-checks` and in the deploy («Deal code and
 * name database gate»), where `DEAL_CODE_NAME_DB_GATE=required` turns a missing URL into a failure.
 */
import { spawnSync } from "node:child_process"
import { createRequire } from "node:module"
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { NextRequest, NextResponse } from "next/server"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"

const adminUrl = process.env.DEAL_CODE_NAME_TEST_DATABASE_URL
if (!adminUrl && process.env.DEAL_CODE_NAME_DB_GATE === "required") {
  throw new Error("DEAL_CODE_NAME_TEST_DATABASE_URL is required by the deal code and name database gate")
}

const scratch = vi.hoisted(() => {
  const admin = process.env.DEAL_CODE_NAME_TEST_DATABASE_URL
  if (!admin) return null
  const name = `deal_groups_${process.pid}_${Date.now()}`
  const role = `${name}_app`
  const db = new URL(admin)
  db.pathname = `/${name}`
  const app = new URL(db)
  app.username = role
  app.password = "deal-groups-fixture-only"
  process.env.DATABASE_URL = app.toString()
  process.env.TENANT_PII_MASTER_KEY = "0123456789abcdef".repeat(4) // gitleaks:allow — synthetic test key
  return { name, role, adminDb: db.toString() }
})

vi.mock("@/lib/notifications", () => ({ createNotification: vi.fn(async () => ({ id: "n" })) }))
vi.mock("@/lib/webhooks", () => ({ fireWebhooks: vi.fn(async () => {}) }))
vi.mock("@/lib/workflow-engine", () => ({ executeWorkflows: vi.fn(async () => {}) }))
vi.mock("@/lib/slack", () => ({ sendSlackNotification: vi.fn(async () => {}), formatDealNotification: vi.fn(() => "") }))

const browser = vi.hoisted(() => ({
  current: null as null | { orgId: string; userId: string; role: string; email: string; name: string; principalType: "session" },
}))
vi.mock("@/lib/api-auth", async () => {
  const { checkPermission } = await import("@/lib/permissions")
  const unauthorized = () => new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401 })
  return {
    getOrgId: vi.fn(async () => browser.current?.orgId ?? null),
    getSession: vi.fn(async () => browser.current),
    // the role's own permissions, as the real gate reads them
    requireAuth: vi.fn(async (_req: unknown, module?: string, action?: "read" | "write") => {
      if (!browser.current) return unauthorized()
      if (module && action && !checkPermission(browser.current.role as Parameters<typeof checkPermission>[0], module, action)) {
        return new Response(JSON.stringify({ error: "Forbidden" }), { status: 403 })
      }
      return browser.current
    }),
    requireSessionAuth: vi.fn(async () => browser.current ?? unauthorized()),
    isAuthError: (value: unknown) => value instanceof Response,
    orgHasModule: vi.fn(async () => true),
    moduleDisabledResponse: vi.fn(() => NextResponse.json({ error: "Forbidden" }, { status: 403 })),
  }
})

const ROOT = process.cwd()
const PRISMA_CLI = createRequire(import.meta.url).resolve("prisma/build/index.js")
const RLS_TABLES = [
  "deals", "deal_line_items", "companies", "contacts", "custom_fields", "field_permissions", "audit_logs",
  "pipelines", "pipeline_stages",
]

const ORG = "org-groups"
const OTHER = "org-groups-other"
const ADMIN = "user-groups-admin"
const LEYLA = "user-groups-leyla"
const MURAD = "user-groups-murad"
const MANAGER = "user-groups-manager"

function cli(args: string[], env: NodeJS.ProcessEnv, input?: string) {
  const result = spawnSync(process.execPath, [PRISMA_CLI, ...args], { input, encoding: "utf8", env, timeout: 240_000, maxBuffer: 16 * 1024 * 1024 })
  if (result.status !== 0) {
    throw new Error(`prisma ${args[0]} failed: ${String(result.stderr || result.stdout || result.error).replace(/postgres(?:ql)?:\/\/[^\s]+/g, "[test database]")}`)
  }
}
const sql = (url: string, statement: string) => cli(["db", "execute", "--url", url, "--stdin"], process.env, statement)
function schemaWithoutEmbeddings(): string {
  const schema = readFileSync(path.join(ROOT, "prisma/schema.prisma"), "utf8")
  const file = path.join(mkdtempSync(path.join(tmpdir(), "deal-groups-schema-")), "schema.prisma")
  writeFileSync(file, schema.split("\n").filter((line) => !/Unsupported\("vector/.test(line)).join("\n"))
  return file
}
function tenantPolicy(table: string): string {
  return `ALTER TABLE "${table}" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "${table}" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "${table}"
  USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');`
}



type Group = { key: string; label: string | null; count: number; sums: { currency: string; amount: number }[] | null }

;(scratch ? describe : describe.skip)("grouping and filters by column of the deals list on a real Postgres", () => {
  type Prisma = typeof import("@/lib/prisma").prisma
  let prisma!: Prisma
  let rls!: typeof import("@/lib/rls-context")
  let deals!: typeof import("@/app/api/v1/deals/route")
  let createdDb = false
  let createdRole = false

  const as = (userId: string, role: string, orgId = ORG) => {
    browser.current = { orgId, userId, role, email: `${userId}@example.test`, name: userId, principalType: "session" }
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const bypass = (fn: () => Promise<unknown>): Promise<any> => rls.runWithRlsBypass(fn) as Promise<any>
  const list = async (params: Record<string, string>) => {
    const q = new URLSearchParams({ view: "list", ...params })
    const res = await deals.GET(new NextRequest(`http://localhost:3000/api/v1/deals?${q.toString()}`))
    return { status: res.status, body: await res.json() }
  }
  const cf = (filters: Record<string, unknown>) => ({ cf: JSON.stringify(filters) })
  const names = async (params: Record<string, string>) => {
    const res = await list({ ...params, limit: "100" })
    expect(res.status).toBe(200)
    return (res.body.data.deals as { name: string }[]).map((d) => d.name).sort()
  }
  const groups = async (groupBy: string, params: Record<string, string> = {}) => {
    const res = await list({ ...params, groupBy })
    expect(res.status).toBe(200)
    return res.body.data.groups as Group[]
  }

  beforeAll(async () => {
    sql(adminUrl!, `CREATE ROLE "${scratch!.role}" LOGIN PASSWORD 'deal-groups-fixture-only' NOSUPERUSER NOBYPASSRLS`)
    createdRole = true
    sql(adminUrl!, `CREATE DATABASE "${scratch!.name}"`)
    createdDb = true
    cli(["db", "push", "--schema", schemaWithoutEmbeddings(), "--skip-generate", "--accept-data-loss"], { ...process.env, DATABASE_URL: scratch!.adminDb })
    sql(scratch!.adminDb, RLS_TABLES.map(tenantPolicy).join("\n"))
    sql(scratch!.adminDb, `GRANT USAGE ON SCHEMA public TO "${scratch!.role}"; GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO "${scratch!.role}"`)

    vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
      throw new Error(`unexpected outbound request to ${String(input)}`)
    })

    prisma = (await import("@/lib/prisma")).prisma
    rls = await import("@/lib/rls-context")
    deals = await import("@/app/api/v1/deals/route")

    await bypass(async () => {
      for (const id of [ORG, OTHER]) {
        await prisma.organization.create({ data: { id, name: `Tenant ${id}`, slug: id, modules: { crm: true } } })
      }
      await prisma.user.create({ data: { id: ADMIN, organizationId: ORG, email: "admin@groups.test", name: "Rəşad", passwordHash: "x", role: "admin" } })
      await prisma.user.create({ data: { id: LEYLA, organizationId: ORG, email: "leyla@groups.test", name: "Leyla Məmmədova", passwordHash: "x", role: "sales" } })
      await prisma.user.create({ data: { id: MURAD, organizationId: ORG, email: "murad@groups.test", name: "Murad Əliyev", passwordHash: "x", role: "sales" } })
      await prisma.user.create({ data: { id: MANAGER, organizationId: ORG, email: "manager@groups.test", name: "Nigar", passwordHash: "x", role: "manager" } })
      await prisma.company.create({ data: { id: "co-azersun", organizationId: ORG, name: "Azersun" } })
      await prisma.company.create({ data: { id: "co-bravo", organizationId: ORG, name: "Bravo" } })
      await prisma.customField.create({ data: { organizationId: ORG, entityType: "deal", fieldName: "region", fieldLabel: "Регион", fieldType: "select", options: ["Bakı", "Gəncə", "Sumqayıt"] } })
      await prisma.customField.create({ data: { organizationId: ORG, entityType: "deal", fieldName: "vip", fieldLabel: "VIP", fieldType: "boolean" } })
      await prisma.customField.create({ data: { organizationId: ORG, entityType: "deal", fieldName: "budget", fieldLabel: "Бюджет клиента", fieldType: "number" } })
      await prisma.customField.create({ data: { organizationId: ORG, entityType: "deal", fieldName: "delivery", fieldLabel: "Срок поставки", fieldType: "date" } })
      await prisma.customField.create({ data: { organizationId: ORG, entityType: "deal", fieldName: "partner", fieldLabel: "Партнёр", fieldType: "text" } })
      const day = (d: string) => new Date(`${d}T00:00:00.000Z`)
      const rows = [
        { name: "A Azersun avadanlıq", assignedTo: LEYLA, companyId: "co-azersun", stage: "NEGOTIATION", valueAmount: 24000, currency: "AZN", expectedClose: day("2026-12-20"), customFields: { region: "Bakı", vip: true, budget: 30000, delivery: "2027-01-10", partner: "Smart Solutions" } },
        { name: "B Araz kassa", assignedTo: LEYLA, companyId: null, stage: "NEGOTIATION", valueAmount: 3200, currency: "USD", expectedClose: day("2026-12-31"), customFields: { region: "Gəncə", vip: false, budget: 4000 } },
        { name: "C Bravo anbar", assignedTo: MURAD, companyId: "co-bravo", stage: "PROPOSAL", valueAmount: 18500, currency: "AZN", expectedClose: day("2027-01-15"), customFields: { region: "", partner: "smart LLC" } },
        { name: "D Neptun yükləyici", assignedTo: null, companyId: null, stage: "QUALIFIED", valueAmount: 7800, currency: "AZN", expectedClose: null, customFields: {} },
        { name: "E Bravo servis", assignedTo: MURAD, companyId: "co-bravo", stage: "WON", valueAmount: 5400, currency: "AZN", expectedClose: day("2026-11-05"), customFields: { region: null, vip: true, delivery: "2026-12-01" } },
        { name: "F Kapital pilot", assignedTo: LEYLA, companyId: "co-azersun", stage: "QUALIFIED", valueAmount: 1500, currency: "USD", expectedClose: day("2027-01-02"), customFields: { region: "Bakı", budget: 1500, delivery: "2027-02-20" } },
      ]
      for (const row of rows) await prisma.deal.create({ data: { organizationId: ORG, ...row } })
      await prisma.deal.create({ data: { organizationId: OTHER, name: "Z Foreign", valueAmount: 999999, currency: "AZN", customFields: { region: "Bakı" } } })
    })
  }, 300_000)

  afterAll(async () => {
    browser.current = null
    vi.unstubAllGlobals()
    await prisma?.$disconnect()
    if (createdDb) sql(adminUrl!, `DROP DATABASE IF EXISTS "${scratch!.name}" WITH (FORCE)`)
    if (createdRole) sql(adminUrl!, `DROP ROLE IF EXISTS "${scratch!.role}"`)
  }, 120_000)

  it("groups by owner: every deal counted, sums per currency, «nobody» its own group, names given", async () => {
    as(ADMIN, "admin")
    const res = await list({ groupBy: "owner" })
    expect(res.body.data.total).toBe(6)
    expect(res.body.data.groups).toEqual([
      { key: LEYLA, label: "Leyla Məmmədova", count: 3, sums: [{ currency: "AZN", amount: 24000 }, { currency: "USD", amount: 4700 }] },
      { key: MURAD, label: "Murad Əliyev", count: 2, sums: [{ currency: "AZN", amount: 23900 }] },
      { key: "", label: null, count: 1, sums: [{ currency: "AZN", amount: 7800 }] },
    ])
  })

  it("groups by an own list in its options' order, «not set» last; by the close month, «no date» last", async () => {
    as(ADMIN, "admin")
    expect((await groups("own:region")).map((g) => [g.key, g.count])).toEqual([["Bakı", 2], ["Gəncə", 1], ["", 3]])
    expect((await groups("expectedClose")).map((g) => [g.key, g.count])).toEqual([["2026-11", 1], ["2026-12", 2], ["2027-01", 2], ["", 1]])
    expect((await groups("own:vip")).map((g) => [g.key, g.count])).toEqual([["true", 2], ["", 4]])
    const refused = await list({ groupBy: "own:partner" })
    expect(refused).toMatchObject({ status: 400, body: { code: "NOT_GROUPABLE" } })
  })

  it("a group's deals are the filters and the group's value together", async () => {
    as(ADMIN, "admin")
    expect(await names({ inGroup: "own:region", groupKey: "" })).toEqual(["C Bravo anbar", "D Neptun yükləyici", "E Bravo servis"])
    expect(await names({ inGroup: "owner", groupKey: "" })).toEqual(["D Neptun yükləyici"])
    expect(await names({ inGroup: "expectedClose", groupKey: "2026-12" })).toEqual(["A Azersun avadanlıq", "B Araz kassa"])
    expect(await names({ ...cf({ stage: { values: ["NEGOTIATION"] } }), inGroup: "owner", groupKey: LEYLA })).toEqual(["A Azersun avadanlıq", "B Araz kassa"])
    // The groups follow the filters too.
    expect((await groups("owner", cf({ value: { min: "5000" } }))).map((g) => [g.key, g.count])).toEqual([[LEYLA, 1], [MURAD, 2], ["", 1]])
  })

  it("filters by each kind of column", async () => {
    as(ADMIN, "admin")
    expect(await names(cf({ owner: { values: [MURAD, ""] } }))).toEqual(["C Bravo anbar", "D Neptun yükləyici", "E Bravo servis"])
    expect(await names(cf({ company: { empty: true } }))).toEqual(["B Araz kassa", "D Neptun yükləyici"])
    expect(await names(cf({ value: { min: "3200", max: "18500" } }))).toEqual(["B Araz kassa", "C Bravo anbar", "D Neptun yükləyici", "E Bravo servis"])
    expect(await names(cf({ expectedClose: { min: "2026-12-01", max: "2026-12-31" } }))).toEqual(["A Azersun avadanlıq", "B Araz kassa"])
    expect(await names(cf({ expectedClose: { empty: true } }))).toEqual(["D Neptun yükləyici"])
    expect(await names(cf({ "own:region": { values: ["Bakı", ""] } }))).toEqual(["A Azersun avadanlıq", "C Bravo anbar", "D Neptun yükləyici", "E Bravo servis", "F Kapital pilot"])
    expect(await names(cf({ "own:vip": { values: ["true"] } }))).toEqual(["A Azersun avadanlıq", "E Bravo servis"])
    expect(await names(cf({ "own:budget": { min: "4000" } }))).toEqual(["A Azersun avadanlıq", "B Araz kassa"])
    expect(await names(cf({ "own:delivery": { min: "2027-01-01", max: "2027-01-31" } }))).toEqual(["A Azersun avadanlıq"])
    expect(await names(cf({ "own:partner": { contains: "SMART" } }))).toEqual(["A Azersun avadanlıq", "C Bravo anbar"])
    // Two filters together narrow; a filter on a field that is gone is no filter.
    expect(await names(cf({ "own:region": { values: ["Bakı"] }, owner: { values: [LEYLA] }, "own:gone": { values: ["x"] } }))).toEqual(["A Azersun avadanlıq", "F Kapital pilot"])
  })

  it("a column the role cannot see neither filters nor sums", async () => {
    await bypass(() => prisma.fieldPermission.create({ data: { organizationId: ORG, roleId: "manager", entityType: "deal", fieldName: "valueAmount", access: "hidden" } }))
    as(MANAGER, "manager")
    expect(await names(cf({ value: { min: "20000" } }))).toHaveLength(6)
    const owners = await groups("owner")
    expect(owners.map((g) => g.sums)).toEqual([null, null, null])
  })

  it("another organisation's deals never count", async () => {
    as(ADMIN, "admin")
    const regions = await groups("own:region")
    expect(regions.find((g) => g.key === "Bakı")?.count).toBe(2)
    expect(await names(cf({ value: { min: "999999" } }))).toEqual([])
  })
})
