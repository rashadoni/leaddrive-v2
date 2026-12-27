/**
 * «Поступление» and the ground of posting, on a real Postgres (ERP card 015): the head of a posting and the book of
 * quantities, only ever added to; the warehouse totals that follow the book; posting, a posted document corrected in
 * place, «Отменить проведение», the mark that takes the posting off; the same press answered once; two first receipts
 * of one item at once; «Создать на основании»; «Подбор» with what is on the warehouse at the document's date. The
 * application connects as a role without SUPERUSER and BYPASSRLS, with UPDATE and DELETE on the books taken away as
 * the migration takes them; the tables are made by the migrations; the real routes run under the real requireAuth.
 */
import { spawnSync } from "node:child_process"
import { createRequire } from "node:module"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { homedir, tmpdir } from "node:os"
import path from "node:path"
import { NextRequest } from "next/server"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"
import { CONTRACTS_STAND_BY_THEMSELVES } from "./helpers/erp-contracts"
import { organizationForeignKeys } from "./helpers/organization-foreign-keys"

const databaseUrl = process.env.ERP_TEST_DATABASE_URL

const scratch = vi.hoisted(() => {
  const admin = process.env.ERP_TEST_DATABASE_URL
  if (!admin) return null
  const name = `erp_receipts_${process.pid}_${Date.now()}`
  const role = `${name}_app`
  const db = new URL(admin)
  db.pathname = `/${name}`
  const app = new URL(db)
  app.username = role
  app.password = "erp-fixture-only"
  process.env.DATABASE_URL = app.toString()
  process.env.TENANT_PII_MASTER_KEY = "0123456789abcdef".repeat(4) // gitleaks:allow — synthetic test key
  return { name, role, adminDb: db.toString(), appDb: app.toString() }
})
const session = vi.hoisted(() => ({ current: null as Record<string, unknown> | null }))
vi.mock("@/lib/auth", () => ({ auth: async () => session.current }))
vi.mock("@/lib/mobile-auth", async () => (await import("./mocks/mobile-auth")).makeMobileAuthMock())

const PRISMA_CLI = createRequire(import.meta.url).resolve("prisma/build/index.js")
const WAREHOUSE = "http://localhost:3000/api/v1/warehouse"
const ORG = "erp-receipts-tenant"
const OTHER = "erp-receipts-other"
const DOOMED = "erp-receipts-doomed"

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
  "erp_account_rules", "erp_eqaime_entries", "erp_posting_receipts", "wh_balances", "wh_stock_moves", "erp_postings",
  "erp_document_lines", "erp_documents", "erp_document_counters", "erp_accounting_parameters",
  "erp_posting_settings", "erp_cost_items", "erp_other_income_expenses", "erp_warehouse_responsibles", "erp_warehouses",
  "erp_counterparty_folders", "erp_item_vat_rates", "erp_units", "erp_nomenclature_groups", "erp_item_folders",
  "erp_tax_settings", "erp_accounting_policies", "erp_legal_entity_signers", "erp_legal_entities", "erp_accounts",
]
const BOOKS = ["erp_postings", "wh_stock_moves", "wh_balances", "erp_posting_receipts"]

interface Line { lineNo: number; itemId: string; quantity: string; price: string }
interface Card {
  id: string; kind: string; number: string; date: string; state: string; legalEntityId: string; warehouseId: string | null
  counterpartyId: string | null; counterpartyName: string; warehouseName: string; operation: string | null
  incomingNumber: string; incomingDate: string | null; lines: Line[]; commands: string[]; basedOn: string[]
  totals: { amount: string; vat: string; total: string }; updatedAt: string
}

