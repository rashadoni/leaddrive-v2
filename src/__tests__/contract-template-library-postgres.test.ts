/**
 * The contract template library on a real Postgres, connected as an application role without BYPASSRLS, the
 * tables under the standard tenant policy — the real routes of the library and of «Новый договор»; only the
 * browser session is stood in (owner 2026-12-05, mock «Договоры: четыре экрана», «Давай»).
 *
 *  - «Скрыть из списка»: a hidden ready-made template is not offered in «Новый договор»; «Вернуть в список»
 *    brings it back. The other organization still has it, and every other setting of the organization stays.
 *  - «Изменить» on a ready-made template: its text opens without anything written; saving makes the
 *    organization's own wording, which the wizard offers instead of the ready-made template. A second wording of
 *    the same template is refused and names the first; the database refuses it too.
 *  - Another organization neither sees nor opens that wording, and its own «Новый договор» still offers the
 *    ready-made template.
 *  - Hiding the wording takes both it and the ready-made template out of «Новый договор», and does not count as
 *    an edit of the template.
 *  - «Вернуть готовый текст» deletes the wording: the ready-made template is offered again, and a contract made
 *    from the wording keeps its text and its version number. Deleting is the administrator's, as everywhere in
 *    the module: a manager hides and edits, and is refused.
 *  - Someone who only reads contracts changes none of it.
 *  - A template of the organization's own may share its name with another — the same Word contract loaded twice,
 *    even by two people in the same second (until 2026-12-07 the second was refused in English).
 *
 * Set CONTRACT_TEMPLATE_LIBRARY_TEST_DATABASE_URL to an admin connection, e.g.
 *   docker run --rm -e POSTGRES_PASSWORD=postgres -p 127.0.0.1:55499:5432 postgres:16
 *   CONTRACT_TEMPLATE_LIBRARY_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:55499/postgres
 * Without it the suite is skipped. CI runs it in `static-checks` and in the deploy («Contract template library
 * database gate»), where `CONTRACT_TEMPLATE_LIBRARY_DB_GATE=required` turns a missing URL into a failure.
 */
import { spawnSync } from "node:child_process"
import { createRequire } from "node:module"
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { NextRequest, NextResponse } from "next/server"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"

const adminUrl = process.env.CONTRACT_TEMPLATE_LIBRARY_TEST_DATABASE_URL
if (!adminUrl && process.env.CONTRACT_TEMPLATE_LIBRARY_DB_GATE === "required") {
  throw new Error("CONTRACT_TEMPLATE_LIBRARY_TEST_DATABASE_URL is required by the contract template library database gate")
}

const scratch = vi.hoisted(() => {
  const admin = process.env.CONTRACT_TEMPLATE_LIBRARY_TEST_DATABASE_URL
  if (!admin) return null
  const name = `contract_library_${process.pid}_${Date.now()}`
  const role = `${name}_app`
  const db = new URL(admin)
  db.pathname = `/${name}`
  const app = new URL(db)
  app.username = role
  app.password = "contract-library-fixture-only"
  process.env.DATABASE_URL = app.toString()
  process.env.TENANT_PII_MASTER_KEY = "0123456789abcdef".repeat(4) // gitleaks:allow — synthetic test key
  return { name, role, adminDb: db.toString() }
})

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
const MIGRATION = "20270120090000_contract_template_starter_key"
const PREVIOUS_MIGRATION = "20270201090000_contract_template_previous_text"
const RLS_TABLES = ["contract_templates", "contracts", "audit_logs"]

const ORG = "org-lib"
const OTHER = "org-lib-other"
const ADMIN = "user-lib-admin"
const MANAGER = "user-lib-manager"
const READER = "user-lib-reader"
const STARTER = "lease"

