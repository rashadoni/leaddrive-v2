/**
 * The organizations, the chart and the settings of the books on a real Postgres (ERP cards 008–010), the application
 * connected as a role without SUPERUSER and BYPASSRLS, the tables made by the migrations themselves. The real routes
 * run under the real requireAuth; only the browser session is stood in.
 */
import { spawnSync } from "node:child_process"
import { createRequire } from "node:module"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { homedir, tmpdir } from "node:os"
import path from "node:path"
import { NextRequest } from "next/server"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"
import { organizationForeignKeys } from "./helpers/organization-foreign-keys"

const databaseUrl = process.env.ERP_TEST_DATABASE_URL

const scratch = vi.hoisted(() => {
  const admin = process.env.ERP_TEST_DATABASE_URL
  if (!admin) return null
  const name = `erp_entities_${process.pid}_${Date.now()}`
  const role = `${name}_app`
  const db = new URL(admin)
  db.pathname = `/${name}`
  const app = new URL(db)
  app.username = role
  app.password = "erp-fixture-only"
  process.env.DATABASE_URL = app.toString()
  process.env.TENANT_PII_MASTER_KEY = "0123456789abcdef".repeat(4) // gitleaks:allow — synthetic test key
  return { name, role, adminDb: db.toString() }
})
const session = vi.hoisted(() => ({ current: null as Record<string, unknown> | null }))
vi.mock("@/lib/auth", () => ({ auth: async () => session.current }))
/** Nothing is posted and nothing is closed before the cards that bring it: here the books say what a test needs. */
const books = vi.hoisted(() => ({ posted: null as string | null, closed: null as string | null }))
vi.mock("@/lib/erp/books-state", () => ({
  lastPostedDay: async (_orgId: string, _entity: string, from: string) => (books.posted && books.posted >= from ? books.posted : null),
  closedThrough: async () => books.closed,
}))
vi.mock("@/lib/mobile-auth", async () => (await import("./mocks/mobile-auth")).makeMobileAuthMock())

const PRISMA_CLI = createRequire(import.meta.url).resolve("prisma/build/index.js")
const API = "http://localhost:3000/api/v1/accounting/legal-entities"
const ORG = "erp-tenant"
const OTHER = "erp-tenant-other"
const PLAIN = "erp-tenant-without-module"
const DOOMED = "erp-tenant-to-delete"

function cli(args: string[], env: NodeJS.ProcessEnv, input?: string) {
  const result = spawnSync(process.execPath, [PRISMA_CLI, ...args], { input, encoding: "utf8", env, timeout: 240_000, maxBuffer: 16 * 1024 * 1024 })
  if (result.status !== 0) {
    throw new Error(`prisma ${args[0]} failed: ${String(result.stderr || result.stdout || result.error).replace(/postgres(?:ql)?:\/\/[^\s]+/g, "[test database]")}`)
  }
}
const sql = (url: string, statement: string) => cli(["db", "execute", "--url", url, "--stdin"], process.env, statement)

const CARD = { shortName: "LD TEST2 MMC", fullName: "", name: "", prefix: "L2", voen: "", bankName: "", bankAccount: "", address: "", phone: "" }

