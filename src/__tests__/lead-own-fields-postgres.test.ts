/**
 * The organisation's own fields of a lead, the leads table that filters, groups, sorts and pages on the
 * server, and the fields a converted lead hands to its deal — on a real Postgres, connected as an
 * application role without BYPASSRLS, the tables under the standard tenant policy: the real routes and
 * commands (docs/module-plans/own-fields.md). What an own field is and how a list reads it is pinned by
 * company-own-fields-postgres.test.ts; here — what is a lead's own.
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
  const name = `lead_own_fields_${process.pid}_${Date.now()}`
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

const ORG = "org-ltown"
const OTHER = "org-ltown-other"
const ADMIN = "user-ltown-admin"
const SALES = "user-ltown-sales"
const MANAGER = "user-ltown-manager" // the role the block is hidden from
const OTHER_ADMIN = "user-ltown-other-admin"

function cli(args: string[], env: NodeJS.ProcessEnv, input?: string) {
  const result = spawnSync(process.execPath, [PRISMA_CLI, ...args], { input, encoding: "utf8", env, timeout: 240_000, maxBuffer: 16 * 1024 * 1024 })
  if (result.status !== 0) {
    throw new Error(`prisma ${args[0]} failed: ${String(result.stderr || result.stdout || result.error).replace(/postgres(?:ql)?:\/\/[^\s]+/g, "[test database]")}`)
  }
}
const sql = (url: string, statement: string) => cli(["db", "execute", "--url", url, "--stdin"], process.env, statement)
function schemaWithoutEmbeddings(): string {
  const schema = readFileSync(path.join(ROOT, "prisma/schema.prisma"), "utf8")
  const file = path.join(mkdtempSync(path.join(tmpdir(), "lead-own-fields-schema-")), "schema.prisma")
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
;(scratch ? describe : describe.skip)("a lead's own fields on a real Postgres", () => {
  type Prisma = typeof import("@/lib/prisma").prisma
  let prisma!: Prisma
  let rls!: typeof import("@/lib/rls-context")
  let ownFields!: typeof import("@/app/api/v1/leads/own-fields/route")
  let leads!: typeof import("@/app/api/v1/leads/route")
  let lead!: typeof import("@/app/api/v1/leads/[id]/route")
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
  const readFields = () => call(ownFields.GET(req("/api/v1/leads/own-fields", "GET")))
  const create = (payload: Record<string, unknown>) => call(leads.POST(req("/api/v1/leads", "POST", payload)))
  const patch = (id: string, payload: Record<string, unknown>) =>
    call(lead.PATCH(req(`/api/v1/leads/${id}`, "PATCH", payload), { params: Promise.resolve({ id }) }))
  const list = async (params: Record<string, string> = {}) =>
    call(leads.GET(req(`/api/v1/leads?${new URLSearchParams({ view: "list", ...params })}`, "GET")))
  const names = async (params: Record<string, string> = {}): Promise<string[]> =>
    (await list(params)).body.data.leads.map((row: { contactName: string }) => row.contactName)
  const cf = (filters: Record<string, unknown>) => ({ cf: JSON.stringify(filters) })
  const stored = async (id: string): Promise<{ customFields: Record<string, unknown>; phone: string | null; updatedAt: Date }> =>
    bypass(() => prisma.lead.findUniqueOrThrow({ where: { id }, select: { customFields: true, phone: true, updatedAt: true } }))
  const count = (orgId = ORG): Promise<number> => bypass(() => prisma.lead.count({ where: { organizationId: orgId } }))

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
    ownFields = await import("@/app/api/v1/leads/own-fields/route")
    leads = await import("@/app/api/v1/leads/route")
    lead = await import("@/app/api/v1/leads/[id]/route")

    await bypass(async () => {
      for (const id of [ORG, OTHER]) {
        await prisma.organization.create({ data: { id, name: `Tenant ${id}`, slug: id, modules: { crm: true, sales: true } } })
      }
      for (const [id, organizationId, role] of [[ADMIN, ORG, "admin"], [SALES, ORG, "sales"], [MANAGER, ORG, "manager"], [OTHER_ADMIN, OTHER, "admin"]]) {
        await prisma.user.create({ data: { id, organizationId, email: `${id}@ltown.test`, name: id, passwordHash: "x", role } })
      }
      // Hidden from managers, the phone too; written before a manager's first read.
      for (const fieldName of ["customFields", "phone"]) {
        await prisma.fieldPermission.create({ data: { organizationId: ORG, roleId: "manager", entityType: "lead", fieldName, access: "hidden" } })
      }
      const fields = [
        { entityType: "lead", fieldName: "object", fieldLabel: "Obyekt", fieldType: "select", options: ["Mənzil", "Ofis", "Anbar"], isRequired: true },
        { entityType: "lead", fieldName: "area", fieldLabel: "Sahə", fieldType: "number", defaultValue: "1" },
        { entityType: "lead", fieldName: "budget", fieldLabel: "Büdcə", fieldType: "text", adminOnly: true },
        { entityType: "lead", fieldName: "floor", fieldLabel: "Mərtəbə", fieldType: "number" },
        // The deal: «object» without one of the options, «area» the same, «budget» locked, «floor» of another type.
        { entityType: "deal", fieldName: "object", fieldLabel: "Obyekt", fieldType: "select", options: ["Mənzil", "Ofis"] },
        { entityType: "deal", fieldName: "area", fieldLabel: "Sahə", fieldType: "number" },
        { entityType: "deal", fieldName: "budget", fieldLabel: "Büdcə", fieldType: "text", adminOnly: true },
        { entityType: "deal", fieldName: "floor", fieldLabel: "Mərtəbə", fieldType: "text" },
        { entityType: "deal", fieldName: "channel", fieldLabel: "Kanal", fieldType: "text", defaultValue: "lid" },
      ]
      for (const [sortOrder, field] of fields.entries()) await prisma.customField.create({ data: { organizationId: ORG, sortOrder, ...field } })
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
    const migration = readFileSync(path.join(ROOT, "prisma/migrations/20270210090000_lead_own_fields/migration.sql"), "utf8")
    sql(scratch!.adminDb, `ALTER TABLE "leads" DROP COLUMN "customFields";\n${migration}`)
    const [column] = await bypass(() => prisma.$queryRaw`
      SELECT data_type, is_nullable, column_default FROM information_schema.columns WHERE table_name = 'leads' AND column_name = 'customFields'`)
    expect(column).toEqual({ data_type: "jsonb", is_nullable: "NO", column_default: "'{}'::jsonb" })
  })

  it("the form is asked for a required field before anything is created; one made without the form starts with the defaults", async () => {
    as(SALES, "sales")
    expect((await readFields()).body.data).toMatchObject({ editable: true, mayChangeLocked: false, fields: [{ fieldName: "object" }, { fieldName: "area" }, { fieldName: "budget" }, { fieldName: "floor" }] })
    const refused = await create({ contactName: "Boş", customFields: { area: 3 } })
    expect(refused.status).toBe(400)
    expect(refused.body.ownField).toEqual({ code: "REQUIRED_FIELD", field: "object", label: "Obyekt" })
    const locked = await create({ contactName: "Kilid", customFields: { object: "Ofis", budget: "7" } })
    expect([locked.status, locked.body.ownField.code]).toEqual([403, "FIELD_LOCKED"])
    expect(await count()).toBe(0)

    const made = await create({ contactName: "Aygün Əliyeva", customFields: { object: "Ofis", area: "40" } })
    expect(made.status).toBe(201)
    first = made.body.data.id
    expect((await stored(first)).customFields).toEqual({ object: "Ofis", area: 40 })

    const bare = await create({ contactName: "Formasız" })
    expect((await stored(bare.body.data.id)).customFields).toEqual({ area: 1 })
  })

  it("two saves of different fields at once keep both; a refused one writes nothing, the column beside it included", async () => {
    as(ADMIN, "admin")
    const saved = await Promise.all([patch(first, { customFields: { area: 55 } }), patch(first, { customFields: { budget: "90k" } })])
    expect(saved.map((one) => one.status)).toEqual([200, 200])
    const after = await stored(first)
    expect(after.customFields).toEqual({ object: "Ofis", area: 55, budget: "90k" })
    // A save without own fields leaves them alone.
    expect((await patch(first, { phone: "+994501112233" })).status).toBe(200)

    as(SALES, "sales")
    const wrong = await patch(first, { phone: "+994502223344", customFields: { area: "çox" } })
    expect(wrong.status).toBe(400)
    expect(wrong.body.ownField).toMatchObject({ code: "INVALID_VALUE", field: "area" })
    expect((await patch(first, { customFields: { budget: null } })).status).toBe(403)
    expect((await patch(first, { customFields: { object: "" } })).body.ownField.code).toBe("REQUIRED_FIELD")
    expect(await stored(first)).toMatchObject({ phone: "+994501112233", customFields: after.customFields })

    // One save — one line of the journal, from what to what.
    expect((await patch(first, { brand: "Nur", customFields: { area: 60 } })).status).toBe(200)
    await expect.poll(() => bypass(() => prisma.auditLog.findFirst({ where: { organizationId: ORG, entityId: first, action: "update" }, orderBy: { createdAt: "desc" }, select: { oldValue: true, newValue: true } })))
      .toMatchObject({ oldValue: { customFields: { area: 55 } }, newValue: { brand: "Nur", customFields: { area: 60 } } })
  })

  it("the voice neither writes nor is asked for them", async () => {
    const { updateLeadCommand } = await import("@/lib/crm-commands/lead/update-lead")
    const { createRestActorContext } = await import("@/lib/crm-commands/actor-context")
    const voice = { ...createRestActorContext({ organizationId: ORG, userId: ADMIN, role: "admin" }), source: "voice" as const }
    const { updatedAt } = await stored(first)
    await expect(rls.runWithTenant(ORG, () => updateLeadCommand(voice, first, { customFields: { area: 9 }, expectedUpdatedAt: updatedAt.toISOString() }))).rejects.toMatchObject({ code: "FORBIDDEN_FIELD" })
  })

  it("a converted lead hands its deal the fields of the same name and type the deal's field takes", async () => {
    const { POST } = await import("@/app/api/v1/leads/[id]/convert/route")
    const convert = async (customFields: Record<string, string | number>) => {
      const { id } = await bypass(() => prisma.lead.create({ data: { organizationId: ORG, contactName: `Alıcı ${JSON.stringify(customFields)}`, assignedTo: SALES, customFields } }))
      const answer = await call(POST(req(`/api/v1/leads/${id}/convert`, "POST", { dealTitle: "Alış", createCompany: false }), { params: Promise.resolve({ id }) }))
      expect(answer.status).toBeLessThan(300)
      const deal = await bypass(() => prisma.deal.findUniqueOrThrow({ where: { id: answer.body.data.deal.id }, select: { customFields: true } }))
      return deal.customFields
    }
    as(SALES, "sales")
    // The locked one is an administrator's to fill; «floor» is a number there and a text here.
    expect(await convert({ object: "Mənzil", area: 70, budget: "90k", floor: 3 })).toEqual({ object: "Mənzil", area: 70, channel: "lid" })
    as(ADMIN, "admin")
    // An option the deal's list does not have stays on the lead; the conversion goes through.
    expect(await convert({ object: "Anbar", budget: "90k" })).toEqual({ budget: "90k", channel: "lid" })
  })

  describe("the table", () => {
    const day = (n: number) => new Date(Date.UTC(2026, 10, n))
    beforeAll(async () => {
      await bypass(async () => {
        await prisma.lead.deleteMany({ where: { organizationId: ORG } })
        const ai = (conversionProb: number) => ({ aiPowered: true, conversionProb, factors: ["uzun siyahı"] })
        const rows = [
          { contactName: "Aygün", companyName: "Beta", email: "b@x.az", phone: "+994501", source: "referral", status: "new", priority: "high", score: 80, scoreDetails: ai(40), assignedTo: SALES, createdAt: day(1), customFields: { object: "Ofis", area: 10 } },
          { contactName: "Bahar", companyName: "", email: "", phone: "+994702", source: "", status: "converted", priority: "low", score: 20, scoreDetails: ai(70), assignedTo: SALES, createdAt: day(2), customFields: { object: "Mənzil", area: 2 } },
          { contactName: "Cahan", companyName: "Alfa", email: "a@x.az", phone: null, source: null, status: "lost", priority: "medium", score: 50, scoreDetails: { conversionProb: 99 }, assignedTo: null, createdAt: day(3), customFields: {} },
        ]
        for (const row of rows) await prisma.lead.create({ data: { organizationId: ORG, ...row } })
        await prisma.lead.create({ data: { organizationId: OTHER, contactName: "Özgə", customFields: { object: "Ofis" } } })
      })
    })

    it("a row carries what it shows; converted leads are in it, newest first", async () => {
      as(ADMIN, "admin")
      const { leads: rows, total } = (await list()).body.data
      expect(total).toBe(3)
      expect(rows.map((row: { contactName: string }) => row.contactName)).toEqual(["Cahan", "Bahar", "Aygün"])
      expect(rows[2]).toMatchObject({ assignedToName: SALES, scoreDetails: { aiPowered: true, conversionProb: 40 }, customFields: { object: "Ofis", area: 10 } })
      expect(rows[0].scoreDetails).toEqual({})
      for (const field of ["notes", "adAttribution", "interest"]) expect(rows[0]).not.toHaveProperty(field)
      // The board's reading is as it was: whole leads, converted ones only when asked.
      const board = await call(leads.GET(req("/api/v1/leads?limit=500", "GET")))
      expect(board.body.data.leads.map((row: { contactName: string }) => row.contactName)).toEqual(["Cahan", "Aygün"])
      expect(board.body.data.leads[0]).toHaveProperty("notes")
    })

    it("the pills, the filters by column and the search narrow one another", async () => {
      as(ADMIN, "admin")
      expect(await names({ status: "converted" })).toEqual(["Bahar"])
      expect(await names({ source: "__none__" })).toEqual(["Cahan", "Bahar"])
      expect(await names({ source: "__none__", ...cf({ "own:object": { values: ["Mənzil"] } }) })).toEqual(["Bahar"])
      expect(await names(cf({ "own:object": { values: ["Ofis", ""] } }))).toEqual(["Cahan", "Aygün"])
      expect(await names(cf({ company: { contains: "bet" } }))).toEqual(["Aygün"])
      expect(await names(cf({ company: { empty: true } }))).toEqual(["Bahar"])
      expect(await names(cf({ assignee: { empty: true } }))).toEqual(["Cahan"])
      expect(await names({ search: "a", ...cf({ score: { max: "50" } }) })).toEqual(["Cahan", "Bahar"])
      expect(await names({ search: "994702" })).toEqual(["Bahar"])
    })

    it("groups by the person under their name, by status and by an own field", async () => {
      as(ADMIN, "admin")
      const grouped = async (groupBy: string) =>
        (await list({ groupBy })).body.data.groups.map((group: { key: string; label: string | null; count: number }) => [group.label ?? group.key, group.count])
      expect(await grouped("assignee")).toEqual([[SALES, 2], ["", 1]])
      expect(await grouped("status")).toEqual([["converted", 1], ["lost", 1], ["new", 1]])
      expect(await grouped("own:object")).toEqual([["Mənzil", 1], ["Ofis", 1], ["", 1]])
      expect(await names({ inGroup: "assignee", groupKey: SALES })).toEqual(["Bahar", "Aygün"])
      for (const groupBy of ["contacts", "conversion", "company"]) expect((await list({ groupBy })).body.code).toBe("NOT_GROUPABLE")
    })

    it("sorts by an own field, the model's probability, the priority and text — the empty ones last both ways", async () => {
      as(ADMIN, "admin")
      expect(await names({ sort: "own:area:asc" })).toEqual(["Bahar", "Aygün", "Cahan"])
      expect(await names({ sort: "own:area:desc", limit: "1", page: "2" })).toEqual(["Bahar"])
      // «99» of a score that is not the model's is not a probability.
      expect(await names({ sort: "conversion_desc" })).toEqual(["Bahar", "Aygün", "Cahan"])
      expect(await names({ sort: "conversion_asc" })).toEqual(["Aygün", "Bahar", "Cahan"])
      expect(await names({ sort: "priority_desc" })).toEqual(["Aygün", "Cahan", "Bahar"])
      expect(await names({ sort: "company_asc" })).toEqual(["Cahan", "Aygün", "Bahar"])
      expect(await names({ sort: "company_desc" })).toEqual(["Aygün", "Cahan", "Bahar"])
      expect(await names({ sort: "score_desc" })).toEqual(["Aygün", "Cahan", "Bahar"])
      expect(await names({ sort: "oldest" })).toEqual(["Aygün", "Bahar", "Cahan"])
    })

    it("a role the block and the phone are hidden from learns neither from the table", async () => {
      as(MANAGER, "manager")
      expect((await readFields()).body.data).toMatchObject({ fields: [], editable: false })
      for (const row of (await list()).body.data.leads) {
        expect(row).not.toHaveProperty("customFields")
        expect(row).not.toHaveProperty("phone")
      }
      expect(await names(cf({ phone: { contains: "702" }, "own:area": { min: "5" } }))).toHaveLength(3)
      expect(await names({ search: "994702" })).toEqual([])
      expect((await list({ groupBy: "own:object" })).status).toBe(400)
    })

    it("another organisation has none of it", async () => {
      as(OTHER_ADMIN, "admin", OTHER)
      expect((await readFields()).body.data.fields).toEqual([])
      expect(await names()).toEqual(["Özgə"])
      const { id } = await bypass(() => prisma.lead.findFirstOrThrow({ where: { organizationId: ORG, contactName: "Aygün" }, select: { id: true } }))
      expect((await patch(id, { customFields: { area: 1 } })).status).toBe(404)
      expect((await create({ contactName: "Özgə 2", customFields: { object: "Ofis" } })).body.ownField).toEqual({ code: "UNKNOWN_FIELD", field: "object" })
    })
  })
})
