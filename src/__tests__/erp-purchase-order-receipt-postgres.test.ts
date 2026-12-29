/**
 * A supplier order onto the warehouse on a real Postgres (docs/module-plans/procurement-merge.md, stage 2): «Mədaxil» is made from
 * the order as a draft, posting it marks what has arrived, taking the posting back takes the mark back. The application connects as
 * a role the policies hold, the books are made by their migrations, the real routes run under the real requireAuth.
 */
import { spawnSync } from "node:child_process"
import { createRequire } from "node:module"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { homedir, tmpdir } from "node:os"
import path from "node:path"
import { NextRequest } from "next/server"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"
import { ERP_BOOK_TABLES, erpMigrations } from "./helpers/erp-books"
import { organizationForeignKeys } from "./helpers/organization-foreign-keys"

const databaseUrl = process.env.ERP_TEST_DATABASE_URL
const scratch = vi.hoisted(() => {
  const admin = process.env.ERP_TEST_DATABASE_URL
  if (!admin) return null
  const name = `procurement_stock_${process.pid}_${Date.now()}`, role = `${name}_app`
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
const ORG = "stock-buyer"
function cli(args: string[], env: NodeJS.ProcessEnv, input?: string) {
  const result = spawnSync(process.execPath, [PRISMA_CLI, ...args], { input, encoding: "utf8", env, timeout: 240_000, maxBuffer: 16 * 1024 * 1024 })
  if (result.status !== 0) {
    throw new Error(`prisma ${args[0]} failed: ${String(result.stderr || result.stdout || result.error).replace(/postgres(?:ql)?:\/\/[^\s]+/g, "[test database]")}`)
  }
}
const sql = (url: string, statement: string) => cli(["db", "execute", "--url", url, "--stdin"], process.env, statement)



describe.skipIf(!databaseUrl)("the goods of a supplier order on the warehouse", () => {
  let prisma!: typeof import("@/lib/prisma").prisma
  let rls!: typeof import("@/lib/rls-context")
  let receipt!: typeof import("@/app/api/v1/procurement/orders/[id]/receipt/route")
  let receive!: typeof import("@/app/api/v1/procurement/orders/[id]/receive/route")
  let document!: typeof import("@/app/api/v1/warehouse/documents/[kind]/[id]/route")
  let post!: typeof import("@/app/api/v1/warehouse/documents/[kind]/[id]/post/route")
  let contracts!: typeof import("@/app/api/v1/warehouse/contracts/route")
  let unpost!: typeof import("@/app/api/v1/warehouse/documents/[kind]/[id]/unpost/route")
  const folders: string[] = []
  const as = (role: string, erpProfile?: string) => { session.current = { user: { id: `${role}-u`, organizationId: ORG, role, hiddenModules: [], email: `${role}@x.example`, name: role, ...(erpProfile ? { erpProfile } : {}) } } }
  const req = (method: string, body?: unknown) => new NextRequest("http://localhost:3000/x", { method, ...(body === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }) })
  const ctx = <T extends Record<string, string>>(params: T) => ({ params: Promise.resolve(params) })
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const call = async (res: Promise<Response>): Promise<{ status: number; body: any }> => { const answer = await res; return { status: answer.status, body: await answer.json().catch(() => null) } }
  const inOrg = <T>(run: () => Promise<T>) => rls.runWithTenant(ORG, run)
  const order = () => inOrg(() => prisma.purchaseOrder.findUniqueOrThrow({ where: { id: "po" }, include: { items: { orderBy: { sortOrder: "asc" } }, events: { orderBy: { createdAt: "asc" } } } }))
  const got = async () => { const now = await order(); return [now.status, ...now.items.map((item: { receivedQuantity: unknown }) => Number(item.receivedQuantity))] }
  const make = (lines: [string, string, number][]) => call(receipt.POST(req("POST", { warehouseId: "main", legalEntityId: "ld", lines: lines.map(([orderItemId, itemId, quantity]) => ({ orderItemId, itemId, quantity })) }), ctx({ id: "po" })))
  const open = (id: string) => call(document.GET(req("GET"), ctx({ kind: "receipt", id })))
  const press = (route: { POST: typeof post.POST }, id: string) => call(route.POST(req("POST", {}), ctx({ kind: "receipt", id })))

  beforeAll(async () => {
    for (const [name, key] of [["runtime", "LEADDRIVE_RUNTIME_DIR"], ["logs", "LEADDRIVE_LOG_DIR"]]) { const folder = mkdtempSync(path.join(homedir(), `.erp-${name}-test-`)); folders.push(folder); process.env[key] = folder }
    sql(databaseUrl!, `CREATE ROLE "${scratch!.role}" LOGIN PASSWORD 'erp-fixture-only' NOSUPERUSER NOBYPASSRLS`)
    sql(databaseUrl!, `CREATE DATABASE "${scratch!.name}"`)
    const schemaFolder = mkdtempSync(path.join(tmpdir(), "erp-schema-")), schema = path.join(schemaFolder, "schema.prisma")
    folders.push(schemaFolder)
    writeFileSync(schema, readFileSync("prisma/schema.prisma", "utf8").split("\n").filter((one) => !/Unsupported\("vector/.test(one)).join("\n"))
    cli(["db", "push", "--schema", schema, "--skip-generate", "--accept-data-loss"], { ...process.env, DATABASE_URL: scratch!.adminDb, DIRECT_URL: scratch!.adminDb })
    sql(scratch!.adminDb, organizationForeignKeys())
    sql(scratch!.adminDb, `DROP TABLE ${ERP_BOOK_TABLES.map((one) => `"${one}"`).join(", ")};
DROP INDEX "products_organizationId_id_key";
DROP INDEX "companies_organizationId_id_key";
DROP INDEX "e_qaime_invoices_organizationId_id_key";
DROP INDEX "bank_statement_lines_org_id_account_key";
ALTER TABLE "products" DROP COLUMN "erpKind", DROP COLUMN "fullName", DROP COLUMN "folderId", DROP COLUMN "vatCode", DROP COLUMN "nomenclatureGroupId", DROP COLUMN "comment";
ALTER TABLE "users" DROP COLUMN "erpProfile";
ALTER TABLE "bank_accounts" DROP COLUMN "legalEntityId", DROP COLUMN "accountKind", DROP COLUMN "openedOn", DROP COLUMN "closedOn";
ALTER TABLE "companies" DROP COLUMN "erpKind", DROP COLUMN "fullName", DROP COLUMN "folderId", DROP COLUMN "erpContactPersonId";
ALTER TABLE "invoice_payments" DROP COLUMN "erpDocumentId";
${erpMigrations()}
GRANT USAGE ON SCHEMA public TO "${scratch!.role}"; GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO "${scratch!.role}";
-- What the migrations take from the application role in production, where it is not the owner.
REVOKE UPDATE, DELETE, TRUNCATE ON TABLE "erp_postings", "wh_stock_moves", "erp_posting_receipts", "erp_eqaime_entries", "erp_account_rules", "erp_facts", "erp_settlements", "erp_vat_events", "wh_value_entries", "acc_entries", "erp_cash_entries" FROM "${scratch!.role}";
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE "wh_balances", "wh_value_balances", "erp_cash_balances" FROM "${scratch!.role}";`)

    prisma = (await import("@/lib/prisma")).prisma
    rls = await import("@/lib/rls-context")
    receipt = await import("@/app/api/v1/procurement/orders/[id]/receipt/route")
    receive = await import("@/app/api/v1/procurement/orders/[id]/receive/route")
    document = await import("@/app/api/v1/warehouse/documents/[kind]/[id]/route")
    post = await import("@/app/api/v1/warehouse/documents/[kind]/[id]/post/route")
    contracts = await import("@/app/api/v1/warehouse/contracts/route")
    unpost = await import("@/app/api/v1/warehouse/documents/[kind]/[id]/unpost/route")
    await rls.runWithRlsBypass(async () => {
      await prisma.organization.create({ data: { id: ORG, name: ORG, slug: ORG, plan: "enterprise", settings: { language: "az", timezone: "Asia/Baku" }, modules: { crm: true, procurement: true, finance: true, accounting: true, warehouse: true } } })
      await prisma.erpLegalEntity.create({ data: { organizationId: ORG, id: "ld", shortName: "nt", name: "Nümunə Ticarət MMC", prefix: "NT", voen: "1700123451" } })
      await prisma.erpWarehouse.create({ data: { organizationId: ORG, id: "main", code: "00-000001", name: "Əsas anbar" } })
      for (const role of ["admin", "procurement", "sales"]) await prisma.user.create({ data: { id: `${role}-u`, organizationId: ORG, email: `${role}@x.example`, name: role, passwordHash: "x", role } })
      await prisma.company.create({ data: { organizationId: ORG, id: "sup", name: "Nümunə Mebel MMC", category: "supplier" } })
      for (const [id, name] of [["chair", "Ofis stulu"], ["table", "İş masası"]]) await prisma.product.create({ data: { organizationId: ORG, id, name, unit: "ədəd", erpKind: "goods", price: 10 } })
      await prisma.purchaseOrder.create({
        data: { id: "po", organizationId: ORG, seq: 7, supplierId: "sup", status: "sent", sentAt: new Date(), currency: "AZN", totalAmount: 1000, createdById: "procurement-u",
          items: { create: [{ organizationId: ORG, id: "a", name: "OFİS STULU", unit: "ədəd", quantity: 10, unitPrice: 59, total: 590, sortOrder: 0 }, { organizationId: ORG, id: "b", name: "Masa 140x70", unit: "ədəd", quantity: 4, unitPrice: 102.5, total: 410, sortOrder: 1 }] } },
      })
    })
  }, 300_000)
  afterAll(async () => {
    await prisma?.$disconnect()
    for (const folder of folders) rmSync(folder, { recursive: true, force: true })
    sql(databaseUrl!, `DROP DATABASE IF EXISTS "${scratch!.name}" WITH (FORCE)`)
    sql(databaseUrl!, `DROP ROLE IF EXISTS "${scratch!.role}"`)
  }, 60_000)

  it("a draft made from the order moves nothing; posted, it marks the order; unposted, it takes the mark back; what came by hand stays", async () => {
    as("sales", "viewer")
    expect((await make([["a", "chair", 1]])).status).toBe(403)
    as("admin")
    const asked = (await call(receipt.GET(req("GET"), ctx({ id: "po" })))).body.data
    // The name alike is offered, the other is asked about.
    expect(asked).toMatchObject({ mayWrite: true, refusal: null, documents: [], warehouses: [{ id: "main" }], lines: [{ id: "a", due: 10, item: { id: "chair" }, sure: false }, { id: "b", due: 4, item: null }] })
    expect((await make([["a", "nobody", 1]])).body.code).toBe("ITEM_NOT_FOUND")
    expect((await make([["zz", "chair", 1]])).body.code).toBe("FOREIGN_LINE")

    const made = await make([["a", "chair", 6], ["b", "table", 4]])
    expect(made.status, JSON.stringify(made.body)).toBe(201)
    const id = made.body.data.id as string
    expect(made.body.data.href).toBe(`/warehouse/receipts/${id}`)
    const card = (await open(id)).body.data.document
    // 6 × 59 + 4 × 102,50: the VAT is inside the prices of the order.
    expect([card.state, card.counterpartyId, card.priceMode, card.totals.total]).toEqual(["draft", "sup", "in_sum", "764.00"])
    expect(await got()).toEqual(["sent", 0, 0])

    // The debt stands on a contract, as of any «Mədaxil»: until it is named the document is not posted.
    expect((await press(post, id)).body).toMatchObject({ code: "REQUIRED", field: "contractId" })
    const contract = await call(contracts.POST(req("POST", { kind: "supplier", legalEntityId: "ld", counterpartyId: "sup", number: "1" })))
    await inOrg(() => prisma.erpDocument.updateMany({ where: { id }, data: { contractId: contract.body.data.contract.id } }))
    const posted = await press(post, id)
    expect(posted.status, JSON.stringify(posted.body)).toBe(200)
    expect(await got()).toEqual(["partially_received", 6, 4])
    expect((await order()).events.at(-1)).toMatchObject({ type: "receipt", actorId: "admin-u", data: { documentId: id } })

    // One more chair is marked by hand; the document taken back leaves it.
    expect((await call(receive.POST(req("POST", { items: [{ itemId: "a", quantity: 1 }] }), ctx({ id: "po" })))).status).toBe(200)
    expect((await press(unpost, id)).status).toBe(200)
    expect(await got()).toEqual(["partially_received", 1, 0])
    expect((await order()).events.at(-1)).toMatchObject({ type: "receipt_undone" })
    expect((await press(post, id)).status).toBe(200)
    expect(await got()).toEqual(["partially_received", 7, 4])

    // The rest: nothing is asked again, and the order is received by itself.
    const rest = (await call(receipt.GET(req("GET"), ctx({ id: "po" })))).body.data
    expect(rest).toMatchObject({ lines: [{ id: "a", due: 3, item: { id: "chair" }, sure: true }], documents: [{ id, state: "posted" }] })
    const last = (await make([["a", "chair", 3]])).body.data.id as string
    // The only contract of the supplier stands by itself now.
    expect((await press(post, last)).status).toBe(200)
    expect(await got()).toEqual(["received", 10, 4])
    expect((await order()).receivedAt).not.toBeNull()
    // The unposting of a received order opens it again.
    expect((await press(unpost, last)).status).toBe(200)
    expect(await got()).toEqual(["partially_received", 7, 4])
    expect((await order()).receivedAt).toBeNull()
  })
})