describe.skipIf(!databaseUrl)("the organizations of the books on a real Postgres", () => {
  type Prisma = typeof import("@/lib/prisma").prisma
  let prisma!: Prisma
  let rls!: typeof import("@/lib/rls-context")
  let list!: typeof import("@/app/api/v1/accounting/legal-entities/route")
  let card!: typeof import("@/app/api/v1/accounting/legal-entities/[id]/route")
  let signers!: typeof import("@/app/api/v1/accounting/legal-entities/[id]/signers/route")
  let signer!: typeof import("@/app/api/v1/accounting/legal-entities/[id]/signers/[signerId]/route")
  let chart!: typeof import("@/app/api/v1/accounting/accounts/route")
  let account!: typeof import("@/app/api/v1/accounting/accounts/[id]/route")
  let policy!: typeof import("@/app/api/v1/accounting/legal-entities/[id]/policy/route")
  let taxes!: typeof import("@/app/api/v1/accounting/legal-entities/[id]/taxes/route")
  let runtime = ""
  let logs = ""
  let schemaFolder = ""

  const as = (role: string, orgId = ORG) => {
    session.current = { user: { id: `${role}-${orgId}`, organizationId: orgId, role, hiddenModules: [], email: `${role}@${orgId}.example`, name: role } }
  }
  const req = (url: string, method = "GET", body?: unknown) => new NextRequest(`${API}${url}`, {
    method, ...(body === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
  })
  const ctx = <T extends Record<string, string>>(params: T) => ({ params: Promise.resolve(params) })
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const call = async (res: Promise<Response>): Promise<{ status: number; body: any }> => {
    const answer = await res
    return { status: answer.status, body: await answer.json() }
  }
  const make = async (over: Partial<typeof CARD> = {}, orgId = ORG) => {
    as("admin", orgId)
    const made = await call(list.POST(req("", "POST", { ...CARD, ...over })))
    expect(made.status, JSON.stringify(made.body)).toBe(201)
    return made.body.data.organization as { id: string; updatedAt: string } & typeof CARD
  }
  const read = (id: string) => call(card.GET(req(`/${id}`), ctx({ id })))
  const names = async () => ((await call(list.GET(req("")))).body.data.organizations as { name: string }[]).map((row) => row.name)
  const sign = (id: string, body: unknown) => call(signers.POST(req(`/${id}/signers`, "POST", body), ctx({ id })))

  beforeAll(async () => {
    // The runtime guard refuses /tmp, as it should in production.
    runtime = mkdtempSync(path.join(homedir(), ".erp-runtime-test-"))
    logs = mkdtempSync(path.join(homedir(), ".erp-logs-test-"))
    process.env.LEADDRIVE_RUNTIME_DIR = runtime
    process.env.LEADDRIVE_LOG_DIR = logs
    sql(databaseUrl!, `CREATE ROLE "${scratch!.role}" LOGIN PASSWORD 'erp-fixture-only' NOSUPERUSER NOBYPASSRLS`)
    sql(databaseUrl!, `CREATE DATABASE "${scratch!.name}"`)
    schemaFolder = mkdtempSync(path.join(tmpdir(), "erp-schema-"))
    const schema = path.join(schemaFolder, "schema.prisma")
    writeFileSync(schema, readFileSync("prisma/schema.prisma", "utf8").split("\n").filter((line) => !/Unsupported\("vector/.test(line)).join("\n"))
    cli(["db", "push", "--schema", schema, "--skip-generate", "--accept-data-loss"], { ...process.env, DATABASE_URL: scratch!.adminDb, DIRECT_URL: scratch!.adminDb })
    sql(scratch!.adminDb, organizationForeignKeys())
    // Our tables as the migration makes them, with its checks, keys, guard and policies.
    sql(scratch!.adminDb, `DROP TABLE "erp_tax_settings", "erp_accounting_policies", "erp_legal_entity_signers", "erp_legal_entities", "erp_accounts";
${readFileSync("prisma/migrations/20270302090000_erp_legal_entities/migration.sql", "utf8")}
${readFileSync("prisma/migrations/20270303090000_erp_accounts/migration.sql", "utf8")}
${readFileSync("prisma/migrations/20270304090000_erp_accounting_settings/migration.sql", "utf8")}
-- The flag of card 031 (rule N-10), as its migration adds it.
ALTER TABLE "erp_accounting_policies" ADD COLUMN "moneyInTransit" BOOLEAN NOT NULL DEFAULT false;
-- The day of the opening balances (card 042).
ALTER TABLE "erp_legal_entities" ADD COLUMN "openingOn" DATE;
GRANT USAGE ON SCHEMA public TO "${scratch!.role}"; GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO "${scratch!.role}"`)

    prisma = (await import("@/lib/prisma")).prisma
    rls = await import("@/lib/rls-context")
    list = await import("@/app/api/v1/accounting/legal-entities/route")
    card = await import("@/app/api/v1/accounting/legal-entities/[id]/route")
    signers = await import("@/app/api/v1/accounting/legal-entities/[id]/signers/route")
    signer = await import("@/app/api/v1/accounting/legal-entities/[id]/signers/[signerId]/route")
    chart = await import("@/app/api/v1/accounting/accounts/route")
    account = await import("@/app/api/v1/accounting/accounts/[id]/route")
    policy = await import("@/app/api/v1/accounting/legal-entities/[id]/policy/route")
    taxes = await import("@/app/api/v1/accounting/legal-entities/[id]/taxes/route")
    await rls.runWithRlsBypass(async () => {
      for (const id of [ORG, OTHER, PLAIN, DOOMED]) {
        await prisma.organization.create({ data: { id, name: id, slug: id, modules: { crm: true, finance: true, ...(id === PLAIN ? {} : { accounting: true }) } } })
        for (const role of ["admin", "manager", "sales"]) {
          await prisma.user.create({ data: { id: `${role}-${id}`, organizationId: id, email: `${role}@${id}.example`, name: role, passwordHash: "x", role } })
        }
      }
    })
  }, 300_000)

  afterAll(async () => {
    await prisma?.$disconnect()
    for (const folder of [runtime, logs, schemaFolder]) if (folder) rmSync(folder, { recursive: true, force: true })
    sql(databaseUrl!, `DROP DATABASE IF EXISTS "${scratch!.name}" WITH (FORCE)`)
    sql(databaseUrl!, `DROP ROLE IF EXISTS "${scratch!.role}"`)
  }, 60_000)

  it("the checks below run as a role the policies hold", async () => {
    const [who] = await rls.runWithRlsBypass(() => prisma.$queryRawUnsafe(`SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user`)) as { rolsuper: boolean; rolbypassrls: boolean }[]
    expect(who).toEqual({ rolsuper: false, rolbypassrls: false })
  })

  it("u1-A-07: an organization is written with an empty VÖEN, its names filled in, and changed by one person at a time", async () => {
    const made = await make()
    const opened = (await read(made.id)).body.data
    expect(opened.organization).toMatchObject({ shortName: "LD TEST2 MMC", fullName: 'Məhdud məsuliyyətli cəmiyyət "LD TEST2"', name: "LD TEST2 MMC", prefix: "L2", voen: "" })
    expect(opened.mayWrite).toBe(true)

    const save = (body: object) => call(card.PATCH(req(`/${made.id}`, "PATCH", body), ctx({ id: made.id })))
    const next = { ...CARD, name: "LD TEST2", voen: "2109876543", bankName: "Kapital Bank ASC", bankAccount: "az00 ldts 0000 0003", address: "Bakı", phone: "012 555 55 55" }
    const both = await Promise.all([save({ ...next, updatedAt: made.updatedAt }), save({ ...next, phone: "012 444", updatedAt: made.updatedAt })])
    expect(both.map((answer) => answer.status).sort()).toEqual([200, 409])
    expect(both.find((answer) => answer.status === 409)!.body.code).toBe("STALE")
    expect((await read(made.id)).body.data.organization).toMatchObject({ name: "LD TEST2", voen: "2109876543", bankAccount: "AZ00LDTS00000003", address: "Bakı" })

    expect(await save({ ...next, voen: "123", updatedAt: made.updatedAt })).toMatchObject({ status: 400, body: { problems: { voen: "voen" } } })
    expect((await call(list.POST(req("", "POST", { ...CARD, shortName: " " })))).body.problems).toEqual({ shortName: "required" })
  })

  it("u1-A-03#008: an organization starts in the setup state, and nobody sends another one", async () => {
    const made = await make({ shortName: "LD TEST4 MMC" })
    const stored = () => rls.runWithTenant(ORG, () => prisma.erpLegalEntity.findFirst({ where: { organizationId: ORG, id: made.id }, select: { state: true, resetNumber: true } }))
    expect(await stored()).toEqual({ state: "setup", resetNumber: 0 })
    expect((await call(list.POST(req("", "POST", { ...CARD, state: "live" })))).status).toBe(400)
    expect((await call(card.PATCH(req(`/${made.id}`, "PATCH", { ...CARD, state: "live", updatedAt: made.updatedAt }), ctx({ id: made.id })))).status).toBe(400)
    expect(await stored()).toEqual({ state: "setup", resetNumber: 0 })
    await expect(rls.runWithTenant(ORG, () => prisma.erpLegalEntity.updateMany({ where: { organizationId: ORG, id: made.id }, data: { state: "closed" } }))).rejects.toThrow()
  })

  it("u1-A-06: the signatures keep their history, and a form is printed with those of its date", async () => {
    const { id } = await make({ shortName: "İmza MMC" })
    const { readPrintSigners } = await import("@/lib/erp/legal-entity-store")
    expect((await sign(id, { role: "director", validFrom: "2026-01-01", fullName: "Əliyev R.", position: "Direktor" })).status).toBe(200)
    expect((await sign(id, { role: "chief_accountant", validFrom: "2026-01-01", fullName: "Quliyeva S.", position: "Baş mühasib" })).status).toBe(200)
    await sign(id, { role: "director", validFrom: "2026-06-15", fullName: "Məmmədova", position: "Direktor" })
    // The same day again corrects that entry, it does not add a second one.
    const last = await sign(id, { role: "director", validFrom: "2026-06-15", fullName: "Məmmədova L.", position: "Baş direktor" })
    const own = (last.body.data.signers as { id: string; role: string; validFrom: string; fullName: string }[]).filter((entry) => entry.role === "director")
    expect(own.map((entry) => [entry.validFrom, entry.fullName])).toEqual([["2026-06-15", "Məmmədova L."], ["2026-01-01", "Əliyev R."]])

    const on = (day: string) => rls.runWithTenant(ORG, () => readPrintSigners(ORG, id, day))
    expect(await on("2026-06-14")).toEqual({ director: { fullName: "Əliyev R.", position: "Direktor" }, chief_accountant: { fullName: "Quliyeva S.", position: "Baş mühasib" }, cashier: null })
    expect((await on("2026-06-15")).director).toEqual({ fullName: "Məmmədova L.", position: "Baş direktor" })

    expect((await sign(id, { role: "storekeeper", validFrom: "2026-01-01", fullName: "X", position: "" })).status).toBe(400)
    expect((await sign(id, { role: "cashier", validFrom: "2026-02-30", fullName: "X", position: "" })).status).toBe(400)
    expect((await call(signer.DELETE(req(`/${id}/signers/${own[0].id}`, "DELETE"), ctx({ id, signerId: own[0].id })))).status).toBe(200)
    expect((await on("2026-12-31")).director?.fullName).toBe("Əliyev R.")
  })

  it("another tenant sees and changes nothing, and a question without a tenant is refused", async () => {
    const mine = await make({ shortName: "Bizim MMC" })
    await make({ shortName: "Onların MMC" }, OTHER)
    as("admin", OTHER)
    expect(await names()).toEqual(["Onların MMC"])
    expect((await read(mine.id)).status).toBe(404)
    expect((await call(card.PATCH(req(`/${mine.id}`, "PATCH", { ...CARD, updatedAt: mine.updatedAt }), ctx({ id: mine.id })))).status).toBe(404)
    expect((await sign(mine.id, { role: "director", validFrom: "2026-01-01", fullName: "Yad", position: "" })).status).toBe(404)
    // Even a statement that forgets the tenant in its WHERE.
    expect(await rls.runWithTenant(OTHER, () => prisma.erpLegalEntity.count({ where: { id: mine.id } }))).toBe(0)
    await expect(rls.runWithTenant(OTHER, () => prisma.erpLegalEntity.create({ data: { organizationId: ORG, shortName: "X", name: "X" } }))).rejects.toThrow()

    const { PrismaClient } = await import("@prisma/client")
    const bare = new PrismaClient()
    try {
      await expect(bare.$queryRawUnsafe(`SELECT "id" FROM "erp_legal_entities"`)).rejects.toThrow(/without a tenant/)
      await expect(bare.$queryRawUnsafe(`SELECT "id" FROM "erp_legal_entity_signers"`)).rejects.toThrow(/without a tenant/)
    } finally {
      await bare.$disconnect()
    }
  })

  it("the manager reads, sales does not, and a tenant without the module is refused", async () => {
    const { id } = await make({ shortName: "Hüquq MMC" })
    as("manager")
    expect((await read(id)).body.data.mayWrite).toBe(false)
    expect((await call(list.POST(req("", "POST", CARD)))).status).toBe(403)
    expect((await sign(id, { role: "director", validFrom: "2026-01-01", fullName: "X", position: "" })).status).toBe(403)
    as("sales")
    expect((await call(list.GET(req("")))).status).toBe(403)
    as("admin", PLAIN)
    expect((await call(list.GET(req("")))).status).toBe(403)
  })

  it("u1-A-04: every table of the books belongs to one organization or is named as shared by all", async () => {
    const { ERP_LEDGER_TABLES } = await import("@/lib/tenant-provisioning")
    /** Goods, counterparties, warehouses and the chart of accounts are one for the company; so are the organizations themselves. */
    const SHARED = new Set(["erp_currency_rates", "erp_people", "erp_item_supply", "erp_price_kinds", "erp_price_changes", "erp_prices", "erp_price_looks", "erp_customer_prices", "erp_legal_entities", "erp_cash_flow_items", "erp_supplier_items", "erp_accounts", "erp_item_folders", "erp_nomenclature_groups", "erp_units", "erp_item_vat_rates", "erp_warehouses", "erp_warehouse_responsibles", "erp_counterparty_folders", "erp_other_income_expenses", "erp_cost_items", "erp_posting_settings", "erp_accounting_parameters", "erp_report_settings", "erp_express_settings"])
    // A line of a document, a posting and the answer to a press belong to their document, which names the organization.
    const PART_OF: Record<string, string> = { erp_landed_lines: "erp_documents", erp_report_lines: "erp_documents", erp_asset_terms: "erp_assets", erp_reservation_lines: "erp_reservations", erp_reservation_takes: "erp_reservations", erp_document_lines: "erp_documents", erp_payment_lines: "erp_documents", erp_document_advances: "erp_documents", erp_adjustment_lines: "erp_documents", erp_vat_offset_lines: "erp_documents", erp_vat_writeoff_lines: "erp_documents", erp_opening_lines: "erp_documents", erp_reconciliations: "erp_documents", erp_operation_lines: "erp_documents", erp_postings: "erp_documents", erp_posting_receipts: "erp_documents", erp_eqaime_entries: "erp_documents" }
    const rows = await rls.runWithRlsBypass(() => prisma.$queryRawUnsafe(
      `SELECT table_name::text, array_agg(column_name::text) AS columns FROM information_schema.columns WHERE table_schema = 'public' AND table_name::text = ANY($1::text[]) GROUP BY table_name`, [...ERP_LEDGER_TABLES],
    )) as { table_name: string; columns: string[] }[]
    expect(rows.map((row) => row.table_name).sort()).toEqual([...ERP_LEDGER_TABLES].sort())
    for (const row of rows) {
      expect(row.columns, row.table_name).toContain("organizationId")
      const owner = rows.find((one) => one.table_name === (PART_OF[row.table_name] ?? row.table_name))!
      if (!SHARED.has(row.table_name)) expect(owner.columns, row.table_name).toContain("legalEntityId")
    }
  })

  const accountsUrl = "http://localhost:3000/api/v1/accounting/accounts"
  const addAccount = (body: unknown) => call(chart.POST(new NextRequest(accountsUrl, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })))
  const dropAccount = (id: string) => call(account.DELETE(new NextRequest(`${accountsUrl}/${encodeURIComponent(id)}`, { method: "DELETE" }), ctx({ id })))
  const readChart = async () => (await call(chart.GET(new NextRequest(accountsUrl)))).body.data as { accounts: import("@/lib/erp/chart").ChartAccount[]; mayWrite: boolean }

  it("u1-A-34: the chart is laid into the books once, whole, however many open them at the same time", async () => {
    const { parseSupply } = await import("@/lib/erp/chart")
    const { CHART_SUPPLY } = await import("@/lib/erp/chart-supply")
    as("manager")
    const [first, second] = await Promise.all([readChart(), readChart()])
    expect(first.mayWrite).toBe(false)
    expect(second.accounts).toHaveLength(first.accounts.length)
    const supplied = new Map(parseSupply(CHART_SUPPLY).map(({ area: _area, ...one }) => [one.code, one]))
    expect(first.accounts).toHaveLength(supplied.size)
    for (const { id: _id, supplied: mark, ...one } of (await readChart()).accounts) {
      expect(mark).toBe(true)
      expect(one).toEqual(supplied.get(one.code))
    }
    const [{ area }] = await rls.runWithTenant(ORG, () => prisma.erpAccount.findMany({ where: { organizationId: ORG, code: "217.АВ" } })) as { area: string }[]
    expect(area).toBe("vat")
    const { PrismaClient } = await import("@prisma/client")
    const bare = new PrismaClient()
    try {
      await expect(bare.$queryRawUnsafe(`SELECT "id" FROM "erp_accounts"`)).rejects.toThrow(/without a tenant/)
    } finally {
      await bare.$disconnect()
    }
    // The mark of the section is internal: it does not leave the server.
    expect(first.accounts[0]).not.toHaveProperty("area")
  })

  it("u1-A-35: an own subaccount is added to a supplied account and deleted; a supplied one stays, whoever asks", async () => {
    as("admin")
    const made = await Promise.all([addAccount({ parentId: "205.01", suffix: "1", name: "Mərkəzi anbar" }), addAccount({ parentId: "205.01", suffix: "1", name: "İkinci" })])
    expect(made.map((answer) => answer.status).sort()).toEqual([201, 409])
    expect(made.find((answer) => answer.status === 409)!.body.code).toBe("CODE_TAKEN")
    const own = made.find((answer) => answer.status === 201)!.body.data.account as { id: string }
    expect(own).toMatchObject({ code: "205.01.1", parentCode: "205.01", kind: "A", quantity: true, supplied: false, subkonto: [{ kind: "items", turnover: false }, { kind: "batches", turnover: false }] })
    // The next opening of the books keeps it.
    expect((await readChart()).accounts.map((one) => one.code)).toContain("205.01.1")

    expect((await addAccount({ parentId: "20", suffix: "9", name: "X" })).body.code).toBe("PARENT_NOT_ALLOWED")
    expect((await addAccount({ parentId: own.id, suffix: "1", name: "X" })).body.code).toBe("PARENT_NOT_ALLOWED")
    expect((await addAccount({ parentId: "nothing", suffix: "1", name: "X" })).status).toBe(404)
    expect((await addAccount({ parentId: "205", suffix: "9.9", name: "X" })).status).toBe(400)

    expect(await dropAccount("205.01")).toMatchObject({ status: 409, body: { code: "SUPPLIED_ACCOUNT" } })
    await expect(rls.runWithTenant(ORG, () => prisma.erpAccount.deleteMany({ where: { organizationId: ORG, id: "205.01" } }))).rejects.toThrow()
    await expect(rls.runWithTenant(ORG, () => prisma.erpAccount.updateMany({ where: { organizationId: ORG, id: "205.01" }, data: { code: "205.99" } }))).rejects.toThrow()

    as("manager")
    expect((await addAccount({ parentId: "205", suffix: "50", name: "X" })).status).toBe(403)
    expect((await dropAccount(own.id)).status).toBe(403)
    as("admin", OTHER)
    expect((await readChart()).accounts.map((one) => one.code)).not.toContain("205.01.1")
    expect((await dropAccount(own.id)).status).toBe(404)
    as("admin")
    expect((await dropAccount(own.id)).status).toBe(200)
    expect((await readChart()).accounts.map((one) => one.code)).not.toContain("205.01.1")
  })

  type History = { records: Record<string, unknown>[]; seen: string }
  const readPolicy = async (id: string) => (await call(policy.GET(req(`/${id}/policy`), ctx({ id })))).body.data as { policy: History; mayWrite: boolean }
  const readTaxes = async (id: string) => (await call(taxes.GET(req(`/${id}/taxes`), ctx({ id })))).body.data as { taxSystem: History; vat: History; mayWrite: boolean }
  const postPolicy = (id: string, body: unknown) => call(policy.POST(req(`/${id}/policy`, "POST", body), ctx({ id })))
  const postTaxes = (id: string, body: unknown) => call(taxes.POST(req(`/${id}/taxes`, "POST", body), ctx({ id })))
  const NEW = { stockValuation: "fifo", costAccount: "721", vatWholesale: false, vatRetail: false, vatAccount: "" }
  /** An organization entered in October 2026, as the ones the program was watched on. */
  const entered = async (shortName: string) => {
    books.posted = null
    books.closed = null
    const { id } = await make({ shortName })
    await rls.runWithTenant(ORG, () => prisma.erpLegalEntity.updateMany({ where: { organizationId: ORG, id }, data: { createdAt: new Date("2026-10-08T09:00:00Z") } }))
    return id
  }
  /** Writes over what the form shows now, as the bar «Apply from» does. */
  const writePolicy = async (id: string, validFrom: string, part: object = {}, isNew = false) => {
    const { records, seen } = (await readPolicy(id)).policy
    const { id: _id, validFrom: _month, ...shown } = records[0]
    return postPolicy(id, { ...shown, ...part, validFrom, seen, isNew })
  }
  const months = (history: History) => history.records.map((record) => record.validFrom)

  it("u1-A-17, u1-A-18: an organization has its settings from the start, and a change is a new record that leaves the earlier ones", async () => {
    const id = await entered("Siyasət MMC")
    // Two people open the forms at once: the first records are written once.
    const [one, two] = await Promise.all([readPolicy(id), readPolicy(id), readTaxes(id), readTaxes(id)])
    expect(one.policy).toEqual(two.policy)
    expect(one.policy.records).toEqual([{ id: expect.any(String), validFrom: "2025-01", ...NEW }])
    const tax = await readTaxes(id)
    expect([tax.taxSystem.records, tax.vat.records]).toEqual([
      [{ id: expect.any(String), validFrom: "2025-01", taxSystem: "general" }], [{ id: expect.any(String), validFrom: "2025-01", vatExempt: false, advanceInvoices: "always" }],
    ])

    // Posting does not lock the policy.
    books.posted = "2026-05-20"
    expect((await writePolicy(id, "2026-03", { costAccount: "721.05" })).status).toBe(200)
    const after = (await readPolicy(id)).policy
    expect(after.records.map((record) => [record.validFrom, record.costAccount])).toEqual([["2026-03", "721.05"], ["2025-01", "721"]])
    // The month of a record itself: that record is corrected, a second one is not added.
    expect((await writePolicy(id, "2026-03", { costAccount: "721.04" })).status).toBe(200)
    expect(months((await readPolicy(id)).policy)).toEqual(["2026-03", "2025-01"])
    expect(await writePolicy(id, "2026-03", {}, true)).toMatchObject({ status: 409, body: { code: "MONTH_TAKEN" } })
    expect((await postPolicy(id, { ...NEW, seen: after.seen, isNew: false })).status).toBe(400)
  })

  it("u1-A-10, u1-A-12: a document of January takes January's record, one of March the record from March", async () => {
    const id = await entered("Tarixçə MMC")
    await readTaxes(id)
    const { readSettingsOn } = await import("@/lib/erp/accounting-settings-store")
    const on = (day: string) => rls.runWithTenant(ORG, () => readSettingsOn(ORG, id, day))
    expect((await writePolicy(id, "2026-03", { vatWholesale: true, vatAccount: "217.АВ" })).status).toBe(200)
    // The table keeps the exemption by month; the form does not take such a record in the first version.
    await rls.runWithTenant(ORG, () => prisma.erpTaxSetting.create({ data: { organizationId: ORG, legalEntityId: id, page: "vat", validFrom: new Date("2026-03-01T00:00:00Z"), vatExempt: true, advanceInvoices: "always" } }))
    const seen = (await readTaxes(id)).vat.seen
    expect(await postTaxes(id, { page: "vat", vatExempt: true, advanceInvoices: "always", validFrom: "2026-06", seen, isNew: true })).toMatchObject({ status: 409, body: { code: "NOT_IN_FIRST_VERSION" } })

    const january = await on("2026-01-15")
    expect([january.policy?.validFrom, january.policy?.vatWholesale, january.vat?.vatExempt, january.taxSystem?.taxSystem]).toEqual(["2025-01", false, false, "general"])
    const february = await on("2026-02-28")
    expect([february.policy?.vatWholesale, february.vat?.vatExempt]).toEqual([false, false])
    const march = await on("2026-03-01")
    expect([march.policy?.vatWholesale, march.policy?.vatAccount, march.vat?.vatExempt]).toEqual([true, "217.АВ", true])
    expect(await on("2024-12-31")).toEqual({ policy: null, taxSystem: null, vat: null })
  })

  it("u1-A-09, u1-A-11, u1-A-15: the two tax pages keep separate histories, and only «General» is taken", async () => {
    const id = await entered("Vergi MMC")
    const before = await readTaxes(id)
    expect(await postTaxes(id, { page: "tax_system", taxSystem: "simplified", validFrom: "2026-02", seen: before.taxSystem.seen, isNew: true })).toMatchObject({ status: 409, body: { code: "NOT_IN_FIRST_VERSION" } })
    const written = await postTaxes(id, { page: "vat", vatExempt: false, advanceInvoices: "always", validFrom: "2026-02", seen: before.vat.seen, isNew: true })
    expect(written.status).toBe(200)
    const after = await readTaxes(id)
    expect([months(after.taxSystem), months(after.vat)]).toEqual([["2025-01"], ["2026-02", "2025-01"]])
    expect(after.vat.records.map((record) => record.advanceInvoices)).toEqual(["always", "always"])
    // A record never carries the other page's values, whoever writes it.
    await expect(rls.runWithTenant(ORG, () => prisma.erpTaxSetting.create({ data: { organizationId: ORG, legalEntityId: id, page: "vat", validFrom: new Date("2026-07-01T00:00:00Z"), taxSystem: "general" } }))).rejects.toThrow()
    await expect(rls.runWithTenant(ORG, () => prisma.erpTaxSetting.create({ data: { organizationId: ORG, legalEntityId: id, page: "tax_system", validFrom: new Date("2026-07-15T00:00:00Z"), taxSystem: "general" } }))).rejects.toThrow()
  })

  it("u1-A-16#010: over a month with posted documents the record is taken, the months are named and nothing else in the books changes", async () => {
    const id = await entered("Yenidən MMC")
    const { ERP_LEDGER_TABLES } = await import("@/lib/tenant-provisioning")
    /** Every table of the books but the policy itself: postings join it with the card that brings them. */
    const rest = async () => Object.fromEntries(await Promise.all(ERP_LEDGER_TABLES.filter((table) => table !== "erp_accounting_policies").map(async (table) => [
      table, await rls.runWithRlsBypass(() => prisma.$queryRawUnsafe(`SELECT md5(COALESCE(string_agg(x::text, '|' ORDER BY x::text), '')) AS sum FROM "${table}" x`)),
    ])))
    expect((await writePolicy(id, "2025-01", { vatWholesale: true, vatRetail: true, vatAccount: "217.АВ" })).body.data.repost).toBeNull()
    const before = await rest()
    books.posted = "2026-01-20"
    const answer = await writePolicy(id, "2026-01", { vatWholesale: false, vatRetail: false })
    expect(answer.status).toBe(200)
    expect(answer.body.data.repost).toEqual({ from: "2026-02", to: "2026-12" })
    expect(months(answer.body.data.policy)).toEqual(["2026-01", "2025-01"])
    expect(await rest()).toEqual(before)
    // A month after the last posted document asks for nothing.
    expect((await writePolicy(id, "2026-02", { vatWholesale: true })).body.data.repost).toBeNull()
  })

  it("u1-A-16a#pre: until it is seen, a VAT record over posted documents and a policy of a closed month are not taken", async () => {
    const id = await entered("Bağlı MMC")
    books.posted = "2026-04-10"
    const vat = async (validFrom: string) => postTaxes(id, { page: "vat", vatExempt: false, advanceInvoices: "always", validFrom, seen: (await readTaxes(id)).vat.seen, isNew: true })
    expect(await vat("2026-04")).toMatchObject({ status: 409, body: { code: "MONTH_HAS_DOCUMENTS" } })
    expect((await vat("2026-05")).status).toBe(200)
    books.closed = "2026-03-31"
    expect(await writePolicy(id, "2026-03", { costAccount: "721.05" })).toMatchObject({ status: 409, body: { code: "MONTH_CLOSED" } })
    expect((await writePolicy(id, "2026-04", { costAccount: "721.05" })).status).toBe(200)
    books.posted = null
    books.closed = null
  })

  it("u1-A-19#010, u1-A-21, u1-A-22#010: the valuation, the cost account and the VAT fields live in the history", async () => {
    const id = await entered("Sahələr MMC")
    expect(await writePolicy(id, "2026-02", { stockValuation: "average" })).toMatchObject({ status: 409, body: { code: "NOT_IN_FIRST_VERSION" } })
    expect((await writePolicy(id, "2026-02", { costAccount: "721.05" })).status).toBe(200)
    expect((await writePolicy(id, "2026-03", { vatWholesale: true, vatRetail: true, vatAccount: "217.АВ" })).status).toBe(200)
    expect((await readPolicy(id)).policy.records.map(({ id: _id, ...record }) => record)).toEqual([
      { validFrom: "2026-03", stockValuation: "fifo", costAccount: "721.05", vatWholesale: true, vatRetail: true, vatAccount: "217.АВ" },
      { validFrom: "2026-02", ...NEW, costAccount: "721.05" },
      { validFrom: "2025-01", ...NEW },
    ])
    // An account that is not in the chart is not taken, and one the policy names stays in it.
    expect((await writePolicy(id, "2026-04", { costAccount: "721.99" })).body.code).toBe("ACCOUNT_NOT_FOUND")
    const own = (await addAccount({ parentId: "721", suffix: "77", name: "Ofis xərcləri" })).body.data.account as { id: string }
    expect((await writePolicy(id, "2026-04", { costAccount: "721.77" })).status).toBe(200)
    expect(await dropAccount(own.id)).toMatchObject({ status: 409, body: { code: "ACCOUNT_IN_USE" } })
    await expect(rls.runWithTenant(ORG, () => prisma.erpAccount.deleteMany({ where: { organizationId: ORG, id: own.id } }))).rejects.toThrow()
  })

  it("u1-A-22a, u1-A-22b#010: each switch is written by itself, and «Wholesale» with the account empty is a record too", async () => {
    const id = await entered("Qeydlər MMC")
    expect((await writePolicy(id, "2026-01", { vatWholesale: true })).status).toBe(200)
    expect((await writePolicy(id, "2026-02", { vatWholesale: false, vatRetail: true })).status).toBe(200)
    expect((await writePolicy(id, "2026-03", { vatWholesale: true, vatRetail: true })).status).toBe(200)
    expect((await readPolicy(id)).policy.records.map((record) => [record.validFrom, record.vatWholesale, record.vatRetail, record.vatAccount])).toEqual([
      ["2026-03", true, true, ""], ["2026-02", false, true, ""], ["2026-01", true, false, ""], ["2025-01", false, false, ""],
    ])
  })

  it("two people at once: the second is told, and nobody but the administrator of this company writes", async () => {
    const id = await entered("İki nəfər MMC")
    const { seen } = (await readPolicy(id)).policy
    const both = await Promise.all(["721.04", "721.05"].map((costAccount) => postPolicy(id, { ...NEW, costAccount, validFrom: "2026-02", seen, isNew: false })))
    expect(both.map((answer) => answer.status).sort()).toEqual([200, 409])
    expect(both.find((answer) => answer.status === 409)!.body.code).toBe("SETTINGS_STALE")

    as("manager")
    expect([(await readPolicy(id)).mayWrite, (await readTaxes(id)).mayWrite]).toEqual([false, false])
    expect((await writePolicy(id, "2026-05")).status).toBe(403)
    as("admin", OTHER)
    expect((await call(policy.GET(req(`/${id}/policy`), ctx({ id })))).status).toBe(404)
    expect((await postPolicy(id, { ...NEW, validFrom: "2026-05", seen, isNew: false })).status).toBe(404)
    expect(await rls.runWithTenant(OTHER, () => prisma.erpAccountingPolicy.count({ where: { legalEntityId: id } }))).toBe(0)
    as("admin")
  })

  it("a demo reset keeps the organizations and the chart; they leave only together with the tenant", async () => {
    const { id } = await make({ shortName: "Silinən MMC" }, DOOMED)
    await sign(id, { role: "director", validFrom: "2026-01-01", fullName: "Əliyev R.", position: "Direktor" })
    const chartSize = (await readChart()).accounts.length
    await addAccount({ parentId: "223", suffix: "50", name: "Bizim bank" })
    await readPolicy(id)
    await readTaxes(id)
    const left = () => rls.runWithRlsBypass(async () => [
      await prisma.erpLegalEntity.count({ where: { organizationId: DOOMED } }), await prisma.erpLegalEntitySigner.count({ where: { organizationId: DOOMED } }),
      await prisma.erpAccount.count({ where: { organizationId: DOOMED } }),
      await prisma.erpAccountingPolicy.count({ where: { organizationId: DOOMED } }), await prisma.erpTaxSetting.count({ where: { organizationId: DOOMED } }),
    ])
    const { clearTenantContent, hardDeleteTenant } = await import("@/lib/tenant-provisioning")
    await rls.runWithRlsBypass(() => clearTenantContent(DOOMED))
    expect(await left()).toEqual([1, 1, chartSize + 1, 1, 2])

    // A DELETE of its own is refused, with the declaration too.
    await expect(rls.runWithTenant(DOOMED, () => prisma.erpLegalEntity.deleteMany({ where: { organizationId: DOOMED } }))).rejects.toThrow()
    await expect(rls.runWithTenant(DOOMED, () => prisma.erpAccountingPolicy.deleteMany({ where: { organizationId: DOOMED } }))).rejects.toThrow()
    await expect(rls.runWithTenant(DOOMED, () => prisma.erpTaxSetting.deleteMany({ where: { organizationId: DOOMED } }))).rejects.toThrow()
    expect(() => sql(scratch!.adminDb, `BEGIN; SET LOCAL app.org_id = '${DOOMED}'; SET LOCAL app.erp_ledger_purge = 'on'; DELETE FROM "erp_legal_entities" WHERE "organizationId" = '${DOOMED}'; COMMIT;`)).toThrow(/only together with its tenant/)
    expect(await left()).toEqual([1, 1, chartSize + 1, 1, 2])

    await rls.runWithRlsBypass(() => hardDeleteTenant(DOOMED))
    expect(await left()).toEqual([0, 0, 0, 0, 0])
    as("admin")
    expect((await names()).length).toBeGreaterThan(0)
  }, 120_000)
})
