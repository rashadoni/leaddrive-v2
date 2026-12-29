/**
 * «Склады», «Контрагенты», «Прочие доходы и расходы», «Статьи затрат» and «Проведение документов» of «Склад» on a real
 * Postgres (ERP card 013). The application connects as a role without SUPERUSER and BYPASSRLS, the tables of the
 * books and the policies of the companies and contacts are made as production makes them, the real routes run under
 * the real requireAuth; only the browser session is stood in.
 */
import { spawnSync } from "node:child_process"
import { createRequire } from "node:module"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { homedir, tmpdir } from "node:os"
import path from "node:path"
import ExcelJS from "exceljs"
import { NextRequest } from "next/server"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"

const databaseUrl = process.env.ERP_TEST_DATABASE_URL

const scratch = vi.hoisted(() => {
  const admin = process.env.ERP_TEST_DATABASE_URL
  if (!admin) return null
  const name = `erp_stores_${process.pid}_${Date.now()}`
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
const API = "http://localhost:3000/api/v1/warehouse"
const ORG = "erp-stores-tenant"
const OTHER = "erp-stores-other"

function cli(args: string[], env: NodeJS.ProcessEnv, input?: string) {
  const result = spawnSync(process.execPath, [PRISMA_CLI, ...args], { input, encoding: "utf8", env, timeout: 240_000, maxBuffer: 16 * 1024 * 1024 })
  if (result.status !== 0) {
    throw new Error(`prisma ${args[0]} failed: ${String(result.stderr || result.stdout || result.error).replace(/postgres(?:ql)?:\/\/[^\s]+/g, "[test database]")}`)
  }
}
const sql = (url: string, statement: string) => cli(["db", "execute", "--url", url, "--stdin"], process.env, statement)
/** The companies and contacts under the policy production gives them (scripts/rls/enable-batch-2.sql). */
const policy = (table: string) => `ALTER TABLE "${table}" ENABLE ROW LEVEL SECURITY; ALTER TABLE "${table}" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "${table}"
  USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');`

const BOOK_TABLES = [
  "erp_posting_settings", "erp_cost_items", "erp_other_income_expenses", "erp_warehouse_responsibles", "erp_warehouses",
  "erp_counterparty_folders", "erp_item_vat_rates", "erp_units", "erp_nomenclature_groups", "erp_item_folders",
  "erp_tax_settings", "erp_accounting_policies", "erp_legal_entity_signers", "erp_legal_entities", "erp_accounts",
]

async function table(rows: (string | number)[][]): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook()
  const sheet = workbook.addWorksheet("warehouses")
  for (const row of rows) sheet.addRow(row)
  return Buffer.from(await workbook.xlsx.writeBuffer())
}

describe.skipIf(!databaseUrl)("«Склады» and «Контрагенты» on a real Postgres", () => {
  type Prisma = typeof import("@/lib/prisma").prisma
  let prisma!: Prisma
  let rls!: typeof import("@/lib/rls-context")
  let warehouses!: typeof import("@/app/api/v1/warehouse/warehouses/route")
  let warehouse!: typeof import("@/app/api/v1/warehouse/warehouses/[id]/route")
  let main!: typeof import("@/app/api/v1/warehouse/warehouses/[id]/main/route")
  let records!: typeof import("@/app/api/v1/warehouse/warehouses/[id]/responsibles/route")
  let record!: typeof import("@/app/api/v1/warehouse/warehouses/[id]/responsibles/[recordId]/route")
  let parties!: typeof import("@/app/api/v1/warehouse/counterparties/route")
  let party!: typeof import("@/app/api/v1/warehouse/counterparties/[id]/route")
  let persons!: typeof import("@/app/api/v1/warehouse/counterparties/[id]/contact-persons/route")
  let partyFolders!: typeof import("@/app/api/v1/warehouse/counterparties/folders/route")
  let partyFolder!: typeof import("@/app/api/v1/warehouse/counterparties/folders/[id]/route")
  let incomes!: typeof import("@/app/api/v1/warehouse/other-income-expenses/route")
  let income!: typeof import("@/app/api/v1/warehouse/other-income-expenses/[id]/route")
  let costs!: typeof import("@/app/api/v1/warehouse/cost-items/route")
  let cost!: typeof import("@/app/api/v1/warehouse/cost-items/[id]/route")
  let posting!: typeof import("@/app/api/v1/warehouse/posting-settings/route")
  let load!: typeof import("@/app/api/v1/warehouse/file-load/route")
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
    return { status: answer.status, body: answer.headers.get("content-type")?.includes("json") ? await answer.json() : null }
  }
  const list = () => call(warehouses.GET(req("/warehouses")))
  const makeWarehouse = (body: object) => call(warehouses.POST(req("/warehouses", "POST", { comment: "", responsible: "", ...body })))
  const openWarehouse = (id: string) => call(warehouse.GET(req(`/warehouses/${id}`), ctx({ id })))
  const changeWarehouse = (id: string, body: object) => call(warehouse.PATCH(req(`/warehouses/${id}`, "PATCH", body), ctx({ id })))
  const makeParty = (body: object) => call(parties.POST(req("/counterparties", "POST", body)))
  const openParty = (id: string) => call(party.GET(req(`/counterparties/${id}`), ctx({ id })))
  const changeParty = (id: string, body: object) => call(party.PATCH(req(`/counterparties/${id}`, "PATCH", body), ctx({ id })))
  const level = (query = "") => call(parties.GET(req(`/counterparties${query}`)))
  const send = (name: string, bytes: Buffer, apply = false) => {
    const form = new FormData()
    form.set("catalog", "warehouses")
    form.set("file", new File([new Uint8Array(bytes)], name))
    if (apply) form.set("apply", "1")
    return call(load.POST(new NextRequest(`${API}/file-load`, { method: "POST", body: form })))
  }
  const todayInBaku = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Baku" }).format(new Date())

  beforeAll(async () => {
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
    // The tables of the books and the new columns of products and companies as the migrations make them.
    sql(scratch!.adminDb, `DROP TABLE ${BOOK_TABLES.map((one) => `"${one}"`).join(", ")};
DROP INDEX "products_organizationId_id_key";
DROP INDEX "companies_organizationId_id_key";
ALTER TABLE "products" DROP COLUMN "erpKind", DROP COLUMN "fullName", DROP COLUMN "folderId", DROP COLUMN "vatCode", DROP COLUMN "nomenclatureGroupId", DROP COLUMN "comment";
ALTER TABLE "companies" DROP COLUMN "erpKind", DROP COLUMN "fullName", DROP COLUMN "folderId", DROP COLUMN "erpContactPersonId";
${readFileSync("prisma/migrations/20270302090000_erp_legal_entities/migration.sql", "utf8")}
${readFileSync("prisma/migrations/20270303090000_erp_accounts/migration.sql", "utf8")}
${readFileSync("prisma/migrations/20270304090000_erp_accounting_settings/migration.sql", "utf8")}
-- The flag of card 031 (rule N-10), as its migration adds it.
ALTER TABLE "erp_accounting_policies" ADD COLUMN "moneyInTransit" BOOLEAN NOT NULL DEFAULT false;
${readFileSync("prisma/migrations/20270305090000_erp_nomenclature/migration.sql", "utf8")}
${readFileSync("prisma/migrations/20270306090000_erp_nomenclature_item_links/migration.sql", "utf8")}
${readFileSync("prisma/migrations/20270308090000_erp_warehouses_counterparties/migration.sql", "utf8")}
-- The month the cost is counted from (card 025), as its migration adds it.
ALTER TABLE "erp_posting_settings" ADD COLUMN "costFrom" DATE;
${policy("companies")}
${policy("contacts")}
GRANT USAGE ON SCHEMA public TO "${scratch!.role}"; GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO "${scratch!.role}"`)

    prisma = (await import("@/lib/prisma")).prisma
    rls = await import("@/lib/rls-context")
    warehouses = await import("@/app/api/v1/warehouse/warehouses/route")
    warehouse = await import("@/app/api/v1/warehouse/warehouses/[id]/route")
    main = await import("@/app/api/v1/warehouse/warehouses/[id]/main/route")
    records = await import("@/app/api/v1/warehouse/warehouses/[id]/responsibles/route")
    record = await import("@/app/api/v1/warehouse/warehouses/[id]/responsibles/[recordId]/route")
    parties = await import("@/app/api/v1/warehouse/counterparties/route")
    party = await import("@/app/api/v1/warehouse/counterparties/[id]/route")
    persons = await import("@/app/api/v1/warehouse/counterparties/[id]/contact-persons/route")
    partyFolders = await import("@/app/api/v1/warehouse/counterparties/folders/route")
    partyFolder = await import("@/app/api/v1/warehouse/counterparties/folders/[id]/route")
    incomes = await import("@/app/api/v1/warehouse/other-income-expenses/route")
    income = await import("@/app/api/v1/warehouse/other-income-expenses/[id]/route")
    costs = await import("@/app/api/v1/warehouse/cost-items/route")
    cost = await import("@/app/api/v1/warehouse/cost-items/[id]/route")
    posting = await import("@/app/api/v1/warehouse/posting-settings/route")
    load = await import("@/app/api/v1/warehouse/file-load/route")
    await rls.runWithRlsBypass(async () => {
      for (const [id, language] of [[ORG, "az"], [OTHER, "ru"]]) {
        await prisma.organization.create({ data: { id, name: id, slug: id, settings: { language, timezone: "Asia/Baku" }, modules: { crm: true, sales: true, warehouse: true } } })
        for (const role of ["admin", "manager", "viewer"]) {
          await prisma.user.create({ data: { id: `${role}-${id}`, organizationId: id, email: `${role}@${id}.example`, name: role, passwordHash: "x", role } })
        }
      }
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

  it("a company keeps no key on organizationId but its organization's, and the new tables are held per company", async () => {
    // prisma/verification/tenant-delete-cascade-artifact-state.sql stops a release for such a key on a checked table;
    // the companies are kept to the same rule.
    const keys = await rls.runWithRlsBypass(() => prisma.$queryRawUnsafe(`
      SELECT c.conname::text AS name FROM pg_constraint c JOIN pg_class r ON r.oid = c.conrelid
       WHERE r.relname = 'companies' AND c.contype = 'f'
         AND (SELECT attnum FROM pg_attribute WHERE attrelid = r.oid AND attname = 'organizationId') = ANY (c.conkey)`)) as { name: string }[]
    expect(keys.map((key) => key.name).filter((name) => name.startsWith("companies_erp"))).toEqual([])
    const forced = await rls.runWithRlsBypass(() => prisma.$queryRawUnsafe(`
      SELECT relname::text AS name, relrowsecurity AS "on", relforcerowsecurity AS forced FROM pg_class
       WHERE relname IN ('erp_warehouses', 'erp_warehouse_responsibles', 'erp_counterparty_folders', 'erp_other_income_expenses', 'erp_cost_items', 'erp_posting_settings')
       ORDER BY relname`)) as { name: string; on: boolean; forced: boolean }[]
    expect(forced).toHaveLength(6)
    for (const one of forced) expect(one, one.name).toMatchObject({ on: true, forced: true })
    // The folder of a company is still held by the database.
    await expect(rls.runWithTenant(ORG, () => prisma.company.create({ data: { organizationId: ORG, name: "Yoxdur", folderId: "no-such-folder" } }))).rejects.toThrow()
  })

  it("u2-B-208a#pre: a company that has no warehouse gets «Основной склад» in its language — without one nothing is posted", async () => {
    as("viewer")
    const first = (await list()).body.data
    expect(first.warehouses).toEqual([{ id: "warehouse-main", code: "00-000001", name: "Əsas anbar", kind: "wholesale", comment: "", responsible: null }])
    // Asked again, it is not made twice.
    expect((await list()).body.data.warehouses).toHaveLength(1)
    as("viewer", OTHER)
    expect((await list()).body.data.warehouses.map((one: { name: string }) => one.name)).toEqual(["Основной склад"])
  })

  it("u2-B-208: «Склады» is a list of the company's warehouses, each with a code given in order", async () => {
    as("admin")
    const second = await makeWarehouse({ name: "Topdan satış anbar" })
    const third = await makeWarehouse({ name: "Gəncə anbarı", comment: "filial" })
    expect([second.status, third.status]).toEqual([201, 201])
    expect([second.body.data.warehouse.code, third.body.data.warehouse.code]).toEqual(["00-000002", "00-000003"])
    expect((await list()).body.data.warehouses.map((one: { code: string; name: string }) => [one.code, one.name])).toEqual([
      ["00-000001", "Əsas anbar"], ["00-000002", "Topdan satış anbar"], ["00-000003", "Gəncə anbarı"],
    ])
    // Two warehouses made at once get two codes.
    const both = await Promise.all([makeWarehouse({ name: "Sumqayıt" }), makeWarehouse({ name: "Xırdalan" })])
    expect(new Set(both.map((one) => one.body.data.warehouse.code))).toEqual(new Set(["00-000004", "00-000005"]))
    // Another company sees none of these.
    as("admin", OTHER)
    expect((await list()).body.data.warehouses.map((one: { code: string }) => one.code)).toEqual(["00-000001"])
    expect((await openWarehouse(second.body.data.warehouse.id)).status).toBe(404)
    // Changing the list is the warehouse's write right; the manager reads.
    as("manager")
    expect((await makeWarehouse({ name: "Yeni" })).status).toBe(403)
    expect((await list()).status).toBe(200)
    // The last warehouse stays.
    as("admin", OTHER)
    expect((await call(warehouse.DELETE(req("/warehouses/warehouse-main", "DELETE"), ctx({ id: "warehouse-main" }))))).toMatchObject({ status: 409, body: { code: "LAST_WAREHOUSE" } })
  })

  it("u2-B-210: the list's columns, «Əsas olaraq istifadə et» for each person, three kinds and no address in the card", async () => {
    as("admin")
    const all = (await list()).body.data
    expect(Object.keys(all.warehouses[0]).sort()).toEqual(["code", "comment", "id", "kind", "name", "responsible"])
    expect(all.mainId).toBeNull()
    const second = all.warehouses.find((one: { code: string }) => one.code === "00-000002")
    expect((await call(main.POST(req(`/warehouses/${second.id}/main`, "POST"), ctx({ id: second.id })))).status).toBe(200)
    expect((await list()).body.data.mainId).toBe(second.id)
    // The main warehouse is the person's own: the manager has none until choosing, and may choose with a reading right.
    as("manager")
    expect((await list()).body.data.mainId).toBeNull()
    expect((await call(main.POST(req("/warehouses/warehouse-main/main", "POST"), ctx({ id: "warehouse-main" })))).status).toBe(200)
    expect((await list()).body.data.mainId).toBe("warehouse-main")
    as("admin")
    expect((await list()).body.data.mainId).toBe(second.id)
    const { WAREHOUSE_KINDS, WAREHOUSE_KINDS_NOW } = await import("@/lib/erp/warehouses")
    expect([...WAREHOUSE_KINDS]).toEqual(["wholesale", "retail", "unautomated"])
    expect([...WAREHOUSE_KINDS_NOW]).toEqual(["wholesale"])
    // The card has no address, phone or position of the person in charge; the kind is not taken from a request.
    const card = (await openWarehouse(second.id)).body.data.warehouse
    expect(Object.keys(card).sort()).toEqual(["code", "comment", "history", "id", "kind", "name", "responsible", "updatedAt"])
    expect((await makeWarehouse({ name: "Mağaza", kind: "retail" })).status).toBe(400)
    // The database takes no other kind, whoever writes.
    await expect(rls.runWithTenant(ORG, () => prisma.erpWarehouse.updateMany({ where: { organizationId: ORG, id: second.id }, data: { kind: "store" } }))).rejects.toThrow()
  })

  it("u2-B-209: the name, the wholesale kind, the person in charge with the history of changes, the comment", async () => {
    as("admin")
    const made = (await makeWarehouse({ name: "Bakı anbarı", responsible: "Əliyev Rəşad", comment: "əsas filial" })).body.data.warehouse
    expect(made).toMatchObject({ name: "Bakı anbarı", kind: "wholesale", comment: "əsas filial", responsible: "Əliyev Rəşad" })
    expect(made.history).toEqual([expect.objectContaining({ validFrom: null, fullName: "Əliyev Rəşad" })])
    // A new person in charge is written from today; the earlier one stays in the history.
    const changed = await changeWarehouse(made.id, { responsible: "Məmmədova Leyla", updatedAt: made.updatedAt })
    expect(changed.status).toBe(200)
    const now = changed.body.data.warehouse
    expect(now.responsible).toBe("Məmmədova Leyla")
    expect(now.history.map((one: { validFrom: string | null; fullName: string }) => [one.validFrom, one.fullName])).toEqual([[todayInBaku(), "Məmmədova Leyla"], [null, "Əliyev Rəşad"]])
    // The documents read who was in charge on their own day.
    const { responsibleOnDay } = await import("@/lib/erp/warehouses-store")
    expect(await rls.runWithTenant(ORG, () => responsibleOnDay(ORG, made.id, "2020-01-01"))).toBe("Əliyev Rəşad")
    expect(await rls.runWithTenant(ORG, () => responsibleOnDay(ORG, made.id, todayInBaku()))).toBe("Məmmədova Leyla")
    // A record from a day of the past; the same day twice is refused; a record goes.
    const added = await call(records.POST(req(`/warehouses/${made.id}/responsibles`, "POST", { validFrom: "2026-06-01", fullName: "Quliyev Orxan" }), ctx({ id: made.id })))
    expect(added.status).toBe(201)
    expect(await rls.runWithTenant(ORG, () => responsibleOnDay(ORG, made.id, "2026-07-01"))).toBe("Quliyev Orxan")
    expect(await call(records.POST(req(`/warehouses/${made.id}/responsibles`, "POST", { validFrom: "2026-06-01", fullName: "Başqa" }), ctx({ id: made.id })))).toMatchObject({ status: 409, body: { code: "RESPONSIBLE_DAY_TAKEN" } })
    const june = added.body.data.warehouse.history.find((one: { validFrom: string | null }) => one.validFrom === "2026-06-01")
    expect((await call(record.DELETE(req(`/warehouses/${made.id}/responsibles/${june.id}`, "DELETE"), ctx({ id: made.id, recordId: june.id })))).status).toBe(200)
    // The person in charge is not taken away by emptying the field, and a card changed meanwhile is not overwritten.
    const fresh = (await openWarehouse(made.id)).body.data.warehouse
    expect(await changeWarehouse(made.id, { responsible: "", updatedAt: fresh.updatedAt })).toMatchObject({ status: 409, body: { code: "RESPONSIBLE_BY_HISTORY" } })
    expect(await changeWarehouse(made.id, { name: "Köhnə", updatedAt: made.updatedAt })).toMatchObject({ status: 409, body: { code: "WAREHOUSE_STALE" } })
    const renamed = await changeWarehouse(made.id, { name: "Bakı mərkəzi anbar", comment: "", updatedAt: fresh.updatedAt })
    expect(renamed.body.data.warehouse).toMatchObject({ name: "Bakı mərkəzi anbar", comment: "", responsible: "Məmmədova Leyla" })
  })

  it("u1-A-25a#013: a company keeps several warehouses — the place the quantities of goods will be kept by", async () => {
    as("admin")
    const shown = (await list()).body.data.warehouses
    expect(shown.length).toBeGreaterThan(1)
    expect(new Set(shown.map((one: { id: string }) => one.id)).size).toBe(shown.length)
    // A warehouse is one for the whole company, not for one of its organizations of the books.
    const columns = await rls.runWithRlsBypass(() => prisma.$queryRawUnsafe(`SELECT column_name::text AS name FROM information_schema.columns WHERE table_name = 'erp_warehouses'`)) as { name: string }[]
    expect(columns.map((one) => one.name)).not.toContain("legalEntityId")
  })

  it("u1-A-57: «Контрагенты» are the CRM's companies, with the program's card", async () => {
    as("admin")
    // A company made in the CRM is a counterparty without anything more.
    const crm = await rls.runWithTenant(ORG, () => prisma.company.create({ data: { organizationId: ORG, name: "Xəzər Təchizat MMC", voen: "1234567891" } }))
    expect((await level()).body.data.counterparties.map((one: { name: string }) => one.name)).toContain("Xəzər Təchizat MMC")
    // A folder of the list and a counterparty made here — a company of the CRM.
    const folder = (await call(partyFolders.POST(req("/counterparties/folders", "POST", { name: "Təchizatçılar" })))).body.data.folder
    const made = await makeParty({ name: "LD Alıcı MMC", folderId: folder.id, voen: "1700000001", bankName: "Kapital Bank", bankAccount: "AZ00LDTS00000000000000000002", address: "Bakı, Nizami 10", phone: "+994 12 000 00 00", comment: "topdan" })
    expect(made.status).toBe(201)
    const card = made.body.data.counterparty
    expect(card).toMatchObject({ erpKind: "legal", name: "LD Alıcı MMC", fullName: "LD Alıcı MMC", folderId: folder.id, country: "Azərbaycan", voen: "1700000001", bankName: "Kapital Bank", contactPersonId: null, comment: "topdan" })
    const row = await rls.runWithTenant(ORG, () => prisma.company.findFirst({ where: { organizationId: ORG, id: card.id }, select: { name: true, description: true, erpKind: true, fullName: true } }))
    expect(row).toEqual({ name: "LD Alıcı MMC", description: "topdan", erpKind: "legal", fullName: "LD Alıcı MMC" })
    // KPP, OGRN and the like are not in the card.
    expect(Object.keys(card).filter((key) => /kpp|ogrn|spark|edo/i.test(key))).toEqual([])
    // The list: a folder holds its counterparties; the search finds by name or VÖEN through every folder.
    expect((await level()).body.data.counterparties.map((one: { name: string }) => one.name)).not.toContain("LD Alıcı MMC")
    expect((await level(`?folderId=${folder.id}`)).body.data.counterparties.map((one: { name: string }) => one.name)).toEqual(["LD Alıcı MMC"])
    expect((await level("?search=1700000001")).body.data.counterparties.map((one: { id: string }) => one.id)).toEqual([card.id])
    expect((await level("?search=xəzər")).body.data.counterparties.map((one: { id: string }) => one.id)).toEqual([crm.id])
    // A VÖEN that is not ten digits is refused.
    expect(await changeParty(card.id, { voen: "12", updatedAt: card.updatedAt })).toMatchObject({ status: 400, body: { code: "INVALID_VOEN" } })
    // The contact person is one of the company's own contacts; a new one is a new contact of the CRM.
    const person = await call(persons.POST(req(`/counterparties/${card.id}/contact-persons`, "POST", { fullName: "Həsənova Nərmin", phone: "+994501112233" }), ctx({ id: card.id })))
    expect(person.status).toBe(201)
    const contact = await rls.runWithTenant(ORG, () => prisma.contact.findFirst({ where: { organizationId: ORG, id: person.body.data.contact.id }, select: { companyId: true, fullName: true } }))
    expect(contact).toEqual({ companyId: card.id, fullName: "Həsənova Nərmin" })
    const stranger = await rls.runWithTenant(ORG, () => prisma.contact.create({ data: { organizationId: ORG, fullName: "Kənar", companyId: crm.id } }))
    expect(await changeParty(card.id, { contactPersonId: stranger.id, updatedAt: card.updatedAt })).toMatchObject({ status: 409, body: { code: "CONTACT_NOT_OF_COMPANY" } })
    const chosen = await changeParty(card.id, { contactPersonId: person.body.data.contact.id, erpKind: "individual", fullName: "«LD Alıcı» MMC", updatedAt: card.updatedAt })
    expect(chosen.status).toBe(200)
    expect(chosen.body.data.counterparty).toMatchObject({ contactPersonId: person.body.data.contact.id, erpKind: "individual", fullName: "«LD Alıcı» MMC" })
    expect(chosen.body.data.counterparty.contacts.map((one: { fullName: string }) => one.fullName)).toEqual(["Həsənova Nərmin"])
    // A change made meanwhile in the CRM is not overwritten.
    expect(await changeParty(card.id, { comment: "köhnə", updatedAt: card.updatedAt })).toMatchObject({ status: 409, body: { code: "COUNTERPARTY_STALE" } })
    // A company from 1C keeps its name and address; the rest is the books'.
    const pharmacy = await rls.runWithTenant(ORG, () => prisma.company.create({ data: { organizationId: ORG, name: "443 Aptek", externalSource: "zeytun_1c", externalId: "guid-1" } }))
    const fromRegister = (await openParty(pharmacy.id)).body.data.counterparty
    expect(fromRegister.locked).toEqual(expect.arrayContaining(["name", "address", "phone"]))
    expect(await changeParty(pharmacy.id, { name: "Başqa ad", updatedAt: fromRegister.updatedAt })).toMatchObject({ status: 409, body: { code: "SOURCE_MANAGED", fields: ["name"] } })
    expect((await changeParty(pharmacy.id, { voen: "1500000001", updatedAt: fromRegister.updatedAt })).status).toBe(200)
    // Another company sees none of these; the manager reads and does not change.
    as("admin", OTHER)
    expect((await openParty(card.id)).status).toBe(404)
    expect((await level("?search=LD")).body.data.counterparties).toEqual([])
    as("manager")
    expect((await openParty(card.id)).body.data.mayWrite).toBe(false)
    expect((await makeParty({ name: "Yeni" })).status).toBe(403)
    // A folder with a company in it is not deleted.
    as("admin")
    expect(await call(partyFolder.DELETE(req(`/counterparties/folders/${folder.id}`, "DELETE"), ctx({ id: folder.id })))).toMatchObject({ status: 409, body: { code: "FOLDER_NOT_EMPTY" } })
  })

  it("u2-B-212: «Прочие доходы и расходы» and «Статьи затрат» — two lists of the company", async () => {
    as("admin")
    for (const [many, one, path] of [[incomes, income, "/other-income-expenses"], [costs, cost, "/cost-items"]] as const) {
      const made = await call(many.POST(req(path, "POST", { name: "Mədaxil artıqlığı" })))
      expect(made.status).toBe(201)
      expect(await call(many.POST(req(path, "POST", { name: "mədaxil ARTIQLIĞI" })))).toMatchObject({ status: 409, body: { code: "NAME_TAKEN" } })
      const id = made.body.data.item.id as string
      expect((await call(one.PATCH(req(`${path}/${id}`, "PATCH", { name: "İnventar artıqlığı" }), ctx({ id })))).status).toBe(200)
      expect((await call(many.GET(req(path)))).body.data.items.map((row: { name: string }) => row.name)).toEqual(["İnventar artıqlığı"])
      as("admin", OTHER)
      expect((await call(many.GET(req(path)))).body.data.items).toEqual([])
      expect((await call(one.DELETE(req(`${path}/${id}`, "DELETE"), ctx({ id })))).status).toBe(404)
      as("admin")
      expect((await call(one.DELETE(req(`${path}/${id}`, "DELETE"), ctx({ id })))).status).toBe(200)
    }
  })

  it("u1-A-29: stock is not written off below what is there, and nothing switches that on yet", async () => {
    as("admin")
    expect((await call(posting.GET(req("/posting-settings")))).body.data).toEqual({ settings: { allowNegativeStock: false, allowNegativeStockOpen: false }, costFrom: null })
    // There is no way to write it before rule B-314 is seen.
    expect(Object.keys(posting).filter((name) => ["POST", "PUT", "PATCH", "DELETE"].includes(name))).toEqual([])
    const columns = await rls.runWithRlsBypass(() => prisma.$queryRawUnsafe(`SELECT column_default::text AS value FROM information_schema.columns WHERE table_name = 'erp_posting_settings' AND column_name = 'allowNegativeStock'`)) as { value: string }[]
    expect(columns).toEqual([{ value: "false" }])
  })

  it("u1-A-64#013: «Склады» are loaded from a file — every good row a new warehouse with the next code", async () => {
    as("admin")
    const blank = await load.GET(new NextRequest(`${API}/file-load?catalog=warehouses`))
    expect(blank.status).toBe(200)
    const workbook = new ExcelJS.Workbook()
    await workbook.xlsx.load(Buffer.from(await blank.arrayBuffer()) as never)
    expect((workbook.worksheets[0].getRow(1).values as unknown[]).filter(Boolean)).toEqual(["Adı", "Anbarın növü", "Şərh"])
    const before = (await list()).body.data.warehouses.length
    const file = await table([
      ["Adı", "Anbarın növü", "Şərh"],
      ["Lənkəran anbarı", "Topdan anbar", "cənub"],
      ["Şəki anbarı", "", ""],
      ["Mağaza 1", "Pərakəndə mağaza", ""],
      ["Əsas anbar", "", ""],
      ["", "Topdan anbar", "adsız"],
    ])
    const plan = (await send("anbarlar.xlsx", file)).body.data
    expect(plan.rows.map((row: { row: number; problems: { problem: string }[] }) => [row.row, row.problems.map((one) => one.problem)])).toEqual([
      [2, []], [3, []], [4, ["kindNotUsed"]], [5, ["exists"]], [6, ["required"]],
    ])
    expect((await list()).body.data.warehouses).toHaveLength(before)
    const done = (await send("anbarlar.xlsx", file, true)).body.data
    expect(done.created).toBe(2)
    const after = (await list()).body.data.warehouses
    expect(after.slice(-2).map((one: { name: string; comment: string; kind: string }) => [one.name, one.comment, one.kind])).toEqual([["Lənkəran anbarı", "cənub", "wholesale"], ["Şəki anbarı", "", "wholesale"]])
    expect(after.slice(-2).map((one: { code: string }) => one.code)).toEqual([`00-${String(before + 1).padStart(6, "0")}`, `00-${String(before + 2).padStart(6, "0")}`])
    // Counterparties are not in the wizard's list.
    const { LOADABLE } = await import("@/lib/erp/nomenclature")
    expect(LOADABLE).not.toContain("counterparties" as never)
    // The loading is the settings' right.
    as("manager")
    expect((await send("anbarlar.xlsx", file)).status).toBe(403)
  })
})
