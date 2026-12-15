/**
 * The organisation's own fields of a contact, and the contacts list that filters, groups and sorts by
 * them, on a real Postgres, connected as an application role without BYPASSRLS, the tables under the
 * standard tenant policy — the real routes and the contact command (docs/module-plans/own-fields.md).
 * What an own field is and how a list reads it is pinned by company-own-fields-postgres.test.ts; here —
 * what is a contact's own: the command shared with the voice, its standard columns, a hidden phone; and
 * the Excel import into own fields, which companies share.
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
  const name = `contact_own_fields_${process.pid}_${Date.now()}`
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

const ORG = "org-ctown"
const OTHER = "org-ctown-other"
const ADMIN = "user-ctown-admin"
const SALES = "user-ctown-sales"
const MANAGER = "user-ctown-manager" // the role the block is hidden from
const OTHER_ADMIN = "user-ctown-other-admin"

function cli(args: string[], env: NodeJS.ProcessEnv, input?: string) {
  const result = spawnSync(process.execPath, [PRISMA_CLI, ...args], { input, encoding: "utf8", env, timeout: 240_000, maxBuffer: 16 * 1024 * 1024 })
  if (result.status !== 0) {
    throw new Error(`prisma ${args[0]} failed: ${String(result.stderr || result.stdout || result.error).replace(/postgres(?:ql)?:\/\/[^\s]+/g, "[test database]")}`)
  }
}
const sql = (url: string, statement: string) => cli(["db", "execute", "--url", url, "--stdin"], process.env, statement)
function schemaWithoutEmbeddings(): string {
  const schema = readFileSync(path.join(ROOT, "prisma/schema.prisma"), "utf8")
  const file = path.join(mkdtempSync(path.join(tmpdir(), "contact-own-fields-schema-")), "schema.prisma")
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
;(scratch ? describe : describe.skip)("a contact's own fields on a real Postgres", () => {
  type Prisma = typeof import("@/lib/prisma").prisma
  let prisma!: Prisma
  let rls!: typeof import("@/lib/rls-context")
  let ownFields!: typeof import("@/app/api/v1/contacts/own-fields/route")
  let contacts!: typeof import("@/app/api/v1/contacts/route")
  let contact!: typeof import("@/app/api/v1/contacts/[id]/route")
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
  const readFields = () => call(ownFields.GET(req("/api/v1/contacts/own-fields", "GET")))
  const create = (payload: Record<string, unknown>) => call(contacts.POST(req("/api/v1/contacts", "POST", payload)))
  const patch = (id: string, payload: Record<string, unknown>) =>
    call(contact.PATCH(req(`/api/v1/contacts/${id}`, "PATCH", payload), { params: Promise.resolve({ id }) }))
  const list = async (params: Record<string, string> = {}) =>
    call(contacts.GET(req(`/api/v1/contacts?${new URLSearchParams({ view: "list", ...params })}`, "GET")))
  const names = async (params: Record<string, string> = {}): Promise<string[]> =>
    (await list(params)).body.data.contacts.map((row: { fullName: string }) => row.fullName)
  const cf = (filters: Record<string, unknown>) => ({ cf: JSON.stringify(filters) })
  const stored = async (id: string): Promise<{ customFields: Record<string, unknown>; phone: string | null; updatedAt: Date }> =>
    bypass(() => prisma.contact.findUniqueOrThrow({ where: { id }, select: { customFields: true, phone: true, updatedAt: true } }))
  const count = (orgId = ORG): Promise<number> => bypass(() => prisma.contact.count({ where: { organizationId: orgId } }))

  beforeAll(async () => {
    sql(adminUrl!, `CREATE ROLE "${scratch!.role}" LOGIN PASSWORD 'deal-own-fields-fixture-only' NOSUPERUSER NOBYPASSRLS`)
    createdRole = true
    sql(adminUrl!, `CREATE DATABASE "${scratch!.name}"`)
    createdDb = true
    cli(["db", "push", "--schema", schemaWithoutEmbeddings(), "--skip-generate", "--accept-data-loss"], { ...process.env, DATABASE_URL: scratch!.adminDb })
    sql(scratch!.adminDb, RLS_TABLES.map(tenantPolicy).join("\n"))
    sql(scratch!.adminDb, `GRANT USAGE ON SCHEMA public TO "${scratch!.role}"; GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO "${scratch!.role}"`)
    vi.stubGlobal("fetch", async (input: RequestInfo | URL) => { throw new Error(`unexpected outbound request to ${String(input)}`) })

    prisma = (await import("@/lib/prisma")).prisma
    rls = await import("@/lib/rls-context")
    ownFields = await import("@/app/api/v1/contacts/own-fields/route")
    contacts = await import("@/app/api/v1/contacts/route")
    contact = await import("@/app/api/v1/contacts/[id]/route")

    await bypass(async () => {
      for (const id of [ORG, OTHER]) {
        await prisma.organization.create({ data: { id, name: `Tenant ${id}`, slug: id, modules: { crm: true } } })
      }
      for (const [id, organizationId, role] of [[ADMIN, ORG, "admin"], [SALES, ORG, "sales"], [MANAGER, ORG, "manager"], [OTHER_ADMIN, OTHER, "admin"]]) {
        await prisma.user.create({ data: { id, organizationId, email: `${id}@ctown.test`, name: id, passwordHash: "x", role } })
      }
      // Hidden from managers, the phone too; written before a manager's first read.
      for (const fieldName of ["customFields", "phone"]) {
        await prisma.fieldPermission.create({ data: { organizationId: ORG, roleId: "manager", entityType: "contact", fieldName, access: "hidden" } })
      }
      for (const [sortOrder, field] of [
        { fieldName: "speciality", fieldLabel: "İxtisas", fieldType: "select", options: ["Terapevt", "Kardioloq"], isRequired: true },
        { fieldName: "visits", fieldLabel: "Vizit", fieldType: "number", defaultValue: "1" },
        { fieldName: "card_no", fieldLabel: "Kart", fieldType: "text", adminOnly: true },
      ].entries()) {
        await prisma.customField.create({ data: { organizationId: ORG, entityType: "contact", sortOrder, ...field } })
      }
    })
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
    const migration = readFileSync(path.join(ROOT, "prisma/migrations/20270209090000_contact_own_fields/migration.sql"), "utf8")
    sql(scratch!.adminDb, `ALTER TABLE "contacts" DROP COLUMN "customFields";\n${migration}`)
    const [column] = await bypass(() => prisma.$queryRaw`
      SELECT data_type, is_nullable, column_default FROM information_schema.columns WHERE table_name = 'contacts' AND column_name = 'customFields'`)
    expect(column).toEqual({ data_type: "jsonb", is_nullable: "NO", column_default: "'{}'::jsonb" })
  })

  it("the form is asked for a required field before anything is created; a salesperson fills the rest", async () => {
    as(SALES, "sales")
    expect((await readFields()).body.data).toMatchObject({ editable: true, mayChangeLocked: false, fields: [{ fieldName: "speciality" }, { fieldName: "visits" }, { fieldName: "card_no" }] })
    const refused = await create({ fullName: "Boş", customFields: { visits: 3 } })
    expect(refused.status).toBe(400)
    expect(refused.body.ownField).toEqual({ code: "REQUIRED_FIELD", field: "speciality", label: "İxtisas" })
    expect((await create({ fullName: "Kilid", customFields: { speciality: "Terapevt", card_no: "7" } })).body.ownField.code).toBe("FIELD_LOCKED")
    expect(await count()).toBe(0)

    const made = await create({ fullName: "Aygün Əliyeva", customFields: { speciality: "Terapevt", visits: "4" } })
    expect(made.status).toBe(201)
    first = made.body.data.id
    expect((await stored(first)).customFields).toEqual({ speciality: "Terapevt", visits: 4 })
  })

  it("the voice and an import start with the defaults; a save without own fields leaves them alone", async () => {
    const { createContactCommand, updateContactCommand } = await import("@/lib/crm-commands/contact/contact")
    const { createRestActorContext } = await import("@/lib/crm-commands/actor-context")
    const voice = { ...createRestActorContext({ organizationId: ORG, userId: ADMIN, role: "admin" }), source: "voice" as const }
    const { entity } = await rls.runWithTenant(ORG, () => createContactCommand(voice, { fullName: "Səsli Kontakt" }))
    expect((await stored(entity.id)).customFields).toEqual({ visits: 1 })
    // What is not said aloud the voice cannot write.
    await expect(rls.runWithTenant(ORG, () => updateContactCommand(voice, entity.id, { customFields: { visits: 9 }, expectedUpdatedAt: entity.updatedAt.toISOString() }))).rejects.toMatchObject({ code: "FORBIDDEN_FIELD" })
    await bypass(() => prisma.contact.delete({ where: { id: entity.id } }))

    as(SALES, "sales")
    expect((await patch(first, { phone: "+994501112233" })).status).toBe(200)
    expect((await stored(first)).customFields).toEqual({ speciality: "Terapevt", visits: 4 })
  })

  it("two saves of different fields at once keep both; a refused one writes nothing, the column beside it included", async () => {
    as(ADMIN, "admin")
    const before = await stored(first)
    const saved = await Promise.all([patch(first, { customFields: { visits: 7 } }), patch(first, { customFields: { card_no: "K-9" } })])
    expect(saved.map((one) => one.status)).toEqual([200, 200])
    const after = await stored(first)
    expect(after.customFields).toEqual({ speciality: "Terapevt", visits: 7, card_no: "K-9" })
    expect(after.updatedAt.getTime()).toBeGreaterThan(before.updatedAt.getTime())

    as(SALES, "sales")
    const wrong = await patch(first, { phone: "+994509999999", customFields: { visits: "çox" } })
    expect(wrong.status).toBe(400)
    expect(wrong.body.ownField).toMatchObject({ code: "INVALID_VALUE", field: "visits" })
    expect((await patch(first, { customFields: { card_no: null } })).status).toBe(403)
    expect((await patch(first, { customFields: { speciality: "" } })).body.ownField.code).toBe("REQUIRED_FIELD")
    expect(await stored(first)).toMatchObject({ phone: "+994501112233", customFields: after.customFields })
    expect((await patch("no-such-contact", { customFields: { visits: 1 } })).status).toBe(404)

    // One save — one line of the journal, from what to what.
    expect((await patch(first, { position: "Həkim", customFields: { visits: 8 } })).status).toBe(200)
    await expect.poll(() => bypass(() => prisma.auditLog.findFirst({ where: { organizationId: ORG, entityId: first }, orderBy: { createdAt: "desc" }, select: { oldValue: true, newValue: true } })))
      .toMatchObject({ oldValue: { customFields: { visits: 7 } }, newValue: { position: "Həkim", customFields: { visits: 8 } } })
  })

  it("an Excel file fills them: a column named like the field, cells as people write them, a wrong one named by its row", async () => {
    const imports = await import("@/app/api/v1/imports/route")
    const file = new File([Buffer.from("\uFEFFAd Soyad;Telefon;Vizit;İxtisas;Kart\nNigar;+994551000001;1 200,5;KARDİOLOQ;K-1\nOrxan;+994551000002;;;\nPərvin;+994551000003;çox;;\nRəna;+994551000004;3;Cərrah;\n", "utf8")], "k.csv")
    const send = (step: string, mapping?: unknown) => {
      const form = new FormData()
      form.append("entity", "contacts")
      form.append("step", step)
      form.append("file", file)
      if (mapping) form.append("mapping", JSON.stringify(mapping))
      return call(imports.POST(new NextRequest("http://localhost:3000/api/v1/imports", { method: "POST", body: form })))
    }
    // The locked field is not offered to a salesperson, and cannot be named past the screen.
    as(SALES, "sales")
    const read = await send("read")
    expect(read.body.data.mapping).toEqual(["fullName", "phone", "own:visits", "own:speciality", null])
    expect(read.body.data.fields.filter((one: { label?: string }) => one.label)).toEqual([{ key: "own:speciality", label: "İxtisas", required: false }, { key: "own:visits", label: "Vizit", required: false }])
    expect((await send("import", ["fullName", "phone", "own:visits", "own:speciality", "own:card_no"])).body.code).toBe("INVALID_MAPPING")

    const bad = [{ row: 4, message: "own:visits" }, { row: 5, message: "own:speciality" }]
    expect((await send("check", read.body.data.mapping)).body.data).toMatchObject({ created: 2, errors: bad })
    expect((await send("import", read.body.data.mapping)).body.data).toMatchObject({ created: 2, errorCount: 2, errors: bad })
    const rows = await bypass(() => prisma.contact.findMany({ where: { organizationId: ORG, source: "import" }, orderBy: { fullName: "asc" }, select: { fullName: true, customFields: true } }))
    // An empty required cell does not stop a row: a file is not a form. What it leaves out starts with the default.
    expect(rows).toEqual([{ fullName: "Nigar", customFields: { speciality: "Kardioloq", visits: 1200.5 } }, { fullName: "Orxan", customFields: { visits: 1 } }])
  })

  describe("the list", () => {
    beforeAll(async () => {
      await bypass(async () => {
        await prisma.contact.deleteMany({ where: { organizationId: ORG } })
        const alfa = await prisma.company.create({ data: { organizationId: ORG, name: "Alfa MMC" } })
        const rows = [
          { fullName: "Aygün", companyId: alfa.id, email: "b@x.az", phone: "+994501", isActive: true, source: "referral", customFields: { speciality: "Kardioloq", visits: 10 } },
          { fullName: "Bahar", companyId: alfa.id, email: "", phone: "+994702", isActive: false, source: "", portalAccessEnabled: true, customFields: { speciality: "Terapevt", visits: 2 } },
          { fullName: "Cahan", companyId: null, email: "a@x.az", phone: null, isActive: true, source: null, customFields: {} },
        ]
        for (const row of rows) await prisma.contact.create({ data: { organizationId: ORG, ...row } })
        await prisma.contact.create({ data: { organizationId: OTHER, fullName: "Özgə", customFields: { speciality: "Terapevt" } } })
      })
    })

    it("filters by own and standard columns together with the page's search", async () => {
      as(SALES, "sales")
      expect(await names(cf({ "own:speciality": { values: ["Kardioloq"] } }))).toEqual(["Aygün"])
      expect(await names(cf({ "own:speciality": { values: ["Terapevt", ""] } }))).toEqual(["Bahar", "Cahan"])
      expect(await names(cf({ status: { values: ["false"] } }))).toEqual(["Bahar"])
      expect(await names(cf({ status: { values: ["true", "false"] } }))).toEqual(["Aygün", "Bahar", "Cahan"])
      expect(await names(cf({ portal: { values: ["true"] } }))).toEqual(["Bahar"])
      expect(await names(cf({ source: { empty: true } }))).toEqual(["Bahar", "Cahan"])
      // The search narrows what the filter left, it does not replace it.
      expect(await names({ search: "a", ...cf({ company: { empty: true } }) })).toEqual(["Cahan"])
      // «Select all found» is the same set.
      expect((await list({ idsOnly: "1", ...cf({ "own:visits": { min: "2" } }) })).body.data.ids).toHaveLength(2)
    })

    it("groups by company under its name, by a yes/no column and by an own field", async () => {
      as(SALES, "sales")
      const grouped = async (groupBy: string) =>
        (await list({ groupBy })).body.data.groups.map((group: { key: string; label: string | null; count: number }) => [group.label ?? group.key, group.count])
      expect(await grouped("company")).toEqual([["Alfa MMC", 2], ["", 1]])
      expect(await grouped("status")).toEqual([["false", 1], ["true", 2]])
      expect(await grouped("own:speciality")).toEqual([["Terapevt", 1], ["Kardioloq", 1], ["", 1]])
      expect(await names({ inGroup: "status", groupKey: "false" })).toEqual(["Bahar"])
      expect((await list({ groupBy: "email" })).body.code).toBe("NOT_GROUPABLE")
    })

    it("sorts by an own field and by text with the empty ones last both ways; the page's old orders stay", async () => {
      as(SALES, "sales")
      expect(await names({ sort: "own:visits:asc" })).toEqual(["Bahar", "Aygün", "Cahan"])
      expect(await names({ sort: "own:visits:desc", limit: "1", page: "2" })).toEqual(["Bahar"])
      expect(await names({ sort: "email_asc" })).toEqual(["Cahan", "Aygün", "Bahar"])
      expect(await names({ sort: "email_desc" })).toEqual(["Aygün", "Cahan", "Bahar"])
      expect(await names({ sort: "active" })).toEqual(["Aygün", "Cahan", "Bahar"])
      expect(await names({ sort: "company" })).toEqual(["Aygün", "Bahar", "Cahan"])
    })

    it("a role the block and the phone are hidden from learns neither from the list", async () => {
      as(MANAGER, "manager")
      expect((await readFields()).body.data).toMatchObject({ fields: [], editable: false })
      const rows = (await list()).body.data.contacts
      for (const row of rows) {
        expect(row).not.toHaveProperty("customFields")
        expect(row).not.toHaveProperty("phone")
      }
      expect(await names(cf({ phone: { contains: "702" }, "own:visits": { min: "5" } }))).toHaveLength(3)
      expect(await names({ sort: "phone_desc" })).toEqual(["Aygün", "Bahar", "Cahan"])
      expect((await list({ groupBy: "own:speciality" })).status).toBe(400)
    })

    it("another organisation has none of it", async () => {
      as(OTHER_ADMIN, "admin", OTHER)
      expect((await readFields()).body.data.fields).toEqual([])
      expect(await names()).toEqual(["Özgə"])
      const { id } = await bypass(() => prisma.contact.findFirstOrThrow({ where: { organizationId: ORG, fullName: "Aygün" }, select: { id: true } }))
      expect((await patch(id, { customFields: { visits: 1 } })).status).toBe(404)
      expect((await create({ fullName: "Özgə 2", customFields: { speciality: "Terapevt" } })).body.ownField).toEqual({ code: "UNKNOWN_FIELD", field: "speciality" })
    })
  })
})
