/**
 * Who does what in «Склад» and «Бухгалтерия», and which account takes what, on a real Postgres (ERP card 023): six
 * profiles open and close the real routes; the rules of accounts are only ever added to, the most particular of them
 * wins, and a document says the accounts of its day. The application connects as a role without SUPERUSER and
 * BYPASSRLS; the tables are made by the migrations; the real routes run under the real requireAuth.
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
import { accountFor, BEGINNING, groupCodes, RULE_KINDS, RULE_ROLES, rulesInForce, suits, type AccountRule, type RuleRole } from "@/lib/erp/account-rules"
import { ERP_PROFILES, type ErpProfile } from "@/lib/erp/access"
import { parseSupply } from "@/lib/erp/chart"
import { CHART_SUPPLY } from "@/lib/erp/chart-supply"

const databaseUrl = process.env.ERP_TEST_DATABASE_URL

const scratch = vi.hoisted(() => {
  const admin = process.env.ERP_TEST_DATABASE_URL
  if (!admin) return null
  const name = `erp_access_${process.pid}_${Date.now()}`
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
const ACCOUNTING = "http://localhost:3000/api/v1/accounting"
const ORG = "erp-access-tenant"
const OTHER = "erp-access-other"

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
const MIGRATIONS = [
  "20270302090000_erp_legal_entities", "20270303090000_erp_accounts", "20270304090000_erp_accounting_settings", "20270305090000_erp_nomenclature",
  "20270306090000_erp_nomenclature_item_links", "20270308090000_erp_warehouses_counterparties", "20270310090000_erp_document_frame",
  "20270311090000_erp_receipt_posting", "20270314090000_erp_sale_posting", "20270315090000_erp_stock_in_out",
  "20270316090000_erp_transfer_stocktaking", "20270317090000_erp_eqaime_marks", "20270321090000_erp_access_and_account_rules", "20270323090000_erp_contracts_debt_facts",
  "20270324090000_erp_receipt_from_eqaime", "20270325090000_erp_cost_of_goods", "20270326090000_erp_document_entries",
  "20270327090000_erp_manual_operations",
  "20270330090000_erp_stock_at_own_moment", "20270331090000_erp_money_directories", "20270401090000_erp_payments", "20270402090000_erp_payment_entries", "20270403090000_erp_payment_vat", "20270403150000_erp_statement_lines", "20270404090000_erp_advance_offset", "20270405090000_erp_crm_invoices_adjustment", "20270406090000_erp_vat_offset", "20270407090000_erp_returns", "20270408090000_erp_vat_deposit", "20270409090000_erp_opening_balances",
]

interface Line { itemId: string; quantity: string; price: string; accounted: string | null; account: string; costAccount: string; costItemId: string; costItemName: string }
interface Card { id: string; state: string; costAccountsInLines: boolean; costAccount: string; costItemId: string; costItemName: string; accountsOpen?: boolean; sums?: boolean; totals: { total: string }; lines: Line[]; updatedAt: string }

describe.skipIf(!databaseUrl)("profiles of access and rules of accounts on a real Postgres", () => {
  type Prisma = typeof import("@/lib/prisma").prisma
  let prisma!: Prisma
  let rls!: typeof import("@/lib/rls-context")
  let documents!: typeof import("@/app/api/v1/warehouse/documents/[kind]/route")
  let document!: typeof import("@/app/api/v1/warehouse/documents/[kind]/[id]/route")
  let fill!: typeof import("@/app/api/v1/warehouse/documents/[kind]/fill/route")
  let people!: typeof import("@/app/api/v1/accounting/access/route")
  let person!: typeof import("@/app/api/v1/accounting/access/[userId]/route")
  let rules!: typeof import("@/app/api/v1/accounting/account-rules/route")
  let taken!: typeof import("@/app/api/v1/accounting/document-accounts/route")
  let chart!: typeof import("@/app/api/v1/accounting/accounts/route")
  let account!: typeof import("@/app/api/v1/accounting/accounts/[id]/route")
  let runtime = ""
  let logs = ""
  let schemaFolder = ""

  /** The person who asks: an administrator by the role, anybody else by the profile given to them. */
  const as = (who: ErpProfile | "admin" | "nobody", orgId = ORG) => {
    const role = who === "admin" ? "admin" : "sales"
    session.current = { user: { id: `${who}-${orgId}`, organizationId: orgId, role, hiddenModules: [], email: `${who}@${orgId}.example`, name: who, ...(who === "admin" || who === "nobody" ? {} : { erpProfile: who }) } }
  }
  const req = (url: string, method = "GET", body?: unknown) => new NextRequest(url, {
    method, ...(body === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
  })
  const ctx = <T extends Record<string, string>>(params: T) => ({ params: Promise.resolve(params) })
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const call = async (res: Promise<Response>): Promise<{ status: number; body: any }> => {
    const answer = await res
    return { status: answer.status, body: answer.headers.get("content-type")?.includes("json") ? await answer.json() : null }
  }
  const card = (answer: { status: number; body: { data: { document: Card } } }) => { expect([200, 201], JSON.stringify(answer.body)).toContain(answer.status); return answer.body.data.document }
  const write = (kind: string, body: object) => call(documents.POST(req(`${WAREHOUSE}/documents/${kind}`, "POST", { comment: "", legalEntityId: "ld", ...body }), ctx({ kind })))
  const rewrite = (kind: string, id: string, body: object) => call(document.PATCH(req(`${WAREHOUSE}/documents/${kind}/${id}`, "PATCH", { comment: "", legalEntityId: "ld", ...body }), ctx({ kind, id })))
  const open = (kind: string, id: string) => call(document.GET(req(`${WAREHOUSE}/documents/${kind}/${id}`), ctx({ kind, id })))
  const at = (day: string) => `${day}T10:00:00`
  const posted = (kind: string, day: string, lines: object[], more: object = {}) => write(kind, { warehouseId: "main", date: at(day), lines, post: true, ...more })
  const put = (body: object) => call(rules.POST(req(`${ACCOUNTING}/account-rules`, "POST", { legalEntityId: "", groupKey: "", validFrom: BEGINNING, ...body })))
  const readRules = async () => (await call(rules.GET(req(`${ACCOUNTING}/account-rules`)))).body.data as { editions: (AccountRule & { id: string; authorName: string; createdAt: string })[]; mayWrite: boolean }
  const accountsOn = async (day: string, query = "", organization = "ld") => (await call(taken.GET(req(`${ACCOUNTING}/document-accounts?organization=${organization}&day=${day}${query}`)))).body.data
  const give = (userId: string, profile: string | null) => call(person.PUT(req(`${ACCOUNTING}/access/${userId}`, "PUT", { profile }), ctx({ userId })))
  const inTenant = <T>(run: () => Promise<T>, orgId = ORG) => rls.runWithTenant(orgId, run)

  let items = 0
  const newItem = async (more: object = {}) => {
    const id = `item-${++items}`
    await rls.runWithRlsBypass(() => prisma.product.create({ data: { organizationId: ORG, id, name: `Mal ${items}`, unit: "ədəd", erpKind: "goods", price: 10, ...more } }))
    return id
  }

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
    sql(scratch!.adminDb, organizationForeignKeys())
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
${MIGRATIONS.map((one) => readFileSync(`prisma/migrations/${one}/migration.sql`, "utf8")).join("\n")}
${CONTRACTS_STAND_BY_THEMSELVES}
GRANT USAGE ON SCHEMA public TO "${scratch!.role}"; GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO "${scratch!.role}";
-- What the migrations take from the application role in production, where it is not the owner.
REVOKE UPDATE, DELETE, TRUNCATE ON TABLE "erp_postings", "wh_stock_moves", "erp_posting_receipts", "erp_eqaime_entries", "erp_account_rules", "erp_facts", "erp_settlements", "erp_vat_events", "wh_value_entries", "acc_entries", "erp_cash_entries" FROM "${scratch!.role}";
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE "wh_balances", "wh_value_balances", "erp_cash_balances" FROM "${scratch!.role}";`)

    prisma = (await import("@/lib/prisma")).prisma
    rls = await import("@/lib/rls-context")
    documents = await import("@/app/api/v1/warehouse/documents/[kind]/route")
    document = await import("@/app/api/v1/warehouse/documents/[kind]/[id]/route")
    fill = await import("@/app/api/v1/warehouse/documents/[kind]/fill/route")
    people = await import("@/app/api/v1/accounting/access/route")
    person = await import("@/app/api/v1/accounting/access/[userId]/route")
    rules = await import("@/app/api/v1/accounting/account-rules/route")
    taken = await import("@/app/api/v1/accounting/document-accounts/route")
    chart = await import("@/app/api/v1/accounting/accounts/route")
    account = await import("@/app/api/v1/accounting/accounts/[id]/route")
    await rls.runWithRlsBypass(async () => {
      for (const id of [ORG, OTHER]) {
        await prisma.organization.create({ data: {
          id, name: id, slug: id, plan: "enterprise", settings: { language: "az", timezone: "Asia/Baku" },
          modules: { crm: true, accounting: true, warehouse: true },
        } })
        await prisma.user.create({ data: { id: `admin-${id}`, organizationId: id, email: `admin@${id}.example`, name: "admin", passwordHash: "x", role: "admin" } })
      }
      for (const who of [...ERP_PROFILES, "nobody"]) {
        await prisma.user.create({ data: { id: `${who}-${ORG}`, organizationId: ORG, email: `${who}@${ORG}.example`, name: who, passwordHash: "x", role: "sales", hiddenModules: ["warehouse", "accounting", "procurement"] } })
      }
      for (const [orgId, firm, place] of [[ORG, "ld", "main"], [OTHER, "other-firm", "other-main"]]) {
        await prisma.erpLegalEntity.create({ data: { organizationId: orgId, id: firm, shortName: firm, name: `${firm.toUpperCase()} TEST MMC`, prefix: firm === "ld" ? "LD" : "OT" } })
        await prisma.erpWarehouse.create({ data: { organizationId: orgId, id: place, code: "00-000001", name: "Əsas anbar" } })
      }
      await prisma.erpLegalEntity.create({ data: { organizationId: ORG, id: "second-firm", shortName: "second", name: "İKİNCİ TEST MMC", prefix: "IK" } })
      await prisma.erpWarehouse.create({ data: { organizationId: ORG, id: "second", code: "00-000002", name: "İkinci anbar" } })
      await prisma.company.create({ data: { organizationId: ORG, id: "party", name: "Nümunə Təchizat" } })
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
  })

  it("u1-A-87: the rights are given by a profile, by an administrator alone; the person's sections open with it and close without it", async () => {
    as("accountant")
    expect((await call(people.GET(req(`${ACCOUNTING}/access`)))).body).toMatchObject({ code: "RIGHTS" })
    expect((await give(`nobody-${ORG}`, "chief")).status).toBe(403)
    as("admin")
    const before = (await call(people.GET(req(`${ACCOUNTING}/access`)))).body.data as { people: { id: string; profile: string | null; byRole: boolean }[]; me: string }
    expect(before.me).toBe(`admin-${ORG}`)
    expect(before.people.find((one) => one.id === `admin-${ORG}`)).toMatchObject({ profile: "administrator", byRole: true })
    expect(before.people.some((one) => one.id === `admin-${OTHER}`)).toBe(false)
    expect((await give(`nobody-${ORG}`, "storekeeper")).body.data.person).toMatchObject({ profile: "storekeeper" })
    const row = () => rls.runWithRlsBypass(() => prisma.user.findUnique({ where: { id: `nobody-${ORG}` }, select: { erpProfile: true, hiddenModules: true } }))
    expect(await row()).toEqual({ erpProfile: "storekeeper", hiddenModules: ["procurement"] })
    expect((await give(`nobody-${ORG}`, null)).status).toBe(200)
    const taken = (await row()) as { erpProfile: string | null; hiddenModules: string[] }
    expect([taken.erpProfile, [...taken.hiddenModules].sort()]).toEqual([null, ["accounting", "procurement", "warehouse"]])
    expect((await give(`nobody-${ORG}`, "cashier")).body).toMatchObject({ code: "PROFILE_UNKNOWN" })
    expect((await give(`admin-${ORG}`, "viewer")).body).toMatchObject({ code: "PERSON_IS_ADMIN" })
    expect((await give(`admin-${OTHER}`, "viewer")).body).toMatchObject({ code: "PERSON_NOT_FOUND" })
    // The database knows the six and nothing else.
    await expect(rls.runWithRlsBypass(() => prisma.$executeRawUnsafe(`UPDATE users SET "erpProfile" = 'cashier' WHERE id = 'nobody-${ORG}'`))).rejects.toThrow(/users_erpProfile_check/)
  })

  it("u1-A-88: six profiles, and each opens on the real routes what its job needs and nothing more", async () => {
    expect([...ERP_PROFILES].sort()).toEqual(["accountant", "administrator", "chief", "sales", "storekeeper", "viewer"])
    as("admin")
    const item = await newItem()
    expect((await posted("surplus", "2026-05-01", [{ itemId: item, quantity: "100" }])).status).toBe(201)
    const line = [{ itemId: item, quantity: "1", price: "20" }]
    const asked: Record<string, () => Promise<{ status: number }>> = {
      seesWarehouse: () => call(documents.GET(req(`${WAREHOUSE}/documents/receipt`), ctx({ kind: "receipt" }))),
      receives: () => write("receipt", { warehouseId: "main", date: at("2026-05-02"), lines: line, counterpartyId: "party" }),
      sells: () => write("sale", { warehouseId: "main", date: at("2026-05-02"), lines: line, counterpartyId: "party" }),
      seesBooks: () => call(chart.GET(req(`${ACCOUNTING}/accounts`))),
      changesAccounts: () => put({ role: "stock", groupKey: "goods", accountCode: "1010" }),
      givesProfiles: () => give("nobody-at-all", "viewer"),
    }
    const answers: Record<string, Record<string, boolean>> = {}
    for (const profile of ERP_PROFILES) {
      as(profile)
      // 403 — the profile closes it; anything else — the route itself has answered.
      answers[profile] = Object.fromEntries(await Promise.all(Object.entries(asked).map(async ([name, ask]) => [name, (await ask()).status !== 403])))
    }
    const all = { seesWarehouse: true, receives: true, sells: true, seesBooks: true, changesAccounts: true, givesProfiles: true }
    expect(answers).toEqual({
      storekeeper: { ...all, seesBooks: false, changesAccounts: false, givesProfiles: false },
      sales: { ...all, receives: false, seesBooks: false, changesAccounts: false, givesProfiles: false },
      viewer: { ...all, receives: false, sells: false, changesAccounts: false, givesProfiles: false },
      accountant: { ...all, changesAccounts: false, givesProfiles: false },
      chief: { ...all, givesProfiles: false },
      administrator: all,
    })
  })

  it("u1-A-88a#pre: the storekeeper is shown no prices and no sums, and what they write keeps the ones that stand", async () => {
    as("admin")
    const item = await newItem()
    const receipt = card(await posted("receipt", "2026-05-03", [{ itemId: item, quantity: "10", price: "12" }], { counterpartyId: "party" }))
    expect(receipt.totals.total).toBe("141.60")
    as("storekeeper")
    const seen = card(await open("receipt", receipt.id))
    expect(seen).toMatchObject({ sums: false, accountsOpen: false })
    expect([seen.totals.total, seen.lines[0].price]).toEqual(["0.00", "0"])
    const saved = card(await rewrite("receipt", receipt.id, { warehouseId: "main", counterpartyId: "party", date: at("2026-05-03"), lines: [{ itemId: item, quantity: "11" }], updatedAt: seen.updatedAt }))
    expect(saved.sums).toBe(false)
    as("admin")
    expect(card(await open("receipt", receipt.id))).toMatchObject({ lines: [{ quantity: "11.000", price: "12.00" }], totals: { total: "155.76" } })
  })

  it("u1-A-44: eleven rows come with the program, laid once however many open them, and the table of settlements is empty", async () => {
    as("chief")
    const [first, second] = await Promise.all([readRules(), readRules()])
    expect(second.editions).toHaveLength(first.editions.length)
    const { editions } = await readRules()
    expect(editions).toHaveLength(first.editions.length)
    expect(editions.every((one) => one.supplied && one.validFrom === BEGINNING && one.legalEntityId === "")).toBe(true)
    const kinds = [...new Set(editions.map((one) => one.groupKey))]
    expect(kinds).toHaveLength(11)
    for (const absent of ["goods", "materials", "services", ""]) expect(kinds).not.toContain(absent)
    const row = (kind: string) => Object.fromEntries(editions.filter((one) => one.groupKey === kind).map((one) => [one.role, one.accountCode]))
    expect(row("equipment")).toEqual({ stock: "113.02.3.1", income: "611.10", expense: "731.10", inputVat: "241.01", saleVat: "731.10" })
    expect(row("inventory")).toEqual({ stock: "201.02.7", income: "611.10", expense: "731.10", inputVat: "241.03", saleVat: "731.10" })
    expect(row("product")).toEqual({ stock: "204.01", income: "601.01.1", expense: "701.01", saleVat: "701.05.1" })
    expect(row("commission")).toEqual({ stock: "004.01", inputVat: "241.03", saleVat: "701.05.1" })
    expect(row("safekeeping")).toEqual({ stock: "002" })
    expect(row("tare")).toEqual({ stock: "205.03" })
    expect(editions.filter((one) => ["supplier", "advanceOut", "customer", "advanceIn"].includes(one.role))).toEqual([])
    expect(kinds.every((kind) => (RULE_KINDS as readonly string[]).includes(kind))).toBe(true)
  })

  it("u1-A-43: goods, materials, services and the settlements take the program's own accounts where no row stands", async () => {
    as("viewer")
    const { kinds, settlement, names } = await accountsOn("2026-05-10")
    expect(kinds.goods).toEqual({ stock: "205.01", inputVat: "241.03", income: "601.01.1", expense: "701.01", saleVat: "701.05.1" })
    expect(kinds.materials.stock).toBe("201.01")
    expect(kinds.services).toEqual({ stock: null, inputVat: "241.04", income: "601.01.1", expense: "701.01", saleVat: "701.05.1" })
    expect(settlement).toEqual({ supplier: "531.01", advanceOut: "243.01", customer: "211.01", advanceIn: "543.01" })
    expect(names["205.01"]).toBe("Anbarlarda olan mallar")
  })

  it("u1-A-36: the database refuses an account of another part of the books, and takes every account the screen offers", async () => {
    as("chief")
    await readRules()
    const chartOf = parseSupply(CHART_SUPPLY)
    const groups = groupCodes(chartOf)
    const lay = (role: RuleRole, code: string, n: number) => prisma.$executeRawUnsafe(
      `INSERT INTO erp_account_rules ("organizationId", id, role, "groupKey", "validFrom", "accountCode") VALUES ($1, $2, $3, $4, DATE '2001-01-01' + $5::int, $6)`,
      ORG, `try-${role}-${n}`, role, role === "money" ? "cash" : "", n, code)
    for (const [role, code] of [["stock", "211.01"], ["income", "205.01"], ["expense", "531.01"], ["inputVat", "601.02"], ["supplier", "221.01"], ["money", "205.01"], ["saleVat", "731.09"]] as const) {
      await expect(inTenant(() => lay(role, code, 0)), `${role} ${code}`).rejects.toThrow(/is not for the role/)
    }
    // Every account the choice offers passes the database; nothing of the trial stays.
    let laid = 0
    await expect(inTenant(() => prisma.$transaction(async (tx: Prisma) => {
      for (const role of RULE_ROLES) {
        const codes = chartOf.filter((one) => suits(role, one, groups)).map((one) => one.code)
        expect(codes.length, role).toBeGreaterThan(1)
        laid += await tx.$executeRawUnsafe(
          `INSERT INTO erp_account_rules ("organizationId", id, role, "groupKey", "validFrom", "accountCode")
           SELECT $1, 'all-' || $2 || n, $2, $3, DATE '2001-01-01' + n::int, code FROM unnest($4::text[]) WITH ORDINALITY AS one(code, n)`, ORG, role, role === "money" ? "cash" : "", codes)
      }
      throw new Error("nothing stays")
    }))).rejects.toThrow("nothing stays")
    expect(laid).toBeGreaterThan(100)
    expect((await readRules()).editions.every((one) => one.supplied)).toBe(true)
  })

  it("u1-A-37: an account that does not suit the cell is refused by its number, whatever is sent", async () => {
    as("chief")
    const before = (await readRules()).editions.length
    for (const [role, code] of [["customer", "1010"], ["customer", "531.01"], ["stock", "211.01"], ["income", "601.01"], ["expense", "601.02"]] as const) {
      expect((await put({ role, accountCode: code })).body, `${role} ${code}`).toMatchObject({ code: "ACCOUNT_NOT_IN_LIST", account: code })
    }
    expect((await readRules()).editions).toHaveLength(before)
  })

  it("u1-A-42: an empty condition is for all, and the most particular row wins", () => {
    const rule = (more: Partial<AccountRule>): AccountRule => ({ role: "income", legalEntityId: "", groupKey: "", validFrom: BEGINNING, revision: 1, accountCode: "601.02", supplied: false, ...more })
    const ask = (list: AccountRule[], more: object = {}) => accountFor(rulesInForce(list), { role: "income", legalEntityId: "ld", groupKey: "goods", day: "2026-06-01", ...more }).code
    expect(ask([])).toBe("601.01.1")
    const all = rule({}), firm = rule({ legalEntityId: "ld", accountCode: "601.03" }), kind = rule({ groupKey: "goods", accountCode: "601.04" }), both = rule({ groupKey: "goods", legalEntityId: "ld", accountCode: "601.05" })
    expect(ask([all])).toBe("601.02")
    expect(ask([all, firm])).toBe("601.03")
    expect(ask([firm, kind, all])).toBe("601.04")
    expect(ask([both, kind, firm, all])).toBe("601.05")
    expect(ask([both, kind, firm, all], { legalEntityId: "second-firm" })).toBe("601.04")
    // Of two equals the one that starts last, not after the day; an edition without an account takes its rule away.
    const later = rule({ validFrom: "2026-06-01", accountCode: "601.06" })
    expect([ask([all, later]), ask([all, later], { day: "2026-05-31" })]).toEqual(["601.06", "601.02"])
    expect(ask([all, later, { ...later, revision: 2, accountCode: null }])).toBe("601.02")
  })

  it("u1-A-45#023: a row's condition is the kind of the item: the rule of one kind leaves the others as they are", async () => {
    as("chief")
    expect((await put({ role: "stock", groupKey: "materials", validFrom: "2026-07-01", accountCode: "201.02.4" })).status).toBe(201)
    expect((await put({ role: "stock", groupKey: "gold", accountCode: "205.01" })).body).toMatchObject({ code: "RULE_KIND_UNKNOWN" })
    const [goods, stuff] = [await newItem(), await newItem({ erpKind: "materials" })]
    const asked = await accountsOn("2026-07-02", `&items=${goods},${stuff}`)
    expect(asked.items).toEqual({ [goods]: "goods", [stuff]: "materials" })
    expect([asked.kinds.goods.stock, asked.kinds.materials.stock, asked.kinds.materials.inputVat]).toEqual(["205.01", "201.02.4", "241.03"])
  })

  it("u1-A-46: a document is told the accounts of its own day and organization — to whoever reads the books", async () => {
    as("chief")
    expect((await put({ role: "customer", legalEntityId: "second-firm", validFrom: "2026-08-01", accountCode: "211.21" })).status).toBe(201)
    expect((await accountsOn("2026-07-31", "", "second-firm")).settlement.customer).toBe("211.01")
    expect((await accountsOn("2026-08-01", "", "second-firm")).settlement.customer).toBe("211.21")
    expect((await accountsOn("2026-08-01")).settlement.customer).toBe("211.01")
    const item = await newItem()
    const receipt = card(await posted("receipt", "2026-05-04", [{ itemId: item, quantity: "1", price: "12" }], { counterpartyId: "party" }))
    expect(receipt.accountsOpen).toBe(true)
    as("storekeeper")
    expect(card(await open("receipt", receipt.id)).accountsOpen).toBe(false)
    expect((await call(taken.GET(req(`${ACCOUNTING}/document-accounts?organization=ld&day=2026-05-04`)))).status).toBe(403)
  })

  it("u1-A-46a#023: a new «Требование-накладная» takes 721.05 with «Materialların silinməsi»; another may be chosen, for the document or for a line", async () => {
    as("accountant")
    const item = await newItem()
    const made = card(await write("requisition", { warehouseId: "main", date: at("2026-05-05"), lines: [{ itemId: item, quantity: "1" }] }))
    expect(made).toMatchObject({ costAccount: "721.05", costItemName: "Materialların silinməsi", costAccountsInLines: false, lines: [{ costAccount: "", costItemId: "" }] })
    const choice = (await accountsOn("2026-05-05", "&costs=1")).costs as { accounts: { code: string; byItem: boolean }[]; items: { id: string; name: string }[]; usual: { account: string; itemId: string } }
    expect(choice.usual).toEqual({ account: "721.05", itemId: made.costItemId })
    const codes = choice.accounts.map((one) => one.code)
    for (const fits of ["721.05", "113.03", "202.02"]) expect(codes).toContain(fits)
    for (const not of ["205.01", "211.01", "223.01", "241.03", "721", "601.02"]) expect(codes).not.toContain(not)

    const again = (more: object, updatedAt: string) => rewrite("requisition", made.id, { warehouseId: "main", date: at("2026-05-05"), lines: [{ itemId: item, quantity: "2" }], updatedAt, ...more })
    const chosen = card(await again({ costAccount: "113.03", costItemId: made.costItemId }, made.updatedAt))
    expect([chosen.costAccount, chosen.costItemId]).toEqual(["113.03", made.costItemId])
    // Not said — it stays: the storekeeper who corrects the quantity does not see the account and does not lose it.
    as("storekeeper")
    const corrected = card(await again({}, chosen.updatedAt))
    expect(corrected.costAccount).toBe("")
    as("accountant")
    const kept = card(await open("requisition", made.id))
    expect([kept.costAccount, kept.lines[0].quantity]).toEqual(["113.03", "2.000"])
    // With the tick each line has its own, and the head has none.
    const byLines = card(await again({ costAccountsInLines: true, lines: [{ itemId: item, quantity: "2", costAccount: "202.02", costItemId: null }] }, kept.updatedAt))
    expect(byLines).toMatchObject({ costAccount: "", costAccountsInLines: true, lines: [{ costAccount: "202.02", costItemId: "" }] })
    const usual = card(await again({ costAccountsInLines: true, lines: [{ itemId: item, quantity: "2", costAccount: null }] }, byLines.updatedAt))
    expect(usual.lines[0]).toMatchObject({ costAccount: "721.05", costItemName: "Materialların silinməsi" })
    expect((await again({ costAccount: "205.01" }, usual.updatedAt)).body).toMatchObject({ code: "ACCOUNT_NOT_IN_LIST" })
  })

  it("u1-A-46b: a new requisition takes «Основной счёт учёта затрат» of the policy, a group too", async () => {
    as("admin")
    const { readPolicy } = await import("@/lib/erp/accounting-settings-store")
    expect((await inTenant(() => readPolicy(ORG, "ld"))).records[0].costAccount).toBe("721")
    expect(card(await write("requisition", { warehouseId: "main", date: at("2026-05-06"), lines: [] })).costAccount).toBe("721")
  })

  it("u1-A-47: a change begins on its day, says who made it and when, and is never rewritten", async () => {
    as("chief")
    const services = (day: string) => accountsOn(day).then((one) => one.kinds.services.income)
    expect((await put({ role: "income", groupKey: "services", validFrom: "2027-01-01", accountCode: "601.02" })).status).toBe(201)
    expect([await services("2026-12-31"), await services("2027-01-01")]).toEqual(["601.01.1", "601.02"])
    expect((await put({ role: "income", groupKey: "services", validFrom: "2027-01-01", accountCode: "601.02" })).body).toMatchObject({ code: "RULE_SAME" })
    // The same day corrected is a second edition over the first; taken back — a third, without an account.
    expect((await put({ role: "income", groupKey: "services", validFrom: "2027-01-01", accountCode: "601.03" })).status).toBe(201)
    expect(await services("2027-01-01")).toBe("601.03")
    expect((await put({ role: "income", groupKey: "services", validFrom: "2027-01-01", accountCode: null })).status).toBe(201)
    expect(await services("2027-01-01")).toBe("601.01.1")
    expect((await put({ role: "income", groupKey: "services", validFrom: "2027-01-01", accountCode: null })).body).toMatchObject({ code: "RULE_NOT_FOUND" })
    const mine = (await readRules()).editions.filter((one) => one.role === "income" && one.groupKey === "services")
    expect(mine.map((one) => [one.revision, one.accountCode, one.authorName])).toEqual([[1, "601.02", "chief"], [2, "601.03", "chief"], [3, null, "chief"]])
    expect(mine[0].createdAt).toMatch(/^\d{4}-\d{2}-\d{2}T/)
    // Two at once: two editions, one after the other.
    const pair = await Promise.all(["601.02", "601.03"].map((code) => put({ role: "income", groupKey: "services", validFrom: "2027-02-01", accountCode: code })))
    expect(pair.map((one) => one.status)).toEqual([201, 201])
    for (const statement of [`UPDATE erp_account_rules SET "accountCode" = '601.02'`, `DELETE FROM erp_account_rules`]) {
      await expect(inTenant(() => prisma.$executeRawUnsafe(statement))).rejects.toThrow(/permission denied|append-only/)
      expect(() => sql(scratch!.adminDb, statement)).toThrow(/append-only/)
    }
    // An account a rule names is not deleted, and another organization sees none of it.
    const own = (await call(chart.POST(req(`${ACCOUNTING}/accounts`, "POST", { parentId: "601.02", suffix: "9", name: "Öz gəlirimiz" })))).body.data.account as { id: string }
    expect((await put({ role: "income", groupKey: "services", validFrom: "2027-03-01", accountCode: "601.02.9" })).status).toBe(201)
    expect((await call(account.DELETE(req(`${ACCOUNTING}/accounts/${own.id}`, "DELETE"), ctx({ id: own.id })))).body).toMatchObject({ code: "ACCOUNT_IN_USE" })
    as("admin", OTHER)
    expect((await readRules()).editions.every((one) => one.supplied)).toBe(true)
  })

  it("u2-B-435#023: one item goes in separate lines by its accounts, each with what the books hold there", async () => {
    as("admin")
    const [item, plain] = [await newItem(), await newItem()]
    expect((await posted("surplus", "2026-09-01", [{ itemId: item, quantity: "5" }, { itemId: plain, quantity: "4" }], { warehouseId: "second" })).status).toBe(201)
    expect((await put({ role: "stock", groupKey: "goods", validFrom: "2026-09-15", accountCode: "205.02" })).status).toBe(201)
    expect((await posted("surplus", "2026-09-15", [{ itemId: item, quantity: "3" }], { warehouseId: "second" })).status).toBe(201)
    const held = async (day: string) => ((await call(fill.GET(req(`${WAREHOUSE}/documents/stocktaking/fill?organization=ld&warehouse=second&at=${at(day)}`), ctx({ kind: "stocktaking" })))).body.data.lines as { itemId: string; account: string; quantity: string }[])
      .map((one) => [one.itemId, one.account, one.quantity])
    expect(await held("2026-09-10")).toEqual([[item, "205.01", "5.000"], [plain, "205.01", "4.000"]])
    expect(await held("2026-09-20")).toEqual([[item, "205.01", "5.000"], [item, "205.02", "3.000"], [plain, "205.01", "4.000"]])
    const count = card(await write("stocktaking", { warehouseId: "second", date: at("2026-09-20"), lines: [
      { itemId: item, quantity: "4", account: "205.01" }, { itemId: item, quantity: "3", account: "205.02" }, { itemId: plain, quantity: "4" },
    ] }))
    expect(count.lines.map((line) => [line.itemId, line.account, line.quantity, line.accounted])).toEqual([
      [item, "205.01", "4.000", "5.000"], [item, "205.02", "3.000", "3.000"], [plain, "205.01", "4.000", "4.000"],
    ])
    expect((await write("stocktaking", { warehouseId: "second", date: at("2026-09-20"), lines: [{ itemId: item, quantity: "4", account: "1010" }] })).body).toMatchObject({ code: "LINE_PROBLEM", field: "account" })
  })
})
