/**
 * «MCP Connect» — a person's own Claude or ChatGPT reading the CRM, on a real Postgres (src/lib/mcp).
 *
 * The real OAuth routes, the real /api/mcp and the readers behind it, under the tenant policy, with the table's own
 * rules taken from its migration. What it proves:
 *   - the whole way in: registration, consent, the code with its PKCE proof, the first question;
 *   - a person reads as themselves: their company only, a salesperson their own deals only, a section hidden from them
 *     not at all, customers' phones hidden when the company hides them;
 *   - access ends at once when it should: dismissed, a new password, disconnected by the administrator, the company's
 *     switch or LeadDrive's own turned off, the trial over;
 *   - a code works once, a refresh token once, and a stolen copy of either closes the connection;
 *   - nobody else's program can be connected, and nobody but the person can press «Allow» for them;
 *   - what it writes is shown first and written once: records created and changed, meetings booked and moved, quotes,
 *     invoices and contracts drafted — by the person's own rights, nothing sent to a customer;
 *   - none of it asks a paid AI: the company's keys are set and no request leaves for any provider.
 *
 * Needs a database it may create and drop: `MCP_CONNECT_TEST_DATABASE_URL`. Without it the suite is skipped, except in
 * CI, where `MCP_CONNECT_DB_GATE=required` turns a missing URL into a failure.
 */
import { spawnSync } from "node:child_process"
import { createHash } from "node:crypto"
import { createRequire } from "node:module"
import { mkdtempSync, readFileSync, rmSync, writeFileSync, readdirSync } from "node:fs"
import { homedir, tmpdir } from "node:os"
import path from "node:path"
import { NextRequest } from "next/server"
import { organizationForeignKeys } from "./helpers/organization-foreign-keys"
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"

const adminUrl = process.env.MCP_CONNECT_TEST_DATABASE_URL
if (!adminUrl && process.env.MCP_CONNECT_DB_GATE === "required") {
  throw new Error("MCP_CONNECT_TEST_DATABASE_URL is required by the MCP Connect database gate")
}

const scratch = vi.hoisted(() => {
  const admin = process.env.MCP_CONNECT_TEST_DATABASE_URL
  if (!admin) return null
  const name = `mcp_${process.pid}_${Date.now()}`
  const role = `${name}_app`
  const db = new URL(admin)
  db.pathname = `/${name}`
  const app = new URL(db)
  app.username = role
  app.password = "mcp-fixture-only"
  process.env.DATABASE_URL = app.toString()
  process.env.TENANT_PII_MASTER_KEY = "0123456789abcdef".repeat(4) // gitleaks:allow — synthetic test key
  process.env.NEXTAUTH_SECRET = "mcp-connect-test-secret-of-forty-characters" // gitleaks:allow — synthetic test key
  process.env.AUTH_SECRET = process.env.NEXTAUTH_SECRET
  return { name, role, adminDb: db.toString() }
})

const session = vi.hoisted(() => ({ current: null as Record<string, unknown> | null }))
vi.mock("@/lib/auth", () => ({ auth: async () => session.current }))
vi.mock("@/lib/webhooks", () => ({ fireWebhooks: vi.fn(async () => {}) }))
vi.mock("@/lib/workflow-engine", () => ({ executeWorkflows: vi.fn(async () => {}) }))
vi.mock("@/lib/ai/lead-scoring", () => ({ scoreLeadNow: vi.fn(async () => {}) }))
vi.mock("@/lib/mobile-auth", async () => (await import("./mocks/mobile-auth")).makeMobileAuthMock())

import { MCP_MODULES } from "@/lib/mcp/company-modules"
import { MODULE_SECTIONS } from "@/lib/mcp/section-list"
import { madeThrough } from "@/lib/mcp/made-through"
import { GROUP_MODULE_IDS } from "@/lib/modules"

const ROOT = process.cwd()
const PRISMA_CLI = createRequire(import.meta.url).resolve("prisma/build/index.js")
const ORG = "org-mcp"
const OTHER = "org-mcp-other"
const RLS_TABLES = ["users", "deals", "leads", "tasks", "activities", "contacts", "companies", "sharing_rules", "audit_logs", "field_permissions", "products", "quotes", "invoices", "contracts", "contract_versions", "booking_pages", "bookings", "pipelines", "pipeline_stages"]
const CALLBACK = "https://claude.ai/api/mcp/auth_callback"
const VERIFIER = "v".repeat(64)
const CHALLENGE = createHash("sha256").update(VERIFIER).digest("base64url")