describe.skipIf(!databaseUrl)("«Поступление» and its posting on a real Postgres", () => {
  type Prisma = typeof import("@/lib/prisma").prisma
  let prisma!: Prisma
  let rls!: typeof import("@/lib/rls-context")
  let documents!: typeof import("@/app/api/v1/warehouse/documents/[kind]/route")
  let fresh!: typeof import("@/app/api/v1/warehouse/documents/[kind]/new/route")
  let document!: typeof import("@/app/api/v1/warehouse/documents/[kind]/[id]/route")
  let post!: typeof import("@/app/api/v1/warehouse/documents/[kind]/[id]/post/route")
  let unpost!: typeof import("@/app/api/v1/warehouse/documents/[kind]/[id]/unpost/route")
  let mark!: typeof import("@/app/api/v1/warehouse/documents/[kind]/[id]/mark/route")
  let unmark!: typeof import("@/app/api/v1/warehouse/documents/[kind]/[id]/unmark/route")
  let basedOn!: typeof import("@/app/api/v1/warehouse/documents/[kind]/[id]/based-on/route")
  let pick!: typeof import("@/app/api/v1/warehouse/documents/[kind]/pick/route")
  let runtime = ""
  let logs = ""
  let schemaFolder = ""

  const as = (role: string, orgId = ORG) => {
    session.current = { user: { id: `${role}-${orgId}`, organizationId: orgId, role, hiddenModules: [], email: `${role}@${orgId}.example`, name: role } }
  }
  const req = (url: string, method = "GET", body?: unknown) => new NextRequest(`${WAREHOUSE}${url}`, {
    method, ...(body === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
  })
  const ctx = <T extends Record<string, string>>(params: T) => ({ params: Promise.resolve(params) })
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const call = async (res: Promise<Response>): Promise<{ status: number; body: any }> => {
    const answer = await res
    return { status: answer.status, body: answer.headers.get("content-type")?.includes("json") ? await answer.json() : null }
  }
  const card = (answer: { body: { data: { document: Card } } }) => answer.body.data.document
  const write = (body: object, kind = "receipt") => call(documents.POST(req(`/documents/${kind}`, "POST", { comment: "", ...body }), ctx({ kind })))
  const rewrite = (id: string, body: object, kind = "receipt") => call(document.PATCH(req(`/documents/${kind}/${id}`, "PATCH", { comment: "", ...body }), ctx({ kind, id })))
  const open = (id: string, kind = "receipt") => call(document.GET(req(`/documents/${kind}/${id}`), ctx({ kind, id })))
  const list = () => call(documents.GET(req("/documents/receipt"), ctx({ kind: "receipt" })))
  const press = (route: { POST: typeof post.POST }, action: string, id: string, key?: string) =>
    call(route.POST(req(`/documents/receipt/${id}/${action}`, "POST", key ? { key } : {}), ctx({ kind: "receipt", id })))
  const posting = (id: string, key?: string) => press(post, "post", id, key)
  const unposting = (id: string, key?: string) => press(unpost, "unpost", id, key)
  const marking = (id: string, key?: string) => press(mark, "mark", id, key)
  const unmarking = (id: string) => press(unmark, "unmark", id)
  const line = (itemId: string, quantity: string, price = "10") => ({ itemId, quantity, price })
  /** A receipt of LD TEST MMC from the supplier onto a warehouse, written and posted. */
  const receipt = (warehouseId: string, lines: object[], more: object = {}) =>
    write({ legalEntityId: "ld", counterpartyId: "supplier", warehouseId, date: "2026-05-10T10:00:00", lines, post: true, ...more })

  /** What the totals say, and what the book sums to: they must agree. */
  const stock = async (orgId = ORG) => rls.runWithTenant(orgId, async () => {
    const totals = await prisma.$queryRawUnsafe(`SELECT "itemId", "warehouseId", quantity::text AS q FROM wh_balances WHERE quantity <> 0 ORDER BY 1, 2`) as { itemId: string; warehouseId: string; q: string }[]
    const book = await prisma.$queryRawUnsafe(`SELECT "itemId", "warehouseId", SUM(quantity)::text AS q FROM wh_stock_moves GROUP BY 1, 2 HAVING SUM(quantity) <> 0 ORDER BY 1, 2`) as { itemId: string; warehouseId: string; q: string }[]
    expect(totals).toEqual(book)
    return Object.fromEntries(totals.map((row) => [`${row.itemId}@${row.warehouseId}`, row.q]))
  })
  const postingsOf = (id: string) => rls.runWithTenant(ORG, () => prisma.$queryRawUnsafe(
    `SELECT "postingNo" AS no, kind, accounting FROM erp_postings WHERE "documentId" = $1 ORDER BY "postingNo"`, id)) as Promise<{ no: number; kind: string; accounting: boolean }[]>
  /** The lines in force of a document: what the reports read. */
  const inForce = (id: string) => rls.runWithTenant(ORG, () => prisma.$queryRawUnsafe(
    `SELECT "itemId", "warehouseId", SUM(quantity)::text AS q FROM wh_stock_moves WHERE "documentId" = $1 GROUP BY 1, 2 HAVING SUM(quantity) <> 0 ORDER BY 1, 2`, id)) as Promise<{ itemId: string; warehouseId: string; q: string }[]>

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
    // The tenant's rows go with it: the keys production has, which the push does not make.
    sql(scratch!.adminDb, organizationForeignKeys())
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
GRANT USAGE ON SCHEMA public TO "${scratch!.role}"; GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO "${scratch!.role}";
-- What the migration takes from the application role in production, where it is not the owner.
REVOKE UPDATE, DELETE, TRUNCATE ON TABLE "erp_postings", "wh_stock_moves", "erp_posting_receipts", "erp_eqaime_entries", "erp_account_rules", "erp_facts", "erp_settlements", "erp_vat_events", "wh_value_entries", "acc_entries", "erp_cash_entries" FROM "${scratch!.role}";
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE "wh_balances", "wh_value_balances", "erp_cash_balances" FROM "${scratch!.role}";`)

    prisma = (await import("@/lib/prisma")).prisma
    rls = await import("@/lib/rls-context")
    documents = await import("@/app/api/v1/warehouse/documents/[kind]/route")
    fresh = await import("@/app/api/v1/warehouse/documents/[kind]/new/route")
    document = await import("@/app/api/v1/warehouse/documents/[kind]/[id]/route")
    post = await import("@/app/api/v1/warehouse/documents/[kind]/[id]/post/route")
    unpost = await import("@/app/api/v1/warehouse/documents/[kind]/[id]/unpost/route")
    mark = await import("@/app/api/v1/warehouse/documents/[kind]/[id]/mark/route")
    unmark = await import("@/app/api/v1/warehouse/documents/[kind]/[id]/unmark/route")
    basedOn = await import("@/app/api/v1/warehouse/documents/[kind]/[id]/based-on/route")
    pick = await import("@/app/api/v1/warehouse/documents/[kind]/pick/route")
    await rls.runWithRlsBypass(async () => {
      for (const [id, language] of [[ORG, "az"], [OTHER, "ru"], [DOOMED, "az"]]) {
        await prisma.organization.create({ data: { id, name: id, slug: id, settings: { language, timezone: "Asia/Baku" }, modules: { crm: true, sales: true, warehouse: true, accounting: true } } })
        for (const role of ["admin", "viewer"]) {
          await prisma.user.create({ data: { id: `${role}-${id}`, organizationId: id, email: `${role}@${id}.example`, name: role, passwordHash: "x", role } })
        }
      }
      for (const [orgId, firm] of [[ORG, "ld"], [OTHER, "other-firm"], [DOOMED, "doomed-firm"]]) {
        await prisma.erpLegalEntity.create({ data: { organizationId: orgId, id: firm, shortName: firm, name: `${firm.toUpperCase()} TEST MMC`, prefix: firm === "ld" ? "LD" : "OT" } })
        await prisma.erpWarehouse.create({ data: { organizationId: orgId, id: `${orgId}-main`, code: "00-000001", name: "Əsas anbar" } })
        await prisma.company.create({ data: { organizationId: orgId, id: orgId === ORG ? "supplier" : `${orgId}-supplier`, name: "Təchizatçı MMC" } })
      }
      await prisma.erpWarehouse.create({ data: { organizationId: ORG, id: "second", code: "00-000002", name: "İkinci anbar" } })
      for (const [id, name, kind, price] of [["item-a", "Un", "goods", 3], ["item-b", "Şəkər", "goods", 2], ["item-c", "Su", "goods", 1], ["item-d", "Duz", "goods", 1], ["service", "Daşınma", "services", 5]] as const) {
        await prisma.product.create({ data: { organizationId: ORG, id, name, unit: "ədəd", erpKind: kind, price } })
      }
      await prisma.product.create({ data: { organizationId: DOOMED, id: "doomed-item", name: "Un", unit: "ədəd", erpKind: "goods" } })
    })
  }, 300_000)

  afterAll(async () => {
    await prisma?.$disconnect()
    for (const one of [runtime, logs, schemaFolder]) if (one) rmSync(one, { recursive: true, force: true })
    sql(databaseUrl!, `DROP DATABASE IF EXISTS "${scratch!.name}" WITH (FORCE)`)
    sql(databaseUrl!, `DROP ROLE IF EXISTS "${scratch!.role}"`)
  }, 60_000)

  it("the checks below run as a role the policies hold, and the books have no way around the tenant", async () => {
    const [who] = await rls.runWithRlsBypass(() => prisma.$queryRawUnsafe(`SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user`)) as { rolsuper: boolean; rolbypassrls: boolean }[]
    expect(who).toEqual({ rolsuper: false, rolbypassrls: false })
    const forced = await rls.runWithTenant(ORG, () => prisma.$queryRawUnsafe(`
      SELECT c.relname::text AS name, c.relrowsecurity AS "on", c.relforcerowsecurity AS forced, p.qual AS policy FROM pg_class c
        JOIN pg_policies p ON p.tablename = c.relname AND p.policyname = 'tenant_isolation'
       WHERE c.relname = ANY($1::text[]) ORDER BY c.relname`, BOOKS)) as { name: string; on: boolean; forced: boolean; policy: string }[]
    expect(forced.map((one) => one.name)).toEqual([...BOOKS].sort())
    for (const one of forced) {
      expect(one, one.name).toMatchObject({ on: true, forced: true })
      expect(one.policy, one.name).not.toContain("rls_bypass")
    }
  })

  it("u2-B-404#015: posting brings the quantity onto the warehouse of the head; the lines of one item add up", async () => {
    as("admin")
    const made = await receipt("second", [line("item-a", "10"), line("item-b", "3,5"), line("item-a", "2")])
    expect(made.status).toBe(201)
    const posted = card(made)
    expect(posted.state).toBe("posted")
    expect(await inForce(posted.id)).toEqual([{ itemId: "item-a", warehouseId: "second", q: "12.000" }, { itemId: "item-b", warehouseId: "second", q: "3.500" }])
    expect(await stock()).toMatchObject({ "item-a@second": "12.000", "item-b@second": "3.500" })
    expect(await postingsOf(posted.id)).toEqual([{ no: 1, kind: "regular", accounting: true }])
    // Without the warehouse or the counterparty of the head it is not posted, and nothing is written into the books.
    expect((await write({ legalEntityId: "ld", counterpartyId: "supplier", lines: [line("item-a", "1")], post: true })).body).toMatchObject({ code: "REQUIRED", field: "warehouseId" })
    expect((await write({ legalEntityId: "ld", warehouseId: "second", lines: [line("item-a", "1")], post: true })).body).toMatchObject({ code: "REQUIRED", field: "counterpartyId" })
    // A service is not goods: the tab «Товары» does not take it.
    expect((await receipt("second", [line("service", "1")])).body).toMatchObject({ code: "LINE_PROBLEM", line: 1, field: "itemId" })
    expect(await stock()).toMatchObject({ "item-a@second": "12.000", "item-b@second": "3.500" })
  })

  it("u1-A-25a#015: one item on two warehouses keeps two quantities", async () => {
    as("admin")
    await receipt(`${ORG}-main`, [line("item-c", "7")])
    await receipt("second", [line("item-c", "4")])
    const now = await stock()
    expect([now[`item-c@${ORG}-main`], now["item-c@second"]]).toEqual(["7.000", "4.000"])
  })

  it("u4-D-1.4: «Отменить проведение» takes the lines out; posted, cancelled, posted again — the same as one posting", async () => {
    as("admin")
    const before = await stock()
    const made = card(await receipt(`${ORG}-main`, [line("item-d", "5"), line("item-b", "1")]))
    const once = await stock()
    expect(once[`item-d@${ORG}-main`]).toBe("5.000")
    const cancelled = card(await unposting(made.id))
    expect(cancelled.state).toBe("draft")
    expect(cancelled.number).toBe(made.number)
    expect(await inForce(made.id)).toEqual([])
    expect(await stock()).toEqual(before)
    // It stays in the list, not posted; it is corrected and posted again.
    expect((await list()).body.data.documents.find((one: Card) => one.id === made.id)).toMatchObject({ state: "draft" })
    expect(card(await posting(made.id)).state).toBe("posted")
    expect(await stock()).toEqual(once)
    // The books keep every step; what is in force is one version.
    expect((await postingsOf(made.id)).map(({ no, kind }) => [no, kind])).toEqual([[1, "regular"], [2, "storno"], [3, "regular"]])
    // A second «Отменить проведение» of a document not posted changes nothing.
    await unposting(made.id)
    expect(card(await unposting(made.id)).state).toBe("draft")
    expect((await postingsOf(made.id)).length).toBe(4)
  })

  it("u4-D-1.3: an error in a posted document is corrected in the same document — the number and the date stay, the books hold one version", async () => {
    as("admin")
    const made = card(await receipt("second", [line("item-d", "8")], { date: "2026-05-12T09:00:00" }))
    expect(await stock()).toMatchObject({ "item-d@second": "8.000" })
    const opened = card(await open(made.id))
    const corrected = card(await rewrite(made.id, {
      legalEntityId: "ld", counterpartyId: "supplier", warehouseId: "second", date: opened.date, lines: [line("item-d", "6")], updatedAt: opened.updatedAt,
    }))
    expect([corrected.number, corrected.date, corrected.state]).toEqual([made.number, made.date, "posted"])
    expect(await inForce(made.id)).toEqual([{ itemId: "item-d", warehouseId: "second", q: "6.000" }])
    expect(await stock()).toMatchObject({ "item-d@second": "6.000" })
    // The technical pair: a storno of the version in force and the new lines; the first posting stays the accounting one.
    expect(await postingsOf(made.id)).toEqual([
      { no: 1, kind: "regular", accounting: true }, { no: 2, kind: "storno", accounting: false }, { no: 3, kind: "regular", accounting: false },
    ])
    // A change that moves nothing in the books — the comment, the supplier's invoice — makes no posting.
    const again = card(await open(made.id))
    card(await rewrite(made.id, {
      legalEntityId: "ld", counterpartyId: "supplier", warehouseId: "second", date: again.date, lines: [line("item-d", "6")], comment: "düzəliş",
      incomingNumber: "MT000000000123", updatedAt: again.updatedAt,
    }))
    expect((await postingsOf(made.id)).length).toBe(3)
    // Moved to another warehouse: the quantity leaves the first and comes to the second.
    const moved = card(await open(made.id))
    card(await rewrite(made.id, { legalEntityId: "ld", counterpartyId: "supplier", warehouseId: `${ORG}-main`, date: moved.date, lines: [line("item-d", "6")], updatedAt: moved.updatedAt }))
    expect(await inForce(made.id)).toEqual([{ itemId: "item-d", warehouseId: `${ORG}-main`, q: "6.000" }])
  })

  it("the same press is answered once: a repeated key gives the same receipt and writes nothing more", async () => {
    as("admin")
    const made = card(await write({ legalEntityId: "ld", counterpartyId: "supplier", warehouseId: "second", date: "2026-05-13T09:00:00", lines: [line("item-a", "1")] }))
    const key = "press-0000-0001"
    const [first, second] = await Promise.all([posting(made.id, key), posting(made.id, key)])
    expect([first.status, second.status]).toEqual([200, 200])
    expect(card(await posting(made.id, key)).state).toBe("posted")
    expect(await postingsOf(made.id)).toHaveLength(1)
    const receipts = await rls.runWithTenant(ORG, () => prisma.erpPostingReceipt.findMany({ where: { organizationId: ORG, key } })) as { documentId: string; action: string; postingNo: number }[]
    expect(receipts).toEqual([expect.objectContaining({ documentId: made.id, action: "post", postingNo: 1 })])
    // A new press of «Провести» on a posted document with nothing changed writes no posting either.
    await posting(made.id, "press-0000-0002")
    expect(await postingsOf(made.id)).toHaveLength(1)
  })

  it("two first receipts of one item onto one warehouse at once: both posted, the total equals the book", async () => {
    as("admin")
    await rls.runWithRlsBypass(() => prisma.product.create({ data: { organizationId: ORG, id: "item-first", name: "Yeni mal", unit: "ədəd", erpKind: "goods" } }))
    const first = await Promise.all([receipt(`${ORG}-main`, [line("item-first", "2")]), receipt(`${ORG}-main`, [line("item-first", "3")])])
    expect(first.map((one) => [one.status, card(one).state])).toEqual([[201, "posted"], [201, "posted"]])
    expect((await stock())[`item-first@${ORG}-main`]).toBe("5.000")
    // Four at once, two items in opposite order: they queue, none is lost.
    const more = await Promise.all(Array.from({ length: 4 }, (_, index) => receipt("second", index % 2
      ? [line("item-first", String(index + 1)), line("item-c", "1")]
      : [line("item-c", "1"), line("item-first", String(index + 1))])))
    expect(more.map((one) => one.status)).toEqual([201, 201, 201, 201])
    expect((await stock())["item-first@second"]).toBe("10.000")
  })

  it("the books are only added to: the application role changes and deletes nothing, the owner's change is refused, a stranger's head is refused", async () => {
    as("admin")
    const made = card(await receipt("second", [line("item-b", "2")]))
    const [head] = await rls.runWithTenant(ORG, () => prisma.$queryRawUnsafe(`SELECT id FROM erp_postings WHERE "documentId" = $1`, made.id)) as { id: string }[]
    for (const statement of [
      `UPDATE wh_stock_moves SET quantity = quantity WHERE "documentId" = '${made.id}'`,
      `DELETE FROM wh_stock_moves WHERE "documentId" = '${made.id}'`,
      `UPDATE erp_postings SET kind = 'manual' WHERE id = '${head.id}'`,
      `DELETE FROM erp_postings WHERE id = '${head.id}'`,
      `UPDATE wh_balances SET quantity = 0`,
      `INSERT INTO wh_balances ("organizationId", "legalEntityId", "itemId", "warehouseId", quantity) VALUES ('${ORG}', 'ld', 'item-z', 'second', 1)`,
    ]) {
      await expect(rls.runWithTenant(ORG, () => prisma.$executeRawUnsafe(statement)), statement).rejects.toThrow()
    }
    // The owner of the tables passes the privileges, not the rule.
    expect(() => sql(scratch!.adminDb, `BEGIN; SET LOCAL app.org_id = '${ORG}'; UPDATE wh_stock_moves SET quantity = 99 WHERE "documentId" = '${made.id}'; COMMIT;`)).toThrow(/append-only/)
    expect(() => sql(scratch!.adminDb, `BEGIN; SET LOCAL app.org_id = '${ORG}'; DELETE FROM erp_postings WHERE id = '${head.id}'; COMMIT;`)).toThrow(/append-only/)
    // A line goes only to a head of its own transaction.
    await expect(rls.runWithTenant(ORG, () => prisma.$executeRawUnsafe(
      `INSERT INTO wh_stock_moves ("organizationId", "postingId", "lineNo", "documentId", "legalEntityId", "itemId", "warehouseId", date, quantity)
       VALUES ($1, $2, 9, $3, 'ld', 'item-b', 'second', '2026-05-10 10:00:00', 5)`, ORG, head.id, made.id))).rejects.toThrow(/own transaction/)
    expect((await stock())["item-b@second"]).toBeDefined()
    // Below zero only in a storno — and even a storno does not take the stock below zero while the setting forbids it.
    expect(() => sql(scratch!.appDb, `BEGIN; SET LOCAL app.org_id = '${ORG}';
      INSERT INTO erp_postings ("organizationId", id, "documentId", "postingNo", kind, accounting, date) VALUES ('${ORG}', 'neg-1', '${made.id}', 90, 'regular', true, '2026-05-10 10:00:00');
      INSERT INTO wh_stock_moves ("organizationId", "postingId", "lineNo", "documentId", "legalEntityId", "itemId", "warehouseId", date, quantity) VALUES ('${ORG}', 'neg-1', 1, '${made.id}', 'ld', 'item-b', 'second', '2026-05-10 10:00:00', -1);
      COMMIT;`)).toThrow(/below zero in a posting of kind regular/)
    expect(() => sql(scratch!.appDb, `BEGIN; SET LOCAL app.org_id = '${ORG}';
      INSERT INTO erp_postings ("organizationId", id, "documentId", "postingNo", kind, accounting, date) VALUES ('${ORG}', 'neg-2', '${made.id}', 91, 'storno', false, '2026-05-10 10:00:00');
      INSERT INTO wh_stock_moves ("organizationId", "postingId", "lineNo", "documentId", "legalEntityId", "itemId", "warehouseId", date, quantity) VALUES ('${ORG}', 'neg-2', 1, '${made.id}', 'ld', 'item-z', 'second', '2026-05-10 10:00:00', -1);
      COMMIT;`)).toThrow(/ERP_NEGATIVE_STOCK/)
    // A statement without a tenant on a book with rows is refused, not answered with nothing.
    expect(() => sql(scratch!.appDb, `SELECT count(*) FROM wh_stock_moves`)).toThrow(/without a tenant/)
    expect(() => sql(scratch!.appDb, `SELECT count(*) FROM wh_balances`)).toThrow(/without a tenant/)
    // Another tenant sees none of it.
    expect(await stock(OTHER)).toEqual({})
  })

  it("u2-B-302#015: the third state — «проведён» — and still no field «Статус»", async () => {
    as("admin")
    const made = card(await receipt("second", [line("item-a", "1")]))
    expect(made.state).toBe("posted")
    expect(Object.keys(made)).not.toContain("status")
    expect((await list()).body.data.documents.find((one: Card) => one.id === made.id).state).toBe("posted")
    await expect(rls.runWithTenant(ORG, () => prisma.$executeRawUnsafe(`UPDATE erp_documents SET state = 'closed' WHERE id = $1`, made.id))).rejects.toThrow()
  })

  it("u4-D-1.1#015: «Провести», «Провести и закрыть», «Отменить проведение», «Создать на основании» — offered by the state", async () => {
    as("admin")
    expect((await call(fresh.GET(req("/documents/receipt/new"), ctx({ kind: "receipt" })))).body.data.document.commands).toEqual(["write", "post", "postAndClose"])
    const draft = card(await write({ legalEntityId: "ld", counterpartyId: "supplier", warehouseId: "second", lines: [line("item-a", "1")] }))
    expect(draft.commands).toEqual(["write", "post", "postAndClose", "mark", "basedOn"])
    const posted = card(await posting(draft.id))
    expect(posted.commands).toEqual(["write", "post", "postAndClose", "unpost", "mark", "basedOn"])
    expect(posted.basedOn).toEqual(["transfer", "sale"])
    as("viewer")
    expect(card(await open(draft.id)).commands).toEqual([])
    expect((await posting(draft.id)).status).toBe(403)
    expect((await unposting(draft.id)).status).toBe(403)
  })

  it("u4-D-1.5#015: the mark takes the posting off first; «Снять пометку» brings the document back not posted", async () => {
    as("admin")
    const made = card(await receipt(`${ORG}-main`, [line("item-c", "9")]))
    const before = (await stock())[`item-c@${ORG}-main`]
    const marked = card(await marking(made.id))
    expect(marked.state).toBe("marked")
    expect(await inForce(made.id)).toEqual([])
    expect(Number((await stock())[`item-c@${ORG}-main`] ?? 0)).toBe(Number(before) - 9)
    expect((await posting(made.id)).body.code).toBe("DOCUMENT_MARKED")
    expect(card(await unmarking(made.id)).state).toBe("draft")
    expect(await inForce(made.id)).toEqual([])
    // Nothing is deleted: the document and every step of its books stay.
    expect((await open(made.id)).status).toBe(200)
    expect((await postingsOf(made.id)).map(({ kind }) => kind)).toEqual(["regular", "storno"])
  })

  it("u2-B-405#015: «Создать на основании» makes «Перемещение товаров» and «Реализация» — not posted, with their own numbers", async () => {
    as("admin")
    const source = card(await receipt("second", [line("item-a", "4", "2"), line("item-b", "1", "5")]))
    const transfer = card(await call(basedOn.POST(req(`/documents/receipt/${source.id}/based-on`, "POST", { kind: "transfer" }), ctx({ kind: "receipt", id: source.id }))))
    expect([transfer.kind, transfer.state, transfer.legalEntityId, transfer.warehouseId]).toEqual(["transfer", "draft", "ld", "second"])
    // A transfer holds no price (rule B-421).
    expect(transfer.lines.map(({ itemId, quantity, price }) => [itemId, quantity, price])).toEqual([["item-a", "4.000", "0.00"], ["item-b", "1.000", "0.00"]])
    expect(transfer.number).toBe("LD00-000001")
    const sale = card(await call(basedOn.POST(req(`/documents/receipt/${source.id}/based-on`, "POST", { kind: "sale" }), ctx({ kind: "receipt", id: source.id }))))
    expect([sale.kind, sale.state]).toEqual(["sale", "draft"])
    // A sale takes the item's own price.
    expect(sale.lines.map(({ itemId, price }) => [itemId, price])).toEqual([["item-a", "3.00"], ["item-b", "2.00"]])
    expect(sale.commands).toEqual(["write", "post", "postAndClose", "mark"])
    expect((await open(sale.id, "sale")).status).toBe(200)
    // The source is untouched, and no other document is made from a receipt.
    expect(await inForce(source.id)).toHaveLength(2)
    expect((await call(basedOn.POST(req(`/documents/receipt/${source.id}/based-on`, "POST", { kind: "receipt" }), ctx({ kind: "receipt", id: source.id })))).body.code).toBe("BASED_ON_UNKNOWN")
  })

  it("u3-E-01: «Накладная №» is «MT» and twelve digits typed by hand, «от» is a day; there is no series and no loading from the portal", async () => {
    as("admin")
    const made = card(await write({ legalEntityId: "ld", counterpartyId: "supplier", warehouseId: "second", incomingNumber: "mt 0000 1234 5678", incomingDate: "2026-05-09", lines: [] }))
    expect([made.incomingNumber, made.incomingDate]).toEqual(["MT000012345678", "2026-05-09"])
    expect(Object.keys(made)).not.toContain("incomingSeries")
    for (const wrong of ["AB000012345678", "MT12345", "MT0000123456789"]) {
      expect((await write({ legalEntityId: "ld", incomingNumber: wrong, lines: [] })).body, wrong).toMatchObject({ code: "INCOMING_NUMBER", field: "incomingNumber" })
    }
    expect(card(await write({ legalEntityId: "ld", lines: [] })).incomingNumber).toBe("")
    await expect(rls.runWithTenant(ORG, () => prisma.$executeRawUnsafe(`UPDATE erp_documents SET "incomingNumber" = 'MT1' WHERE id = $1`, made.id))).rejects.toThrow()
  })

  it("u2-B-401: a receipt is made with «Товары (накладная)» and the list carries its counterparty, warehouse, sums and the supplier's invoice", async () => {
    as("admin")
    const opened = (await call(fresh.GET(req("/documents/receipt/new"), ctx({ kind: "receipt" })))).body.data.document
    expect(opened.operation).toBe("goods")
    expect(opened.warehouseId).toBe(`${ORG}-main`)
    const made = card(await receipt("second", [line("item-a", "2", "100")], { incomingNumber: "MT000000000777", incomingDate: "2026-05-08" }))
    const row = (await list()).body.data.documents.find((one: Card) => one.id === made.id)
    expect(row).toMatchObject({
      operation: "goods", counterpartyName: "Təchizatçı MMC", warehouseName: "İkinci anbar", legalEntityName: "LD TEST MMC",
      incomingNumber: "MT000000000777", incomingDate: "2026-05-08", totals: { amount: "200.00", vat: "36.00", total: "236.00" },
    })
  })

  it("u2-B-306: «Подбор» shows what is on the warehouse at the document's date; goods only", async () => {
    as("admin")
    await rls.runWithRlsBypass(() => prisma.product.create({ data: { organizationId: ORG, id: "item-pick", name: "Seçilən mal", unit: "ədəd", erpKind: "goods" } }))
    await receipt(`${ORG}-main`, [line("item-pick", "7")], { date: "2026-06-10T10:00:00" })
    const picked = async (at: string, search = "Seçilən") => (await call(pick.GET(req(`/documents/receipt/pick?organization=ld&warehouse=${ORG}-main&at=${at}&search=${encodeURIComponent(search)}`), ctx({ kind: "receipt" })))).body.data.items as { id: string; stock: string; price: string }[]
    expect((await picked("2026-06-09T23:59:59")).find((one) => one.id === "item-pick")?.stock).toBe("0.000")
    // The item's card keeps no purchase price yet: nothing to put into the line; once it does, «Подбор» brings it (rule B-205).
    expect((await picked("2026-06-10T10:00:00")).find((one) => one.id === "item-pick")).toMatchObject({ stock: "7.000", price: "" })
    await rls.runWithRlsBypass(() => prisma.productCost.create({ data: { productId: "item-pick", organizationId: ORG, purchasePrice: 4.5, currency: "AZN" } }))
    expect((await picked("2026-06-10T10:00:00")).find((one) => one.id === "item-pick")?.price).toBe("4.50")
    expect((await picked("2026-06-10T12:00:00", "daşınma")).map((one) => one.id)).not.toContain("service")
    expect((await call(pick.GET(req("/documents/receipt/pick?organization=ld&at=2026-06-10T12:00:00"), ctx({ kind: "receipt" })))).status).toBe(400)
  })

  it("a warehouse a document names stays", async () => {
    as("admin")
    const { removeWarehouse } = await import("@/lib/erp/warehouses-store")
    await expect(rls.runWithTenant(ORG, () => removeWarehouse(ORG, "admin-erp-receipts-tenant", "second"))).rejects.toMatchObject({ code: "WAREHOUSE_IN_USE" })
  })

  it("the tenant's deletion takes its books with it, and nothing else does", async () => {
    as("admin", DOOMED)
    const made = await write({ legalEntityId: "doomed-firm", counterpartyId: `${DOOMED}-supplier`, warehouseId: `${DOOMED}-main`, date: "2026-05-10T10:00:00", lines: [line("doomed-item", "3")], post: true })
    expect(card(made).state).toBe("posted")
    expect(await stock(DOOMED)).toEqual({ [`doomed-item@${DOOMED}-main`]: "3.000" })
    // Not row by row, even with the declaration: only in the cascade of the tenant's own deletion.
    expect(() => sql(scratch!.adminDb, `BEGIN; SET LOCAL app.org_id = '${DOOMED}'; SET LOCAL app.erp_ledger_purge = 'on'; DELETE FROM wh_balances WHERE "organizationId" = '${DOOMED}'; COMMIT;`)).toThrow(/only together with its tenant/)
    expect(() => sql(scratch!.adminDb, `BEGIN; SET LOCAL app.org_id = '${DOOMED}'; SET LOCAL app.erp_ledger_purge = 'on'; DELETE FROM wh_stock_moves WHERE "organizationId" = '${DOOMED}'; COMMIT;`)).toThrow(/append-only/)
    const { hardDeleteTenant } = await import("@/lib/tenant-provisioning")
    await rls.runWithRlsBypass(() => hardDeleteTenant(DOOMED))
    const anyLeft = `BEGIN; SET LOCAL app.org_id = '${DOOMED}'; DO $$ BEGIN
      IF EXISTS (SELECT 1 FROM erp_postings WHERE "organizationId" = '${DOOMED}') OR EXISTS (SELECT 1 FROM wh_stock_moves WHERE "organizationId" = '${DOOMED}')
         OR EXISTS (SELECT 1 FROM wh_balances WHERE "organizationId" = '${DOOMED}') OR EXISTS (SELECT 1 FROM erp_posting_receipts WHERE "organizationId" = '${DOOMED}')
         OR EXISTS (SELECT 1 FROM erp_documents WHERE "organizationId" = '${DOOMED}') THEN
        RAISE EXCEPTION 'rows of the deleted tenant are left';
      END IF; END $$; COMMIT;`
    expect(() => sql(scratch!.adminDb, anyLeft)).not.toThrow()
    // The other tenants keep theirs.
    expect(Object.keys(await stock()).length).toBeGreaterThan(0)
  }, 120_000)
})
