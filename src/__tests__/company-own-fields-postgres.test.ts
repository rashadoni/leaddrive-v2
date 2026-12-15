/**
 * The organisation's own fields of a company, and the companies list that filters, groups and sorts
 * by them, on a real Postgres, connected as an application role without BYPASSRLS, the tables under
 * the standard tenant policy — the real routes and commands; only the browser session and the outside
 * world (notifications) are stood in (owner 2026-12-13, mock «Свои поля у компаний» — «Давай»).
 *
 *  - Everyone who reads companies reads the fields; the form is refused while a required one is empty
 *    and nothing is created; a company made by a machine — an import, 1C, the voice, a converted lead —
 *    is not asked and starts with the defaults.
 *  - Two saves of different fields at once keep both. On a company from 1C the own fields are changed,
 *    what 1C owns is not.
 *  - The table's filters, groups and order are the server's over every company: «not set» is a missing
 *    key, a null and an empty text alike; companies without a value come last both ways; pages of a
 *    sorted list neither repeat nor lose a company. Deals sort by an own field the same way.
 *  - A role the block is hidden from learns neither fields nor values, and can neither filter, group
 *    nor sort by them. Another organisation has none of it.
 *
 * Shares the database gate of src/__tests__/deal-own-fields-postgres.test.ts («Deal own fields
 * database gate» in `static-checks` and in the deploy): set DEAL_OWN_FIELDS_TEST_DATABASE_URL to an
 * admin connection. Without it the suite is skipped.
 */
import { spawnSync } from "node:child_process"
import { createRequire } from "node:module"
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { NextRequest, NextResponse } from "next/server"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"

const adminUrl = process.env.DEAL_OWN_FIELDS_TEST_DATABASE_URL
if (!adminUrl && process.env.DEAL_OWN_FIELDS_DB_GATE === "required") {
  throw new Error("DEAL_OWN_FIELDS_TEST_DATABASE_URL is required by the deal own fields database gate")
}