function cli(args: string[], env: NodeJS.ProcessEnv, input?: string) {
  const result = spawnSync(process.execPath, [PRISMA_CLI, ...args], { input, encoding: "utf8", env, timeout: 300_000, maxBuffer: 16 * 1024 * 1024 })
  if (result.status !== 0) {
    throw new Error(`prisma ${args[0]} failed: ${String(result.stderr || result.stdout || result.error).replace(/postgres(?:ql)?:\/\/[^\s]+/g, "[test database]")}`)
  }
}
const sql = (url: string, statement: string) => cli(["db", "execute", "--url", url, "--stdin"], process.env, statement)
function schemaWithoutEmbeddings(): string {
  const schema = readFileSync(path.join(ROOT, "prisma/schema.prisma"), "utf8")
  const file = path.join(mkdtempSync(path.join(tmpdir(), "mcp-schema-")), "schema.prisma")
  writeFileSync(file, schema.split("\n").filter((line) => !/Unsupported\("vector/.test(line)).join("\n"))
  return file
}
const tenantPolicy = (table: string) => `ALTER TABLE "${table}" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "${table}" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "${table}"
  USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');`

const PEOPLE: Array<{ id: string; role: string; hiddenModules?: string[] }> = [
  { id: "admin", role: "admin" }, { id: "rauf", role: "manager" }, { id: "leyla", role: "sales" }, { id: "aysel", role: "sales" },
  { id: "nosales", role: "manager", hiddenModules: ["sales"] }, { id: "platform", role: "superadmin" }, { id: "nda", role: "reviewer" },
]

;(scratch ? describe : describe.skip)("MCP Connect on a real Postgres", () => {
  type Handler = (req: NextRequest, ctx?: never) => Promise<Response>
  let prisma!: typeof import("@/lib/prisma").prisma
  let rls!: typeof import("@/lib/rls-context")
  let limits!: typeof import("@/lib/rate-limit")
  const routes = {} as Record<"mcp" | "register" | "token" | "revoke" | "consent" | "settingsGet" | "settingsPut" | "end", Handler>
  let createdDb = false
  let createdRole = false
  let logs = ""
  let clientId = ""

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const bypass = (fn: () => Promise<unknown>): Promise<any> => rls.runWithRlsBypass(fn) as Promise<any>
  const as = (person: string, orgId = ORG) => {
    const one = PEOPLE.find(({ id }) => id === person)!
    session.current = { user: { id: `${person}-${orgId}`, organizationId: orgId, role: one.role, hiddenModules: one.hiddenModules ?? [], email: `${person}@${orgId}.example`, name: person } }
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const read = async (response: Promise<Response>): Promise<{ status: number; body: any; headers: Headers }> => {
    const answer = await response
    const text = await answer.text()
    return { status: answer.status, body: text ? JSON.parse(text) : null, headers: answer.headers }
  }
  const json = (url: string, body: unknown, headers: Record<string, string> = {}, method = "POST") =>
    new NextRequest(`https://app.leaddrivecrm.org${url}`, { method, headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) })
  const form = (url: string, fields: Record<string, string>) =>
    new NextRequest(`https://app.leaddrivecrm.org${url}`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(fields).toString() })

  const asked = (extra: Record<string, unknown> = {}) => ({
    response_type: "code", client_id: clientId, redirect_uri: CALLBACK, code_challenge: CHALLENGE, code_challenge_method: "S256", state: "s1",
    resource: "https://app.leaddrivecrm.org/api/mcp", ...extra,
  })
  const consent = (request: unknown, allow = true, origin = "https://app.leaddrivecrm.org", write?: boolean) =>
    read(routes.consent(json("/api/v1/mcp-connect/consent", { request, allow, write }, origin ? { origin } : {})))
  const codeOf = async (write?: boolean) => new URL((await consent(asked(), true, undefined, write)).body.data.redirect).searchParams.get("code")!
  const exchange = (code: string, extra: Record<string, string> = {}) =>
    read(routes.token(form("/api/mcp/token", { grant_type: "authorization_code", client_id: clientId, code, redirect_uri: CALLBACK, code_verifier: VERIFIER, ...extra })))
  const refresh = (token: string) => read(routes.token(form("/api/mcp/token", { grant_type: "refresh_token", client_id: clientId, refresh_token: token })))
  const connect = async (person: string, orgId = ORG, write?: boolean): Promise<{ access_token: string; refresh_token: string; scope: string }> => {
    as(person, orgId)
    const answer = await exchange(await codeOf(write))
    expect(answer.status, JSON.stringify(answer.body)).toBe(200)
    session.current = null
    return answer.body
  }
  const rpc = (token: string, method: string, params: unknown = {}, headers: Record<string, string> = {}) =>
    read(routes.mcp(json("/api/mcp", { jsonrpc: "2.0", id: 1, method, params }, { authorization: `Bearer ${token}`, ...headers })))
  const tool = async (token: string, name: string, args: unknown = {}) => {
    const answer = await rpc(token, "tools/call", { name, arguments: args })
    expect(answer.status, JSON.stringify(answer.body)).toBe(200)
    const text = answer.body.result?.content?.[0]?.text as string | undefined
    return { error: answer.body.error, isError: answer.body.result?.isError, text: text ?? "", data: text?.startsWith("{") ? JSON.parse(text).data : null }
  }
  const names = async (token: string) => ((await rpc(token, "tools/list")).body.result.tools as Array<{ name: string }>).map((one) => one.name)
  const company = (data: Record<string, unknown>, orgId = ORG) => bypass(() => prisma.organization.update({ where: { id: orgId }, data }))
  const person = (id: string, data: Record<string, unknown>) => bypass(() => prisma.user.update({ where: { id: `${id}-${ORG}` }, data }))
  const OPEN = { crm: true, sales: true, finance: true, support: true, contracts: true, booking: true, settings: true, mcp_connect: true }
  const ON = { mcpConnect: { enabled: true } }

  beforeAll(async () => {
    logs = mkdtempSync(path.join(homedir(), ".mcp-logs-test-"))
    process.env.LEADDRIVE_LOG_DIR = logs
    for (const name of ["NEXT_PUBLIC_APP_URL", "NEXTAUTH_URL", "APP_URL"]) process.env[name] = "https://app.leaddrivecrm.org"
    sql(adminUrl!, `CREATE ROLE "${scratch!.role}" LOGIN PASSWORD 'mcp-fixture-only' NOSUPERUSER NOBYPASSRLS`)
    createdRole = true
    sql(adminUrl!, `CREATE DATABASE "${scratch!.name}"`)
    createdDb = true
    cli(["db", "push", "--schema", schemaWithoutEmbeddings(), "--skip-generate", "--accept-data-loss"], { ...process.env, DATABASE_URL: scratch!.adminDb })
    sql(scratch!.adminDb, organizationForeignKeys())
    // A default only the migration declares; a meeting's own journal is inserted with raw SQL that relies on it.
    sql(scratch!.adminDb, `ALTER TABLE "event_aggregate_heads" ALTER COLUMN "id" SET DEFAULT gen_random_uuid()`)
    // The table exactly as its migration makes it, not as the schema file would.
    const migration = readFileSync(path.join(ROOT, "prisma/migrations/20270314090000_mcp_connect/migration.sql"), "utf8")
      + readFileSync(path.join(ROOT, "prisma/migrations/20270315090000_mcp_connect_write/migration.sql"), "utf8")
    sql(scratch!.adminDb, `DROP TABLE "mcp_connections", "mcp_writes";\n${migration}\n${RLS_TABLES.map(tenantPolicy).join("\n")}`)
    // What the accounting screens read through; `db push` makes tables only.
    const bodies = new Map<string, string>()
    for (const name of readdirSync(path.join(ROOT, "prisma/migrations")).filter((one) => one.includes("_erp_")).sort()) {
      const text = readFileSync(path.join(ROOT, "prisma/migrations", name, "migration.sql"), "utf8")
      // In the order they are written: a function may be renamed and another put in its place in one migration.
      for (const [step, fn, was, became] of text.matchAll(/^CREATE (?:OR REPLACE )?FUNCTION (?:public\.)?(acc_\w+)[\s\S]*?^\$\$;|^ALTER FUNCTION (?:public\.)?(acc_\w+)\([^)]*\) RENAME TO (\w+);/gm)) {
        if (fn) bodies.set(fn, step)
        else if (bodies.has(was)) { bodies.set(became, bodies.get(was)!.replace(was, became)); bodies.delete(was) }
      }
    }
    sql(scratch!.adminDb, `SET check_function_bodies = off;\n${[...bodies.values()].join("\n")}`)
    sql(scratch!.adminDb, `GRANT USAGE ON SCHEMA public TO "${scratch!.role}"; GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO "${scratch!.role}"`)

    prisma = (await import("@/lib/prisma")).prisma
    rls = await import("@/lib/rls-context")
    limits = await import("@/lib/rate-limit")
    routes.mcp = (await import("@/app/api/mcp/route")).POST as Handler
    routes.register = (await import("@/app/api/mcp/register/route")).POST as Handler
    routes.token = (await import("@/app/api/mcp/token/route")).POST as Handler
    routes.revoke = (await import("@/app/api/mcp/revoke/route")).POST as Handler
    routes.consent = (await import("@/app/api/v1/mcp-connect/consent/route")).POST as Handler
    const settings = await import("@/app/api/v1/settings/mcp-connect/route")
    routes.settingsGet = settings.GET as Handler
    routes.settingsPut = settings.PUT as Handler
    routes.end = (await import("@/app/api/v1/settings/mcp-connect/connections/[id]/route")).DELETE as Handler

    await bypass(async () => {
      for (const id of [ORG, OTHER]) {
        await prisma.organization.create({ data: { id, name: `Tenant ${id}`, slug: id, modules: OPEN, settings: ON } })
        for (const { id: one, role, hiddenModules } of PEOPLE) {
          await prisma.user.create({ data: { id: `${one}-${id}`, organizationId: id, email: `${one}@${id}.example`, name: one, passwordHash: "x", role, hiddenModules: hiddenModules ?? [] } })
        }
        for (const [name, owner] of [["Leyla's deal", "leyla"], ["Aysel's deal", "aysel"]]) {
          await prisma.deal.create({ data: { organizationId: id, name: `${name} ${id}`, stage: "PROPOSAL", valueAmount: 100, currency: "AZN", assignedTo: `${owner}-${id}` } })
        }
        await prisma.contact.create({ data: { organizationId: id, fullName: `Client of ${id}`, phone: "+994501112233" } })
      }
    })
    const registered = await read(routes.register(json("/api/mcp/register", { client_name: "Claude", redirect_uris: [CALLBACK] })))
    expect(registered.status).toBe(201)
    clientId = registered.body.client_id
  }, 420_000)

  beforeEach(async () => {
    session.current = null
    await company({ modules: OPEN, settings: ON, isActive: true })
    await bypass(() => prisma.mcpConnection.deleteMany({}))
  })

  afterAll(async () => {
    await prisma?.$disconnect()
    if (logs) rmSync(logs, { recursive: true, force: true })
    if (createdDb) sql(adminUrl!, `DROP DATABASE IF EXISTS "${scratch!.name}" WITH (FORCE)`)
    if (createdRole) sql(adminUrl!, `DROP ROLE IF EXISTS "${scratch!.role}"`)
  }, 60_000)

  it("tells a stranger where to sign in, and answers a connected person as themselves", async () => {
    const stranger = await read(routes.mcp(json("/api/mcp", { jsonrpc: "2.0", id: 1, method: "tools/list" })))
    expect(stranger.status).toBe(401)
    expect(stranger.headers.get("www-authenticate")).toContain('resource_metadata="https://app.leaddrivecrm.org/.well-known/oauth-protected-resource/api/mcp"')

    const { access_token } = await connect("rauf")
    const hello = await rpc(access_token, "initialize", { protocolVersion: "2025-06-18", capabilities: {} })
    expect(hello.body.result).toMatchObject({ protocolVersion: "2025-06-18", serverInfo: { name: "leaddrive-crm" } })
    expect((await tool(access_token, "about_connection")).data).toMatchObject({ company: `Tenant ${ORG}`, employee: "rauf", role: "manager", access: "read only" })
    const tools = (await rpc(access_token, "tools/list")).body.result.tools as Array<{ name: string; title?: string; annotations: Record<string, unknown> }>
    expect(tools.map((one) => one.name)).toEqual(expect.arrayContaining(["list_deals", "count_records", "get_crm_ranking"]))
    for (const one of tools) expect(one, one.name).toMatchObject({ title: expect.any(String), annotations: { readOnlyHint: true, destructiveHint: false } })
  })

  it("shows a company its own records only, and a salesperson their own deals only", async () => {
    const manager = await tool((await connect("rauf")).access_token, "list_deals")
    expect(manager.text).toContain(`Leyla's deal ${ORG}`)
    expect(manager.text).toContain(`Aysel's deal ${ORG}`)
    expect(manager.text).not.toContain(OTHER)
    expect(manager.text).toContain("https://app.leaddrivecrm.org/deals/")

    const seller = (await connect("leyla")).access_token
    const own = await tool(seller, "list_deals")
    expect(own.text).toContain("Leyla's deal")
    expect(own.text).not.toContain("Aysel's deal")
    expect((await tool(seller, "count_records", { entity: "deal" })).text).toMatch(/"(?:total|count)":1\b/)
    expect(await names(seller)).not.toContain("get_crm_ranking")
    expect((await tool(seller, "get_crm_ranking", { metric: "won_deals", period: "all_time" })).error.code).toBe(-32602)

    const foreign = await bypass(() => prisma.deal.findFirst({ where: { organizationId: OTHER } }))
    expect((await tool((await connect("admin")).access_token, "record_history", { entity: "deal", id: foreign.id })).text).toBe("RECORD_NOT_FOUND")
    const colleague = await bypass(() => prisma.deal.findFirst({ where: { organizationId: ORG, assignedTo: `aysel-${ORG}` } }))
    expect((await tool(seller, "record_history", { entity: "deal", id: colleague.id })).text).toBe("RECORD_NOT_FOUND")
    expect((await tool(seller, "record_history", { entity: "deal", id: own.data.deals?.[0]?.id ?? own.text.match(/"id":"([^"]+)"/)![1] })).isError).toBe(false)
  })

  it("keeps a section hidden from the person closed, whichever tool is asked", async () => {
    const { access_token } = await connect("nosales")
    const offered = await names(access_token)
    expect(offered).toContain("list_contacts")
    expect(offered).not.toContain("list_deals")
    expect((await tool(access_token, "list_deals")).error.code).toBe(-32602)
    const deal = await bypass(() => prisma.deal.findFirst({ where: { organizationId: ORG } }))
    for (const [name, args] of [["count_records", { entity: "deal" }], ["record_history", { entity: "deal", id: deal.id }], ["list_activities", {}],
      ["get_crm_period_report", { metric: "deals_created", period: "all_time" }]] as const) {
      const answer = await tool(access_token, name, args)
      expect(answer.isError, `${name}: ${answer.text}`).toBe(true)
      expect(answer.text, name).toMatch(/not open to this person|module is not enabled/)
    }
  })

  it("hides customers' phones from those the company hides them from", async () => {
    const seller = (await connect("leyla")).access_token
    expect((await tool(seller, "list_contacts")).text).toContain("+994501112233")
    await company({ settings: { ...ON, hideCustomerPhoneForOperators: true } })
    const hidden = await tool(seller, "list_contacts")
    expect(hidden.text).toContain("Client of")
    expect(hidden.text).not.toContain("501112233")
    expect((await tool((await connect("admin")).access_token, "list_contacts")).text).toContain("+994501112233")
  })

  const ALL = Object.fromEntries([...MCP_MODULES, "route-field"].map((id) => [id, true]))
  const section = (token: string, name: string, more: Record<string, unknown> = {}) => tool(token, "read_crm_section", { section: name, ...more })

  it("reads every section of every module, and says word for word what the screen says", async () => {
    await company({ modules: { ...OPEN, ...ALL } })
    await bypass(() => prisma.mtmSetting.createMany({ data: ["attendanceEnabled", "planogramsEnabled"].map((key) => ({ organizationId: ORG, key, value: true })) }))
    const { access_token } = await connect("admin")
    const offered = (await tool(access_token, "crm_sections")).data.modules as Array<{ module: string; sections: string[] }>
    expect(offered.map((one) => one.module)).toEqual(expect.arrayContaining([...GROUP_MODULE_IDS]))
    const broken: string[] = []
    const { readSection } = await import("@/lib/mcp/sections")
    const { readMcpPerson } = await import("@/lib/mcp/person")
    const admin = await readMcpPerson(ORG, `admin-${ORG}`)
    if (!admin.ok) throw new Error(admin.reason)
    for (const [module, entries] of Object.entries(MODULE_SECTIONS)) {
      for (const [path, , load, more] of entries) {
        if (path.includes("[")) continue
        const mine = await rls.runWithTenant(ORG, () => readSection(admin.person, { section: path })).catch((error: Error) => ({ success: false, error: `threw ${error.message}` }))
        as("admin")
        const request = new NextRequest(`https://app.leaddrivecrm.org/api/${more?.outsideV1 ? "" : "v1/"}${path}`)
        const screen = await (async () => ((await load()).GET as (req: NextRequest, ctx: unknown) => Promise<Response>)(request, { params: Promise.resolve({}) }))().catch(() => new Response(null, { status: 599 }))
        const shown = screen.ok ? await screen.clone().json() : null
        session.current = null
        if (screen.ok !== mine.success || screen.status >= 500) broken.push(`${module}/${path}: screen ${screen.status}, assistant ${mine.success ? "ok" : mine.error}`)
        else if (shown && Object.keys(shown).join() !== Object.keys((mine as { data?: object }).data ?? {}).join()) broken.push(`${module}/${path}: another answer than the screen's`)
      }
    }
    expect(broken).toEqual([])
  }, 300_000)

  it("answers the sections that need a period or a document once they are given", async () => {
    await company({ modules: { ...OPEN, ...ALL } })
    await bypass(() => prisma.mtmSetting.createMany({ skipDuplicates: true, data: [{ organizationId: ORG, key: "attendanceEnabled", value: true }] }))
    const { access_token } = await connect("admin")
    const days = { from: "2026-12-01", to: "2026-12-31" }
    for (const [name, more] of [
      ["bookings/calendar", { filters: { from: "2026-12-01T00:00:00+04:00", to: "2026-12-31T00:00:00+04:00" } }],
      ["accounting/operations/balances", { filters: { organization: "none", day: "2026-12-01" } }],
      ["accounting/reports/[report]", { id: "balance", filters: days }],
      ["accounting/reports/[report]", { id: "card", filters: { ...days, settings: '{"account":"211"}' } }],
      ["warehouse/documents/[kind]", { id: "sale" }],
      ["warehouse/reports/[report]", { id: "stock", filters: { date: "2026-12-31" } }],
      ["warehouse/reports/[report]", { id: "turnover", filters: days }],
      ["leaderboard/arena", { filters: { group: "sales" } }],
      ["mtm/attendance/report", { filters: days }],
      ["mtm/attendance/leave", { filters: days }],
      ["mtm/attendance/shifts", { filters: days }],
    ] as const) {
      const answer = await section(access_token, name, more)
      expect(answer.isError, `${name}: ${answer.text.slice(0, 300)}`).toBe(false)
    }
    expect((await section(access_token, "accounting/movements", { filters: { document: "none" } })).text).toContain("Nothing is found")
  })

  it("asks what the site's entrance asks: the address's own module, not only the one it is listed under", async () => {
    await company({ modules: { ...OPEN, ...ALL, marketing: false } })
    const { access_token } = await connect("admin")
    expect((await section(access_token, "segments")).text).toContain("not open to this person")
    expect((await section(access_token, "projects")).isError).toBe(false)
    const crm = (await tool(access_token, "crm_sections", { module: "crm" })).data.sections.map((one: { section: string }) => one.section)
    expect(crm).toContain("projects")
    expect(crm).not.toContain("segments")
    expect((await tool(access_token, "crm_sections", { module: "marketing" })).isError).toBe(true)
  })

  it("keeps in every module to the person's company, role, hidden sections and own records", async () => {
    await company({ modules: { ...OPEN, ...ALL } })
    const admin = (await connect("admin")).access_token
    const users = await section(admin, "users")
    expect(users.text).toContain(`leyla@${ORG}.example`)
    expect(users.text).not.toContain(OTHER)
    const foreign = await bypass(() => prisma.deal.findFirst({ where: { organizationId: OTHER } }))
    expect((await section(admin, "deals/[id]", { id: foreign.id })).isError).toBe(true)

    const seller = (await connect("leyla")).access_token
    const theirs = await bypass(() => prisma.deal.findFirst({ where: { organizationId: ORG, assignedTo: `aysel-${ORG}` } }))
    const own = await bypass(() => prisma.deal.findFirst({ where: { organizationId: ORG, assignedTo: `leyla-${ORG}` } }))
    expect((await section(seller, "deals/[id]", { id: own.id })).text).toContain("Leyla's deal")
    expect((await section(seller, "deals/[id]", { id: theirs.id })).isError).toBe(true)
    for (const closed of ["users", "audit-log"]) expect((await section(seller, closed)).text, closed).toContain("not open to this person")

    const nosales = (await connect("nosales")).access_token
    expect((await section(nosales, "deals/[id]", { id: own.id })).text).toContain("not open to this person")
    expect(JSON.stringify((await tool(nosales, "crm_sections")).data)).not.toContain('"sales"')

    await company({ modules: { ...OPEN, ...ALL, warehouse: false } })
    expect((await section(admin, "warehouse/stock")).text).toContain("not open to this person")
  })

  it("lets the administrator close a module to assistants, for everybody and in every tool", async () => {
    await company({ modules: { ...OPEN, ...ALL } })
    const admin = (await connect("admin", ORG)).access_token
    expect((await section(admin, "warehouse/warehouses")).isError).toBe(false)
    const turn = (closed: unknown) => read(routes.settingsPut(json("/api/v1/settings/mcp-connect", { enabled: true, closed }, {}, "PUT")))
    as("admin")
    expect((await turn(["nothing-like-it"])).status).toBe(400)
    expect((await turn(["warehouse", "sales", "settings"])).body.data.closed).toEqual(["sales", "settings", "warehouse"])
    const seen = (await read(routes.settingsGet(new NextRequest("https://app.leaddrivecrm.org/api/v1/settings/mcp-connect")))).body.data
    expect(seen.modules).toEqual(expect.arrayContaining([{ id: "warehouse", open: false }, { id: "crm", open: true }]))
    session.current = null
    for (const closed of ["warehouse/warehouses", "deals/[id]", "users"]) expect((await section(admin, closed, closed.includes("[") ? { id: "x" } : {})).text, closed).toContain("not open to this person")
    expect(await names(admin)).not.toContain("list_deals")
    expect((await section(admin, "divisions")).isError).toBe(false)
  })

  it("refuses what it does not know instead of answering something else", async () => {
    const { access_token } = await connect("admin")
    expect((await section(access_token, "api-keys")).text).toContain("no such section")
    expect((await section(access_token, "projects", { filters: { colour: "red" } })).text).toContain("No filter")
    expect((await section(access_token, "projects/[id]")).text).toContain("give its id")
    for (const id of ["../users", "..", "a/b", "x?y=1"]) expect((await section(access_token, "projects/[id]", { id })).text, id).toContain("give its id")
    expect((await section(access_token, "projects", { id: "x" })).text).toContain("takes no id")
  })

  it("stops while a switch is off and comes back with it, without a new sign-in", async () => {
    const { access_token, refresh_token } = await connect("rauf")
    for (const off of [{ settings: {} }, { modules: { ...OPEN, mcp_connect: false } }, { settings: { ...ON, trial: { startedAt: "2020-01-01T00:00:00.000Z", endsAt: "2020-01-15T00:00:00.000Z" } } }]) {
      await company(off)
      expect((await rpc(access_token, "tools/list")).status, JSON.stringify(off)).toBe(403)
      expect((await refresh(refresh_token)).status).toBe(503)
      as("leyla")
      expect((await consent(asked())).status).toBe(403)
      await company({ modules: OPEN, settings: ON })
    }
    expect((await rpc(access_token, "tools/list")).status).toBe(200)
    expect((await refresh(refresh_token)).status).toBe(200)
  })

  it("ends for good when the person leaves, changes the password, or the company is closed", async () => {
    for (const [end, back] of [
      [() => person("aysel", { isActive: false }), () => person("aysel", { isActive: true })],
      [() => person("aysel", { passwordHash: "y" }), () => person("aysel", { passwordHash: "x" })],
      [() => person("aysel", { passwordChangedAt: new Date() }), () => person("aysel", { passwordChangedAt: null })],
      [() => company({ isActive: false }), () => company({ isActive: true })],
    ]) {
      const { access_token, refresh_token } = await connect("aysel")
      await end()
      expect((await rpc(access_token, "tools/list")).status).toBe(401)
      await back()
      expect((await rpc(access_token, "tools/list")).status).toBe(401)
      expect((await refresh(refresh_token)).body.error).toBe("invalid_grant")
    }
  })

  it("reads the role of now, not of the day of consent", async () => {
    const { access_token } = await connect("rauf")
    await person("rauf", { role: "sales" })
    expect((await tool(access_token, "list_deals")).text).not.toContain("Leyla's deal")
    expect(await names(access_token)).not.toContain("get_crm_ranking")
    await person("rauf", { role: "manager" })
  })

  it("lets a code work once, only with its proof and for its program; a second use closes what it opened", async () => {
    as("rauf")
    const code = await codeOf()
    expect((await exchange(code, { code_verifier: "w".repeat(64) })).body.error).toBe("invalid_grant")
    expect((await exchange(code, { redirect_uri: "https://claude.com/api/mcp/auth_callback" })).body.error).toBe("invalid_grant")
    const other = (await read(routes.register(json("/api/mcp/register", { redirect_uris: ["https://claude.com/api/mcp/auth_callback"] })))).body.client_id
    expect((await exchange(code, { client_id: other })).body.error).toBe("invalid_grant")
    const { body } = await exchange(code)
    expect((await rpc(body.access_token, "tools/list")).status).toBe(200)
    expect((await exchange(code)).body.error).toBe("invalid_grant")
    expect((await rpc(body.access_token, "tools/list")).status).toBe(401)

    const late = await codeOf()
    await bypass(() => prisma.mcpConnection.updateMany({ where: { codeUsedAt: null }, data: { codeExpiresAt: new Date(Date.now() - 1000) } }))
    expect((await exchange(late)).body.error).toBe("invalid_grant")
    // Two at the same moment: one connection, one pair of tokens at most.
    const twice = await codeOf()
    const both = await Promise.all([exchange(twice), exchange(twice)])
    expect(both.filter((one) => one.status === 200).length).toBeLessThanOrEqual(1)
  })

  it("turns the refresh token over, forgives a repeat, and closes when an old one comes back", async () => {
    const first = await connect("rauf")
    const [a, b] = await Promise.all([refresh(first.refresh_token), refresh(first.refresh_token)])
    expect([a.status, b.status]).toEqual([200, 200])
    expect(a.body.refresh_token).toBe(b.body.refresh_token)
    expect(a.body.refresh_token).not.toBe(first.refresh_token)
    await bypass(() => prisma.mcpConnection.updateMany({ data: { refreshedAt: new Date(Date.now() - 120_000) } }))
    expect((await refresh(first.refresh_token)).body.error).toBe("invalid_grant")
    expect((await refresh(a.body.refresh_token)).body.error).toBe("invalid_grant")
    expect((await rpc(a.body.access_token, "tools/list")).status).toBe(401)
  })

  it("expires by itself when nobody uses it, and after ninety days", async () => {
    const { access_token } = await connect("rauf")
    await bypass(() => prisma.mcpConnection.updateMany({ data: { codeUsedAt: new Date(Date.now() - 31 * 86_400_000) } }))
    expect((await rpc(access_token, "tools/list")).status).toBe(401)
    const second = await connect("rauf")
    await bypass(() => prisma.mcpConnection.updateMany({ data: { expiresAt: new Date(Date.now() - 1000) } }))
    expect((await rpc(second.access_token, "tools/list")).status).toBe(401)
  })

  it("connects only the assistants' own addresses and programs on the person's computer", async () => {
    const register = async (uri: string) => (await read(routes.register(json("/api/mcp/register", { client_name: "Claude", redirect_uris: [uri] })))).status
    for (const uri of ["https://evil.example/api/mcp/auth_callback", "https://claude.ai.evil.example/api/mcp/auth_callback", "https://claude.ai/other", "http://claude.ai/api/mcp/auth_callback",
      "https://claude.ai@evil.example/api/mcp/auth_callback", "javascript:alert(1)", "http://192.168.1.5/callback", "https://chatgpt.com/share/x"]) expect(await register(uri), uri).toBe(400)
    for (const uri of ["https://chatgpt.com/connector_platform_oauth_redirect", "https://chatgpt.com/connector/oauth/abc_123", "http://localhost:5555/callback", "http://127.0.0.1/cb"]) expect(await register(uri), uri).toBe(201)

    as("rauf")
    expect((await consent(asked({ redirect_uri: "https://claude.com/api/mcp/auth_callback" }))).status).toBe(400)
    expect((await consent(asked({ client_id: `${clientId}x` }))).status).toBe(400)
    expect((await consent(asked({ code_challenge_method: "plain" }))).status).toBe(400)
    expect((await consent(asked({ resource: "https://other.example/mcp" }))).status).toBe(400)
  })

  it("takes «Allow» from our own page and from the person alone", async () => {
    as("rauf")
    expect((await consent(asked(), true, "https://evil.example")).status).toBe(403)
    expect((await consent(asked(), true, "")).status).toBe(403)
    const refused = new URL((await consent(asked(), false)).body.data.redirect)
    expect([refused.origin + refused.pathname, refused.searchParams.get("error"), refused.searchParams.get("state"), refused.searchParams.get("code")]).toEqual([CALLBACK, "access_denied", "s1", null])
    session.current = null
    expect((await consent(asked())).status).toBe(401)
    // The password was right and the second step was not passed yet.
    as("rauf")
    ;(session.current as unknown as { user: Record<string, unknown> }).user.needs2fa = true
    expect((await consent(asked())).status).toBeGreaterThanOrEqual(401)
    as("nda")
    expect((await consent(asked())).status).toBe(403)
    expect(await bypass(() => prisma.mcpConnection.count())).toBe(0)
  })

  it("makes the platform's administrator an administrator of their own company only", async () => {
    const { access_token } = await connect("platform")
    expect((await tool(access_token, "about_connection")).data).toMatchObject({ role: "admin", company: `Tenant ${ORG}` })
    expect((await tool(access_token, "list_deals")).text).not.toContain(OTHER)
  })

  it("lets the administrator, and nobody else, switch it, see who is connected and end it", async () => {
    const { access_token } = await connect("leyla")
    await tool(access_token, "list_deals", { search: "a secret question" })
    const settings = () => read(routes.settingsGet(new NextRequest("https://app.leaddrivecrm.org/api/v1/settings/mcp-connect")))
    const turn = (enabled: unknown) => read(routes.settingsPut(json("/api/v1/settings/mcp-connect", { enabled }, {}, "PUT")))
    const end = (id: string) => read(routes.end(new NextRequest(`https://app.leaddrivecrm.org/x/${id}`, { method: "DELETE" }), { params: Promise.resolve({ id }) } as never))
    as("rauf")
    expect([(await settings()).status, (await turn(false)).status]).toEqual([403, 403])

    as("admin", OTHER)
    expect((await settings()).body.data.connections).toEqual([])
    as("admin")
    const seen = (await settings()).body.data
    expect(seen).toMatchObject({ opened: true, enabled: true, write: false, address: "https://app.leaddrivecrm.org/api/mcp", connections: [{ person: "leyla", app: "claude", calls: 1, canWrite: false }] })
    const id = seen.connections[0].id
    as("rauf")
    expect((await end(id)).status).toBe(403)
    as("admin", OTHER)
    expect((await end(id)).status).toBe(404)
    expect((await rpc(access_token, "tools/list")).status).toBe(200)
    as("admin")
    expect((await end(id)).status).toBe(200)
    expect((await rpc(access_token, "tools/list")).status).toBe(401)

    await company({ settings: { ...ON, invoice: { companyName: "stays" } } })
    expect((await turn("yes")).status).toBe(400)
    expect((await turn(false)).status).toBe(200)
    expect((await settings()).body.data.enabled).toBe(false)
    expect((await bypass(() => prisma.organization.findUnique({ where: { id: ORG } }))).settings).toMatchObject({ invoice: { companyName: "stays" } })

    const log = JSON.stringify(await bypass(() => prisma.auditLog.findMany({ where: { organizationId: ORG } })))
    for (const action of ["mcp_connect", "mcp_read", "mcp_disconnect", "mcp_turned_off"]) expect(log).toContain(action)
    expect(log).not.toContain("a secret question")
  })

  it("speaks the version without a handshake, and ends when the program says goodbye", async () => {
    const { access_token } = await connect("rauf")
    const version = "2026-07-28"
    const modern = (method: string, params: Record<string, unknown> = {}, headers: Record<string, string> = {}) => rpc(access_token, method,
      { ...params, _meta: { "io.modelcontextprotocol/protocolVersion": version } }, { "mcp-protocol-version": version, "mcp-method": method, ...headers })
    expect((await modern("server/discover")).body.result).toMatchObject({ resultType: "complete", supportedVersions: [version], cacheScope: "private" })
    expect((await modern("tools/call", { name: "about_connection" }, { "mcp-name": "about_connection" })).body.result).toMatchObject({ resultType: "complete", isError: false })
    expect((await modern("tools/call", { name: "about_connection" }, { "mcp-name": "list_deals" })).body.error.code).toBe(-32020)
    expect(await modern("resources/list")).toMatchObject({ status: 404, body: { error: { code: -32601 } } })
    expect((await rpc(access_token, "tools/list", { _meta: { "io.modelcontextprotocol/protocolVersion": "2030-01-01" } })).body.error.code).toBe(-32022)
    expect((await rpc(access_token, "tools/list", {}, { origin: "https://evil.example" })).status).toBe(403)
    expect((await read(routes.mcp(json("/api/mcp", { jsonrpc: "2.0", method: "notifications/initialized" }, { authorization: `Bearer ${access_token}` })))).status).toBe(202)

    expect((await read(routes.revoke(form("/api/mcp/revoke", { token: access_token })))).status).toBe(200)
    expect((await rpc(access_token, "tools/list")).status).toBe(401)
    expect((await read(routes.revoke(form("/api/mcp/revoke", { token: `${access_token}x` })))).status).toBe(200)
  })

  describe("creating", () => {
    const WRITE = { mcpConnect: { enabled: true, write: true }, invoice: { defaultCurrency: "AZN" } }
    const counts = async () => bypass(async () => ({ tasks: await prisma.task.count(), notes: await prisma.activity.count(), leads: await prisma.lead.count(), writes: await prisma.mcpWrite.count() }))
    const ask = async (token: string, name: string, args: Record<string, unknown>) => tool(token, name, args)
    const twice = async (token: string, name: string, args: Record<string, unknown>) => {
      const first = await ask(token, name, args)
      expect(first.isError, first.text).toBe(false)
      expect(first.data.created).toBe(false)
      return { first: first.data, second: await ask(token, name, { ...args, confirmation: first.data.confirmation }) }
    }
    beforeEach(async () => {
      await company({ settings: WRITE })
      await bypass(async () => { await prisma.mcpWrite.deleteMany({}); await prisma.task.deleteMany({}); await prisma.activity.deleteMany({}); await prisma.lead.deleteMany({}) })
    })

    it("is offered only when the company, the person and their role all allow it", async () => {
      const NAMES = [
        "create_task", "add_note", "create_lead", "create_contact", "create_company", "create_deal", "update_task", "update_lead", "update_deal",
        "update_contact", "update_company", "create_meeting", "move_meeting", "create_quote", "create_invoice", "create_contract",
        "create_ticket", "update_ticket", "add_ticket_note", "add_task_comment", "add_checklist_items", "update_checklist_item", "cancel_meeting", "update_meeting_result",
      ]
      const reader = await connect("rauf")
      expect(reader.scope).toBe("crm:read")
      expect(await names(reader.access_token)).not.toEqual(expect.arrayContaining(["create_task"]))
      expect((await ask(reader.access_token, "create_task", { title: "x" })).error.code).toBe(-32602)

      const writer = await connect("rauf", ORG, true)
      expect(writer.scope).toBe("crm:read crm:write")
      expect(await names(writer.access_token)).toEqual(expect.arrayContaining(NAMES))
      const offered = (await rpc(writer.access_token, "tools/list")).body.result.tools as Array<{ name: string; annotations: Record<string, unknown> }>
      for (const one of offered) expect(one.annotations.readOnlyHint, one.name).toBe(!NAMES.includes(one.name))
      // The company takes it back: the same connection reads on and creates nothing.
      await company({ settings: ON })
      expect((await ask(writer.access_token, "create_task", { title: "x" })).error.code).toBe(-32602)
      expect((await tool(writer.access_token, "list_deals")).isError).toBe(false)
      // Ticked while the company does not allow it: a reader, also after the company allows.
      const early = await connect("leyla", ORG, true)
      await company({ settings: WRITE })
      expect(await names(early.access_token)).not.toContain("create_task")

      await person("aysel", { role: "viewer" })
      expect((await names((await connect("aysel", ORG, true)).access_token)).filter((name) => NAMES.includes(name))).toEqual(["add_task_comment"]) // as on the screen: whoever sees a task writes in it
      await person("aysel", { role: "sales" })
      expect(await names((await connect("nosales", ORG, true)).access_token)).not.toContain("create_lead")
    })

    it("writes nothing until the person confirms, then exactly what was shown, and once", async () => {
      const { access_token } = await connect("rauf", ORG, true)
      const deal = await bypass(() => prisma.deal.findFirst({ where: { organizationId: ORG, assignedTo: `leyla-${ORG}` } }))
      const args = { title: "Call back", dueDate: "2099-01-05", assignee: "leyla", entity: "deal", id: deal.id }
      const first = await ask(access_token, "create_task", args)
      expect(first.data.wouldCreate).toMatchObject({ task: "Call back", due: "2099-01-05", for: "leyla", about: `deal: ${deal.name}` })
      expect(await counts()).toEqual({ tasks: 0, notes: 0, leads: 0, writes: 0 })

      const { confirmation } = first.data
      for (const other of [{ ...args, title: "Something else" }, { ...args, assignee: "aysel" }]) {
        expect((await ask(access_token, "create_task", { ...other, confirmation })).text).toContain("not for these details")
      }
      expect((await ask(access_token, "create_task", { ...args, confirmation: `${confirmation}x` })).isError).toBe(true)
      const elsewhere = await connect("rauf", ORG, true)
      expect((await ask(elsewhere.access_token, "create_task", { ...args, confirmation })).isError).toBe(true)
      expect((await counts()).tasks).toBe(0)

      const pressed = await Promise.all([ask(access_token, "create_task", { ...args, confirmation }), ask(access_token, "create_task", { ...args, confirmation })])
      const again = await ask(access_token, "create_task", { ...args, confirmation })
      expect(again.isError, again.text + pressed.map((one) => one.text).join()).toBe(false)
      expect(again.data).toMatchObject({ created: true, alreadyCreated: true, type: "task" })
      for (const one of pressed.filter((answer) => !answer.isError)) expect(one.data.id).toBe(again.data.id)
      expect(await counts()).toMatchObject({ tasks: 1, writes: 1 })
      const task = await bypass(() => prisma.task.findFirst({}))
      expect(task).toMatchObject({ organizationId: ORG, title: "Call back", assignedTo: `leyla-${ORG}`, createdBy: `rauf-${ORG}`, relatedType: "deal", relatedId: deal.id })
      expect(again.data.href).toBe(`https://app.leaddrivecrm.org/tasks/${task.id}`)
      expect(JSON.stringify(await bypass(() => prisma.auditLog.findMany({ where: { entityId: task.id } })))).toContain("mcp_write")
    })

    it("lets a preview go out of date, and stops at the day's limit", async () => {
      const { access_token } = await connect("rauf", ORG, true)
      const old = (await ask(access_token, "create_task", { title: "Late" })).data.confirmation
      vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 16 * 60_000 })
      try { expect((await ask(access_token, "create_task", { title: "Late", confirmation: old })).text).toContain("out of date") } finally { vi.useRealTimers() }
      const me = await bypass(() => prisma.mcpConnection.findFirst({ orderBy: { createdAt: "desc" } }))
      await bypass(() => prisma.mcpWrite.createMany({ data: Array.from({ length: 100 }, (_, n) => ({ organizationId: ORG, id: `w${n}`, connectionId: me.id, userId: `rauf-${ORG}`, tool: "create_task" })) }))
      expect((await twice(access_token, "create_task", { title: "One more" })).second.text).toContain("Enough has been created")
      expect((await counts()).tasks).toBe(0)
    })

    it("writes a note only on a record this person sees and may change", async () => {
      const { access_token } = await connect("leyla", ORG, true)
      const [mine, colleagues, foreign] = await bypass(() => Promise.all([
        prisma.deal.findFirst({ where: { organizationId: ORG, assignedTo: `leyla-${ORG}` } }), prisma.deal.findFirst({ where: { organizationId: ORG, assignedTo: `aysel-${ORG}` } }),
        prisma.deal.findFirst({ where: { organizationId: OTHER } }),
      ]))
      for (const id of [colleagues.id, foreign.id]) {
        for (const [name, args] of [["add_note", { subject: "Hello" }], ["create_task", { title: "Hello" }]] as const) {
          expect((await ask(access_token, name, { ...args, entity: "deal", id })).text, name).toBe("RECORD_NOT_FOUND")
        }
      }
      const { second } = await twice(access_token, "add_note", { entity: "deal", id: mine.id, kind: "call", subject: "Agreed to meet", text: "On Friday" })
      expect(second.data).toMatchObject({ created: true, href: `https://app.leaddrivecrm.org/deals/${mine.id}` })
      expect(await bypass(() => prisma.activity.findFirst({}))).toMatchObject({ organizationId: ORG, type: "call", subject: "Agreed to meet", relatedType: "deal", relatedId: mine.id, createdBy: `leyla-${ORG}` })
    })

    it("creates a lead, warns of one already there, and does not tell whose number it is to who may not know", async () => {
      const { access_token } = await connect("leyla", ORG, true)
      const args = { contactName: "Anar", phone: "+994501234567" }
      expect((await twice(access_token, "create_lead", args)).second.data).toMatchObject({ created: true, type: "lead" })
      expect(await bypass(() => prisma.lead.findFirst({}))).toMatchObject({ organizationId: ORG, contactName: "Anar", assignedTo: `leyla-${ORG}` })
      expect((await ask(access_token, "create_lead", args)).data.warning).toContain("already in the CRM")
      await company({ settings: { ...WRITE, hideCustomerPhoneForOperators: true } })
      const hidden = await twice(access_token, "create_lead", { ...args, contactName: "Second" })
      expect(hidden.first.warning).toBeUndefined()
      expect(hidden.second.data, hidden.second.text).toMatchObject({ created: true })
      expect((await ask(access_token, "create_lead", { contactName: "X", status: "converted" })).isError).toBe(true)
    })

    it("keeps to the role's rights on fields, and a refused press may be corrected", async () => {
      await bypass(() => prisma.fieldPermission.createMany({ data: [
        { organizationId: ORG, roleId: "manager", entityType: "lead", fieldName: "interest", access: "visible" }] }))
      try {
        const { access_token } = await connect("rauf", ORG, true)
        const { second } = await twice(access_token, "create_lead", { contactName: "Anar", interest: "closed to managers" })
        expect(second.isError, second.text).toBe(true)
        expect(await counts()).toMatchObject({ leads: 0, writes: 0 })
      } finally { await bypass(() => prisma.fieldPermission.deleteMany({})) }
    })

    it("asks which colleague is meant instead of guessing", async () => {
      const { access_token } = await connect("rauf", ORG, true)
      expect((await ask(access_token, "create_task", { title: "x", assignee: "a" })).text).toContain("Several colleagues")
      expect((await ask(access_token, "create_task", { title: "x", assignee: "nobody-such" })).text).toContain("No colleague")
      expect((await ask(access_token, "create_task", { title: "x", assignee: "nda" })).text).toContain("No colleague")
    })

    it("needs the first switch, and is not brought back by it", async () => {
      as("admin")
      const turn = (body: unknown) => read(routes.settingsPut(json("/api/v1/settings/mcp-connect", body, {}, "PUT")))
      expect((await turn({ enabled: true, write: true })).body.data).toEqual({ enabled: true, write: true, closed: [] })
      expect((await turn({ enabled: false })).body.data).toEqual({ enabled: false, write: false, closed: [] })
      expect((await turn({ enabled: true })).body.data).toEqual({ enabled: true, write: false, closed: [] })
      expect((await turn({ enabled: true, write: "yes" })).status).toBe(400)
    })

    describe("records, meetings and drafts", () => {
      const COMPANY = "company-mcp"
      const day = (ahead: number) => new Date(Date.now() + ahead * 86_400_000).toISOString().slice(0, 10)
      const calls: string[] = []
      const realFetch = globalThis.fetch
      const one = (model: string, where: Record<string, unknown> = {}) => bypass(() => (prisma as unknown as Record<string, { findFirst(args: unknown): Promise<unknown> }>)[model].findFirst({ where: { organizationId: ORG, ...where } }))
      const deal = (owner = "leyla") => one("deal", { assignedTo: `${owner}-${ORG}` })
      const write = async (token: string, name: string, args: Record<string, unknown>) => {
        const first = await ask(token, name, args)
        expect(first.isError, first.text).toBe(false)
        const second = await ask(token, name, { ...args, confirmation: first.data.confirmation })
        expect(second.isError, second.text).toBe(false)
        return { shown: first.data.wouldChange ?? first.data.wouldCreate, warning: first.data.warning as string | undefined, confirmation: first.data.confirmation as string, made: second.data }
      }

      beforeAll(async () => {
        for (const key of ["ANTHROPIC_API_KEY", "OPENAI_API_KEY", "GEMINI_API_KEY"]) process.env[key] = "platform-key-that-must-not-be-used" // gitleaks:allow — synthetic
        globalThis.fetch = (async (input: unknown) => { calls.push(String(input instanceof Request ? input.url : input)); throw new Error("no network in this test") }) as typeof fetch
        await bypass(async () => {
          await prisma.company.create({ data: { id: COMPANY, organizationId: ORG, name: "Nur MMC", phone: "+994501110000", voen: "1234567890", address: "Bakı, Nizami 1", director: "Anar Quliyev" } })
          await prisma.pipeline.create({ data: { id: "pipe-mcp", organizationId: ORG, name: "Sales", isDefault: true, isActive: true } })
          for (const [sortOrder, name] of ["LEAD", "PROPOSAL", "NEGOTIATION", "WON", "LOST"].entries()) {
            await prisma.pipelineStage.create({ data: { organizationId: ORG, pipelineId: "pipe-mcp", name, displayName: name, sortOrder, isWon: name === "WON", isLost: name === "LOST" } })
          }
          await prisma.product.createMany({ data: [
            { organizationId: ORG, name: "Camera", price: 25, currency: "AZN", billingPeriod: "month", unit: "camera", priceMode: "tiered", priceTiers: [{ from: 1, price: 25 }, { from: 6, price: 20 }] },
            { organizationId: ORG, name: "Setup", price: 300, currency: "AZN", billingPeriod: "once" }, { organizationId: ORG, name: "1C bridge", price: 0, currency: "AZN", priceMode: "on_request" },
            { organizationId: OTHER, name: "Foreign product", price: 1, currency: "AZN" },
          ] })
          const weekly = Object.fromEntries(["0", "1", "2", "3", "4", "5", "6"].map((name) => [name, [{ start: "09:00", end: "18:00" }]]))
          await prisma.bookingPage.create({ data: { id: "page-mcp", organizationId: ORG, slug: "mcp-visit", title: "Consultation", durationMinutes: 60, bufferMinutes: 0, minNoticeMinutes: 0, maxDaysAhead: 60, weekly, hostIds: [`leyla-${ORG}`, `aysel-${ORG}`], isActive: true } })
        })
      }, 60_000)
      afterAll(() => { globalThis.fetch = realFetch })

      it("changes a deal as «was → becomes», once, and says so again when asked again", async () => {
        const { access_token } = await connect("leyla", ORG, true)
        const mine = await deal()
        await bypass(() => prisma.deal.update({ where: { id: mine.id }, data: { pipelineId: "pipe-mcp" } }))
        const args = { id: mine.id, amount: 250, stage: "Danışıqlar" }
        const named = await ask(access_token, "update_deal", { ...args, stage: "no such stage" })
        expect(named.text).toContain("No stage")
        const { shown, made, confirmation } = await write(access_token, "update_deal", { ...args, stage: "NEGOTIATION" })
        expect(shown).toMatchObject({ deal: mine.name, valueAmount: "100 → 250" })
        expect(shown.stage).toContain("→")
        expect(made).toMatchObject({ changed: true, type: "deal", id: mine.id, href: `https://app.leaddrivecrm.org/deals/${mine.id}` })
        expect(await deal()).toMatchObject({ stage: "NEGOTIATION" })
        // The answer was lost on the way and the assistant sends the same again: nothing happens twice, and it is told so.
        expect((await ask(access_token, "update_deal", { ...args, stage: "NEGOTIATION", confirmation })).data).toMatchObject({ changed: true, alreadyChanged: true, id: mine.id })
        expect((await ask(access_token, "update_deal", { id: mine.id, amount: 250 })).text).toContain("Nothing would change")
      })

      it("does not write over what somebody changed after the preview", async () => {
        const { access_token } = await connect("leyla", ORG, true)
        const mine = await deal()
        const args = { id: mine.id, notes: "From the assistant" }
        const first = await ask(access_token, "update_deal", args)
        await bypass(() => prisma.deal.update({ where: { id: mine.id }, data: { notes: "By hand meanwhile" } }))
        expect((await ask(access_token, "update_deal", { ...args, confirmation: first.data.confirmation })).text).toContain("has changed since it was shown")
        expect(await deal()).toMatchObject({ notes: "By hand meanwhile" })
        expect((await counts()).writes).toBe(0)
      })

      it("leaves winning a deal to the CRM, and asks why one was lost", async () => {
        const { access_token } = await connect("leyla", ORG, true)
        const mine = await deal()
        for (const stage of ["WON", "won", "Qazanıldı"]) expect((await ask(access_token, "update_deal", { id: mine.id, stage })).text, stage).toMatch(/marked won in the CRM|No stage/)
        expect((await ask(access_token, "update_deal", { id: mine.id, stage: "WON" })).text).toContain("marked won in the CRM")
        expect((await ask(access_token, "update_deal", { id: mine.id, stage: "LOST" })).text).toContain("why the deal was lost")
        expect((await deal()).stage).toBe("NEGOTIATION")
      })

      it("changes only a record of this person's own list, and only fields their role may write", async () => {
        const { access_token } = await connect("leyla", ORG, true)
        const foreign = await bypass(() => prisma.deal.findFirst({ where: { organizationId: OTHER } }))
        for (const id of [(await deal("aysel")).id, foreign.id]) expect((await ask(access_token, "update_deal", { id, notes: "x" })).text).toBe("RECORD_NOT_FOUND")
        const theirs = await bypass(() => prisma.contact.findFirst({ where: { organizationId: OTHER } }))
        expect((await ask(access_token, "update_contact", { id: theirs.id, position: "x" })).text).toBe("RECORD_NOT_FOUND")
        await bypass(() => prisma.fieldPermission.create({ data: { organizationId: ORG, roleId: "sales", entityType: "company", fieldName: "address", access: "visible" } }))
        try {
          expect((await ask(access_token, "update_company", { id: COMPANY, address: "Elsewhere" })).text).toContain("not editable: address")
          expect((await write(access_token, "update_company", { id: COMPANY, city: "Bakı" })).made).toMatchObject({ changed: true })
        } finally { await bypass(() => prisma.fieldPermission.deleteMany({})) }
        expect(await one("company", { id: COMPANY })).toMatchObject({ city: "Bakı", address: "Bakı, Nizami 1" })
      })

      it("keeps the other records going: a contact, a company, a deal, a lead, a task", async () => {
        const { access_token } = await connect("leyla", ORG, true)
        const contact = (await write(access_token, "create_contact", { fullName: "Günel Əliyeva", email: "gunel@nur.example", companyId: COMPANY })).made
        expect(await one("contact", { id: contact.id })).toMatchObject({ fullName: "Günel Əliyeva", companyId: COMPANY })
        expect((await write(access_token, "update_contact", { id: contact.id, position: "Director" })).shown).toMatchObject({ contact: "Günel Əliyeva", position: "Director" })
        const twin = await ask(access_token, "create_company", { name: "Nur Group" })
        expect(twin.data.warning).toBeUndefined()
        expect((await ask(access_token, "create_company", { name: "Nur MMC" })).data.warning).toContain("Nur MMC")
        const made = (await write(access_token, "create_deal", { name: "Cameras", amount: 500, companyId: COMPANY, contactId: contact.id })).made
        expect(await one("deal", { id: made.id })).toMatchObject({ name: "Cameras", stage: "LEAD", pipelineId: "pipe-mcp", assignedTo: `leyla-${ORG}`, companyId: COMPANY })
        const lead = (await write(access_token, "create_lead", { contactName: "Kamran" })).made
        await write(access_token, "update_lead", { id: lead.id, status: "contacted" })
        expect(await one("lead", { id: lead.id })).toMatchObject({ status: "contacted" })
        expect((await ask(access_token, "update_lead", { id: lead.id, status: "converted" })).isError).toBe(true)
        const task = (await write(access_token, "create_task", { title: "Call" })).made
        await write(access_token, "update_task", { id: task.id, status: "done" })
        expect(await one("task", { id: task.id })).toMatchObject({ status: "completed" })
        await bypass(() => prisma.deal.delete({ where: { id: made.id } }))
      })

      it("drafts a quote at the catalog's prices and does not send it", async () => {
        const { access_token } = await connect("leyla", ORG, true)
        const found = (await tool(access_token, "find_products")).data
        expect(found.products.map((row: { name: string }) => row.name)).toEqual(["1C bridge", "Camera", "Setup"])
        const { shown, made } = await write(access_token, "create_quote", { companyId: COMPANY, lines: [{ product: "camera", quantity: 8 }, { product: "Setup" }, { name: "Training", unitPrice: 50 }], termMonths: 12 })
        // 8 cameras go at 20 for all: (8×20×12 + 300 + 50) with 18% VAT.
        expect(shown).toMatchObject({ "quote for": "company: Nur MMC", "line 1": "Camera — 8 × 20.00 AZN a month", VAT: "18% on top", total: `${((160 * 12 + 350) * 1.18).toFixed(2)} AZN over 12 months, VAT included` })
        const quote = await bypass(() => prisma.quote.findFirst({ where: { id: made.id }, include: { lineItems: true } }))
        expect(quote).toMatchObject({ organizationId: ORG, status: "draft", sentAt: null, companyId: COMPANY, createdBy: `leyla-${ORG}` })
        expect(Number(quote.totalAmount)).toBeCloseTo((160 * 12 + 350) * 1.18, 2)
        expect(quote.lineItems).toHaveLength(3)
        expect((await ask(access_token, "create_quote", { companyId: COMPANY, lines: [{ product: "1C" }] })).text).toContain("no price of its own")
        expect((await ask(access_token, "create_quote", { companyId: COMPANY, lines: [{ product: "Foreign" }] })).text).toContain("Nothing called")
        expect((await ask(access_token, "create_quote", { companyId: COMPANY, dealId: "x", lines: [{ product: "Setup" }] })).text).toContain("exactly one")
      })

      it("drafts an invoice only for whom the CRM lets draw one up", async () => {
        const seller = await connect("leyla", ORG, true)
        expect(await names(seller.access_token)).not.toEqual(expect.arrayContaining(["create_invoice"]))
        expect(await names(seller.access_token)).not.toEqual(expect.arrayContaining(["create_contract"]))
        const { access_token } = await connect("rauf", ORG, true)
        const { shown, made } = await write(access_token, "create_invoice", { companyId: COMPANY, title: "Setup of cameras", lines: [{ product: "Setup", quantity: 2 }] })
        expect(shown).toMatchObject({ total: "708.00 AZN", state: "a draft, not sent" })
        expect(await one("invoice", { id: made.id })).toMatchObject({ status: "draft", companyId: COMPANY, voen: "1234567890", sentAt: null })
        expect(Number((await one("invoice", { id: made.id })).totalAmount)).toBe(708)
      })

      it("drafts a contract from a template, saying what is still missing", async () => {
        await company({ settings: { ...WRITE, invoice: { defaultCurrency: "AZN", companyName: "Biz MMC", companyVoen: "1112223334", companyAddress: "Bakı", signerName: "Rauf Həsənov", signerTitle: "Direktor" } } })
        const { access_token } = await connect("rauf", ORG, true)
        const args = { companyId: COMPANY, date: "2099-01-05", endDate: "2099-12-31", amount: 1200 }
        expect((await ask(access_token, "create_contract", { ...args, template: "no such" })).text).toContain("contract templates")
        const blank = await ask(access_token, "create_contract", { ...args, template: "Xidmət müqaviləsi" })
        expect(blank.text).toContain("still needs")
        const { shown, made } = await write(access_token, "create_contract", { ...args, template: "Xidmət müqaviləsi", answers: Object.fromEntries([...blank.text.matchAll(/(?:needs: |; )([a-z_]+)/g)].map((match) => [match[1], "Kamera xidməti"])) })
        expect(shown).toMatchObject({ "contract with": "Nur MMC", amount: "1200.00 AZN", until: "2099-12-31" })
        expect(await one("contract", { id: made.id })).toMatchObject({ status: "draft", companyId: COMPANY, contractNumber: shown.number, signedAt: null })
        expect((await one("contract", { id: made.id })).renderedBody).toContain("Kamera xidməti")
      })

      it("books and moves a meeting on the free time, and tells the customer nothing", async () => {
        const { access_token } = await connect("leyla", ORG, true)
        const [first, second] = [day(3), day(4)]
        const free = (await tool(access_token, "meeting_times", { service: "consult", day: first })).data
        expect(free.free[0]).toEqual({ at: "09:00", with: ["leyla"] })
        expect((await tool(access_token, "meeting_times", { service: "massage", day: first })).text).toContain("Consultation")
        const contact = await bypass(() => prisma.contact.findFirst({ where: { organizationId: ORG, phone: "+994501112233" } }))
        const args = { service: "Consultation", startsAt: `${first}T11:00`, contactId: contact.id }
        expect((await ask(access_token, "create_meeting", { ...args, startsAt: `${first}T20:00` })).text).toContain("not free")
        const { shown, warning, made } = await write(access_token, "create_meeting", args)
        expect(shown).toMatchObject({ meeting: "Consultation", when: `${first}T11:00 (Asia/Baku)`, customer: contact.fullName })
        expect(warning).toContain("not told")
        const row = await one("booking", { id: made.id })
        expect(row).toMatchObject({ hostUserId: `leyla-${ORG}`, contactId: contact.id, status: "confirmed", source: "staff", email: null })
        expect(row.startsAt.toISOString()).toBe(`${first}T07:00:00.000Z`)
        expect((await ask(access_token, "create_meeting", args)).text).toContain("not free")

        const moved = await write(access_token, "move_meeting", { id: made.id, startsAt: `${second}T10:00` })
        expect(moved.shown.when).toBe(`${first}T11:00 → ${second}T10:00 (Asia/Baku)`)
        expect((await one("booking", { id: made.id })).startsAt.toISOString()).toBe(`${second}T06:00:00.000Z`)
        expect((await tool(access_token, "list_meetings", { dateFrom: second })).data.meetings).toEqual([expect.objectContaining({ id: made.id, starts: `${second}T10:00`, customer: contact.fullName, with: "leyla" })])
        const effects = await bypass(() => prisma.effectOutbox.findMany({ select: { effectType: true, destination: true } }))
        expect(effects.length).toBeGreaterThan(0)
        expect(effects.filter((effect: { destination: string }) => effect.destination === "customer")).toEqual([])
        // Somebody else's meeting is not hers to see or move.
        const other = await connect("aysel", ORG, true)
        expect((await tool(other.access_token, "list_meetings", { dateFrom: second })).data.meetings).toEqual([])
        expect((await ask(other.access_token, "move_meeting", { id: made.id, startsAt: `${second}T12:00` })).text).toBe("RECORD_NOT_FOUND")
      })

      it("shows no old phone, and no hour taken for one, where phones are hidden", async () => {
        await company({ settings: { ...WRITE, hideCustomerPhoneForOperators: true } })
        const { access_token } = await connect("leyla", ORG, true)
        const preview = await ask(access_token, "update_company", { id: COMPANY, phone: "+994502223344" })
        expect(preview.text).not.toContain("1110000")
        expect((await tool(access_token, "list_meetings", { dateFrom: day(4) })).data.meetings[0].starts).toBe(`${day(4)}T10:00`)
      })

      it("opens a ticket, changes it and notes in it, and leaves to the CRM what writes to the customer", async () => {
        const { access_token } = await connect("rauf", ORG, true)
        const opened = await write(access_token, "create_ticket", { subject: "The till is silent", priority: "high", companyId: COMPANY, assignee: "leyla" })
        expect(opened.shown).toMatchObject({ ticket: "The till is silent", company: "Nur MMC", for: "leyla", priority: "high" })
        const { id } = opened.made
        expect(await one("ticket", { id })).toMatchObject({ companyId: COMPANY, assignedTo: `leyla-${ORG}`, priority: "high", createdBy: `rauf-${ORG}` })

        const edited = await write(access_token, "update_ticket", { id, status: "waiting", priority: "medium" })
        expect(edited.shown).toMatchObject({ priority: "high → medium" })
        expect(await one("ticket", { id })).toMatchObject({ status: "waiting", priority: "medium" })
        for (const status of ["resolved", "closed"]) expect((await ask(access_token, "update_ticket", { id, status })).isError, status).toBe(true)

        await write(access_token, "add_ticket_note", { id, text: "Waiting for the spare part" })
        expect(await bypass(() => prisma.ticketComment.findMany({ where: { ticketId: id } }))).toEqual([expect.objectContaining({ comment: "Waiting for the spare part", isInternal: true })])
        expect(await one("ticket", { id })).toMatchObject({ firstResponseAt: null })

        await bypass(() => prisma.ticket.update({ where: { id }, data: { tags: ["whatsapp"] } }))
        expect((await ask(access_token, "update_ticket", { id, status: "open" })).text).toContain("WhatsApp")
        expect((await ask(access_token, "update_ticket", { id, priority: "low" })).isError).toBe(false)

        const foreign = await bypass(() => prisma.ticket.create({ data: { organizationId: OTHER, ticketNumber: "TK-X", subject: "Foreign ticket" } }))
        for (const [name, args] of [["update_ticket", { priority: "low" }], ["add_ticket_note", { text: "x" }]] as const) expect((await ask(access_token, name, { id: foreign.id, ...args })).text).toBe("RECORD_NOT_FOUND")
      })

      it("reads a board's cards by column, puts a task on it and moves it, for its own people only", async () => {
        await company({ modules: { ...OPEN, boards: true } })
        await bypass(async () => {
          await prisma.division.createMany({ data: [{ id: "board-1", organizationId: ORG, key: "MKT", name: "Marketing" }, { id: "board-2", organizationId: ORG, key: "DSG", name: "Design" }, { id: "board-x", organizationId: OTHER, key: "FRG", name: "Foreign board" }] })
          await prisma.boardColumn.createMany({ data: ["board-1", "board-2"].flatMap((divisionId) => [["new", "New task", "todo"], ["work", "In work", "in_progress"], ["check", "On check", "review"]].map(([key, label, mapsToStatus], sortOrder) => ({ organizationId: ORG, divisionId, key, label, mapsToStatus, sortOrder }))) })
        })
        const { access_token } = await connect("admin", ORG, true)
        const { shown, made } = await write(access_token, "create_task", { title: "Banner for the shop", board: "Marketing" })
        expect(shown).toMatchObject({ task: "Banner for the shop", board: "Marketing" })
        expect(await one("task", { id: made.id })).toMatchObject({ divisionId: "board-1", status: "todo" })
        const moved = await write(access_token, "update_task", { id: made.id, column: "On check" })
        expect(moved.shown).toMatchObject({ boardColumnKey: "New task → On check" })
        expect(await one("task", { id: made.id })).toMatchObject({ boardColumnKey: "check", status: "review" })
        const cards = (await section(access_token, "tasks", { filters: { divisionId: "board-1" } })).data.data
        expect(cards.tasks).toEqual([expect.objectContaining({ id: made.id, title: "Banner for the shop", boardColumnKey: "check" })])
        const other = await write(access_token, "update_task", { id: made.id, board: "Design" })
        expect(other.shown).toMatchObject({ divisionId: "Marketing → Design" })
        expect(await one("task", { id: made.id })).toMatchObject({ divisionId: "board-2", boardColumnKey: "check" })
        for (const [name, args, said] of [
          ["create_task", { title: "x", board: "Foreign board" }, "Nothing called"], ["update_task", { id: made.id, column: "Nowhere" }, "Nothing called"], ["update_task", { id: made.id, column: "On check" }, "already"],
        ] as const) expect((await ask(access_token, name, args)).text, said).toContain(said)

        // A person without a place on the board neither sees its cards nor puts a task there.
        const outsider = await connect("leyla", ORG, true)
        expect((await ask(outsider.access_token, "create_task", { title: "x", board: "Design" })).text).toContain("Nothing called")
        expect((await section(outsider.access_token, "tasks", { filters: { divisionId: "board-2" } })).data.data.tasks).toEqual([])
      })

      it("draws up a stock document as a draft: no goods move, and what is missing is asked", async () => {
        await company({ modules: { ...OPEN, warehouse: true } })
        await bypass(async () => {
          await prisma.erpLegalEntity.create({ data: { organizationId: ORG, id: "firm", shortName: "Nur", name: "NUR TEST MMC", prefix: "NR" } })
          await prisma.erpWarehouse.createMany({ data: [{ organizationId: ORG, id: "main", code: "00-000901", name: "Main warehouse" }, { organizationId: ORG, id: "shop", code: "00-000902", name: "Shop" }, { organizationId: OTHER, id: "alien", code: "00-000901", name: "Alien place" }] })
          await prisma.product.createMany({ data: [{ organizationId: ORG, name: "Cable 3m", sku: "CB-3", price: 5, unit: "pcs" }, { organizationId: ORG, name: "Cable 5m", sku: "CB-5", price: 7, unit: "pcs" }] })
        })
        const { access_token } = await connect("admin", ORG, true)
        const receipt = { kind: "receipt", warehouse: "main", counterpartyId: COMPANY, lines: [{ item: "CB-3", quantity: 10, price: 4 }] }
        const { shown, made } = await write(access_token, "create_stock_document", receipt)
        expect(shown).toMatchObject({ organization: "NUR TEST MMC", supplier: "Nur MMC", "line 1": "Cable 3m × 10 pcs at 4", total: "47.20, VAT added on top" })
        expect(made).toMatchObject({ created: true, type: "erp_document_receipt", href: `https://app.leaddrivecrm.org/warehouse/receipts/${made.id}` })
        expect(await one("erpDocument", { id: made.id })).toMatchObject({ kind: "receipt", state: "draft", authorId: `admin-${ORG}`, postingNo: 0 })
        const card = await section(access_token, "warehouse/documents/[kind]/[id]", { id: `receipt/${made.id}` })
        expect(card.isError, card.text).toBe(false)
        expect(card.text).toContain("Cable 3m")
        for (const id of [made.id, `receipt/${made.id}/x`, "receipt/.."]) expect((await section(access_token, "warehouse/documents/[kind]/[id]", { id })).text, id).toContain("give its id as kind/id")
        const moved = await write(access_token, "create_stock_document", { kind: "transfer", warehouse: "Main warehouse", toWarehouse: "Shop", lines: [{ item: "Cable 5m", quantity: 2 }] })
        expect(moved.warning).toContain("Not enough")
        expect(await bypass(() => prisma.erpDocument.count({ where: { organizationId: ORG, state: { not: "draft" } } }))).toBe(0)

        for (const [args, said] of [
          [{ ...receipt, lines: [{ item: "Cable", quantity: 1, price: 1 }] }, "Several match"], [{ ...receipt, lines: [{ item: "CB-3", quantity: 1 }] }, "price of each item"],
          [{ ...receipt, counterpartyId: undefined }, "other side"], [{ ...receipt, warehouse: "Alien place" }, "Nothing called"], [{ ...receipt, lines: [{ item: "Foreign product", quantity: 1, price: 1 }] }, "Nothing called"],
          [{ kind: "transfer", warehouse: "Shop", toWarehouse: "Shop", lines: receipt.lines.map(({ item, quantity }) => ({ item, quantity })) }, "warehouse they are on"],
        ] as const) expect((await ask(access_token, "create_stock_document", args)).text, said).toContain(said)

        expect(await names((await connect("leyla", ORG, true)).access_token)).not.toContain("create_stock_document")
        // Whoever sees no purchase prices names none and is shown none; whoever only sells draws up no receipt.
        const profile = (erpProfile: string | null) => bypass(() => prisma.user.update({ where: { id: `rauf-${ORG}` }, data: { erpProfile } }))
        await profile("storekeeper")
        const keeper = await connect("rauf", ORG, true)
        expect((await ask(keeper.access_token, "create_stock_document", receipt)).text).toContain("not shown to this person")
        const blind = await write(keeper.access_token, "create_stock_document", { ...receipt, lines: [{ item: "CB-3", quantity: 1 }] })
        expect(blind.shown).toMatchObject({ "line 1": "Cable 3m × 1 pcs", prices: "from the items' cards" })
        expect(blind.shown).not.toHaveProperty("total")
        await profile("sales")
        expect((await ask(keeper.access_token, "create_stock_document", receipt)).text).toContain("may not write")
        await profile("viewer")
        expect(await names(keeper.access_token)).not.toContain("create_stock_document")
        await profile(null)
        await company({ modules: { ...OPEN, warehouse: true }, settings: { ...WRITE, mcpConnect: { enabled: true, write: true, closed: ["warehouse"] } } })
        expect(await names(access_token)).not.toContain("create_stock_document")
      })

      it("plans a route as a draft of which the employee is not told", async () => {
        await company({ modules: { ...OPEN, mtm: true, "route-field": true } })
        await bypass(async () => {
          await prisma.mtmAgent.createMany({ data: [{ id: "agent-1", organizationId: ORG, name: "Nigar Aliyeva", role: "AGENT", status: "ACTIVE" }, { id: "agent-2", organizationId: ORG, name: "Samir Aliyev", role: "AGENT", status: "ACTIVE" }, { id: "agent-x", organizationId: OTHER, name: "Foreign agent", role: "AGENT", status: "ACTIVE" }] })
          await prisma.mtmCustomer.createMany({ data: [{ id: "point-1", organizationId: ORG, name: "Pharmacy 1" }, { id: "point-2", organizationId: ORG, name: "Pharmacy 2" }, { id: "point-x", organizationId: OTHER, name: "Foreign point" }] })
          await prisma.mtmSetting.createMany({ skipDuplicates: true, data: [{ organizationId: ORG, key: "timezone", value: "Asia/Baku" }] })
        })
        const { access_token } = await connect("admin", ORG, true)
        const route = { date: day(3), employee: "Nigar", stops: [{ customerId: "point-1", time: "10:00" }, { customerId: "point-2" }] }
        const { shown, made } = await write(access_token, "create_route", route)
        expect(shown).toMatchObject({ for: "Nigar Aliyeva", "stop 1": "10:00 Pharmacy 1", "stop 2": "Pharmacy 2" })
        const saved = await bypass(() => prisma.mtmRoute.findUnique({ where: { id: made.id }, include: { points: { orderBy: { orderIndex: "asc" } } } }))
        expect(saved).toMatchObject({ organizationId: ORG, agentId: "agent-1", status: "DRAFT", publishedAt: null, totalPoints: 2 })
        expect(saved.points[0].plannedTime.toISOString()).toBe(`${day(3)}T06:00:00.000Z`)
        const again = await ask(access_token, "create_route", route)
        expect((await ask(access_token, "create_route", { ...route, confirmation: again.data.confirmation })).text).toContain("already in the CRM")
        for (const [args, said] of [
          [{ ...route, employee: "Aliy" }, "Several match"], [{ ...route, employee: "Foreign agent" }, "Nothing called"], [{ ...route, stops: [{ customerId: "point-x" }] }, "Stop 1 is not found"], [{ ...route, employee: undefined }, "whose route"],
        ] as const) expect((await ask(access_token, "create_route", args)).text, said).toContain(said)
        await company({ settings: { ...WRITE, mcpConnect: { enabled: true, write: true, closed: ["mtm"] } } })
        expect(await names(access_token)).not.toContain("create_route")
      })

      it("comments on a task and keeps its checklist, a board's task for its own people only", async () => {
        const { access_token } = await connect("rauf", ORG, true)
        const { made: { id } } = await write(access_token, "create_task", { title: "Open the shop" })
        const comment = await write(access_token, "add_task_comment", { id, text: "Leyla, look please", mention: ["leyla"] })
        expect(comment.shown).toMatchObject({ comment: "Leyla, look please", mentioned: "leyla" })
        expect(await one("taskComment", { taskId: id })).toMatchObject({ userId: `rauf-${ORG}`, content: "Leyla, look please", mentions: [`leyla-${ORG}`] })

        // The badge of the card: what was created there, by whom of the assistants; a comment does not make a task its own.
        const badge = (org: string, type: string, record: string) => rls.runWithTenant(org, async () => madeThrough(org, type, record))
        expect(await badge(ORG, "task", id)).toBe("claude")
        expect(await badge(OTHER, "task", id)).toBeNull()
        expect(await badge(ORG, "deal", id)).toBeNull()
        const byHand = await bypass(() => prisma.task.create({ data: { organizationId: ORG, title: "Made by hand", createdBy: `rauf-${ORG}`, assignedTo: `rauf-${ORG}` } }))
        await write(access_token, "add_task_comment", { id: byHand.id, text: "Seen" })
        expect(await badge(ORG, "task", byHand.id)).toBeNull()

        const list = await write(access_token, "add_checklist_items", { id, items: ["Buy a lamp", "Print the sign"] })
        expect(list.shown).toMatchObject({ "item 1": "Buy a lamp", "item 2": "Print the sign" })
        const more = await write(access_token, "add_checklist_items", { id, items: ["Buy a lamp", "Call the electrician"] })
        expect(more.warning).toContain("not added again: 1")
        await write(access_token, "add_checklist_items", { id, items: ["Wash the window"], assignee: "leyla", dueDate: day(2) })
        const items = () => bypass(() => prisma.taskChecklist.findMany({ where: { taskId: id }, orderBy: { sortOrder: "asc" } }))
        expect((await items()).map((item: { title: string }) => item.title)).toEqual(["Buy a lamp", "Print the sign", "Call the electrician", "Wash the window"])
        expect((await items())[3]).toMatchObject({ assignedTo: `leyla-${ORG}`, organizationId: ORG })
        const ticked = await write(access_token, "update_checklist_item", { id, item: "lamp", done: true })
        expect(ticked.shown).toMatchObject({ item: "Buy a lamp", state: "open → done" })
        expect((await items())[0].completedAt).not.toBeNull()
        expect(await one("taskActivity", { taskId: id, action: "subtask_completed" })).toMatchObject({ userId: `rauf-${ORG}`, newValue: "Buy a lamp" })
        for (const [name, args, said] of [
          ["update_checklist_item", { item: "lamp", done: true }, "Nothing would change"], ["update_checklist_item", { item: "elephant", done: true }, "Nothing called"],
          ["add_checklist_items", { items: ["Buy a lamp"] }, "already in the checklist"], ["add_checklist_items", { items: ["a", "b"], assignee: "leyla" }, "one by one"],
        ] as const) expect((await ask(access_token, name, { id, ...args })).text, said).toContain(said)
        // Written over by somebody between the preview and the «yes».
        const stale = await ask(access_token, "update_checklist_item", { id, item: "Print the sign", done: true })
        await bypass(() => prisma.taskChecklist.updateMany({ where: { taskId: id, title: "Print the sign" }, data: { assignedTo: `leyla-${ORG}` } }))
        expect((await ask(access_token, "update_checklist_item", { id, item: "Print the sign", done: true, confirmation: stale.data.confirmation })).text).toContain("has changed")

        const foreign = await bypass(() => prisma.task.create({ data: { organizationId: OTHER, title: "Foreign task" } }))
        for (const [name, args] of [["add_task_comment", { text: "x" }], ["add_checklist_items", { items: ["x"] }], ["update_checklist_item", { item: "x", done: true }]] as const) expect((await ask(access_token, name, { id: foreign.id, ...args })).text).toBe("RECORD_NOT_FOUND")
      })

      it("asks purchasing, and draws up an order to a supplier as a draft: nothing is approved, sent or paid", async () => {
        await company({ modules: { ...OPEN, procurement: true } })
        await bypass(() => prisma.company.create({ data: { id: "foreign-supplier", organizationId: OTHER, name: "Foreign supplier", category: "supplier" } }))
        const { access_token } = await connect("admin", ORG, true)
        const added = await write(access_token, "create_supplier", { name: "Lamp House", voen: "1112223334", phone: "+994501234567" })
        expect(await one("company", { id: added.made.id })).toMatchObject({ category: "supplier", voen: "1112223334" })
        expect((await ask(access_token, "create_supplier", { name: "lamp house" })).data.warning).toContain("already such a supplier")

        const seller = await connect("leyla", ORG, true)
        const asked = await write(seller.access_token, "create_purchase_request", { title: "Lamps for the shop", neededBy: day(5), items: [{ name: "Lamp", quantity: 10, unit: "pcs" }, { name: "Cable", quantity: 3 }] })
        expect(asked.shown).toMatchObject({ request: "Lamps for the shop", state: "a draft: purchasing is not told", "line 1": "Lamp × 10 pcs" })
        const request = asked.made.id
        expect(await one("purchaseRequest", { id: request })).toMatchObject({ status: "draft", requestedById: `leyla-${ORG}` })
        const sent = await write(seller.access_token, "update_purchase_request", { id: "PR-0001", status: "submitted" })
        expect(sent.shown).toMatchObject({ state: "draft → submitted" })
        expect((await ask(seller.access_token, "update_purchase_request", { id: request, status: "in_progress" })).text).toContain("Only purchasing")
        expect((await ask(seller.access_token, "update_purchase_request", { id: request, items: [{ name: "Lamp", quantity: 1 }] })).text).toContain("only while it is a draft")
        expect(await names(seller.access_token)).not.toEqual(expect.arrayContaining(["create_purchase_order"]))
        await write(access_token, "update_purchase_request", { id: request, status: "in_progress", assignee: "rauf" })
        expect(await one("purchaseRequest", { id: request })).toMatchObject({ status: "in_progress", assignedToId: `rauf-${ORG}` })

        const order = { supplier: "Lamp House", request: "PR-0001", items: [{ name: "lamp", quantity: 10, price: 12.5 }], expected: day(4) }
        const drawn = await write(access_token, "create_purchase_order", order)
        expect(drawn.shown).toMatchObject({ order: "a draft: nothing is sent to the supplier", supplier: "Lamp House", "line 1": "lamp × 10 at 12.5", total: "125.00 AZN" })
        const id = drawn.made.id
        const saved = await bypass(() => prisma.purchaseOrder.findUnique({ where: { id }, include: { items: { include: { requestItem: true } } } }))
        expect(saved).toMatchObject({ organizationId: ORG, status: "draft", submittedAt: null, sentAt: null, requestId: request, createdById: `admin-${ORG}` })
        expect(saved.items[0].requestItem.name).toBe("Lamp")
        const edited = await write(access_token, "update_purchase_order", { id: "PO-0001", items: [{ name: "Lamp", quantity: 8, price: 12 }], note: "By the door" })
        expect(edited.shown).toMatchObject({ "line 1": "Lamp × 8 at 12", total: "96.00 AZN", note: "By the door" })
        expect(Number((await one("purchaseOrder", { id })).totalAmount)).toBe(96)
        for (const [args, said] of [[{ status: "in_transit" }, "cannot become"], [{ status: "approved" }, "Invalid details"], [{ status: "pending_approval" }, "Invalid details"], [{ note: "By the door" }, "Nothing would change"]] as const) expect((await ask(access_token, "update_purchase_order", { id, ...args })).text, said).toContain(said)
        await bypass(() => prisma.purchaseOrder.update({ where: { id }, data: { status: "sent" } }))
        expect((await ask(access_token, "update_purchase_order", { id, expected: day(9) })).text).toContain("why the day moved")
        await write(access_token, "update_purchase_order", { id, status: "in_transit" })
        expect(await one("purchaseOrder", { id })).toMatchObject({ status: "in_transit" })

        const quote = await bypass(async () => {
          const line = await prisma.purchaseRequestItem.findFirst({ where: { requestId: request, name: "Cable" } })
          return prisma.supplierQuote.create({ data: { organizationId: ORG, requestId: request, supplierId: added.made.id, currency: "USD", items: { create: [{ organizationId: ORG, requestItemId: line.id, quantity: 3, unitPrice: 2 }] } } })
        })
        const byQuote = await write(access_token, "create_purchase_order", { quoteId: quote.id })
        expect(byQuote.shown).toMatchObject({ supplier: "Lamp House", "line 1": "Cable × 3 at 2", total: "6.00 USD" })
        expect(await one("purchaseOrder", { id: byQuote.made.id })).toMatchObject({ status: "draft", quoteId: quote.id })
        expect((await ask(access_token, "create_purchase_order", { ...order, supplier: "Foreign supplier" })).text).toContain("Nothing called")
        await company({ settings: { ...WRITE, mcpConnect: { enabled: true, write: true, closed: ["procurement"] } } })
        expect((await names(access_token)).filter((name) => /purchase|supplier/.test(name))).toEqual([])
      })

      it("runs the workshop: an order, its stages in turn, a worker with their own stage alone", async () => {
        await company({ modules: { ...OPEN, manufacturing: true } })
        await bypass(async () => {
          await prisma.productionSpec.create({ data: { id: "spec-table", organizationId: ORG, name: "Oak table", unit: "pcs", versions: { create: [{ organizationId: ORG, version: 1, materials: [], stages: [{ name: "Cutting", minutes: 30, assigneeId: null }, { name: "Painting", minutes: 20, assigneeId: null }] }] } } })
          await prisma.productionSpec.create({ data: { id: "spec-foreign", organizationId: OTHER, name: "Foreign chair" } })
        })
        const { access_token } = await connect("admin", ORG, true)
        const created = await write(access_token, "create_production_order", { product: "table", quantity: 2, dueDate: day(6), master: "rauf", customer: "Cafe" })
        expect(created.shown).toMatchObject({ product: "Oak table × 2 pcs", "answers for it": "rauf", customer: "Cafe" })
        const id = created.made.id
        const number = "İS-0001"
        await write(access_token, "update_production_order", { id: number, dueDate: day(8), note: "Two coats" })
        expect((await one("productionOrder", { id })).dueDate.toISOString().slice(0, 10)).toBe(day(8))
        await write(access_token, "update_production_stage", { id, stage: "Cutting", action: "assign", worker: "leyla" })

        const worker = await connect("leyla", ORG, true)
        const stage = (action: string, extra: Record<string, unknown> = {}) => ({ id, stage: "Cutting", action, ...extra })
        expect((await ask(worker.access_token, "update_production_stage", { ...stage("start"), stage: "Painting" })).text).toContain("somebody else")
        expect((await ask(worker.access_token, "update_production_stage", stage("assign", { worker: "leyla" }))).text).toContain("may not do this")
        expect((await ask(worker.access_token, "update_production_stage", stage("finish"))).text).toContain("not started")
        const started = await write(worker.access_token, "update_production_stage", stage("start"))
        expect(started.shown).toMatchObject({ stage: "Cutting", state: "waiting → running" })
        await write(worker.access_token, "update_production_stage", stage("problem", { problem: "no_material", note: "No oak" }))
        expect(await one("productionOrder", { id })).toMatchObject({ status: "in_work", problem: "no_material", problemNote: "No oak" })
        await write(access_token, "update_production_order", { id, problemSolved: true })
        await write(worker.access_token, "update_production_stage", stage("finish", { minutes: 55 }))
        expect(await one("productionOrderStage", { orderId: id, name: "Cutting" })).toMatchObject({ status: "done", actualMinutes: 55 })
        expect(await one("productionOrder", { id })).toMatchObject({ problem: null, status: "in_work" })

        for (const [args, said] of [[{ product: "Foreign chair" }, "Nothing called"], [{ dueDate: day(-3) }, "already past"]] as const) expect((await ask(access_token, "create_production_order", { ...{ product: "Oak table", quantity: 1, dueDate: day(3) }, ...args })).text, said).toContain(said)
        // A seller orders for a deal of their own list, and for nothing else.
        expect((await ask(worker.access_token, "create_production_order", { product: "Oak table", quantity: 1, dueDate: day(3) })).text).toContain("only for a deal")
        const own = await write(worker.access_token, "create_production_order", { product: "Oak table", quantity: 1, dueDate: day(3), dealId: (await deal()).id })
        expect(await one("productionOrder", { id: own.made.id })).toMatchObject({ dealId: (await deal()).id, status: "planned" })
        expect((await ask(worker.access_token, "create_production_order", { product: "Oak table", quantity: 1, dueDate: day(3), dealId: (await deal("aysel")).id })).text).toBe("RECORD_NOT_FOUND")
        expect(await names(worker.access_token)).not.toContain("update_production_order")
      })

      it("cancels a meeting and says how one ended, telling the customer nothing and touching no deposit", async () => {
        const { access_token } = await connect("leyla", ORG, true)
        const book = async (at: string) => (await write(access_token, "create_meeting", { service: "Consultation", startsAt: `${day(6)}T${at}`, name: "Vusal Test", phone: "+994551112233" })).made.id as string
        const [first, second] = [await book("09:00"), await book("12:00")]
        const other = await connect("aysel", ORG, true)
        expect((await ask(other.access_token, "cancel_meeting", { id: first })).text).toBe("RECORD_NOT_FOUND")
        await bypass(() => prisma.booking.update({ where: { id: first }, data: { depositStatus: "paid" } }))
        expect((await ask(access_token, "cancel_meeting", { id: first })).text).toContain("deposit")
        await bypass(() => prisma.booking.update({ where: { id: first }, data: { depositStatus: null } }))
        const cancelled = await write(access_token, "cancel_meeting", { id: first, reason: "Ill" })
        expect(cancelled.shown).toMatchObject({ customer: "Vusal Test", state: "confirmed → cancelled" })
        expect(cancelled.warning).toContain("NOT told")
        expect(await one("booking", { id: first })).toMatchObject({ status: "cancelled", cancellationReason: "Ill" })

        expect((await ask(access_token, "update_meeting_result", { id: second, result: "completed" })).text).toContain("not over yet")
        await bypass(() => prisma.booking.update({ where: { id: second }, data: { startsAt: new Date(Date.now() - 7_200_000), endsAt: new Date(Date.now() - 3_600_000) } }))
        await write(access_token, "update_meeting_result", { id: second, result: "completed", note: "Buys next week" })
        expect(await one("booking", { id: second })).toMatchObject({ status: "completed", outcomeNote: "Buys next week" })
        expect((await ask(access_token, "update_meeting_result", { id: second, result: "no_show" })).text).toContain("already has a result")
        const effects = await bypass(() => prisma.effectOutbox.findMany({ select: { destination: true } }))
        expect(effects.filter((effect: { destination: string }) => effect.destination === "customer")).toEqual([])
      })

      it("adds a service switched off and changes one without losing the rest of it, for the administrator only", async () => {
        const { access_token } = await connect("admin", ORG, true)
        const added = await write(access_token, "create_service", { title: "Saç kəsimi", minutes: 45, price: 30, with: ["leyla"], category: "Hair" })
        expect(added.shown).toMatchObject({ service: "Saç kəsimi", takes: "45 min", price: "30", "given by": "leyla", state: "switched off" })
        const id = added.made.id
        expect(await one("bookingPage", { id })).toMatchObject({ slug: "sac-kesimi", isActive: false, durationMinutes: 45, hostIds: [`leyla-${ORG}`], priceCurrency: "AZN" })
        const weekly = (await one("bookingPage", { id: "page-mcp" })).weekly
        expect((await one("bookingPage", { id })).weekly).toEqual(weekly)
        await bypass(() => prisma.bookingPage.update({ where: { id }, data: { addOns: [{ id: "a1", name: "Wash", price: "5", durationMinutes: 10 }], hostVariants: { [`leyla-${ORG}`]: { price: "40", durationMinutes: 60 } }, depositPercent: 20, capacity: 1, bufferMinutes: 10, photoUrl: null } }))
        const before = await one("bookingPage", { id })
        const changed = await write(access_token, "update_service", { service: "saç", price: 35, bookable: true })
        expect(changed.shown).toEqual({ service: "Saç kəsimi", price: "30 → 35", state: "switched off → customers can book it" })
        const after = await one("bookingPage", { id })
        expect(Number(after.price)).toBe(35)
        const same = (row: Record<string, unknown>) => ({ ...row, price: 0, isActive: true, version: 0, updatedAt: null })
        expect(same(after)).toEqual(same(before))
        await bypass(() => prisma.bookingPage.update({ where: { id }, data: { isActive: false } }))
        expect((await names((await connect("rauf", ORG, true)).access_token)).filter((name) => name.endsWith("_service"))).toEqual([])
      })

      it("prepares a segment, a letter and a campaign, and lets nothing of them go out", async () => {
        await company({ modules: { ...OPEN, marketing: true } })
        await bypass(async () => {
          await prisma.contact.createMany({ data: [{ organizationId: ORG, fullName: "Vip One", email: "one@example.com", tags: ["vip"] }, { organizationId: ORG, fullName: "Vip Two", tags: ["vip"] }, { organizationId: OTHER, fullName: "Foreign", email: "f@example.com", tags: ["vip"] }] })
          await prisma.contactSegment.create({ data: { organizationId: OTHER, name: "Foreign segment", conditions: { tag: "vip" } } })
        })
        const { access_token } = await connect("admin", ORG, true)
        const refused = async (name: string, args: Record<string, unknown>, said: string) => expect((await ask(access_token, name, args)).text, said).toContain(said)

        const segment = await write(access_token, "create_segment", { name: "VIP", tag: "vip" })
        expect(segment.shown).toEqual({ segment: "VIP", tag: "vip", "contacts now": "2" })
        expect(await one("contactSegment", { id: segment.made.id })).toMatchObject({ conditions: { tag: "vip" }, isDynamic: true, contactCount: 2 })
        await refused("create_segment", { name: "Everybody" }, "every contact")
        const narrowed = await write(access_token, "update_segment", { segment: "vip", hasEmail: true, inactiveDays: 30 })
        expect(narrowed.shown).toEqual({ segment: "VIP", hasEmail: "yes", inactiveDays: "30", "contacts now": "1" })
        expect((await one("contactSegment", { id: segment.made.id }))).toMatchObject({ conditions: { tag: "vip", hasEmail: true, inactiveDays: "30" } })
        expect((await write(access_token, "update_segment", { segment: "VIP", remove: ["hasEmail", "inactiveDays"] })).shown).toMatchObject({ hasEmail: "yes → (empty)", "contacts now": "2" })
        await refused("update_segment", { segment: "VIP", remove: ["tag"] }, "every contact")
        // The contact's name is a condition; the segment's own name never becomes one.
        const named = await write(access_token, "create_segment", { name: "Named", contactName: "Vip T" })
        expect(named.shown).toEqual({ segment: "Named", contactName: "Vip T", "contacts now": "1" })
        expect(await one("contactSegment", { id: named.made.id })).toMatchObject({ name: "Named", conditions: { name: "Vip T" } })
        await refused("update_segment", { segment: "Foreign segment", newName: "x" }, "Nothing called")

        const letter = { name: "New year", subject: "Happy new year, {{client_name}}", body: '<p>Hello, {{client_name}}!</p><script>x()</script><p><a href="https://example.com/gift">Your gift</a></p>' }
        await refused("create_email_template", { ...letter, body: "<p>{{discount}}</p>" }, "{{discount}}")
        const template = await write(access_token, "create_email_template", letter)
        expect(template.shown).toMatchObject({ template: "New year", letter: "Hello, {{client_name}}!\nYour gift", "links and pictures": "https://example.com/gift" })
        expect((await one("emailTemplate", { id: template.made.id }) as { htmlBody: string }).htmlBody).not.toContain("script")
        expect((await write(access_token, "update_email_template", { template: "New year", subject: "A gift" })).shown).toMatchObject({ subject: "Happy new year, {{client_name}} → A gift" })
        // The same words with another address behind them are shown too.
        expect((await ask(access_token, "update_email_template", { template: "New year", body: letter.body.replace("example.com", "example.org") })).data.wouldChange["links and pictures"]).toBe("https://example.com/gift → https://example.org/gift")

        await refused("create_campaign", { name: "x", template: "New year" }, "for whom")
        const draft = await write(access_token, "create_campaign", { name: "Gifts", template: "New year", segment: "VIP" })
        expect(draft.shown).toMatchObject({ campaign: "Gifts", subject: "A gift", for: "segment: VIP", "would get it now": "1 of 2" })
        const { id } = draft.made
        expect(await one("campaign", { id })).toMatchObject({ status: "draft", scheduledAt: null, type: "email", recipientMode: "segment", segmentId: segment.made.id, templateId: template.made.id, createdBy: `admin-${ORG}` })
        for (const extra of [{ status: "scheduled" }, { scheduledAt: `${day(2)}T10:00:00Z` }, { budget: 100 }]) await refused("update_campaign", { id, name: "y", ...extra }, "Invalid details")
        expect((await write(access_token, "update_campaign", { id, audience: "contacts" })).shown.for).toBe("segment: VIP → all contacts")
        await write(access_token, "update_campaign", { id, segment: "VIP" })
        expect(await one("campaign", { id })).toMatchObject({ status: "draft", scheduledAt: null, recipientMode: "segment", segmentId: segment.made.id })

        // Given a time in the CRM it goes out by itself: neither it nor what it is made of is changed from here.
        const before = await ask(access_token, "update_campaign", { id, subject: "Late change" })
        await bypass(() => prisma.campaign.update({ where: { id }, data: { status: "scheduled", scheduledAt: new Date(Date.now() + 86_400_000) } }))
        await refused("update_campaign", { id, subject: "Late change", confirmation: before.data.confirmation }, "not a draft any more")
        await refused("update_email_template", { template: "New year", subject: "Late" }, "planned or already running")
        await refused("update_segment", { segment: "VIP", tag: "other" }, "planned or already running")
        expect(await one("campaign", { id })).toMatchObject({ subject: "A gift" })
        await bypass(() => prisma.campaign.update({ where: { id }, data: { status: "draft", scheduledAt: null } }))
        await bypass(() => prisma.journey.create({ data: { organizationId: ORG, name: "Welcome", status: "active", triggerType: "contact_created", segmentId: segment.made.id } }))
        await refused("update_segment", { segment: "VIP", tag: "other" }, "«Welcome»")

        const foreign = await bypass(() => prisma.campaign.create({ data: { organizationId: OTHER, name: "Foreign campaign" } }))
        expect((await ask(access_token, "update_campaign", { id: foreign.id, name: "x" })).text).toBe("RECORD_NOT_FOUND")
        expect((await names((await connect("leyla", ORG, true)).access_token)).filter((name) => /segment|template|campaign/.test(name))).toEqual([])
        await company({ modules: OPEN })
        expect((await names(access_token)).filter((name) => /segment|template|campaign/.test(name))).toEqual([])
      })

      it("adds a reward switched off, and changes none that members see", async () => {
        await company({ modules: { ...OPEN, loyalty: true } })
        const { access_token } = await connect("admin", ORG, true)
        const { shown, made } = await write(access_token, "create_reward", { name: "Free coffee", pointsCost: 100 })
        expect(shown).toMatchObject({ reward: "Free coffee", points: "100", "how many": "no limit", state: "switched off" })
        expect(await one("loyaltyReward", { id: made.id })).toMatchObject({ isActive: false, pointsCost: 100, stockLimit: null, createdBy: `admin-${ORG}` })
        expect((await write(access_token, "update_reward", { reward: "coffee", pointsCost: 120, stockLimit: 50 })).shown).toEqual({ reward: "Free coffee", points: "100 → 120", "how many": "no limit → 50" })
        expect(await one("loyaltyReward", { id: made.id })).toMatchObject({ name: "Free coffee", isActive: false, pointsCost: 120, stockLimit: 50 })
        await bypass(() => prisma.loyaltyReward.update({ where: { id: made.id }, data: { isActive: true } }))
        expect((await ask(access_token, "update_reward", { reward: "coffee", pointsCost: 1 })).text).toContain("already see")
        await write(access_token, "update_reward", { reward: "coffee", switchOff: true })
        expect(await one("loyaltyReward", { id: made.id })).toMatchObject({ isActive: false, pointsCost: 120 })
        expect((await names((await connect("leyla", ORG, true)).access_token)).filter((name) => name.endsWith("_reward"))).toEqual([])
      })

      it("decides about a finding and makes a task, a ticket or a lead of it, answering nobody in public", async () => {
        await company({ modules: { ...OPEN, social: true } })
        const mention = (externalId: string, data: Record<string, unknown> = {}) => bypass(() => prisma.socialMention.create({
          data: { organizationId: ORG, platform: "instagram", externalId, text: `Text of ${externalId}`, authorName: "Murad", authorHandle: "murad", url: "https://example.com/p", sentiment: "negative", ...data },
        }))
        const { access_token } = await connect("admin", ORG, true)
        const first = await mention("first")
        const decided = await write(access_token, "update_finding", { id: first.id, decision: "seen" })
        expect(decided.shown).toMatchObject({ finding: "Text of first", "written by": "Murad", decision: "to be decided → looked at" })
        expect(await one("socialMention", { id: first.id })).toMatchObject({ status: "reviewed", handledBy: `admin-${ORG}` })
        expect((await ask(access_token, "update_finding", { id: first.id, decision: "not_ours" })).text).toContain("undo")
        await write(access_token, "update_finding", { id: first.id, decision: "undo" })
        await write(access_token, "update_finding", { id: first.id, tone: "neutral" })
        expect(await one("socialMention", { id: first.id })).toMatchObject({ status: "new", sentiment: "neutral" })

        const task = await write(access_token, "create_task_from_finding", { id: first.id, assignee: "leyla" })
        expect(task.shown).toMatchObject({ "task for": "leyla", priority: "medium" })
        expect(await one("task", { id: task.made.id })).toMatchObject({ assignedTo: `leyla-${ORG}`, createdBy: `admin-${ORG}` })
        expect(await one("socialMention", { id: first.id })).toMatchObject({ taskId: task.made.id, status: "converted_to_task" })
        expect((await ask(access_token, "create_task_from_finding", { id: first.id })).text).toContain("already made")
        expect((await ask(access_token, "update_finding", { id: first.id, decision: "undo" })).text).toContain("already made")

        const second = await mention("second")
        const ticket = await write(access_token, "create_ticket_from_finding", { id: second.id })
        expect(await one("ticket", { id: ticket.made.id })).toMatchObject({ priority: "high", source: "instagram" })

        const third = await mention("third")
        expect((await ask(access_token, "create_lead_from_finding", { id: third.id, phone: "no" })).text).toContain("not a phone number")
        const lead = await write(access_token, "create_lead_from_finding", { id: third.id, phone: "+994501239988", seller: "leyla" })
        expect(lead.shown).toMatchObject({ lead: "Murad", for: "leyla" })
        expect(await one("lead", { id: lead.made.id })).toMatchObject({ contactName: "Murad", assignedTo: `leyla-${ORG}`, source: "social:instagram" })
        expect((await ask(access_token, "create_lead_from_finding", { id: (await mention("fourth")).id, phone: "+994501239988" })).data.warning).toContain("already in the CRM")

        const foreign = await mention("foreign", { organizationId: OTHER })
        for (const [name, args] of [["update_finding", { decision: "seen" }], ["create_task_from_finding", {}], ["create_ticket_from_finding", {}], ["create_lead_from_finding", { phone: "+994501239911" }]] as const) {
          expect((await ask(access_token, name, { id: foreign.id, ...args })).text, name).toBe("RECORD_NOT_FOUND")
        }
        expect((await names((await connect("leyla", ORG, true)).access_token)).filter((name) => name.includes("finding"))).toEqual([])
        expect(calls.filter((url) => /facebook|instagram|graph|telegram/i.test(url))).toEqual([])
      })

      it("has no tool for money or staff", async () => {
        await company({ modules: { ...OPEN, warehouse: true, procurement: true, manufacturing: true, accounting: true, pos: true, personnel: true, loyalty: true, marketing: true, social: true } })
        const { access_token } = await connect("admin", ORG, true)
        const offered = (await rpc(access_token, "tools/list")).body.result.tools as Array<{ name: string; annotations: { readOnlyHint: boolean } }>
        const writing = offered.filter((one) => !one.annotations.readOnlyHint).map((one) => one.name)
        expect(writing.length).toBeGreaterThan(40)
        expect(writing.filter((name) => /pay|account|cash|till|sale|refund|deposit|salary|employee|staff|personnel|hr_|approve|send|delete|points|publish|reply|schedule/.test(name))).toEqual([])
      })

      it("asks no paid AI: the thinking is the person's own Claude or ChatGPT", async () => {
        const { access_token } = await connect("admin", ORG, true)
        for (const name of (await names(access_token)).filter((one) => /^(list|find|count|get|about)_/.test(one))) await tool(access_token, name, name === "list_meetings" ? { dateFrom: day(0) } : name === "count_records" ? { entity: "deal" } : {})
        await new Promise((resolve) => setTimeout(resolve, 300))
        expect(calls.filter((url) => /anthropic|openai|googleapis|generativelanguage|typesense|jev/i.test(url))).toEqual([])
        expect(await bypass(() => prisma.aiUsage.count())).toBe(0)
      })
    })
  })

  it("limits one connection without touching another", async () => {
    const [one, two] = [await connect("rauf"), await connect("leyla")]
    let refused = 0
    for (let n = 0; n < 62; n += 1) if ((await rpc(one.access_token, "ping")).status === 429) refused += 1
    expect(refused).toBe(2)
    expect((await rpc(two.access_token, "ping")).status).toBe(200)
    expect(limits.RATE_LIMIT_CONFIG.mcp.maxRequests).toBeGreaterThan(60)
  })

  it("keeps the rows behind the tenant policy and lets them go with the company", async () => {
    await connect("rauf")
    expect(await rls.runWithTenant(OTHER, () => prisma.mcpConnection.count())).toBe(0)
    expect(await rls.runWithTenant(ORG, () => prisma.mcpConnection.count())).toBe(1)
    await bypass(() => prisma.organization.create({ data: { id: "org-gone", name: "Gone", slug: "org-gone" } }))
    await bypass(() => prisma.$executeRaw`UPDATE mcp_connections SET "organizationId" = 'org-gone'`)
    sql(scratch!.adminDb, `DELETE FROM organizations WHERE id = 'org-gone'`)
    expect(await bypass(() => prisma.mcpConnection.count())).toBe(0)
  })
})