function cli(args: string[], env: NodeJS.ProcessEnv, input?: string) {
  const result = spawnSync(process.execPath, [PRISMA_CLI, ...args], { input, encoding: "utf8", env, timeout: 240_000, maxBuffer: 16 * 1024 * 1024 })
  if (result.status !== 0) {
    throw new Error(`prisma ${args[0]} failed: ${String(result.stderr || result.stdout || result.error).replace(/postgres(?:ql)?:\/\/[^\s]+/g, "[test database]")}`)
  }
}
const sql = (url: string, statement: string) => cli(["db", "execute", "--url", url, "--stdin"], process.env, statement)
function schemaWithoutEmbeddings(): string {
  const schema = readFileSync(path.join(ROOT, "prisma/schema.prisma"), "utf8")
  const file = path.join(mkdtempSync(path.join(tmpdir(), "contract-library-schema-")), "schema.prisma")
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

;(scratch ? describe : describe.skip)("the contract template library on a real Postgres", () => {
  type Prisma = typeof import("@/lib/prisma").prisma
  let prisma!: Prisma
  let rls!: typeof import("@/lib/rls-context")
  let starters!: typeof import("@/app/api/v1/contract-templates/starters/route")
  let starter!: typeof import("@/app/api/v1/contract-templates/starters/[key]/route")
  let templates!: typeof import("@/app/api/v1/contract-templates/route")
  let template!: typeof import("@/app/api/v1/contract-templates/[id]/route")
  let previous!: typeof import("@/app/api/v1/contract-templates/[id]/restore-previous/route")
  let wizard!: typeof import("@/app/api/v1/contracts/wizard/route")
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
  const call = async (res: Promise<Response> | Response) => { const r = await res; return { status: r.status, body: await r.json() } }
  const none = { params: Promise.resolve({}) } as never

  type Card = { key: string; hidden: boolean; variantId: string | null }
  const cards = async () => (await call(starters.GET(req("/api/v1/contract-templates/starters?lang=ru", "GET"), none))).body.data.starters as Card[]
  const card = async (key = STARTER) => (await cards()).find((c) => c.key === key)!
  const open = (key = STARTER) => call(starter.GET(req(`/api/v1/contract-templates/starters/${key}`, "GET"), { params: Promise.resolve({ key }) }))
  const hide = (hidden: boolean, key = STARTER) => call(starter.PUT(req(`/api/v1/contract-templates/starters/${key}`, "PUT", { hidden }), { params: Promise.resolve({ key }) }))
  const save = (payload: Record<string, unknown>) => call(templates.POST(req("/api/v1/contract-templates", "POST", payload), none))
  const change = (id: string, payload: Record<string, unknown>) => call(template.PUT(req(`/api/v1/contract-templates/${id}`, "PUT", payload), { params: Promise.resolve({ id }) }))
  const read = (id: string) => call(template.GET(req(`/api/v1/contract-templates/${id}`, "GET"), { params: Promise.resolve({ id }) }))
  /** «Əvvəlki mətni qaytar». */
  const restore = (id: string) => call(previous.POST(req(`/api/v1/contract-templates/${id}/restore-previous`, "POST"), { params: Promise.resolve({ id }) }))
  const remove = (id: string) => call(template.DELETE(req(`/api/v1/contract-templates/${id}`, "DELETE"), { params: Promise.resolve({ id }) }))
  /** What «Новый договор» offers: the ready-made templates' keys and the organization's own templates' ids. */
  const offered = async () => {
    const res = await call(wizard.GET(req("/api/v1/contracts/wizard?lang=ru", "GET"), none))
    expect(res.status).toBe(200)
    return {
      ready: (res.body.data.starters as Array<{ key: string }>).map((s) => s.key),
      own: (res.body.data.templates as Array<{ id: string }>).map((t) => t.id),
    }
  }

  beforeAll(async () => {
    sql(adminUrl!, `CREATE ROLE "${scratch!.role}" LOGIN PASSWORD 'contract-library-fixture-only' NOSUPERUSER NOBYPASSRLS`)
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
    starters = await import("@/app/api/v1/contract-templates/starters/route")
    starter = await import("@/app/api/v1/contract-templates/starters/[key]/route")
    templates = await import("@/app/api/v1/contract-templates/route")
    template = await import("@/app/api/v1/contract-templates/[id]/route")
    previous = await import("@/app/api/v1/contract-templates/[id]/restore-previous/route")
    wizard = await import("@/app/api/v1/contracts/wizard/route")

    await bypass(async () => {
      await prisma.organization.create({
        data: { id: ORG, name: "Nümunə Texnologiya MMC", slug: ORG, modules: { crm: true, contracts: true }, settings: { invoice: { companyVoen: "1400000123" }, contracts: { simpleView: false } } },
      })
      await prisma.organization.create({ data: { id: OTHER, name: "Özgə MMC", slug: OTHER, modules: { crm: true, contracts: true } } })
      await prisma.user.create({ data: { id: ADMIN, organizationId: ORG, email: "admin@lib.test", name: "Rəna Məmmədova", passwordHash: "x", role: "admin" } })
      await prisma.user.create({ data: { id: MANAGER, organizationId: ORG, email: "manager@lib.test", name: "Aytən Quliyeva", passwordHash: "x", role: "manager" } })
      await prisma.user.create({ data: { id: READER, organizationId: ORG, email: "reader@lib.test", name: "Elvin Qasımov", passwordHash: "x", role: "sales" } })
    })
  }, 300_000)

  afterAll(async () => {
    browser.current = null
    vi.unstubAllGlobals()
    await prisma?.$disconnect()
    if (createdDb) sql(adminUrl!, `DROP DATABASE IF EXISTS "${scratch!.name}" WITH (FORCE)`)
    if (createdRole) sql(adminUrl!, `DROP ROLE IF EXISTS "${scratch!.role}"`)
  }, 120_000)

  it("the migration adds what the schema describes: the column and the index that allows one wording per template", async () => {
    const text = readFileSync(path.join(ROOT, "prisma/migrations", MIGRATION, "migration.sql"), "utf8")
    const index: Array<{ indexdef: string }> = await bypass(() => prisma.$queryRawUnsafe(`SELECT indexdef FROM pg_indexes WHERE tablename = 'contract_templates' AND indexname = 'contract_templates_organizationId_starterKey_key'`))
    // the scratch database is built from schema.prisma: the migration must make the same index, by the same name
    expect(index).toHaveLength(1)
    expect(index[0].indexdef).toMatch(/UNIQUE INDEX .*\("organizationId", "starterKey"\)/)
    expect(text).toContain(`ADD COLUMN "starterKey" TEXT`)
    expect(text).toContain(`CREATE UNIQUE INDEX "contract_templates_organizationId_starterKey_key" ON "contract_templates"("organizationId", "starterKey")`)
  })

  it("«Скрыть из списка»: a hidden ready-made template is not offered in «Новый договор», and comes back with «Вернуть в список»", async () => {
    as(MANAGER, "manager")
    expect((await offered()).ready).toContain(STARTER)
    expect(await card()).toMatchObject({ hidden: false, variantId: null })

    expect(await hide(true)).toMatchObject({ status: 200, body: { data: { key: STARTER, hidden: true } } })
    expect(await card()).toMatchObject({ hidden: true })
    const after = await offered()
    expect(after.ready).not.toContain(STARTER)
    expect(after.ready.length).toBeGreaterThan(3)
    // every other setting of the organization is as it was
    const org = await bypass(() => prisma.organization.findUniqueOrThrow({ where: { id: ORG }, select: { settings: true } }))
    expect(org.settings).toEqual({ invoice: { companyVoen: "1400000123" }, contracts: { simpleView: false, hiddenStarters: [STARTER] } })

    // the other organization hid nothing
    as("user-lib-foreign", "admin", OTHER)
    expect((await offered()).ready).toContain(STARTER)
    expect(await card()).toMatchObject({ hidden: false })

    as(MANAGER, "manager")
    expect((await hide(false)).status).toBe(200)
    expect((await offered()).ready).toContain(STARTER)
    expect((await hide(true, "no-such-template")).status).toBe(404)
  })

  let wording = ""

  it("«Изменить» on a ready-made template: the text opens with nothing written, and saving makes the organization's own wording", async () => {
    as(MANAGER, "manager")
    const draft = await open()
    expect(draft.status).toBe(200)
    expect(draft.body.data.variantId).toBeNull()
    expect(draft.body.data.starter.clauses.length).toBeGreaterThan(3)
    expect(await bypass(() => prisma.contractTemplate.count())).toBe(0)

    // hidden first, to see that a wording answers for itself from the day it is saved
    await hide(true)
    // what the page sends: the ready-made text without the two fields that only describe it
    const body = Object.fromEntries(Object.entries(draft.body.data.starter as Record<string, unknown>).filter(([field]) => field !== "key" && field !== "textLang"))
    const clauses = (body.clauses as Array<{ id: string; title: string; body: string }>).map((clause, index) => (index === 1 ? { ...clause, body: `${clause.body}\nBizim əlavə şərt.` } : clause))
    const saved = await save({ ...body, clauses, starterKey: STARTER })
    expect(saved.status).toBe(201)
    wording = saved.body.data.id
    expect(saved.body.data).toMatchObject({ starterKey: STARTER, slug: STARTER, version: 1, isActive: true })

    // the library names the wording in the ready-made template's place; the page of the ready-made text sends there
    expect(await card()).toMatchObject({ hidden: false, variantId: wording })
    expect((await open()).body.data.variantId).toBe(wording)
    // «Новый договор» offers the wording, not the ready-made template
    const now = await offered()
    expect(now.ready).not.toContain(STARTER)
    expect(now.own).toEqual([wording])
  })

  it("a second wording of the same ready-made template is refused and names the first; so does the database", async () => {
    as(MANAGER, "manager")
    const again = await save({ name: "İkinci", clauses: [{ id: "c1", title: "1", body: "Mətn" }], variables: [], starterKey: STARTER })
    expect(again).toMatchObject({ status: 409, body: { code: "STARTER_VARIANT_EXISTS", variantId: wording } })
    expect((await save({ name: "x", clauses: [], variables: [], starterKey: "no-such-template" })).status).toBe(404)
    await expect(
      bypass(() => prisma.contractTemplate.create({ data: { organizationId: ORG, slug: "second-wording", name: "İkinci", clauses: [], starterKey: STARTER } })),
    ).rejects.toThrow(/Unique constraint/)
    // templates of the organization's own carry no ready-made template and are as many as it likes
    const own = await save({ name: "Sayt müşayiəti", clauses: [{ id: "c1", title: "1", body: "Mətn" }], variables: [] })
    const own2 = await save({ name: "Sayt müşayiəti 2", clauses: [{ id: "c1", title: "1", body: "Mətn" }], variables: [] })
    expect([own.status, own2.status]).toEqual([201, 201])
    expect(own.body.data.starterKey).toBeNull()
    // hiding the ready-made template is no longer the way: the wording is hidden as a template of the organization's own
    expect(await hide(true)).toMatchObject({ status: 409, body: { code: "HAS_OWN_WORDING", variantId: wording } })
  })

  // Owner 2026-12-08, on three «Xidmət müqaviləsi» in «Yeni müqavilə»: «завтра представь 50 дублей». Until then (since
  // 2026-12-07) the same Word contract loaded twice was saved twice.
  it("one name, one template: the same Word contract saved twice — at once too — is one template and one refusal naming it", async () => {
    as(MANAGER, "manager")
    const name = "Mebel Hazırlanması və Quraşdırılması Müqaviləsi"
    const body = { name, clauses: [{ id: "c1", title: "1", body: "Mətn" }], variables: [] }
    const first = await save(body)
    expect(first.status).toBe(201)
    for (const again of [name, name.toUpperCase(), `«${name}»`, `${name} (2)`]) {
      expect(await save({ ...body, name: again })).toMatchObject({ status: 409, body: { code: "TEMPLATE_NAME_TAKEN", clash: { kind: "own", id: first.body.data.id, name } } })
    }
    // two people saving one new name in the same second: the organization's row makes them wait for each other
    const pair = { ...body, name: "Anbar icarəsi — Sumqayıt" }
    const both = await Promise.all([save(pair), save(pair)])
    expect(both.map((r) => r.status).sort()).toEqual([201, 409])
    const rows: Array<{ name: string }> = await bypass(() => prisma.contractTemplate.findMany({ where: { organizationId: ORG }, select: { name: true } }))
    expect(rows.filter((row) => row.name === name || row.name === pair.name)).toHaveLength(2)
    // a ready-made template's name is its own: a copy beside it is refused, as is renaming another template to it
    expect(await save({ ...body, name: "Alğı-satqı müqaviləsi" })).toMatchObject({ status: 409, body: { code: "TEMPLATE_NAME_TAKEN", clash: { kind: "ready", key: "sale" } } })
    expect(await change(first.body.data.id, { name: "Договор купли-продажи" })).toMatchObject({ status: 409, body: { code: "TEMPLATE_NAME_TAKEN", clash: { kind: "ready", key: "sale" } } })
    // and the wording of the lease is that template now: its name too
    expect(await save({ ...body, name: "İcarə müqaviləsi" })).toMatchObject({ status: 409, body: { code: "TEMPLATE_NAME_TAKEN", clash: { kind: "own", id: wording, starterKey: STARTER } } })
  })

  it("another organization neither sees nor opens the wording, and may have a wording of its own", async () => {
    as("user-lib-foreign", "admin", OTHER)
    expect(await card()).toMatchObject({ variantId: null })
    expect((await offered())).toMatchObject({ own: [] })
    expect((await offered()).ready).toContain(STARTER)
    expect((await call(template.GET(req(`/api/v1/contract-templates/${wording}`, "GET"), { params: Promise.resolve({ id: wording }) }))).status).toBe(404)
    expect((await change(wording, { isActive: false })).status).toBe(404)
    expect((await remove(wording)).status).toBe(404)
    const theirs = await save({ name: "Özgə icarə", clauses: [{ id: "c1", title: "1", body: "Mətn" }], variables: [], starterKey: STARTER })
    expect(theirs.status).toBe(201)
    expect(theirs.body.data.id).not.toBe(wording)
    as(MANAGER, "manager")
    expect(await card()).toMatchObject({ variantId: wording })
  })

  it("hiding the wording takes it and the ready-made template out of «Новый договор», and is not an edit of the template", async () => {
    as(MANAGER, "manager")
    expect((await change(wording, { isActive: false })).status).toBe(200)
    const hiddenNow = await offered()
    expect(hiddenNow.own).not.toContain(wording)
    expect(hiddenNow.ready).not.toContain(STARTER)
    expect((await bypass(() => prisma.contractTemplate.findUniqueOrThrow({ where: { id: wording } }))).version).toBe(1)
    expect((await change(wording, { isActive: true })).status).toBe(200)
    expect((await offered()).own).toContain(wording)
    // a change of the text is an edit, as before
    expect((await change(wording, { name: "İcarə — bizim mətn" })).body.data.version).toBe(2)
  })

  it("someone who only reads contracts hides nothing and saves no wording", async () => {
    as(READER, "sales")
    expect((await cards()).length).toBeGreaterThan(3)
    expect((await open("nda")).status).toBe(200)
    expect((await hide(true, "nda")).status).toBe(403)
    expect(await card("nda")).toMatchObject({ hidden: false })
  })

  it("«Вернуть готовый текст» deletes the wording: the ready-made template is offered again, and a contract made from it keeps its text", async () => {
    as(MANAGER, "manager")
    await bypass(() =>
      prisma.contract.create({
        data: { id: "ctr-lib", organizationId: ORG, contractNumber: "2026-14", title: "İcarə müqaviləsi", status: "active", currency: "AZN", templateId: wording, templateVersion: 2, renderedBody: "Bizim əlavə şərt. — imzalanmış mətn" },
      }),
    )
    // a manager edits and hides; deleting — and so bringing the ready-made text back — is the administrator's
    expect((await remove(wording)).status).toBe(403)
    expect((await card()).variantId).toBe(wording)
    as(ADMIN, "admin")
    expect((await remove(wording)).status).toBe(200)

    expect(await card()).toMatchObject({ hidden: false, variantId: null })
    const back = await offered()
    expect(back.ready).toContain(STARTER)
    expect(back.own).not.toContain(wording)
    // the ready-made text itself is as the code has it
    expect((await open()).body.data.starter.clauses.map((c: { body: string }) => c.body).join("\n")).not.toContain("Bizim əlavə şərt")
    const contract = await bypass(() => prisma.contract.findUniqueOrThrow({ where: { id: "ctr-lib" } }))
    expect(contract).toMatchObject({ status: "active", templateId: null, templateVersion: 2, renderedBody: "Bizim əlavə şərt. — imzalanmış mətn" })
    // and a new wording can be saved again
    const next = await save({ name: "İcarə 2", clauses: [{ id: "c1", title: "1", body: "Mətn" }], variables: [], starterKey: STARTER })
    expect(next.status).toBe(201)
    expect(next.body.data.slug).toBe(STARTER)
  })

  // ─── The text kept from before a Word file replaced it (owner 2026-12-08: «видишь риски?» → «Да, делай») ───

  const OLD_TEXT = [
    { id: "a1", title: "1. Predmet", body: "İcraçı texniki xidmət göstərir." },
    { id: "a2", title: "2. Qiymət", body: "Qiymət {{contract_amount}} manatdır." },
  ]
  const WORD_TEXT = [
    { id: "w1", title: "XİDMƏT MÜQAVİLƏSİ", body: "№ {{contract_number}}" },
    { id: "w2", title: "1. Müqavilənin predmeti", body: "Fayldan gələn mətn." },
    { id: "w3", title: "2. Ödəniş", body: "Ödəniş {{payment_days}} gün ərzində." },
  ]
  let own = ""

  it("the migration adds the column the schema describes, and nothing else: additive, empty for every template there is", async () => {
    const text = readFileSync(path.join(ROOT, "prisma/migrations", PREVIOUS_MIGRATION, "migration.sql"), "utf8")
    const statements = text.split("\n").filter((line) => line.trim() && !line.trim().startsWith("--")).join(" ")
    expect(statements).toBe(`ALTER TABLE "contract_templates" ADD COLUMN "previousText" JSONB;`)
    const column: Array<{ data_type: string; is_nullable: string; column_default: string | null }> = await bypass(() =>
      prisma.$queryRawUnsafe(`SELECT data_type, is_nullable, column_default FROM information_schema.columns WHERE table_name = 'contract_templates' AND column_name = 'previousText'`),
    )
    expect(column).toEqual([{ data_type: "jsonb", is_nullable: "YES", column_default: null }])
  })

  it("an ordinary save keeps nothing; the file's text keeps the text it replaces — whole, on the row, and never in an answer", async () => {
    as(MANAGER, "manager")
    const made = await save({
      name: "Texniki xidmət müqaviləsi",
      description: "Köhnə mətn",
      clauses: OLD_TEXT,
      variables: [{ name: "contract_amount", type: "number", required: false }],
      defaultContractType: "service_agreement",
      defaultDurationMonths: 12,
    })
    expect(made.status).toBe(201)
    own = made.body.data.id

    const renamed = await change(own, { name: "Texniki xidmət müqaviləsi (2027)" })
    expect(renamed.status).toBe(200)
    expect(renamed.body.data.previous).toBeNull()
    expect(renamed.body.data).not.toHaveProperty("previousText")
    // the flag keeps a text only when a text takes its place
    const flagOnly = await change(own, { description: "Köhnə mətn, yenilənib", keepPrevious: true })
    expect(flagOnly.body.data.previous).toBeNull()
    expect(await bypass(() => prisma.contractTemplate.findUniqueOrThrow({ where: { id: own } }))).toMatchObject({ previousText: null, version: 3 })
    // nothing kept — nothing to bring back
    expect(await restore(own)).toMatchObject({ status: 409, body: { code: "NO_PREVIOUS" } })

    const replaced = await change(own, {
      name: "Texniki dəstək müqaviləsi",
      description: "«Müqavilə.docx» faylından",
      clauses: WORD_TEXT,
      variables: [{ name: "contract_number", type: "string", required: false }, { name: "payment_days", type: "number", required: true, label: "Ödəniş müddəti" }],
      defaultContractType: "other",
      defaultDurationMonths: null,
      keepPrevious: true,
    })
    expect(replaced.status).toBe(200)
    expect(replaced.body.data).toMatchObject({ name: "Texniki dəstək müqaviləsi", version: 4, defaultContractType: "other", defaultDurationMonths: null })
    expect(replaced.body.data.previous).toMatchObject({ kind: "replaced", byName: MANAGER, name: "Texniki xidmət müqaviləsi (2027)", clauses: 2, version: 3 })
    expect(replaced.body.data).not.toHaveProperty("previousText")

    const row = await bypass(() => prisma.contractTemplate.findUniqueOrThrow({ where: { id: own } }))
    expect(row.clauses).toEqual(WORD_TEXT)
    expect(row.previousText).toMatchObject({
      kind: "replaced",
      name: "Texniki xidmət müqaviləsi (2027)",
      description: "Köhnə mətn, yenilənib",
      clauses: OLD_TEXT,
      variables: [{ name: "contract_amount", type: "number", required: false }],
      defaultContractType: "service_agreement",
      defaultDurationMonths: 12,
      version: 3,
      by: MANAGER,
    })

    // the page and the list are told there is one — the old words stay on the server
    const opened = await read(own)
    expect(opened.body.data.previous).toMatchObject({ kind: "replaced", clauses: 2 })
    expect(JSON.stringify(opened.body)).not.toContain("İcraçı texniki xidmət göstərir")
    const list = await call(templates.GET(req("/api/v1/contract-templates?limit=100", "GET"), none))
    const listed = (list.body.data.templates as Array<Record<string, unknown>>).find((t) => t.id === own)!
    expect(listed.previous).toMatchObject({ kind: "replaced", clauses: 2 })
    expect(listed).not.toHaveProperty("previousText")
    expect(JSON.stringify(list.body)).not.toContain("İcraçı texniki xidmət göstərir")
    // a template no file replaced says so
    expect((list.body.data.templates as Array<Record<string, unknown>>).filter((t) => t.id !== own).every((t) => t.previous === null)).toBe(true)

    // an edit after the file leaves the kept text alone
    const edited = await change(own, { description: "«Müqavilə.docx» faylından, düzəlişlə" })
    expect(edited.body.data.previous).toMatchObject({ kind: "replaced", clauses: 2, version: 3 })
  })

  it("«Əvvəlki mətni qaytar» is for whoever saves the template, in its own organization only", async () => {
    as(READER, "sales")
    expect((await restore(own)).status).toBe(403)
    as("user-lib-stranger", "admin", OTHER)
    expect((await restore(own)).status).toBe(404)
    expect((await read(own)).status).toBe(404)
    // nothing moved
    expect(await bypass(() => prisma.contractTemplate.findUniqueOrThrow({ where: { id: own } }))).toMatchObject({ name: "Texniki dəstək müqaviləsi", version: 5 })
  })

  it("it swaps the two texts: the old one is the template again, the file's is kept — and the same button brings that back", async () => {
    as(MANAGER, "manager")
    // a contract made from the file's text keeps its own text through all of it
    await bypass(() =>
      prisma.contract.create({
        data: { id: "ctr-lib-word", organizationId: ORG, contractNumber: "2026-31", title: "Texniki dəstək müqaviləsi", status: "active", currency: "AZN", templateId: own, templateVersion: 5, renderedBody: "Fayldan gələn mətn. — imzalanmış" },
      }),
    )
    const slugBefore = (await bypass(() => prisma.contractTemplate.findUniqueOrThrow({ where: { id: own } }))).slug
    const back = await restore(own)
    expect(back.status).toBe(200)
    expect(back.body.data).toMatchObject({
      id: own,
      name: "Texniki xidmət müqaviləsi (2027)",
      description: "Köhnə mətn, yenilənib",
      clauses: OLD_TEXT,
      defaultContractType: "service_agreement",
      defaultDurationMonths: 12,
      version: 6,
    })
    expect(back.body.data.previous).toMatchObject({ kind: "restored", byName: MANAGER, name: "Texniki dəstək müqaviləsi", clauses: 3, version: 5 })
    expect(back.body.data).not.toHaveProperty("previousText")
    // «Новый договор» offers the template with the text that came back
    const row = await bypass(() => prisma.contractTemplate.findUniqueOrThrow({ where: { id: own } }))
    expect(row.previousText).toMatchObject({ kind: "restored", clauses: WORD_TEXT, description: "«Müqavilə.docx» faylından, düzəlişlə", defaultContractType: "other", defaultDurationMonths: null })
    // the address of the template is not part of its text
    expect(row.slug).toBe(slugBefore)
    expect(await bypass(() => prisma.contract.findUniqueOrThrow({ where: { id: "ctr-lib-word" } }))).toMatchObject({ templateId: own, templateVersion: 5, renderedBody: "Fayldan gələn mətn. — imzalanmış" })

    // the way back is itself taken back
    const again = await restore(own)
    expect(again.status).toBe(200)
    expect(again.body.data).toMatchObject({ name: "Texniki dəstək müqaviləsi", clauses: WORD_TEXT, defaultContractType: "other", defaultDurationMonths: null, version: 7 })
    expect(again.body.data.previous).toMatchObject({ kind: "restored", clauses: 2, name: "Texniki xidmət müqaviləsi (2027)" })
  })

  it("two people pressing at once swap once each or not at all — never the same text twice over", async () => {
    as(MANAGER, "manager")
    const before = await bypass(() => prisma.contractTemplate.findUniqueOrThrow({ where: { id: own } }))
    const both = await Promise.all([restore(own), restore(own)])
    const done = both.filter((r) => r.status === 200)
    const refused = both.filter((r) => r.status !== 200)
    expect(done.length).toBeGreaterThanOrEqual(1)
    for (const r of refused) expect(r).toMatchObject({ status: 409, body: { code: "VERSION_CONFLICT" } })
    const after = await bypass(() => prisma.contractTemplate.findUniqueOrThrow({ where: { id: own } }))
    // each swap that happened is one version; an odd number of swaps leaves the other text, an even one the same
    expect(after.version).toBe(before.version + done.length)
    expect(after.clauses).toEqual(done.length % 2 === 1 ? OLD_TEXT : WORD_TEXT)
    expect((after.previousText as { clauses: unknown[] }).clauses).toEqual(done.length % 2 === 1 ? WORD_TEXT : OLD_TEXT)
  })

  it("the journal says who replaced the text from a file and who brought the old one back", async () => {
    let rows: Array<{ newValue: Record<string, unknown> | null; userId: string | null }> = []
    for (let i = 0; i < 40; i += 1) {
      rows = await bypass(() => prisma.auditLog.findMany({ where: { organizationId: ORG, entityType: "contract_template", entityId: own }, select: { newValue: true, userId: true } }))
      if (rows.some((r) => r.newValue?.textReplacedFromWord) && rows.some((r) => r.newValue?.previousTextRestored)) break
      await new Promise((r) => setTimeout(r, 50))
    }
    expect(rows.filter((r) => r.newValue?.textReplacedFromWord)).toHaveLength(1)
    expect(rows.filter((r) => r.newValue?.previousTextRestored).length).toBeGreaterThanOrEqual(2)
    expect(rows.every((r) => r.userId === MANAGER)).toBe(true)
  })
})
