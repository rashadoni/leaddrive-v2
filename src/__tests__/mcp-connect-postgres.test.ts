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
 *   - nobody else's program can be connected, and nobody but the person can press «Allow» for them.
 *
 * Needs a database it may create and drop: `MCP_CONNECT_TEST_DATABASE_URL`. Without it the suite is skipped, except in
 * CI, where `MCP_CONNECT_DB_GATE=required` turns a missing URL into a failure.
 */
import { spawnSync } from "node:child_process"
import { createHash } from "node:crypto"
import { createRequire } from "node:module"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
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
vi.mock("@/lib/mobile-auth", async () => (await import("./mocks/mobile-auth")).makeMobileAuthMock())

const ROOT = process.cwd()
const PRISMA_CLI = createRequire(import.meta.url).resolve("prisma/build/index.js")
const ORG = "org-mcp"
const OTHER = "org-mcp-other"
const RLS_TABLES = ["users", "deals", "contacts", "companies", "sharing_rules", "audit_logs", "field_permissions"]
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
  const consent = (request: unknown, allow = true, origin = "https://app.leaddrivecrm.org") =>
    read(routes.consent(json("/api/v1/mcp-connect/consent", { request, allow }, origin ? { origin } : {})))
  const codeOf = async () => new URL((await consent(asked())).body.data.redirect).searchParams.get("code")!
  const exchange = (code: string, extra: Record<string, string> = {}) =>
    read(routes.token(form("/api/mcp/token", { grant_type: "authorization_code", client_id: clientId, code, redirect_uri: CALLBACK, code_verifier: VERIFIER, ...extra })))
  const refresh = (token: string) => read(routes.token(form("/api/mcp/token", { grant_type: "refresh_token", client_id: clientId, refresh_token: token })))
  const connect = async (person: string, orgId = ORG): Promise<{ access_token: string; refresh_token: string }> => {
    as(person, orgId)
    const answer = await exchange(await codeOf())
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
  const OPEN = { crm: true, sales: true, finance: true, support: true, settings: true, mcp_connect: true }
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
    // The table exactly as its migration makes it, not as the schema file would.
    const migration = readFileSync(path.join(ROOT, "prisma/migrations/20270314090000_mcp_connect/migration.sql"), "utf8")
    sql(scratch!.adminDb, `DROP TABLE "mcp_connections";\n${migration}\n${RLS_TABLES.map(tenantPolicy).join("\n")}`)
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
    expect(seen).toMatchObject({ opened: true, enabled: true, address: "https://app.leaddrivecrm.org/api/mcp", connections: [{ person: "leyla", app: "claude", calls: 1 }] })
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
    expect((await read(routes.revoke(form("/api/mcp/revoke", { token: "ldm_a_forged.1.x" })))).status).toBe(200)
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
