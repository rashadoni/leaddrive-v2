/**
 * «Код и название сделки» on a real Postgres, connected as an application role without BYPASSRLS,
 * the tables under the standard tenant policy — the real routes; only the browser session and the
 * outside world (notifications, webhooks, workflows) are stood in (owner 2026-12-05, after the
 * Dynamics 365 onboarding recording: «там как названия сделок прописывалось… увидел и учёл?»;
 * mock «Код и название сделки» — «Да, делай»).
 *
 *  - Nothing set — deals work as they did: the typed name, no code.
 *  - Only an administrator changes the rule; a part that is not a field of the deal, and a name
 *    assembled from nothing, are refused and nothing is stored.
 *  - Turning codes on gives the deals that have none a code, oldest first; their names stay.
 *  - A new deal gets the next code and the name of its parts, the note last; the typed name is
 *    not what it is called. Ten deals made at once get ten different numbers in a row.
 *  - An edit of the amount leaves an old deal's typed name; an edit of a part or of the note
 *    assembles it again; a typed other name is refused by name and nothing moves.
 *  - A changed prefix changes no code given before; the counter goes on.
 *  - «2291» and «AZE-02291» both find the deal; another organisation finds nothing and its own
 *    deals are not touched by this one's rule.
 *
 * Set DEAL_CODE_NAME_TEST_DATABASE_URL to an admin connection, e.g.
 *   docker run --rm -e POSTGRES_PASSWORD=postgres -p 127.0.0.1:55513:5432 postgres:16
 *   DEAL_CODE_NAME_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:55513/postgres
 * Without it the suite is skipped. CI runs it in `static-checks` and in the deploy («Deal code and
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
  const name = `deal_code_name_${process.pid}_${Date.now()}`
  const role = `${name}_app`
  const db = new URL(admin)
  db.pathname = `/${name}`
  const app = new URL(db)
  app.username = role
  app.password = "deal-code-name-fixture-only"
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
vi.mock("@/lib/api-auth", () => {
  const unauthorized = () => new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401 })
  return {
    getOrgId: vi.fn(async () => browser.current?.orgId ?? null),
    getSession: vi.fn(async () => browser.current),
    requireAuth: vi.fn(async () => browser.current ?? unauthorized()),
    requireSessionAuth: vi.fn(async () => browser.current ?? unauthorized()),
    isAuthError: (value: unknown) => value instanceof Response,
    orgHasModule: vi.fn(async () => true),
    moduleDisabledResponse: vi.fn(() => NextResponse.json({ error: "Forbidden" }, { status: 403 })),
  }
})

const ROOT = process.cwd()
const PRISMA_CLI = createRequire(import.meta.url).resolve("prisma/build/index.js")
const MIGRATION = "20270122090000_deal_code_name"
const RLS_TABLES = ["deals", "companies", "contacts", "custom_fields", "field_permissions", "audit_logs"]

const ORG = "org-code"
const OTHER = "org-code-other"
const ADMIN = "user-code-admin"
const SALES = "user-code-sales"
const OTHER_ADMIN = "user-code-other-admin"

function cli(args: string[], env: NodeJS.ProcessEnv, input?: string) {
  const result = spawnSync(process.execPath, [PRISMA_CLI, ...args], { input, encoding: "utf8", env, timeout: 240_000, maxBuffer: 16 * 1024 * 1024 })
  if (result.status !== 0) {
    throw new Error(`prisma ${args[0]} failed: ${String(result.stderr || result.stdout || result.error).replace(/postgres(?:ql)?:\/\/[^\s]+/g, "[test database]")}`)
  }
}
const sql = (url: string, statement: string) => cli(["db", "execute", "--url", url, "--stdin"], process.env, statement)
function schemaWithoutEmbeddings(): string {
  const schema = readFileSync(path.join(ROOT, "prisma/schema.prisma"), "utf8")
  const file = path.join(mkdtempSync(path.join(tmpdir(), "deal-code-name-schema-")), "schema.prisma")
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

;(scratch ? describe : describe.skip)("a deal's code and name on a real Postgres", () => {
  type Prisma = typeof import("@/lib/prisma").prisma
  let prisma!: Prisma
  let rls!: typeof import("@/lib/rls-context")
  let naming!: typeof import("@/app/api/v1/deals/naming/route")
  let deals!: typeof import("@/app/api/v1/deals/route")
  let deal!: typeof import("@/app/api/v1/deals/[id]/route")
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
  const readRule = () => call(naming.GET(req("/api/v1/deals/naming", "GET")))
  const setRule = (payload: unknown) => call(naming.PUT(req("/api/v1/deals/naming", "PUT", payload)))
  const createDeal = (payload: Record<string, unknown>) => call(deals.POST(req("/api/v1/deals", "POST", payload)))
  const patchDeal = (id: string, payload: Record<string, unknown>) =>
    call(deal.PATCH(req(`/api/v1/deals/${id}`, "PATCH", payload), { params: Promise.resolve({ id }) }))
  const search = (query: string, view = true) =>
    call(deals.GET(req(`/api/v1/deals?search=${encodeURIComponent(query)}${view ? "&view=list" : ""}`, "GET")))
  const row = async (id: string): Promise<{ name: string; code: string | null; nameNote: string | null; updatedAt: Date }> =>
    bypass(() => prisma.deal.findUniqueOrThrow({ where: { id }, select: { name: true, code: true, nameNote: true, updatedAt: true } }))
  const counter = async (orgId = ORG): Promise<number> =>
    (await bypass(() => prisma.organization.findUniqueOrThrow({ where: { id: orgId }, select: { dealCodeLast: true } }))).dealCodeLast

  const RULE = {
    code: { enabled: true, prefix: "aze-", digits: 5 },
    name: { enabled: true, parts: ["company", "own:partner", "contact"], separator: " — " },
  }

  beforeAll(async () => {
    sql(adminUrl!, `CREATE ROLE "${scratch!.role}" LOGIN PASSWORD 'deal-code-name-fixture-only' NOSUPERUSER NOBYPASSRLS`)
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
    naming = await import("@/app/api/v1/deals/naming/route")
    deals = await import("@/app/api/v1/deals/route")
    deal = await import("@/app/api/v1/deals/[id]/route")

    await bypass(async () => {
      for (const id of [ORG, OTHER]) {
        await prisma.organization.create({ data: { id, name: `Tenant ${id}`, slug: id, modules: { crm: true } } })
      }
      await prisma.user.create({ data: { id: ADMIN, organizationId: ORG, email: "admin@code.test", name: "Rəşad", passwordHash: "x", role: "admin" } })
      await prisma.user.create({ data: { id: SALES, organizationId: ORG, email: "sales@code.test", name: "Leyla", passwordHash: "x", role: "sales" } })
      await prisma.user.create({ data: { id: OTHER_ADMIN, organizationId: OTHER, email: "admin@other.test", name: "Özgə", passwordHash: "x", role: "admin" } })
      await prisma.company.create({ data: { id: "co-azersun", organizationId: ORG, name: "Azersun Holding" } })
      await prisma.company.create({ data: { id: "co-numune", organizationId: ORG, name: "Nümunə MMC" } })
      await prisma.company.create({ data: { id: "co-foreign", organizationId: OTHER, name: "Foreign LLC" } })
      await prisma.contact.create({ data: { id: "ct-rauf", organizationId: ORG, fullName: "Rauf Əliyev", companyId: "co-azersun" } })
      await prisma.customField.create({
        data: { organizationId: ORG, entityType: "deal", fieldName: "partner", fieldLabel: "Партнёр", fieldType: "select", options: ["Smart Solutions", "Customer Ltd"] },
      })
    })
  }, 300_000)

  afterAll(async () => {
    browser.current = null
    vi.unstubAllGlobals()
    await prisma?.$disconnect()
    if (createdDb) sql(adminUrl!, `DROP DATABASE IF EXISTS "${scratch!.name}" WITH (FORCE)`)
    if (createdRole) sql(adminUrl!, `DROP ROLE IF EXISTS "${scratch!.role}"`)
  }, 120_000)

  it("the migration is what the schema says", () => {
    const text = readFileSync(path.join(ROOT, "prisma/migrations", MIGRATION, "migration.sql"), "utf8")
    expect(text).toMatch(/ALTER TABLE "deals" ADD COLUMN "code" TEXT;/)
    expect(text).toMatch(/ALTER TABLE "deals" ADD COLUMN "nameNote" TEXT;/)
    // The name Prisma gives @@unique([organizationId, code]): a differently named index is drift.
    expect(text).toMatch(/CREATE UNIQUE INDEX "deals_organizationId_code_key" ON "deals"\("organizationId", "code"\);/)
    expect(text).toMatch(/ALTER TABLE "organizations" ADD COLUMN "dealCodeLast" INTEGER NOT NULL DEFAULT 0;/)
  })

  const ids: Record<string, string> = {}

  it("nothing set — a deal is named as typed and has no code", async () => {
    as(SALES, "sales")
    const rule = await readRule()
    expect(rule.status).toBe(200)
    expect(rule.body.data).toMatchObject({ code: { enabled: false }, name: { enabled: false }, canEdit: false, actorName: "Leyla" })

    const oldest = await createDeal({ name: "Старая сделка", companyId: "co-azersun" })
    expect(oldest.status).toBe(201)
    ids.oldest = oldest.body.data.id
    // Created a moment later, so «oldest first» is a real order and not a tie.
    await new Promise((resolve) => setTimeout(resolve, 15))
    const second = await createDeal({ name: "Вторая сделка" })
    ids.second = second.body.data.id
    expect(await row(ids.oldest)).toMatchObject({ name: "Старая сделка", code: null, nameNote: null })
    expect(await counter()).toBe(0)
  })

  it("only an administrator changes the rule, and only to one that names real parts", async () => {
    as(SALES, "sales")
    const refused = await setRule(RULE)
    expect(refused.status).toBe(403)
    expect(refused.body.code).toBe("ADMIN_ONLY")

    as(ADMIN, "admin")
    const unknown = await setRule({ ...RULE, name: { ...RULE.name, parts: ["company", "own:margin"] } })
    expect(unknown.status).toBe(422)
    expect(unknown.body.code).toBe("UNKNOWN_PART")
    const empty = await setRule({ ...RULE, name: { ...RULE.name, parts: [] } })
    expect(empty.status).toBe(422)
    expect(empty.body.code).toBe("NO_PARTS")
    const badSeparator = await setRule({ ...RULE, name: { ...RULE.name, separator: " | " } })
    expect(badSeparator.status).toBe(400)

    // Nothing was stored by any of them.
    expect((await readRule()).body.data).toMatchObject({ code: { enabled: false }, name: { enabled: false } })
    expect(await row(ids.oldest)).toMatchObject({ code: null })
  })

  it("turning codes on gives the deals without one a code, oldest first, and keeps their names", async () => {
    as(ADMIN, "admin")
    const saved = await setRule(RULE)
    expect(saved.status).toBe(200)
    expect(saved.body.data).toMatchObject({ code: { enabled: true, prefix: "AZE", digits: 5 }, coded: 2, nextCode: "AZE-00003" })
    expect(await row(ids.oldest)).toMatchObject({ name: "Старая сделка", code: "AZE-00001" })
    expect(await row(ids.second)).toMatchObject({ name: "Вторая сделка", code: "AZE-00002" })
    expect(await counter()).toBe(2)

    // A second save gives nobody a second code.
    expect((await setRule(RULE)).body.data).toMatchObject({ coded: 0, nextCode: "AZE-00003" })
    expect(await row(ids.oldest)).toMatchObject({ code: "AZE-00001" })
    // The rule is in the organisation's settings beside what was there.
    const settings = (await bypass(() => prisma.organization.findUniqueOrThrow({ where: { id: ORG }, select: { settings: true } }))).settings
    expect(settings).toMatchObject({ dealNaming: { name: { parts: ["company", "own:partner", "contact"] } } })
  })

  it("a new deal gets the next code and the name of its parts, the note last", async () => {
    as(SALES, "sales")
    const made = await createDeal({
      name: "что набрал человек",
      companyId: "co-azersun",
      contactId: "ct-rauf",
      customFields: { partner: "Smart Solutions" },
      nameNote: "  продление   2027 ",
    })
    expect(made.status).toBe(201)
    ids.full = made.body.data.id
    expect(made.body.data).toMatchObject({
      name: "Azersun Holding — Smart Solutions — Rauf Əliyev — продление 2027",
      code: "AZE-00003",
      nameNote: "продление 2027",
    })

    // An empty part goes with its separator; nothing at all — the code is the name.
    const noPartner = await createDeal({ name: "x", companyId: "co-numune" })
    expect(noPartner.body.data).toMatchObject({ name: "Nümunə MMC", code: "AZE-00004" })
    const bare = await createDeal({ name: "x" })
    ids.bare = bare.body.data.id
    expect(bare.body.data).toMatchObject({ name: "AZE-00005", code: "AZE-00005" })
  })

  it("ten deals made at once get ten numbers in a row, none twice", async () => {
    as(SALES, "sales")
    const made = await Promise.all(Array.from({ length: 10 }, (_, n) => createDeal({ name: `Пачка ${n}` })))
    expect(made.map((m) => m.status)).toEqual(Array(10).fill(201))
    const codes = made.map((m) => m.body.data.code as string).sort()
    expect(codes).toEqual(Array.from({ length: 10 }, (_, n) => `AZE-${String(6 + n).padStart(5, "0")}`))
    expect(await counter()).toBe(15)
    // The database itself refuses a second deal with a code already given.
    expect(() => sql(scratch!.adminDb, `UPDATE "deals" SET "code" = 'AZE-00001' WHERE "id" = '${ids.bare}'`)).toThrow()
  })

  it("an edit of the amount keeps an old typed name; a part or the note assembles it again", async () => {
    as(SALES, "sales")
    expect((await patchDeal(ids.oldest, { valueAmount: 5000 })).status).toBe(200)
    expect(await row(ids.oldest)).toMatchObject({ name: "Старая сделка", code: "AZE-00001" })

    // The same company sent back by a form that saves every field is not a change.
    expect((await patchDeal(ids.oldest, { companyId: "co-azersun", valueAmount: 6000 })).status).toBe(200)
    expect((await row(ids.oldest)).name).toBe("Старая сделка")

    // Another company — the name follows the rule now.
    expect((await patchDeal(ids.oldest, { companyId: "co-numune" })).status).toBe(200)
    expect((await row(ids.oldest)).name).toBe("Nümunə MMC")

    // An own field in the rule, then the note.
    expect((await patchDeal(ids.oldest, { customFields: { partner: "Customer Ltd" } })).status).toBe(200)
    expect((await row(ids.oldest)).name).toBe("Nümunə MMC — Customer Ltd")
    expect((await patchDeal(ids.oldest, { nameNote: "пилот" })).status).toBe(200)
    expect(await row(ids.oldest)).toMatchObject({ name: "Nümunə MMC — Customer Ltd — пилот", nameNote: "пилот", code: "AZE-00001" })
    expect((await patchDeal(ids.oldest, { nameNote: null })).status).toBe(200)
    expect(await row(ids.oldest)).toMatchObject({ name: "Nümunə MMC — Customer Ltd", nameNote: null })
  })

  it("a typed other name is refused by name while the rule assembles names; the same name is not a change", async () => {
    as(SALES, "sales")
    const before = await row(ids.full)
    const refused = await patchDeal(ids.full, { name: "Моё название", valueAmount: 999 })
    expect(refused.status).toBe(409)
    expect(refused.body.code).toBe("NAME_BY_RULE")
    expect(await row(ids.full)).toMatchObject({ name: before.name, updatedAt: before.updatedAt })

    const same = await patchDeal(ids.full, { name: before.name, valueAmount: 999 })
    expect(same.status).toBe(200)
    expect((await row(ids.full)).name).toBe(before.name)
  })

  it("a new prefix changes no code given before; the counter goes on", async () => {
    as(ADMIN, "admin")
    const saved = await setRule({ ...RULE, code: { enabled: true, prefix: "GBR", digits: 4 } })
    expect(saved.body.data).toMatchObject({ coded: 0, nextCode: "GBR-0016" })
    expect(await row(ids.oldest)).toMatchObject({ code: "AZE-00001" })
    as(SALES, "sales")
    expect((await createDeal({ name: "x", companyId: "co-azersun" })).body.data).toMatchObject({ code: "GBR-0016", name: "Azersun Holding" })
  })

  it("codes off — a new deal has none; on again — it gets the next number", async () => {
    as(ADMIN, "admin")
    await setRule({ code: { enabled: false, prefix: "GBR", digits: 4 }, name: { enabled: false, parts: ["company"], separator: " — " } })
    as(SALES, "sales")
    const typed = await createDeal({ name: "Руками", companyId: "co-azersun", nameNote: "не по правилу" })
    ids.typed = typed.body.data.id
    expect(typed.body.data).toMatchObject({ name: "Руками", code: null })
    // A typed name is a name again while the rule is off.
    expect((await patchDeal(ids.typed, { name: "Руками 2" })).status).toBe(200)
    expect((await row(ids.typed)).name).toBe("Руками 2")

    as(ADMIN, "admin")
    expect((await setRule({ ...RULE, code: { enabled: true, prefix: "GBR", digits: 4 } })).body.data).toMatchObject({ coded: 1, nextCode: "GBR-0018" })
    expect(await row(ids.typed)).toMatchObject({ code: "GBR-0017", name: "Руками 2" })
  })

  it("«3» and «AZE-00003» find the deal, in the list and in a picker; another organisation finds nothing", async () => {
    as(SALES, "sales")
    const byDigits = await search("00003")
    expect(byDigits.status).toBe(200)
    expect(byDigits.body.data.deals.map((d: { code: string }) => d.code)).toEqual(["AZE-00003"])
    const byCode = await search("aze-00003", false)
    expect(byCode.body.data.deals.map((d: { id: string }) => d.id)).toEqual([ids.full])
    // The list hands the code to the screen.
    expect(byDigits.body.data.deals[0]).toMatchObject({ code: "AZE-00003", nameNote: "продление 2027" })

    as(OTHER_ADMIN, "admin", OTHER)
    expect((await search("AZE")).body.data.deals).toEqual([])
    expect((await readRule()).body.data).toMatchObject({ code: { enabled: false }, name: { enabled: false } })
    // Its own deals follow its own (empty) rule, and its counter is its own.
    const foreign = await createDeal({ name: "Чужая", companyId: "co-foreign" })
    expect(foreign.body.data).toMatchObject({ name: "Чужая", code: null })
    expect(await counter(OTHER)).toBe(0)
    // A part read for a deal is read inside its organisation: another's company is not a part.
    await bypass(() => prisma.organization.update({ where: { id: OTHER }, data: { settings: { dealNaming: RULE } } }))
    const misfiled = await createDeal({ name: "x", companyId: "co-azersun" })
    expect(misfiled.status).toBe(400)
    expect(await counter(OTHER)).toBe(0)
  })
})
