/**
 * What every document of the books shares, on a real Postgres (ERP card 014): the number with the organization's
 * prefix and its counter by kind and year, the date with the time, the states and the commands of a document that is
 * not posted, the lines' exact figures in both price modes, and the general setting «Способ расчёта НДС». The
 * application connects as a role without SUPERUSER and BYPASSRLS, the tables of the books are made as the migrations
 * make them, the real routes run under the real requireAuth; only the browser session is stood in.
 */
import { spawnSync } from "node:child_process"
import { createRequire } from "node:module"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { homedir, tmpdir } from "node:os"
import path from "node:path"
import { NextRequest } from "next/server"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"
import { CONTRACTS_STAND_BY_THEMSELVES } from "./helpers/erp-contracts"

const databaseUrl = process.env.ERP_TEST_DATABASE_URL

const scratch = vi.hoisted(() => {
  const admin = process.env.ERP_TEST_DATABASE_URL
  if (!admin) return null
  const name = `erp_documents_${process.pid}_${Date.now()}`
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
vi.mock("@/lib/mobile-auth", async () => (await import("./mocks/mobile-auth")).makeMobileAuthMock())

const PRISMA_CLI = createRequire(import.meta.url).resolve("prisma/build/index.js")
const WAREHOUSE = "http://localhost:3000/api/v1/warehouse"
const ACCOUNTING = "http://localhost:3000/api/v1/accounting"
const ORG = "erp-documents-tenant"
const OTHER = "erp-documents-other"

function cli(args: string[], env: NodeJS.ProcessEnv, input?: string) {
  const result = spawnSync(process.execPath, [PRISMA_CLI, ...args], { input, encoding: "utf8", env, timeout: 240_000, maxBuffer: 16 * 1024 * 1024 })
  if (result.status !== 0) {
    throw new Error(`prisma ${args[0]} failed: ${String(result.stderr || result.stdout || result.error).replace(/postgres(?:ql)?:\/\/[^\s]+/g, "[test database]")}`)
  }
}
const sql = (url: string, statement: string) => cli(["db", "execute", "--url", url, "--stdin"], process.env, statement)

const BOOK_TABLES = [
  "erp_payment_lines", "erp_vat_offset_lines", "erp_opening_lines", "erp_vat_writeoff_lines", "erp_adjustment_lines", "erp_reconciliations", "erp_document_advances", "erp_cash_balances", "erp_cash_entries", "erp_cash_flow_items",
  "acc_entries", "erp_operation_lines", "wh_value_balances", "wh_value_entries", "erp_supplier_items", "erp_vat_events", "erp_settlements", "erp_facts", "erp_contracts",
  "erp_account_rules", "erp_eqaime_entries", "erp_posting_receipts", "wh_balances", "wh_stock_moves", "erp_postings", "erp_document_lines", "erp_documents", "erp_document_counters", "erp_accounting_parameters",
  "erp_posting_settings", "erp_cost_items", "erp_other_income_expenses", "erp_warehouse_responsibles", "erp_warehouses",
  "erp_counterparty_folders", "erp_item_vat_rates", "erp_units", "erp_nomenclature_groups", "erp_item_folders",
  "erp_tax_settings", "erp_accounting_policies", "erp_legal_entity_signers", "erp_legal_entities", "erp_accounts",
]

interface Line { lineNo: number; itemId: string; quantity: string; price: string; amount: string; vatRate: string; vat: string; total: string }
interface Card {
  id: string; number: string; date: string; state: string; priceMode: string; legalEntityId: string; comment: string
  lines: Line[]; commands: string[]; totals: { amount: string; vat: string; total: string }; updatedAt: string
}

describe.skipIf(!databaseUrl)("the frame of a document on a real Postgres", () => {
  type Prisma = typeof import("@/lib/prisma").prisma
  let prisma!: Prisma
  let rls!: typeof import("@/lib/rls-context")
  let documents!: typeof import("@/app/api/v1/warehouse/documents/[kind]/route")
  let fresh!: typeof import("@/app/api/v1/warehouse/documents/[kind]/new/route")
  let document!: typeof import("@/app/api/v1/warehouse/documents/[kind]/[id]/route")
  let mark!: typeof import("@/app/api/v1/warehouse/documents/[kind]/[id]/mark/route")
  let unmark!: typeof import("@/app/api/v1/warehouse/documents/[kind]/[id]/unmark/route")
  let parameters!: typeof import("@/app/api/v1/accounting/parameters/route")
  let runtime = ""
  let logs = ""
  let schemaFolder = ""

  const as = (role: string, orgId = ORG) => {
    session.current = { user: { id: `${role}-${orgId}`, organizationId: orgId, role, hiddenModules: [], email: `${role}@${orgId}.example`, name: role } }
  }
  const req = (base: string, url: string, method = "GET", body?: unknown) => new NextRequest(`${base}${url}`, {
    method, ...(body === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
  })
  const ctx = <T extends Record<string, string>>(params: T) => ({ params: Promise.resolve(params) })
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const call = async (res: Promise<Response>): Promise<{ status: number; body: any }> => {
    const answer = await res
    return { status: answer.status, body: answer.headers.get("content-type")?.includes("json") ? await answer.json() : null }
  }
  const write = (body: object) => call(documents.POST(req(WAREHOUSE, "/documents/receipt", "POST", { comment: "", ...body }), ctx({ kind: "receipt" })))
  const rewrite = (id: string, body: object) => call(document.PATCH(req(WAREHOUSE, `/documents/receipt/${id}`, "PATCH", { comment: "", ...body }), ctx({ kind: "receipt", id })))
  const open = (id: string) => call(document.GET(req(WAREHOUSE, `/documents/receipt/${id}`), ctx({ kind: "receipt", id })))
  const list = () => call(documents.GET(req(WAREHOUSE, "/documents/receipt"), ctx({ kind: "receipt" })))
  const marking = (id: string) => call(mark.POST(req(WAREHOUSE, `/documents/receipt/${id}/mark`, "POST"), ctx({ kind: "receipt", id })))
  const unmarking = (id: string) => call(unmark.POST(req(WAREHOUSE, `/documents/receipt/${id}/unmark`, "POST"), ctx({ kind: "receipt", id })))
  const card = (answer: { body: { data: { document: Card } } }) => answer.body.data.document
  const line = (itemId: string, quantity: string, price: string, vatRate = "18") => ({ itemId, quantity, price, vatRate })

  beforeAll(async () => {
    runtime = mkdtempSync(path.join(homedir(), ".erp-runtime-test-"))
    logs = mkdtempSync(path.join(homedir(), ".erp-logs-test-"))
    process.env.LEADDRIVE_RUNTIME_DIR = runtime
    process.env.LEADDRIVE_LOG_DIR = logs
    sql(databaseUrl!, `CREATE ROLE "${scratch!.role}" LOGIN PASSWORD 'erp-fixture-only' NOSUPERUSER NOBYPASSRLS`)
    sql(databaseUrl!, `CREATE DATABASE "${scratch!.name}"`)
    schemaFolder = mkdtempSync(path.join(tmpdir(), "erp-schema-"))
    const schema = path.join(schemaFolder, "schema.prisma")
    writeFileSync(schema, readFileSync("prisma/schema.prisma", "utf8").split("\n").filter((one) => !/Unsupported\("vector/.test(one)).join("\n"))
    cli(["db", "push", "--schema", schema, "--skip-generate", "--accept-data-loss"], { ...process.env, DATABASE_URL: scratch!.adminDb, DIRECT_URL: scratch!.adminDb })
    // The tables of the books and the new columns of products and companies as the migrations make them.
    sql(scratch!.adminDb, `DROP TABLE ${BOOK_TABLES.map((one) => `"${one}"`).join(", ")};
DROP INDEX "products_organizationId_id_key";
DROP INDEX "companies_organizationId_id_key";
DROP INDEX "e_qaime_invoices_organizationId_id_key";
DROP INDEX "bank_statement_lines_org_id_account_key";
ALTER TABLE "products" DROP COLUMN "erpKind", DROP COLUMN "fullName", DROP COLUMN "folderId", DROP COLUMN "vatCode", DROP COLUMN "nomenclatureGroupId", DROP COLUMN "comment";
ALTER TABLE "users" DROP COLUMN "erpProfile";
ALTER TABLE "bank_accounts" DROP COLUMN "legalEntityId", DROP COLUMN "accountKind", DROP COLUMN "openedOn", DROP COLUMN "closedOn";
ALTER TABLE "companies" DROP COLUMN "erpKind", DROP COLUMN "fullName", DROP COLUMN "folderId", DROP COLUMN "erpContactPersonId";
ALTER TABLE "invoice_payments" DROP COLUMN "erpDocumentId";
${readFileSync("prisma/migrations/20270302090000_erp_legal_entities/migration.sql", "utf8")}
${readFileSync("prisma/migrations/20270303090000_erp_accounts/migration.sql", "utf8")}
${readFileSync("prisma/migrations/20270304090000_erp_accounting_settings/migration.sql", "utf8")}
${readFileSync("prisma/migrations/20270305090000_erp_nomenclature/migration.sql", "utf8")}
${readFileSync("prisma/migrations/20270306090000_erp_nomenclature_item_links/migration.sql", "utf8")}
${readFileSync("prisma/migrations/20270308090000_erp_warehouses_counterparties/migration.sql", "utf8")}
${readFileSync("prisma/migrations/20270310090000_erp_document_frame/migration.sql", "utf8")}
${readFileSync("prisma/migrations/20270311090000_erp_receipt_posting/migration.sql", "utf8")}
${readFileSync("prisma/migrations/20270314090000_erp_sale_posting/migration.sql", "utf8")}
${readFileSync("prisma/migrations/20270315090000_erp_stock_in_out/migration.sql", "utf8")}
${readFileSync("prisma/migrations/20270316090000_erp_transfer_stocktaking/migration.sql", "utf8")}
${readFileSync("prisma/migrations/20270317090000_erp_eqaime_marks/migration.sql", "utf8")}
${readFileSync("prisma/migrations/20270321090000_erp_access_and_account_rules/migration.sql", "utf8")}
${readFileSync("prisma/migrations/20270323090000_erp_contracts_debt_facts/migration.sql", "utf8")}
${readFileSync("prisma/migrations/20270324090000_erp_receipt_from_eqaime/migration.sql", "utf8")}
${readFileSync("prisma/migrations/20270325090000_erp_cost_of_goods/migration.sql", "utf8")}
${readFileSync("prisma/migrations/20270326090000_erp_document_entries/migration.sql", "utf8")}
${readFileSync("prisma/migrations/20270327090000_erp_manual_operations/migration.sql", "utf8")}
${readFileSync("prisma/migrations/20270330090000_erp_stock_at_own_moment/migration.sql", "utf8")}
${readFileSync("prisma/migrations/20270331090000_erp_money_directories/migration.sql", "utf8")}
${readFileSync("prisma/migrations/20270401090000_erp_payments/migration.sql", "utf8")}
${readFileSync("prisma/migrations/20270402090000_erp_payment_entries/migration.sql", "utf8")}
${readFileSync("prisma/migrations/20270403090000_erp_payment_vat/migration.sql", "utf8")}
${readFileSync("prisma/migrations/20270403150000_erp_statement_lines/migration.sql", "utf8")}
${readFileSync("prisma/migrations/20270404090000_erp_advance_offset/migration.sql", "utf8")}
${readFileSync("prisma/migrations/20270405090000_erp_crm_invoices_adjustment/migration.sql", "utf8")}
${readFileSync("prisma/migrations/20270406090000_erp_vat_offset/migration.sql", "utf8")}
${readFileSync("prisma/migrations/20270407090000_erp_returns/migration.sql", "utf8")}
${readFileSync("prisma/migrations/20270408090000_erp_vat_deposit/migration.sql", "utf8")}
${readFileSync("prisma/migrations/20270409090000_erp_opening_balances/migration.sql", "utf8")}
${CONTRACTS_STAND_BY_THEMSELVES}
GRANT USAGE ON SCHEMA public TO "${scratch!.role}"; GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO "${scratch!.role}"`)

    prisma = (await import("@/lib/prisma")).prisma
    rls = await import("@/lib/rls-context")
    documents = await import("@/app/api/v1/warehouse/documents/[kind]/route")
    fresh = await import("@/app/api/v1/warehouse/documents/[kind]/new/route")
    document = await import("@/app/api/v1/warehouse/documents/[kind]/[id]/route")
    mark = await import("@/app/api/v1/warehouse/documents/[kind]/[id]/mark/route")
    unmark = await import("@/app/api/v1/warehouse/documents/[kind]/[id]/unmark/route")
    parameters = await import("@/app/api/v1/accounting/parameters/route")
    await rls.runWithRlsBypass(async () => {
      for (const [id, language] of [[ORG, "az"], [OTHER, "ru"]]) {
        await prisma.organization.create({ data: { id, name: id, slug: id, settings: { language, timezone: "Asia/Baku" }, modules: { crm: true, sales: true, warehouse: true, accounting: true } } })
        for (const role of ["admin", "manager", "viewer"]) {
          await prisma.user.create({ data: { id: `${role}-${id}`, organizationId: id, email: `${role}@${id}.example`, name: role, passwordHash: "x", role } })
        }
      }
      // Three test firms as the demo names their documents: LD00-, L200-, and a ready firm without a prefix.
      for (const [id, prefix] of [["ld", "LD"], ["l2", "L2"], ["bare", ""]]) {
        await prisma.erpLegalEntity.create({ data: { organizationId: ORG, id, shortName: id, name: `${id.toUpperCase()} TEST MMC`, prefix } })
      }
      await prisma.erpLegalEntity.create({ data: { organizationId: OTHER, id: "other-firm", shortName: "x", name: "Other MMC", prefix: "OT" } })
      for (const [id, name] of [["item-a", "Un"], ["item-b", "Şəkər"], ["item-c", "Su"]]) {
        await prisma.product.create({ data: { organizationId: ORG, id, name, unit: "ədəd" } })
      }
      await prisma.erpItemVatRate.create({ data: { organizationId: ORG, productId: "item-c", validFrom: null, rate: "none" } })
    })
  }, 300_000)

  afterAll(async () => {
    await prisma?.$disconnect()
    for (const one of [runtime, logs, schemaFolder]) if (one) rmSync(one, { recursive: true, force: true })
    sql(databaseUrl!, `DROP DATABASE IF EXISTS "${scratch!.name}" WITH (FORCE)`)
    sql(databaseUrl!, `DROP ROLE IF EXISTS "${scratch!.role}"`)
  }, 60_000)

  it("the checks below run as a role the policies hold", async () => {
    const [who] = await rls.runWithRlsBypass(() => prisma.$queryRawUnsafe(`SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user`)) as { rolsuper: boolean; rolbypassrls: boolean }[]
    expect(who).toEqual({ rolsuper: false, rolbypassrls: false })
    const forced = await rls.runWithRlsBypass(() => prisma.$queryRawUnsafe(`
      SELECT relname::text AS name, relrowsecurity AS "on", relforcerowsecurity AS forced FROM pg_class
       WHERE relname IN ('erp_accounting_parameters', 'erp_document_counters', 'erp_documents', 'erp_document_lines') ORDER BY relname`)) as { name: string; on: boolean; forced: boolean }[]
    expect(forced).toHaveLength(4)
    for (const one of forced) expect(one, one.name).toMatchObject({ on: true, forced: true })
  })

  it("u1-A-68#014: the number is the organization's prefix, «00-» and six digits, counted for each organization", async () => {
    as("admin")
    const numbers: string[] = []
    for (const legalEntityId of ["ld", "l2", "bare", "ld"]) {
      const made = await write({ legalEntityId, date: "2026-03-02T10:00:00", lines: [] })
      expect(made.status).toBe(201)
      numbers.push(card(made).number)
    }
    expect(numbers).toEqual(["LD00-000001", "L200-000001", "0000-000001", "LD00-000002"])
    // Another tenant keeps its own counter, and does not see this one's documents.
    as("admin", OTHER)
    expect(card(await write({ legalEntityId: "other-firm", date: "2026-03-02T10:00:00", lines: [] })).number).toBe("OT00-000001")
    expect((await list()).body.data.documents.map((one: { number: string }) => one.number)).toEqual(["OT00-000001"])
    expect((await write({ legalEntityId: "ld", lines: [] })).status).toBe(404)
  })

  it("u1-A-66: each kind of document counts its own numbers, two at once get two, a new year starts from 1", async () => {
    as("admin")
    const at = await Promise.all(Array.from({ length: 6 }, () => write({ legalEntityId: "l2", date: "2026-05-01T09:00:00", lines: [] })))
    expect(at.map((one) => one.status)).toEqual([201, 201, 201, 201, 201, 201])
    expect(at.map((one) => card(one).number).sort()).toEqual(["L200-000002", "L200-000003", "L200-000004", "L200-000005", "L200-000006", "L200-000007"])
    expect(card(await write({ legalEntityId: "l2", date: "2027-01-01T00:00:01", lines: [] })).number).toBe("L200-000001")
    expect(card(await write({ legalEntityId: "l2", date: "2026-12-31T23:59:59", lines: [] })).number).toBe("L200-000008")
    const counters = await rls.runWithTenant(ORG, () => prisma.erpDocumentCounter.findMany({ where: { organizationId: ORG, legalEntityId: "l2" }, orderBy: { year: "asc" } })) as { kind: string; year: number; last: number }[]
    expect(counters.map(({ kind, year, last }) => [kind, year, last])).toEqual([["receipt", 2026, 8], ["receipt", 2027, 1]])
    // A written document moved to another year keeps its number.
    const moved = card(await write({ legalEntityId: "l2", date: "2026-06-01T09:00:00", lines: [] }))
    expect(card(await rewrite(moved.id, { legalEntityId: "l2", date: "2027-02-01T09:00:00", lines: [], updatedAt: moved.updatedAt })).number).toBe(moved.number)
  })

  it("u2-B-304: the date is a date with the time, kept to the second; a new document opens with the clock now", async () => {
    as("admin")
    const made = card(await write({ legalEntityId: "ld", date: "2024-09-20T12:00:00", lines: [] }))
    expect(made.date).toBe("2024-09-20T12:00:00")
    expect(card(await open(made.id)).date).toBe("2024-09-20T12:00:00")
    const opened = (await call(fresh.GET(req(WAREHOUSE, "/documents/receipt/new"), ctx({ kind: "receipt" })))).body.data.document
    const baku = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Baku", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" }).format(new Date()).replace(" ", "T")
    expect(Math.abs(Date.parse(`${opened.date}Z`) - Date.parse(`${baku}Z`))).toBeLessThan(120_000)
    expect(opened.date).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/)
  })

  it("u3-K-01#014: amount = quantity × price to the kopeck, VAT = amount × rate: 850 × 199,99 = 169 991,50, 18 % = 30 598,47", async () => {
    as("admin")
    const made = card(await write({ legalEntityId: "ld", date: "2026-04-01T10:00:00", priceMode: "on_top", lines: [line("item-a", "850", "199,99")] }))
    expect(made.lines[0]).toMatchObject({ quantity: "850.000", price: "199.99", amount: "169991.50", vatRate: "18", vat: "30598.4700", total: "200589.97" })
    expect(made.totals).toEqual({ amount: "169991.50", vat: "30598.47", total: "200589.97" })
    const [kept] = await rls.runWithTenant(ORG, () => prisma.$queryRawUnsafe(`SELECT amount::text, vat::text, total::text FROM erp_document_lines WHERE "documentId" = $1`, made.id)) as { amount: string; vat: string; total: string }[]
    expect(kept).toEqual({ amount: "169991.50", vat: "30598.4700", total: "200589.97" })
  })

  it("u1-A-70: the price keeps two places — 15,254237 becomes 15,25 — VAT four, «Cəmi» two: 15,25 + 2,7450 = 18,00", async () => {
    as("admin")
    const made = card(await write({ legalEntityId: "ld", date: "2026-04-01T10:00:00", priceMode: "on_top", lines: [line("item-a", "1", "15,254237")] }))
    expect(made.lines[0]).toMatchObject({ price: "15.25", amount: "15.25", vat: "2.7450", total: "18.00" })
    const [kept] = await rls.runWithTenant(ORG, () => prisma.$queryRawUnsafe(`SELECT price::text FROM erp_document_lines WHERE "documentId" = $1`, made.id)) as { price: string }[]
    expect(kept.price).toBe("15.250000")
  })

  it("u1-A-69: quantity keeps three places and money two, whatever way the number is typed", async () => {
    as("admin")
    const made = card(await write({ legalEntityId: "ld", date: "2026-04-01T10:00:00", priceMode: "on_top", lines: [line("item-a", "1 200,5", "1.234,567", "0")] }))
    expect(made.lines[0]).toMatchObject({ quantity: "1200.500", price: "1234.57", amount: "1482101.29", vat: "0.0000", total: "1482101.29" })
    // Below zero, or not a number: the line says it, nothing is written.
    const before = (await list()).body.data.documents.length
    const refused = await write({ legalEntityId: "ld", lines: [line("item-a", "1", "5"), line("item-a", "-2", "5")] })
    expect(refused).toMatchObject({ status: 400, body: { code: "LINE_PROBLEM", line: 2, field: "quantity" } })
    expect((await write({ legalEntityId: "ld", lines: [line("item-a", "bir", "5")] })).body).toMatchObject({ code: "LINE_PROBLEM", line: 1, field: "quantity" })
    expect((await write({ legalEntityId: "ld", lines: [line("no-such-item", "1", "5")] })).body).toMatchObject({ code: "LINE_PROBLEM", line: 1, field: "itemId" })
    expect((await list()).body.data.documents.length).toBe(before)
  })

  it("u1-A-14: a line keeps «% НДС», «НДС» and «Всего»; a rate not given is the item's own", async () => {
    as("admin")
    const made = card(await write({ legalEntityId: "ld", date: "2026-04-01T10:00:00", priceMode: "on_top", lines: [{ itemId: "item-b", quantity: "2", price: "10" }, { itemId: "item-c", quantity: "3", price: "10" }] }))
    expect(made.lines.map(({ vatRate, vat, total }) => [vatRate, vat, total])).toEqual([["18", "3.6000", "23.60"], ["none", "0.0000", "30.00"]])
    expect(made.totals).toEqual({ amount: "50.00", vat: "3.60", total: "53.60" })
    // The database keeps no VAT on a line without it.
    await expect(rls.runWithTenant(ORG, () => prisma.$executeRawUnsafe(`UPDATE erp_document_lines SET vat = 1 WHERE "documentId" = $1 AND "vatRate" = 'none'`, made.id))).rejects.toThrow()
  })

  it("u3-N-09: «НДС сверху» adds VAT to the amount, «НДС в сумме» finds it inside", async () => {
    as("admin")
    const inside = card(await write({ legalEntityId: "ld", date: "2026-04-01T10:00:00", priceMode: "in_sum", lines: [line("item-a", "1", "118")] }))
    expect(inside.priceMode).toBe("in_sum")
    expect(inside.lines[0]).toMatchObject({ amount: "118.00", vat: "18.0000", total: "118.00" })
    const onTop = card(await rewrite(inside.id, { legalEntityId: "ld", date: "2026-04-01T10:00:00", priceMode: "on_top", lines: [line("item-a", "1", "118")], updatedAt: inside.updatedAt }))
    expect(onTop.lines[0]).toMatchObject({ amount: "118.00", vat: "21.2400", total: "139.24" })
    expect(onTop.number).toBe(inside.number)
  })

  it("u3-N-09a: the general setting «Способ расчёта НДС» is «НДС сверху» until changed, and a new document opens with it", async () => {
    as("admin")
    const opened = async () => (await call(fresh.GET(req(WAREHOUSE, "/documents/receipt/new"), ctx({ kind: "receipt" })))).body.data.document.priceMode
    expect((await call(parameters.GET(req(ACCOUNTING, "/parameters")))).body.data).toMatchObject({ vatCalculation: "on_top", mayWrite: true })
    expect(await opened()).toBe("on_top")
    const kept = card(await write({ legalEntityId: "ld", date: "2026-04-01T10:00:00", lines: [line("item-a", "1", "118")] }))
    expect(kept.priceMode).toBe("on_top")
    expect((await call(parameters.PUT(req(ACCOUNTING, "/parameters", "PUT", { vatCalculation: "in_sum" })))).status).toBe(200)
    expect(await opened()).toBe("in_sum")
    expect(card(await write({ legalEntityId: "ld", lines: [line("item-a", "1", "118")] })).priceMode).toBe("in_sum")
    // A written document keeps its own mode.
    expect(card(await open(kept.id)).priceMode).toBe("on_top")
    // One for the whole tenant: the other one still has its own.
    as("admin", OTHER)
    expect((await call(parameters.GET(req(ACCOUNTING, "/parameters")))).body.data.vatCalculation).toBe("on_top")
    as("viewer")
    expect((await call(parameters.PUT(req(ACCOUNTING, "/parameters", "PUT", { vatCalculation: "on_top" })))).status).toBe(403)
    as("admin")
    await call(parameters.PUT(req(ACCOUNTING, "/parameters", "PUT", { vatCalculation: "on_top" })))
  })

  it("u2-B-302#014: a written document is not posted, a marked one is marked — and there is no field «Статус»", async () => {
    as("admin")
    const made = card(await write({ legalEntityId: "ld", date: "2026-04-02T10:00:00", lines: [] }))
    expect(made.state).toBe("draft")
    expect(Object.keys(made)).not.toContain("status")
    expect(card(await marking(made.id)).state).toBe("marked")
    const columns = await rls.runWithRlsBypass(() => prisma.$queryRawUnsafe(`SELECT column_name::text AS name FROM information_schema.columns WHERE table_name = 'erp_documents'`)) as { name: string }[]
    expect(columns.map((one) => one.name)).not.toContain("status")
    await expect(rls.runWithTenant(ORG, () => prisma.$executeRawUnsafe(`UPDATE erp_documents SET state = 'approved' WHERE id = $1`, made.id))).rejects.toThrow()
  })

  it("u4-D-1.1#014: a new document offers «Записать», a written one also the mark — and a reader none", async () => {
    as("admin")
    // Posting is card 015's: «Провести» and «Провести и закрыть» stand next to «Записать».
    expect((await call(fresh.GET(req(WAREHOUSE, "/documents/receipt/new"), ctx({ kind: "receipt" })))).body.data.document.commands).toEqual(["write", "post", "postAndClose"])
    const made = card(await write({ legalEntityId: "ld", date: "2026-04-03T10:00:00", lines: [] }))
    expect(made.commands).toEqual(["write", "post", "postAndClose", "mark", "basedOn"])
    expect(card(await marking(made.id)).commands).toEqual(["write", "unmark"])
    // Written again while marked: it stays marked.
    const marked = card(await open(made.id))
    expect(card(await rewrite(made.id, { legalEntityId: "ld", date: "2026-04-03T11:00:00", lines: [], updatedAt: marked.updatedAt })).state).toBe("marked")
    // Opened twice, written in one tab: the other does not write over it.
    const first = card(await open(made.id))
    expect((await rewrite(made.id, { legalEntityId: "ld", date: "2026-04-03T12:00:00", lines: [], updatedAt: first.updatedAt })).status).toBe(200)
    expect((await rewrite(made.id, { legalEntityId: "ld", date: "2026-04-03T13:00:00", lines: [], updatedAt: first.updatedAt })).body.code).toBe("DOCUMENT_STALE")
    as("viewer")
    const read = await open(made.id)
    expect(read.status).toBe(200)
    expect(card(read).commands).toEqual([])
    expect((await write({ legalEntityId: "ld", lines: [] })).status).toBe(403)
    expect((await marking(made.id)).status).toBe(403)
  })

  it("u4-D-1.5#014: «Пометить на удаление» keeps the document in the list, «Снять пометку» brings it back not posted", async () => {
    as("admin")
    const made = card(await write({ legalEntityId: "bare", date: "2026-04-04T10:00:00", comment: "pomet", lines: [line("item-a", "2", "5")] }))
    expect(card(await marking(made.id)).state).toBe("marked")
    // Pressed twice, or in another tab: as asked.
    expect((await marking(made.id)).status).toBe(200)
    const inList = (await list()).body.data.documents.find((one: { id: string }) => one.id === made.id)
    expect(inList).toMatchObject({ state: "marked", number: made.number, comment: "pomet" })
    const back = card(await unmarking(made.id))
    expect(back).toMatchObject({ state: "draft", number: made.number })
    expect(back.lines).toHaveLength(1)
    // Nothing deletes a document: the database refuses even a statement of its own.
    await expect(rls.runWithTenant(ORG, () => prisma.$executeRawUnsafe(`DELETE FROM erp_documents WHERE id = $1`, made.id))).rejects.toThrow()
    // A posted one: since card 015 the mark takes its posting off first (erp-receipts-postgres.test.ts, u4-D-1.5#015).
    await rls.runWithTenant(ORG, () => prisma.$executeRawUnsafe(`UPDATE erp_documents SET state = 'posted' WHERE id = $1`, made.id))
    expect(card(await marking(made.id)).state).toBe("marked")
  })
})
