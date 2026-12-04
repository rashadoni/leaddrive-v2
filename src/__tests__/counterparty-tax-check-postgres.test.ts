/**
 * The counterparty check on a real Postgres, connected as an application role without BYPASSRLS, the tables under the
 * standard tenant policy and the migration's CHECKs — the real routes, only the browser session and the station
 * stubbed (owner 2026-12-04, mock «Проверка, реквизиты, документы», «Давай»).
 *
 *  - «Заполнить и проверить» answers the registry's card and the check, and keeps the check for the organization:
 *    one row per VÖEN, a new check replaces it, with who asked and how many questions it raised.
 *  - The counterparty's card and the list read that check back: the card with its facts, the list as a mark.
 *  - Another organization checking the same VÖEN keeps its own row and never sees this one.
 *  - No such taxpayer, or the registry not answering: nothing is kept, and the answer says which.
 *  - A reader (contracts read only) may not ask the registry.
 *
 * Set COUNTERPARTY_TAX_CHECK_TEST_DATABASE_URL to an admin connection, e.g.
 *   docker run --rm -e POSTGRES_PASSWORD=postgres -p 127.0.0.1:55499:5432 postgres:16
 *   COUNTERPARTY_TAX_CHECK_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:55499/postgres
 * Without it the suite is skipped. CI runs it in `static-checks` and in the deploy («Counterparty tax check database
 * gate»), where `COUNTERPARTY_TAX_CHECK_DB_GATE=required` turns a missing URL into a failure.
 */
import { spawnSync } from "node:child_process"
import { createRequire } from "node:module"
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { NextRequest, NextResponse } from "next/server"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"

const adminUrl = process.env.COUNTERPARTY_TAX_CHECK_TEST_DATABASE_URL
if (!adminUrl && process.env.COUNTERPARTY_TAX_CHECK_DB_GATE === "required") {
  throw new Error("COUNTERPARTY_TAX_CHECK_TEST_DATABASE_URL is required by the counterparty tax check database gate")
}

const scratch = vi.hoisted(() => {
  const admin = process.env.COUNTERPARTY_TAX_CHECK_TEST_DATABASE_URL
  if (!admin) return null
  const name = `tax_check_${process.pid}_${Date.now()}`
  const role = `${name}_app`
  const db = new URL(admin)
  db.pathname = `/${name}`
  const app = new URL(db)
  app.username = role
  app.password = "tax-check-fixture-only"
  process.env.DATABASE_URL = app.toString()
  process.env.TENANT_PII_MASTER_KEY = "0123456789abcdef".repeat(4) // gitleaks:allow — synthetic test key
  return { name, role, adminDb: db.toString() }
})

const browser = vi.hoisted(() => ({
  current: null as null | { orgId: string; userId: string; role: string; email: string; name: string; principalType: "session" },
}))
vi.mock("@/lib/api-auth", async () => {
  // The role's right to the route is checked as the real requireAuth does it: by the permission table.
  const { checkPermission } = await import("@/lib/permissions")
  const unauthorized = () => new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401 })
  const forbidden = () => new Response(JSON.stringify({ error: "Forbidden" }), { status: 403 })
  return {
    getOrgId: vi.fn(async () => browser.current?.orgId ?? null),
    getSession: vi.fn(async () => browser.current),
    requireAuth: vi.fn(async (_req: unknown, scope?: string, action?: string) => {
      if (!browser.current) return unauthorized()
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      if (scope && action && !checkPermission(browser.current.role as any, scope, action as any)) return forbidden()
      return browser.current
    }),
    requireSessionAuth: vi.fn(async () => browser.current ?? unauthorized()),
    isAuthError: (value: unknown) => value instanceof Response,
    orgHasModule: vi.fn(async () => true),
    moduleDisabledResponse: vi.fn(() => NextResponse.json({ error: "Forbidden" }, { status: 403 })),
  }
})
vi.mock("@/lib/mobile-auth", () => ({ getMobileAuth: vi.fn(() => null) }))