const scratch = vi.hoisted(() => {
  const admin = process.env.DEAL_OWN_FIELDS_TEST_DATABASE_URL
  if (!admin) return null
  const name = `company_own_fields_${process.pid}_${Date.now()}`
  const role = `${name}_app`
  const db = new URL(admin)
  db.pathname = `/${name}`
  const app = new URL(db)
  app.username = role
  app.password = "deal-own-fields-fixture-only"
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
const RLS_TABLES = ["companies", "contacts", "deals", "leads", "custom_fields", "field_permissions", "audit_logs"]

const ORG = "org-cown"
const OTHER = "org-cown-other"
const ADMIN = "user-cown-admin"
const SALES = "user-cown-sales"
const MANAGER = "user-cown-manager" // the role the block is hidden from
const OTHER_ADMIN = "user-cown-other-admin"

function cli(args: string[], env: NodeJS.ProcessEnv, input?: string) {
  const result = spawnSync(process.execPath, [PRISMA_CLI, ...args], { input, encoding: "utf8", env, timeout: 240_000, maxBuffer: 16 * 1024 * 1024 })
  if (result.status !== 0) {
    throw new Error(`prisma ${args[0]} failed: ${String(result.stderr || result.stdout || result.error).replace(/postgres(?:ql)?:\/\/[^\s]+/g, "[test database]")}`)
  }
}
const sql = (url: string, statement: string) => cli(["db", "execute", "--url", url, "--stdin"], process.env, statement)
function schemaWithoutEmbeddings(): string {
  const schema = readFileSync(path.join(ROOT, "prisma/schema.prisma"), "utf8")
  const file = path.join(mkdtempSync(path.join(tmpdir(), "company-own-fields-schema-")), "schema.prisma")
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
;(scratch ? describe : describe.skip)("a company's own fields on a real Postgres", () => {
  type Prisma = typeof import("@/lib/prisma").prisma
  let prisma!: Prisma
  let rls!: typeof import("@/lib/rls-context")
  let definitions!: typeof import("@/app/api/v1/custom-fields/route")
  let ownFields!: typeof import("@/app/api/v1/companies/own-fields/route")
  let companies!: typeof import("@/app/api/v1/companies/route")
  let company!: typeof import("@/app/api/v1/companies/[id]/route")
  let deals!: typeof import("@/app/api/v1/deals/route")
  let createdDb = false
  let createdRole = false

  const as = (userId: string, role: string, orgId = ORG) => {
    browser.current = { orgId, userId, role, email: `${userId}@example.test`, name: userId, principalType: "session" }
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const bypass = (fn: () => Promise<unknown>): Promise<any> => rls.runWithRlsBypass(fn) as Promise<any>
  const req = (url: string, method: string, payload?: unknown) => new NextRequest(`http://localhost:3000${url}`, {
    method,
    ...(payload === undefined ? {} : { body: JSON.stringify(payload), headers: { "content-type": "application/json" } }),
  })
  const call = async (res: Promise<Response>) => { const r = await res; return { status: r.status, body: await r.json() } }
  const readFields = () => call(ownFields.GET(req("/api/v1/companies/own-fields", "GET")))
  const create = (payload: Record<string, unknown>) => call(companies.POST(req("/api/v1/companies", "POST", payload)))
  const patch = (id: string, payload: Record<string, unknown>) =>
    call(company.PATCH(req(`/api/v1/companies/${id}`, "PATCH", payload), { params: Promise.resolve({ id }) }))
  const read = (id: string) => call(company.GET(req(`/api/v1/companies/${id}`, "GET"), { params: Promise.resolve({ id }) }))
  const list = async (params: Record<string, string> = {}) =>
    call(companies.GET(req(`/api/v1/companies?${new URLSearchParams({ view: "list", category: "client", ...params })}`, "GET")))
  const names = async (params: Record<string, string> = {}): Promise<string[]> =>
    (await list(params)).body.data.companies.map((row: { name: string }) => row.name)
  const cf = (filters: Record<string, unknown>) => ({ cf: JSON.stringify(filters) })
  const stored = async (id: string): Promise<{ customFields: Record<string, unknown>; name: string; phone: string | null; updatedAt: Date }> =>
    bypass(() => prisma.company.findUniqueOrThrow({ where: { id }, select: { customFields: true, name: true, phone: true, updatedAt: true } }))
  const count = (orgId = ORG): Promise<number> => bypass(() => prisma.company.count({ where: { organizationId: orgId } }))

  beforeAll(async () => {
    sql(adminUrl!, `CREATE ROLE "${scratch!.role}" LOGIN PASSWORD 'deal-own-fields-fixture-only' NOSUPERUSER NOBYPASSRLS`)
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
    definitions = await import("@/app/api/v1/custom-fields/route")
    ownFields = await import("@/app/api/v1/companies/own-fields/route")
    companies = await import("@/app/api/v1/companies/route")
    company = await import("@/app/api/v1/companies/[id]/route")
    deals = await import("@/app/api/v1/deals/route")

    await bypass(async () => {
      for (const id of [ORG, OTHER]) {
        await prisma.organization.create({ data: { id, name: `Tenant ${id}`, slug: id, modules: { crm: true } } })
      }
      await prisma.user.create({ data: { id: ADMIN, organizationId: ORG, email: "admin@cown.test", name: "Admin", passwordHash: "x", role: "admin" } })
      await prisma.user.create({ data: { id: SALES, organizationId: ORG, email: "sales@cown.test", name: "Satış", passwordHash: "x", role: "sales" } })
      await prisma.user.create({ data: { id: MANAGER, organizationId: ORG, email: "manager@cown.test", name: "Menecer", passwordHash: "x", role: "manager" } })
      await prisma.user.create({ data: { id: OTHER_ADMIN, organizationId: OTHER, email: "admin@cother.test", name: "Özgə", passwordHash: "x", role: "admin" } })
      // Hidden from managers; written before a manager's first read.
      await prisma.fieldPermission.create({ data: { organizationId: ORG, roleId: "manager", entityType: "company", fieldName: "customFields", access: "hidden" } })
    })
    as(ADMIN, "admin")
    for (const [index, field] of [
      { fieldName: "district", fieldLabel: "Rayon", fieldType: "select", options: ["Yasamal", "Nizami", "Binəqədi"], isRequired: true },
      { fieldName: "licence_until", fieldLabel: "Lisenziya", fieldType: "date", isRecommended: true },
      { fieldName: "branches", fieldLabel: "Filial sayı", fieldType: "number", defaultValue: "1" },
      { fieldName: "erp_code", fieldLabel: "Uçot kodu", fieldType: "text", adminOnly: true },
      { fieldName: "vip", fieldLabel: "VIP", fieldType: "boolean" },
    ].entries()) {
      const made = await call(definitions.POST(req("/api/v1/custom-fields", "POST", { entityType: "company", ...field })))
      expect(made.status, field.fieldName).toBe(201)
      await bypass(() => prisma.customField.update({ where: { id: made.body.data.id }, data: { sortOrder: index } }))
    }
  }, 300_000)

  afterAll(async () => {
    browser.current = null
    vi.unstubAllGlobals()
    await prisma?.$disconnect()
    if (createdDb) sql(adminUrl!, `DROP DATABASE IF EXISTS "${scratch!.name}" WITH (FORCE)`)
    if (createdRole) sql(adminUrl!, `DROP ROLE IF EXISTS "${scratch!.role}"`)
  }, 120_000)

  let first = ""

  it("the migration adds the column the schema names, with the same default", async () => {
    const migration = readFileSync(path.join(ROOT, "prisma/migrations/20270207090000_company_own_fields/migration.sql"), "utf8")
    sql(scratch!.adminDb, `ALTER TABLE "companies" DROP COLUMN "customFields";\n${migration}`)
    const [column] = await bypass(() => prisma.$queryRaw`
      SELECT data_type, is_nullable, column_default FROM information_schema.columns WHERE table_name = 'companies' AND column_name = 'customFields'`)
    expect(column).toEqual({ data_type: "jsonb", is_nullable: "NO", column_default: "'{}'::jsonb" })
  })

  it("a salesperson reads the fields and fills them in; a required one is asked for before anything is created", async () => {
    as(SALES, "sales")
    const fields = await readFields()
    expect(fields.body.data.fields.map((field: { fieldName: string }) => field.fieldName)).toEqual(["district", "licence_until", "branches", "erp_code", "vip"])
    expect(fields.body.data).toMatchObject({ editable: true, mayChangeLocked: false, mayDefine: false })

    const refused = await create({ name: "Boş", customFields: { licence_until: "2027-03-01" } })
    expect(refused.status).toBe(400)
    expect(refused.body.ownField).toEqual({ code: "REQUIRED_FIELD", field: "district", label: "Rayon" })
    const locked = await create({ name: "Kilid", customFields: { district: "Nizami", erp_code: "A-1" } })
    expect(locked.status).toBe(403)
    expect(locked.body.ownField.code).toBe("FIELD_LOCKED")
    expect(await count()).toBe(0)

    const made = await create({ name: "Alfa MMC", city: "Bakı", customFields: { district: "Nizami", licence_until: "2027-03-01", branches: "12" } })
    expect(made.status).toBe(201)
    first = made.body.data.id
    // A number is a number, a day is a day; the read gives back what was stored.
    expect((await stored(first)).customFields).toEqual({ district: "Nizami", licence_until: "2027-03-01", branches: 12 })
    expect((await read(first)).body.data.customFields).toEqual({ district: "Nizami", licence_until: "2027-03-01", branches: 12 })
  })

  it("an edit touches only the fields it names; two at once keep both", async () => {
    as(SALES, "sales")
    const before = await stored(first)
    expect((await patch(first, { phone: "+994501112233" })).status).toBe(200)
    expect((await stored(first)).customFields).toEqual(before.customFields)

    const saved = await Promise.all([patch(first, { customFields: { branches: 7 } }), patch(first, { customFields: { vip: true } })])
    expect(saved.map((one) => one.status)).toEqual([200, 200])
    const after = await stored(first)
    expect(after.customFields).toEqual({ district: "Nizami", licence_until: "2027-03-01", branches: 7, vip: true })
    expect(after.updatedAt.getTime()).toBeGreaterThan(before.updatedAt.getTime())

    // Refused by name, and nothing of that save is written.
    const wrong = await patch(first, { phone: "+994509999999", customFields: { district: "Moskva" } })
    expect(wrong.status).toBe(400)
    expect(wrong.body.ownField).toMatchObject({ code: "INVALID_VALUE", field: "district", reason: "NOT_AN_OPTION" })
    expect((await patch(first, { customFields: { district: null } })).body.ownField.code).toBe("REQUIRED_FIELD")
    expect((await patch(first, { customFields: { erp_code: "X" } })).status).toBe(403)
    expect(await stored(first)).toMatchObject({ phone: "+994501112233", customFields: after.customFields })

    // A cleared optional field leaves no key behind; the administrator changes the locked one.
    as(ADMIN, "admin")
    expect((await patch(first, { customFields: { vip: null, erp_code: "A-100" } })).status).toBe(200)
    expect((await stored(first)).customFields).toEqual({ district: "Nizami", licence_until: "2027-03-01", branches: 7, erp_code: "A-100" })
    // The journal names what changed, from what to what.
    await expect.poll(() => bypass(() => prisma.auditLog.findFirst({ where: { organizationId: ORG, entityId: first }, orderBy: { createdAt: "desc" }, select: { oldValue: true, newValue: true } })))
      .toMatchObject({ oldValue: { customFields: { vip: true, erp_code: null } }, newValue: { customFields: { vip: null, erp_code: "A-100" } } })
  })

  it("a company made by a machine starts with the defaults and is not asked for the required field", async () => {
    const { createCompanyCommand } = await import("@/lib/crm-commands/company/create-company")
    const { createRestActorContext } = await import("@/lib/crm-commands/actor-context")
    const voice = await rls.runWithTenant(ORG, () =>
      createCompanyCommand(createRestActorContext({ organizationId: ORG, userId: ADMIN, role: "admin" }), { name: "Səsli MMC" }))
    expect((await stored(voice.entity.id)).customFields).toEqual({ branches: 1 })
    // An integration that sends no own fields at all.
    as(ADMIN, "admin")
    const rest = await create({ name: "İnteqrasiya MMC" })
    expect(rest.status).toBe(201)
    expect((await stored(rest.body.data.id)).customFields).toEqual({ branches: 1 })
    await bypass(() => prisma.company.deleteMany({ where: { id: { in: [voice.entity.id, rest.body.data.id] } } }))
  })

  it("on a company from 1C the own fields change and what 1C owns does not", async () => {
    const { syncPharmacyCompanies } = await import("@/lib/pharmacy-orders/pharmacy-companies")
    const row = { guid: "11111111-1111-4111-8111-111111111111", name: "Aptek 92", address: "Nizami 5", city: "Bakı", phone: "0501112233" }
    const synced = await syncPharmacyCompanies(prisma as never, ORG, [row] as never, new Date("2026-12-12T06:00:00Z"))
    expect(synced.created).toBe(1)
    const pharmacy = await bypass(() => prisma.company.findFirstOrThrow({ where: { organizationId: ORG, externalId: row.guid }, select: { id: true, customFields: true } }))
    expect(pharmacy.customFields).toEqual({ branches: 1 })

    as(SALES, "sales")
    expect((await patch(pharmacy.id, { name: "Başqa ad", customFields: { district: "Yasamal" } })).body.code).toBe("SOURCE_MANAGED")
    expect((await patch(pharmacy.id, { customFields: { district: "Yasamal" } })).status).toBe(200)
    expect((await stored(pharmacy.id)).customFields).toEqual({ branches: 1, district: "Yasamal" })
    // The next list from 1C changes what is 1C's and leaves the organisation's own fields alone.
    await syncPharmacyCompanies(prisma as never, ORG, [{ ...row, name: "Aptek 92 yeni" }] as never, new Date("2026-12-12T18:00:00Z"))
    expect(await stored(pharmacy.id)).toMatchObject({ name: "Aptek 92 yeni", customFields: { branches: 1, district: "Yasamal" } })
    await bypass(() => prisma.company.delete({ where: { id: pharmacy.id } }))
  })

  it("an Excel workbook fills them over the defaults; a manager the block is hidden from is not offered the fields", async () => {
    const ExcelJS = (await import("exceljs")).default
    const imports = await import("@/app/api/v1/imports/route")
    const workbook = new ExcelJS.Workbook()
    const sheet = workbook.addWorksheet("Müştərilər")
    sheet.addRow(["Ad", "Rayon", "Lisenziya", "Filial sayı", "Uçot kodu", "VIP"])
    sheet.addRow(["Excel Bir", "yasamal", new Date(Date.UTC(2027, 4, 9)), 3, "X-7", "bəli"])
    sheet.addRow(["Excel İki", "", "", "", "", ""])
    const book = new File([Buffer.from(await workbook.xlsx.writeBuffer())], "c.xlsx")
    const send = (step: string, mapping?: unknown) => {
      const form = new FormData()
      form.append("entity", "companies")
      form.append("step", step)
      form.append("file", book)
      if (mapping) form.append("mapping", JSON.stringify(mapping))
      return call(imports.POST(new NextRequest("http://localhost:3000/api/v1/imports", { method: "POST", body: form })))
    }
    as(MANAGER, "manager")
    expect((await send("read")).body.data.mapping).toEqual(["name", null, null, null, null, null])
    as(ADMIN, "admin")
    const { mapping } = (await send("read")).body.data
    expect(mapping).toEqual(["name", "own:district", "own:licence_until", "own:branches", "own:erp_code", "own:vip"])
    expect((await send("import", mapping)).body.data).toMatchObject({ created: 2, errorCount: 0 })
    const rows = await bypass(() => prisma.company.findMany({ where: { organizationId: ORG, name: { startsWith: "Excel" } }, orderBy: { name: "asc" }, select: { customFields: true } }))
    expect(rows.map((row: { customFields: unknown }) => row.customFields)).toEqual([
      { district: "Yasamal", licence_until: "2027-05-09", branches: 3, erp_code: "X-7", vip: true }, { branches: 1 },
    ])
    await bypass(() => prisma.company.deleteMany({ where: { organizationId: ORG, name: { startsWith: "Excel" } } }))
  })

  describe("the list", () => {
    beforeAll(async () => {
      await bypass(async () => {
        await prisma.company.deleteMany({ where: { organizationId: ORG } })
        const rows: Array<[string, string | null, string, Record<string, unknown>]> = [
          ["Aygün", "Bakı", "active", { district: "Nizami", branches: 10, licence_until: "2027-05-01", vip: true, erp_code: "A-2" }],
          ["Bahar", "Bakı", "active", { district: "Yasamal", branches: 2, licence_until: "2026-12-31", vip: false, erp_code: "a-10" }],
          ["Cahan", "", "prospect", { district: "Binəqədi", branches: 33 }],
          ["Dəniz", null, "inactive", { district: "", branches: null, licence_until: null }],
          ["Elit", "Gəncə", "active", {}],
        ]
        for (const [name, city, status, customFields] of rows) {
          await prisma.company.create({ data: { organizationId: ORG, name, city, status, category: "client", customFields: customFields as object } })
        }
        await prisma.company.create({ data: { organizationId: ORG, name: "Tərəfdaş", category: "partner", customFields: { district: "Nizami" } } })
        await prisma.company.create({ data: { organizationId: OTHER, name: "Özgə şirkət", category: "client", customFields: { district: "Nizami", branches: 10 } } })
      })
    })

    it("filters by an own field by its kind; «not set» is a missing key, a null and an empty text alike", async () => {
      as(SALES, "sales")
      expect(await names(cf({ "own:district": { values: ["Nizami", "Yasamal"] } }))).toEqual(["Aygün", "Bahar"])
      expect(await names(cf({ "own:district": { values: ["Yasamal", ""] } }))).toEqual(["Bahar", "Dəniz", "Elit"])
      expect(await names(cf({ "own:branches": { min: "3", max: "10" } }))).toEqual(["Aygün"])
      expect(await names(cf({ "own:branches": { empty: true } }))).toEqual(["Dəniz", "Elit"])
      expect(await names(cf({ "own:licence_until": { max: "2026-12-31" } }))).toEqual(["Bahar"])
      expect(await names(cf({ "own:vip": { values: ["true"] } }))).toEqual(["Aygün"])
      // Standard columns too, together with the tab and the search of the page.
      expect(await names(cf({ city: { values: ["Bakı"] } }))).toEqual(["Aygün", "Bahar"])
      expect(await names(cf({ city: { values: [""] } }))).toEqual(["Cahan", "Dəniz"])
      expect(await names({ status: "active", ...cf({ "own:district": { empty: true } }) })).toEqual(["Elit"])
      // The tabs keep counting the whole category.
      expect((await list(cf({ "own:district": { values: ["Nizami"] } }))).body.data).toMatchObject({ total: 1, allCount: 5 })
    })

    it("groups count every company the filters match, in the order of the field's options", async () => {
      as(SALES, "sales")
      const grouped = async (params: Record<string, string>) =>
        (await list(params)).body.data.groups.map((group: { key: string; count: number }) => [group.key, group.count])
      expect(await grouped({ groupBy: "own:district" })).toEqual([["Yasamal", 1], ["Nizami", 1], ["Binəqədi", 1], ["", 2]])
      // No city and an empty one are one group.
      expect(await grouped({ groupBy: "city" })).toEqual([["Bakı", 2], ["Gəncə", 1], ["", 2]])
      expect(await grouped({ groupBy: "own:district", ...cf({ city: { values: ["Bakı"] } }) })).toEqual([["Yasamal", 1], ["Nizami", 1]])
      // A group's companies are the filters and the group's value.
      expect(await names({ inGroup: "own:district", groupKey: "" })).toEqual(["Dəniz", "Elit"])
      expect(await names({ inGroup: "city", groupKey: "Bakı", ...cf({ "own:branches": { min: "5" } }) })).toEqual(["Aygün"])
      for (const column of ["own:branches", "phone", "contacts", "own:nothing", "__proto__"]) {
        expect((await list({ groupBy: column })).body.code, column).toBe("NOT_GROUPABLE")
      }
    })

    it("sorts by an own field as its type reads, the empty ones last both ways, page after page", async () => {
      as(SALES, "sales")
      expect(await names({ sort: "own:branches:asc" })).toEqual(["Bahar", "Aygün", "Cahan", "Dəniz", "Elit"])
      expect(await names({ sort: "own:branches:desc" })).toEqual(["Cahan", "Aygün", "Bahar", "Dəniz", "Elit"])
      // A list — in the order of its options; text — «a-2» before «a-10».
      expect(await names({ sort: "own:district:asc" })).toEqual(["Bahar", "Aygün", "Cahan", "Dəniz", "Elit"])
      expect(await names({ sort: "own:erp_code:asc" })).toEqual(["Aygün", "Bahar", "Cahan", "Dəniz", "Elit"])
      const pages = [
        await names({ sort: "own:branches:desc", limit: "2", offset: "0" }),
        await names({ sort: "own:branches:desc", limit: "2", offset: "2" }),
        await names({ sort: "own:branches:desc", limit: "2", offset: "4" }),
      ]
      expect(pages).toEqual([["Cahan", "Aygün"], ["Bahar", "Dəniz"], ["Elit"]])
      // A standard column: no value last as well.
      expect(await names({ sort: "city_asc" })).toEqual(["Aygün", "Bahar", "Elit", "Cahan", "Dəniz"])
      expect(await names({ sort: "city_desc" })).toEqual(["Elit", "Aygün", "Bahar", "Cahan", "Dəniz"])
      // A field that is gone: the usual order, not an error.
      expect(await names({ sort: "own:nothing:asc" })).toEqual(["Aygün", "Bahar", "Cahan", "Dəniz", "Elit"])
    })

    it("a deal list sorts by a deal's own field the same way", async () => {
      as(ADMIN, "admin")
      expect((await call(definitions.POST(req("/api/v1/custom-fields", "POST", { entityType: "deal", fieldName: "seats", fieldLabel: "Yer", fieldType: "number" })))).status).toBe(201)
      await bypass(async () => {
        for (const [name, seats] of [["On", 10], ["İki", 2], ["Heç", null]] as const) {
          await prisma.deal.create({ data: { organizationId: ORG, name, stage: "LEAD", customFields: seats === null ? {} : { seats } } })
        }
      })
      const order = async (sort: string) =>
        (await call(deals.GET(req(`/api/v1/deals?view=list&sort=${sort}`, "GET")))).body.data.deals.map((row: { name: string }) => row.name)
      expect(await order("own:seats:asc")).toEqual(["İki", "On", "Heç"])
      expect(await order("own:seats:desc")).toEqual(["On", "İki", "Heç"])
    })

    it("a role the block is hidden from learns nothing from the list either", async () => {
      as(MANAGER, "manager")
      expect((await readFields()).body.data).toMatchObject({ fields: [], editable: false })
      const rows = (await list()).body.data.companies
      expect(rows).toHaveLength(5)
      for (const row of rows) expect(row).not.toHaveProperty("customFields")
      // A filter on a hidden field is left out, a sort falls back to the name, a grouping is refused.
      expect(await names(cf({ "own:district": { values: ["Nizami"] } }))).toHaveLength(5)
      expect(await names({ sort: "own:branches:desc" })).toEqual(["Aygün", "Bahar", "Cahan", "Dəniz", "Elit"])
      expect((await list({ groupBy: "own:district" })).status).toBe(400)
      // Its write of the block is dropped, like any field the role may not write; the rest is saved.
      const [{ id }] = rows
      const was = (await stored(id)).customFields
      expect((await patch(id, { phone: "+994701234567", customFields: { branches: 99 } })).status).toBe(200)
      expect(await stored(id)).toMatchObject({ phone: "+994701234567", customFields: was })
    })

    it("another organisation has none of it", async () => {
      as(OTHER_ADMIN, "admin", OTHER)
      expect((await readFields()).body.data.fields).toEqual([])
      expect(await names()).toEqual(["Özgə şirkət"])
      const { id } = await bypass(() => prisma.company.findFirstOrThrow({ where: { organizationId: ORG, name: "Aygün" }, select: { id: true } }))
      expect((await patch(id, { customFields: { branches: 1 } })).status).toBe(404)
      const made = await create({ name: "Özgə 2", customFields: { district: "Nizami" } })
      expect(made.status).toBe(400)
      expect(made.body.ownField).toEqual({ code: "UNKNOWN_FIELD", field: "district" })
      expect(await count(OTHER)).toBe(1)
    })
  })
})