/** The station in Baku, as the registry answers through it; a test sets what the registry knows. */
const registry = vi.hoisted(() => ({
  down: false,
  known: new Map<string, { name: string; director: string; risky: boolean; debt: number; history: unknown[] }>(),
  asked: [] as string[],
}))
vi.mock("@/lib/voip/fanum-pbx-control-transport", () => {
  const answer = (status: number, body: unknown) => ({ ok: status < 400, status, json: async () => body })
  return {
    secureFanumPbxControlFetch: vi.fn(async (url: string, init?: RequestInit) => {
      if (registry.down) throw new Error("connect ECONNREFUSED")
      const route = new URL(url).pathname
      registry.asked.push(route)
      const voen = route.match(/(\d{10})$/)?.[1] ?? (JSON.parse(String(init?.body ?? "{}")) as { tin?: string }).tin ?? ""
      const company = registry.known.get(voen)
      if (!company) return answer(404, { applicationErrorCode: "104", debug: "tax_payer_not_found" })
      if (route === "/registry/az/find-taxpayer") {
        return answer(200, { taxpayers: [{ tin: voen, active: true, vatPayer: true, legalTaxpayerStatus: { name: company.name, legalAddress: "Bakı, Nümunə küç. 1", legitimate: company.director } }] })
      }
      if (route.startsWith("/registry/az/payer-risk/")) return answer(200, { risky: company.risky, riskyPayerInfoList: company.risky ? [{ addRiskDecisionDate: "2026-03-12", removeRiskDecisionDate: null }] : [] })
      if (route.startsWith("/registry/az/taxpayer-history/")) return answer(200, { taxpayerHistory: company.history })
      if (route.startsWith("/registry/az/debt-overdue/")) return answer(200, { name: company.name, debt: company.debt })
      return answer(404, {})
    }),
  }
})

const ROOT = process.cwd()
const PRISMA_CLI = createRequire(import.meta.url).resolve("prisma/build/index.js")
const MIGRATION = "20270118090000_counterparty_tax_checks"
const RLS_TABLES = ["contracts", "companies", "counterparty_tax_checks", "audit_logs"]

const ORG = "org-check"
const OTHER = "org-check-other"
const MANAGER = "user-check-manager"
const READER = "user-check-reader"
const OUTSIDER = "user-check-outsider"
const CLEAN = "1400000123"
const ASKING = "1300000789"
const COMPANY = "co-check-asking"

function cli(args: string[], env: NodeJS.ProcessEnv, input?: string) {
  const result = spawnSync(process.execPath, [PRISMA_CLI, ...args], { input, encoding: "utf8", env, timeout: 240_000, maxBuffer: 16 * 1024 * 1024 })
  if (result.status !== 0) {
    throw new Error(`prisma ${args[0]} failed: ${String(result.stderr || result.stdout || result.error).replace(/postgres(?:ql)?:\/\/[^\s]+/g, "[test database]")}`)
  }
}
const sql = (url: string, statement: string) => cli(["db", "execute", "--url", url, "--stdin"], process.env, statement)
function schemaWithoutEmbeddings(): string {
  const schema = readFileSync(path.join(ROOT, "prisma/schema.prisma"), "utf8")
  const file = path.join(mkdtempSync(path.join(tmpdir(), "tax-check-schema-")), "schema.prisma")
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
/** The migration's CHECKs, written inside its CREATE TABLE, as ALTERs on top of `db push`, which knows none of them. */
function migrationChecks(): string[] {
  const text = readFileSync(path.join(ROOT, "prisma/migrations", MIGRATION, "migration.sql"), "utf8")
    .split("\n")
    .filter((line) => !line.trim().startsWith("--"))
    .join("\n")
  const checks: string[] = []
  for (const match of text.matchAll(/CONSTRAINT "(counterparty_tax_checks_\w+_check)" CHECK \(/g)) {
    let depth = 0
    let end = match.index! + match[0].length - 1
    for (; end < text.length; end++) {
      if (text[end] === "(") depth++
      else if (text[end] === ")" && --depth === 0) break
    }
    checks.push(`ALTER TABLE "counterparty_tax_checks" ADD CONSTRAINT "${match[1]}" ${text.slice(match.index! + match[0].length - "CHECK (".length, end + 1)}`)
  }
  return checks
}

;(scratch ? describe : describe.skip)("the counterparty check on a real Postgres", () => {
  type Prisma = typeof import("@/lib/prisma").prisma
  let prisma!: Prisma
  let rls!: typeof import("@/lib/rls-context")
  let check!: typeof import("@/app/api/v1/contracts/wizard/registry-check/route")
  let card!: typeof import("@/app/api/v1/contracts/counterparties/companies/[id]/route")
  let list!: typeof import("@/app/api/v1/contracts/counterparties/route")
  let createdDb = false
  let createdRole = false

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const bypass = (fn: () => Promise<unknown>): Promise<any> => rls.runWithRlsBypass(fn) as Promise<any>
  const as = (orgId: string, userId: string, role: string, name: string) => {
    browser.current = { orgId, userId, role, email: `${userId}@check.test`, name, principalType: "session" }
  }
  const press = async (voen: string) => {
    const res = await check.POST(
      new NextRequest("http://localhost:3000/api/v1/contracts/wizard/registry-check", { method: "POST", body: JSON.stringify({ voen }), headers: { "Content-Type": "application/json" } }),
    )
    return { status: res.status, body: await res.json() }
  }
  const kept = () => bypass(() => prisma.counterpartyTaxCheck.findMany({ orderBy: [{ organizationId: "asc" }, { voen: "asc" }], select: { organizationId: true, voen: true, questions: true, checkedBy: true } }))

  beforeAll(async () => {
    sql(adminUrl!, `CREATE ROLE "${scratch!.role}" LOGIN PASSWORD 'tax-check-fixture-only' NOSUPERUSER NOBYPASSRLS`)
    createdRole = true
    sql(adminUrl!, `CREATE DATABASE "${scratch!.name}"`)
    createdDb = true
    cli(["db", "push", "--schema", schemaWithoutEmbeddings(), "--skip-generate", "--accept-data-loss"], { ...process.env, DATABASE_URL: scratch!.adminDb })
    sql(scratch!.adminDb, [...RLS_TABLES.map(tenantPolicy), ...migrationChecks().map((statement) => `${statement};`)].join("\n"))
    sql(scratch!.adminDb, `GRANT USAGE ON SCHEMA public TO "${scratch!.role}"; GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO "${scratch!.role}"`)

    prisma = (await import("@/lib/prisma")).prisma
    rls = await import("@/lib/rls-context")
    check = await import("@/app/api/v1/contracts/wizard/registry-check/route")
    card = await import("@/app/api/v1/contracts/counterparties/companies/[id]/route")
    list = await import("@/app/api/v1/contracts/counterparties/route")

    registry.known.set(CLEAN, { name: "«Nümunə Logistika» MMC", director: "MƏMMƏDOVA RƏNA", risky: false, debt: 0, history: [] })
    registry.known.set(ASKING, { name: "«Nümunə Mebel» MMC", director: "HƏSƏNOV ELNUR", risky: true, debt: 980.4, history: [] })

    await bypass(async () => {
      await prisma.organization.create({ data: { id: ORG, name: "Nümunə Texnologiya", slug: ORG, modules: { crm: true, contracts: true } } })
      await prisma.organization.create({ data: { id: OTHER, name: "Digər şirkət", slug: OTHER, modules: { crm: true, contracts: true } } })
      await prisma.user.create({ data: { id: MANAGER, organizationId: ORG, email: "m@check.test", name: "Aytən Quliyeva", passwordHash: "x", role: "manager" } })
      await prisma.user.create({ data: { id: READER, organizationId: ORG, email: "r@check.test", name: "Oxucu", passwordHash: "x", role: "viewer" } })
      await prisma.user.create({ data: { id: OUTSIDER, organizationId: OTHER, email: "o@check.test", name: "Digər", passwordHash: "x", role: "manager" } })
      await prisma.company.create({ data: { id: COMPANY, organizationId: ORG, name: "«Nümunə Mebel» MMC", voen: ASKING } })
      await prisma.contract.create({ data: { id: "ctr-check", organizationId: ORG, contractNumber: "2026-041", title: "Xidmət müqaviləsi", status: "draft", companyId: COMPANY, currency: "AZN" } })
    })
  }, 300_000)

  afterAll(async () => {
    browser.current = null
    await prisma?.$disconnect()
    if (createdDb) sql(adminUrl!, `DROP DATABASE IF EXISTS "${scratch!.name}" WITH (FORCE)`)
    if (createdRole) sql(adminUrl!, `DROP ROLE IF EXISTS "${scratch!.role}"`)
  }, 120_000)

  it("«Заполнить и проверить»: the card, the check, and the check kept with who asked", async () => {
    as(ORG, MANAGER, "manager", "Aytən Quliyeva")
    const { status, body } = await press(CLEAN)
    expect(status).toBe(200)
    expect(body.data.card).toMatchObject({ name: "«Nümunə Logistika» MMC", director: "Məmmədova Rəna" })
    expect(body.data.check).toMatchObject({
      voen: CLEAN,
      questions: 0,
      checkedBy: { id: MANAGER, name: "Aytən Quliyeva" },
      facts: { risky: { listed: false }, changes: [], debt: { amount: 0 } },
    })
    // all four asked through the station, by the VÖEN alone
    expect(registry.asked.filter((p) => p.includes(CLEAN) || p.endsWith("find-taxpayer"))).toHaveLength(4)
    expect(await kept()).toEqual([{ organizationId: ORG, voen: CLEAN, questions: 0, checkedBy: MANAGER }])
  })

  it("a second check of the same VÖEN replaces the first: one row, the questions it raises now", async () => {
    as(ORG, MANAGER, "manager", "Aytən Quliyeva")
    expect((await press(ASKING)).body.data.check.questions).toBe(2) // on the risky list, a debt
    registry.known.set(ASKING, { ...registry.known.get(ASKING)!, debt: 0 })
    const again = await press(ASKING)
    expect(again.body.data.check).toMatchObject({ questions: 1, facts: { debt: { amount: 0 }, risky: { listed: true, since: "2026-03-12" } } })
    // the company the organization already has with that VÖEN comes back too, as the wizard fills from it
    expect(again.body.data.duplicate).toMatchObject({ id: COMPANY })
    expect((await kept()).filter((row: { voen: string }) => row.voen === ASKING)).toEqual([{ organizationId: ORG, voen: ASKING, questions: 1, checkedBy: MANAGER }])
  })

  it("the counterparty's card and the list read the check back", async () => {
    as(ORG, MANAGER, "manager", "Aytən Quliyeva")
    const opened = await card.GET(new NextRequest(`http://localhost:3000/api/v1/contracts/counterparties/companies/${COMPANY}`), { params: Promise.resolve({ id: COMPANY }) })
    const cardBody = await opened.json()
    expect(opened.status).toBe(200)
    expect(cardBody.data).toMatchObject({ canCheck: true, taxCheck: { voen: ASKING, questions: 1, checkedBy: { name: "Aytən Quliyeva" } } })

    const listed = await list.GET(new NextRequest("http://localhost:3000/api/v1/contracts/counterparties"))
    const line = (await listed.json()).data.counterparties.find((l: { id: string }) => l.id === COMPANY)
    expect(line.taxCheck).toMatchObject({ questions: 1 })
    expect(Date.now() - new Date(line.taxCheck.checkedAt).getTime()).toBeLessThan(60_000)
  })

  it("another organization keeps its own check of the same VÖEN and never sees this one", async () => {
    as(OTHER, OUTSIDER, "manager", "Digər")
    const { body } = await press(ASKING)
    expect(body.data.check.checkedBy).toMatchObject({ id: OUTSIDER })
    // the company is this organization's: the other one gets no duplicate of it
    expect(body.data.duplicate).toBeNull()
    expect(await kept()).toHaveLength(3)
    // as the other organization: one row, its own
    const seen = await rls.runWithTenant(OTHER, () => prisma.counterpartyTaxCheck.findMany({ select: { organizationId: true, voen: true } }))
    expect(seen).toEqual([{ organizationId: OTHER, voen: ASKING }])
    // and this organization's card is not there for it
    const foreign = await card.GET(new NextRequest(`http://localhost:3000/api/v1/contracts/counterparties/companies/${COMPANY}`), { params: Promise.resolve({ id: COMPANY }) })
    expect(foreign.status).toBe(404)
  })

  it("no such taxpayer, or the registry not answering: the answer says which, and nothing is kept", async () => {
    as(ORG, MANAGER, "manager", "Aytən Quliyeva")
    const before = await kept()
    const missing = await press("1700000002")
    expect([missing.status, missing.body.code]).toEqual([404, "NOT_FOUND"])
    registry.down = true
    const down = await press(CLEAN)
    registry.down = false
    expect([down.status, down.body.code]).toEqual([502, "REGISTRY_UNAVAILABLE"])
    expect(await kept()).toEqual(before)
    const invalid = await press("12")
    expect([invalid.status, invalid.body.code]).toEqual([400, "INVALID_VOEN"])
  })

  it("a reader may not ask the registry; the table takes only a VÖEN of ten digits", async () => {
    as(ORG, READER, "viewer", "Oxucu")
    expect((await press(CLEAN)).status).toBe(403)
    await expect(
      bypass(() => prisma.counterpartyTaxCheck.create({ data: { organizationId: ORG, voen: "12345", facts: {}, questions: 0 } })),
    ).rejects.toThrow(/counterparty_tax_checks_voen_check/)
  })
})
