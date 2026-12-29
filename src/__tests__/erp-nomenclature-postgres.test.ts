/**
 * «Номенклатура» of «Склад» on a real Postgres (ERP card 012): the CRM product with the book's fields, its directories
 * and the loading from a file. The application connects as a role without SUPERUSER and BYPASSRLS, the tables of the
 * books and the policies of the products are made as production makes them, the real routes run under the real
 * requireAuth; only the browser session is stood in.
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
  const name = `erp_items_${process.pid}_${Date.now()}`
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
const ORG = "erp-items-tenant"
const OTHER = "erp-items-other"

function cli(args: string[], env: NodeJS.ProcessEnv, input?: string) {
  const result = spawnSync(process.execPath, [PRISMA_CLI, ...args], { input, encoding: "utf8", env, timeout: 240_000, maxBuffer: 16 * 1024 * 1024 })
  if (result.status !== 0) {
    throw new Error(`prisma ${args[0]} failed: ${String(result.stderr || result.stdout || result.error).replace(/postgres(?:ql)?:\/\/[^\s]+/g, "[test database]")}`)
  }
}
const sql = (url: string, statement: string) => cli(["db", "execute", "--url", url, "--stdin"], process.env, statement)
/** The products and their purchase prices under the policy production gives them (scripts/rls/enable-batch-4.sql). */
const policy = (table: string) => `ALTER TABLE "${table}" ENABLE ROW LEVEL SECURITY; ALTER TABLE "${table}" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "${table}"
  USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');`

const ITEM = { erpKind: "goods", name: "LD Mal", fullName: "", sku: "", folderId: "", unit: "ədəd", vatCode: "", nomenclatureGroupId: "", comment: "", vatRate: "18", price: 0, purchasePrice: null as number | null }

async function table(rows: (string | number)[][]): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook()
  const sheet = workbook.addWorksheet("nomenclature")
  for (const row of rows) sheet.addRow(row)
  return Buffer.from(await workbook.xlsx.writeBuffer())
}

describe.skipIf(!databaseUrl)("«Номенклатура» on a real Postgres", () => {
  type Prisma = typeof import("@/lib/prisma").prisma
  let prisma!: Prisma
  let rls!: typeof import("@/lib/rls-context")
  let items!: typeof import("@/app/api/v1/warehouse/nomenclature/route")
  let item!: typeof import("@/app/api/v1/warehouse/nomenclature/[id]/route")
  let vat!: typeof import("@/app/api/v1/warehouse/nomenclature/[id]/vat/route")
  let folders!: typeof import("@/app/api/v1/warehouse/nomenclature/folders/route")
  let folder!: typeof import("@/app/api/v1/warehouse/nomenclature/folders/[id]/route")
  let groups!: typeof import("@/app/api/v1/warehouse/nomenclature-groups/route")
  let group!: typeof import("@/app/api/v1/warehouse/nomenclature-groups/[id]/route")
  let units!: typeof import("@/app/api/v1/warehouse/units/route")
  let unit!: typeof import("@/app/api/v1/warehouse/units/[id]/route")
  let load!: typeof import("@/app/api/v1/warehouse/file-load/route")
  let products!: typeof import("@/app/api/v1/products/route")
  let product!: typeof import("@/app/api/v1/products/[id]/route")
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
  const create = (body: object) => call(items.POST(req("/nomenclature", "POST", { ...ITEM, ...body })))
  const open = (id: string) => call(item.GET(req(`/nomenclature/${id}`), ctx({ id })))
  const level = (query = "") => call(items.GET(req(`/nomenclature${query}`)))
  const change = (id: string, body: object) => call(item.PATCH(req(`/nomenclature/${id}`, "PATCH", body), ctx({ id })))
  const send = (catalog: string, name: string, bytes: Buffer, apply = false) => {
    const form = new FormData()
    form.set("catalog", catalog)
    form.set("file", new File([new Uint8Array(bytes)], name))
    if (apply) form.set("apply", "1")
    return call(load.POST(new NextRequest(`${API}/file-load`, { method: "POST", body: form })))
  }
  const fieldsOf = (card: Record<string, unknown>) => ({
    erpKind: card.erpKind, name: card.name, fullName: card.fullName, sku: card.sku, folderId: card.folderId, unit: card.unit,
    vatCode: card.vatCode, nomenclatureGroupId: card.nomenclatureGroupId, comment: card.comment,
  })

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
    // The tables of the books and the product's new columns as the migrations make them.
    sql(scratch!.adminDb, `DROP TABLE "erp_item_vat_rates", "erp_units", "erp_nomenclature_groups", "erp_item_folders", "erp_tax_settings", "erp_accounting_policies", "erp_legal_entity_signers", "erp_legal_entities", "erp_accounts";
DROP INDEX "products_organizationId_id_key";
ALTER TABLE "products" DROP COLUMN "erpKind", DROP COLUMN "fullName", DROP COLUMN "folderId", DROP COLUMN "vatCode", DROP COLUMN "nomenclatureGroupId", DROP COLUMN "comment";
${readFileSync("prisma/migrations/20270302090000_erp_legal_entities/migration.sql", "utf8")}
${readFileSync("prisma/migrations/20270303090000_erp_accounts/migration.sql", "utf8")}
${readFileSync("prisma/migrations/20270304090000_erp_accounting_settings/migration.sql", "utf8")}
-- The flag of card 031 (rule N-10), as its migration adds it.
ALTER TABLE "erp_accounting_policies" ADD COLUMN "moneyInTransit" BOOLEAN NOT NULL DEFAULT false;
${readFileSync("prisma/migrations/20270305090000_erp_nomenclature/migration.sql", "utf8")}
${readFileSync("prisma/migrations/20270306090000_erp_nomenclature_item_links/migration.sql", "utf8")}
${policy("products")}
${policy("product_costs")}
GRANT USAGE ON SCHEMA public TO "${scratch!.role}"; GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO "${scratch!.role}"`)

    prisma = (await import("@/lib/prisma")).prisma
    rls = await import("@/lib/rls-context")
    items = await import("@/app/api/v1/warehouse/nomenclature/route")
    item = await import("@/app/api/v1/warehouse/nomenclature/[id]/route")
    vat = await import("@/app/api/v1/warehouse/nomenclature/[id]/vat/route")
    folders = await import("@/app/api/v1/warehouse/nomenclature/folders/route")
    folder = await import("@/app/api/v1/warehouse/nomenclature/folders/[id]/route")
    groups = await import("@/app/api/v1/warehouse/nomenclature-groups/route")
    group = await import("@/app/api/v1/warehouse/nomenclature-groups/[id]/route")
    units = await import("@/app/api/v1/warehouse/units/route")
    unit = await import("@/app/api/v1/warehouse/units/[id]/route")
    load = await import("@/app/api/v1/warehouse/file-load/route")
    products = await import("@/app/api/v1/products/route")
    product = await import("@/app/api/v1/products/[id]/route")
    await rls.runWithRlsBypass(async () => {
      for (const id of [ORG, OTHER]) {
        await prisma.organization.create({ data: { id, name: id, slug: id, settings: { invoice: { defaultCurrency: "AZN" } }, modules: { crm: true, sales: true, warehouse: true } } })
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

  it("a product keeps the one key on organizationId the deploy's tenant cascade check allows", async () => {
    // prisma/verification/tenant-delete-cascade-artifact-state.sql: any other foreign key of a checked table that
    // names "organizationId" stops the release.
    const keys = await rls.runWithRlsBypass(() => prisma.$queryRawUnsafe(`
      SELECT c.conname::text AS name FROM pg_constraint c JOIN pg_class r ON r.oid = c.conrelid
       WHERE r.relname = 'products' AND c.contype = 'f'
         AND (SELECT attnum FROM pg_attribute WHERE attrelid = r.oid AND attname = 'organizationId') = ANY (c.conkey)`)) as { name: string }[]
    expect(keys.map((key) => key.name).filter((name) => name.startsWith("products_erp"))).toEqual([])
    // The product's folder and group are still held by the database.
    as("admin")
    await expect(rls.runWithTenant(ORG, () => prisma.product.create({ data: { organizationId: ORG, name: "Yoxdur", folderId: "no-such-folder" } }))).rejects.toThrow()
  })

  it("u1-A-45#012: an item names its kind — goods or services; materials are shown and not taken", async () => {
    as("admin")
    const goods = await create({ name: "Kərpic", erpKind: "goods" })
    const service = await create({ name: "Çatdırılma", erpKind: "services", unit: "saat" })
    expect([goods.status, service.status]).toEqual([201, 201])
    expect((await open(goods.body.data.id)).body.data.item.erpKind).toBe("goods")
    expect((await open(service.body.data.id)).body.data.item.erpKind).toBe("services")
    expect(await create({ name: "Sement", erpKind: "materials" })).toMatchObject({ status: 400, body: { code: "ITEM_INVALID", problems: { erpKind: "kindNotUsed" } } })
    expect((await create({ name: "Sement", erpKind: "parts" })).status).toBe(400)
    const { ITEM_KINDS, USED_KINDS } = await import("@/lib/erp/nomenclature")
    // «Məhsul», what the workshop makes, came with the production report (card 047a, rule B-492).
    expect([...ITEM_KINDS]).toEqual(["goods", "materials", "services", "product", "equipment"])
    expect([...USED_KINDS]).toEqual(["goods", "services", "product", "equipment"])
    // The database takes no other kind, whoever writes.
    await expect(rls.runWithTenant(ORG, () => prisma.product.updateMany({ where: { organizationId: ORG, id: goods.body.data.id }, data: { erpKind: "parts" } }))).rejects.toThrow()
  })

  it("u1-A-51: the list has its groups and the four columns; the card has the program's fields and no accounts", async () => {
    as("admin")
    const made = await call(folders.POST(req("/nomenclature/folders", "POST", { name: "Tikinti" })))
    expect(made.status).toBe(201)
    const folderId = made.body.data.folder.id as string
    const inner = await call(folders.POST(req("/nomenclature/folders", "POST", { name: "Bloklar", parentId: folderId })))
    const { id } = (await create({ name: "Beton blok", fullName: "Beton blok 390x190x190", sku: "BB-390", folderId, comment: "anbarda", vatRate: "0" })).body.data
    const root = (await level()).body.data
    expect(root.folders.map((one: { name: string }) => one.name)).toContain("Tikinti")
    expect(root.items.map((one: { name: string }) => one.name)).not.toContain("Beton blok")
    const inside = (await level(`?folder=${folderId}`)).body.data
    expect(inside.folders.map((one: { name: string }) => one.name)).toEqual(["Bloklar"])
    expect(inside.items).toEqual([{ id, name: "Beton blok", sku: "BB-390", unit: "ədəd", vatRate: "0", erpKind: "goods", folderId, active: true }])
    // A search looks through every folder.
    expect((await level("?search=bb-39")).body.data.items.map((one: { id: string }) => one.id)).toEqual([id])

    const card = (await open(id)).body.data.item
    expect(fieldsOf(card)).toEqual({ erpKind: "goods", name: "Beton blok", fullName: "Beton blok 390x190x190", sku: "BB-390", folderId, unit: "ədəd", vatCode: "", nomenclatureGroupId: "", comment: "anbarda" })
    expect(card.vatRate).toBe("0")
    expect(card.vatHistory.map(({ validFrom, rate }: { validFrom: string | null; rate: string }) => ({ validFrom, rate }))).toEqual([{ validFrom: null, rate: "0" }])
    expect(Object.keys(card).filter((key) => /account/i.test(key))).toEqual([])

    // A folder with something inside stays; it is not put inside its own folder.
    expect(await call(folder.DELETE(req(""), ctx({ id: folderId })))).toMatchObject({ status: 409, body: { code: "FOLDER_NOT_EMPTY" } })
    expect(await call(folder.PATCH(req("", "PATCH", { name: "Tikinti", parentId: inner.body.data.folder.id }), ctx({ id: folderId })))).toMatchObject({ status: 409, body: { code: "FOLDER_INSIDE_ITSELF" } })
    expect((await call(folder.DELETE(req(""), ctx({ id: inner.body.data.folder.id })))).status).toBe(200)

    // One person changes a card at a time.
    const both = await Promise.all([change(id, { ...fieldsOf(card), comment: "bir", updatedAt: card.updatedAt }), change(id, { ...fieldsOf(card), comment: "iki", updatedAt: card.updatedAt })])
    expect(both.map((answer) => answer.status).sort()).toEqual([200, 409])
    expect(both.find((answer) => answer.status === 409)!.body.code).toBe("ITEM_STALE")
  })

  it("u1-A-52: the card keeps the item's VAT code", async () => {
    as("admin")
    const { id } = (await create({ name: "Laminat", vatCode: "4411.14.00.00" })).body.data
    expect((await open(id)).body.data.item.vatCode).toBe("4411.14.00.00")
  })

  it("u1-A-53: an item with an empty VAT code and no item group is written, and nothing is put in their place", async () => {
    as("admin")
    const answer = await create({ name: "LD Mal boş kod", vatCode: "", nomenclatureGroupId: "" })
    expect(answer.status).toBe(201)
    const stored = await rls.runWithTenant(ORG, () => prisma.product.findFirst({ where: { organizationId: ORG, id: answer.body.data.id }, select: { vatCode: true, nomenclatureGroupId: true } }))
    expect(stored).toEqual({ vatCode: null, nomenclatureGroupId: null })
    const card = (await open(answer.body.data.id)).body.data.item
    // Changed and written again, still without them.
    expect((await change(card.id, { ...fieldsOf(card), comment: "yenə", updatedAt: card.updatedAt })).status).toBe(200)
  })

  it("u1-A-54: «Номенклатурные группы» are added, renamed, named by an item and kept while it names them", async () => {
    as("admin")
    const made = await call(groups.POST(req("/nomenclature-groups", "POST", { name: "Tikinti materialları" })))
    expect(made.status).toBe(201)
    const groupId = made.body.data.group.id as string
    expect(await call(groups.POST(req("/nomenclature-groups", "POST", { name: "tikinti materialları" })))).toMatchObject({ status: 409, body: { code: "NAME_TAKEN" } })
    expect((await call(group.PATCH(req("", "PATCH", { name: "Tikinti" }), ctx({ id: groupId })))).status).toBe(200)
    const { id } = (await create({ name: "Kafel", nomenclatureGroupId: groupId })).body.data
    expect((await open(id)).body.data.item.nomenclatureGroupId).toBe(groupId)
    expect(await call(group.DELETE(req(""), ctx({ id: groupId })))).toMatchObject({ status: 409, body: { code: "GROUP_IN_USE" } })
    const card = (await open(id)).body.data.item
    expect((await change(id, { ...fieldsOf(card), nomenclatureGroupId: "", updatedAt: card.updatedAt })).status).toBe(200)
    expect((await call(group.DELETE(req(""), ctx({ id: groupId })))).status).toBe(200)
    expect((await call(groups.GET(req("/nomenclature-groups")))).body.data.groups.map((one: { id: string }) => one.id)).not.toContain(groupId)
    // Another company neither sees the group of this one nor names it.
    const mine = (await call(groups.POST(req("/nomenclature-groups", "POST", { name: "Yalnız bizim" })))).body.data.group.id
    as("admin", OTHER)
    expect((await call(groups.GET(req("/nomenclature-groups")))).body.data.groups).toEqual([])
    expect(await call(items.POST(req("/nomenclature", "POST", { ...ITEM, name: "Özgə", nomenclatureGroupId: mine })))).toMatchObject({ status: 404, body: { code: "GROUP_NOT_FOUND" } })
  })

  it("u1-A-55: the unit comes from the classifier, the rates are 18%, 0% and without VAT", async () => {
    as("admin")
    const list = (await call(units.GET(req("/units")))).body.data.units as { id: string; code: string; name: string; supplied: boolean }[]
    expect(list.find((one) => one.code === "796")).toMatchObject({ name: "ədəd", supplied: true })
    expect(await create({ name: "Boru", unit: "parça" })).toMatchObject({ status: 400, body: { problems: { unit: "unknownUnit" } } })
    const own = await call(units.POST(req("/units", "POST", { code: "", name: "parça", fullName: "Parça" })))
    expect(own.status).toBe(201)
    const pipe = await create({ name: "Boru", unit: "PARÇA" })
    expect(pipe.status).toBe(201)
    expect((await open(pipe.body.data.id)).body.data.item.unit).toBe("parça")
    expect(await call(unit.DELETE(req(""), ctx({ id: own.body.data.unit.id })))).toMatchObject({ status: 409, body: { code: "UNIT_IN_USE" } })
    const piece = list.find((one) => one.code === "796")!
    expect(await call(unit.DELETE(req(""), ctx({ id: piece.id })))).toMatchObject({ status: 409, body: { code: "SUPPLIED_UNIT" } })
    await expect(rls.runWithTenant(ORG, () => prisma.erpUnit.deleteMany({ where: { organizationId: ORG, id: piece.id } }))).rejects.toThrow()

    expect((await create({ name: "Rus ƏDV", vatRate: "20" })).status).toBe(400)
    for (const rate of ["18", "0", "none"]) expect((await create({ name: `Dərəcə ${rate}`, vatRate: rate })).status).toBe(201)
    await expect(rls.runWithTenant(ORG, () => prisma.erpItemVatRate.create({ data: { organizationId: ORG, productId: pipe.body.data.id, validFrom: new Date("2027-01-01T00:00:00Z"), rate: "20" } }))).rejects.toThrow()
    // The rate keeps a history: from a day, the one before stays.
    const added = await call(vat.POST(req(`/nomenclature/${pipe.body.data.id}/vat`, "POST", { rate: "none", validFrom: "2026-01-01" }), ctx({ id: pipe.body.data.id })))
    expect(added.status).toBe(201)
    expect(added.body.data.vatHistory.map(({ validFrom, rate }: { validFrom: string | null; rate: string }) => [validFrom, rate])).toEqual([["2026-01-01", "none"], [null, "18"]])
    expect((await open(pipe.body.data.id)).body.data.item.vatRate).toBe("none")
    expect(await call(vat.POST(req("", "POST", { rate: "0", validFrom: "2026-01-01" }), ctx({ id: pipe.body.data.id })))).toMatchObject({ status: 409, body: { code: "RATE_DAY_TAKEN" } })
    const { rateOn } = await import("@/lib/erp/nomenclature")
    expect(rateOn(added.body.data.vatHistory, "2025-12-31")).toBe("18")
  })

  it("u2-B-205: «Цены по умолчанию» are the purchase and the sale price, and a new document line takes them", async () => {
    as("admin")
    const { id } = (await create({ name: "Sement M400", price: 12.5, purchasePrice: 8.25 })).body.data
    const card = (await open(id)).body.data
    expect(card.item).toMatchObject({ price: 12.5, purchasePrice: 8.25, currency: "AZN" })
    as("manager")
    expect((await open(id)).body.data).toMatchObject({ mayWrite: false, seesCost: true, item: { purchasePrice: 8.25 } })
    // The viewer's wildcard does not open the purchase price.
    as("viewer")
    const seen = (await open(id)).body.data
    expect(seen.seesCost).toBe(false)
    expect(seen.item).not.toHaveProperty("purchasePrice")
    as("admin")
    const { defaultPrices } = await import("@/lib/erp/nomenclature-store")
    const prices = await rls.runWithTenant(ORG, () => defaultPrices(ORG, [id]))
    expect(prices.get(id)).toEqual({ purchase: 8.25, sale: 12.5, currency: "AZN" })
    expect((await change(id, { ...fieldsOf(card.item), price: 13, purchasePrice: 9, updatedAt: card.item.updatedAt })).status).toBe(200)
    expect((await rls.runWithTenant(ORG, () => defaultPrices(ORG, [id]))).get(id)).toEqual({ purchase: 9, sale: 13, currency: "AZN" })

    // What the document asks for a line: «Поступление» — the purchase price, «Реализация» — the sale, the rest — none.
    const asked = async (kind: string, name = "Sement M400") => (await level(`?search=${encodeURIComponent(name)}&document=${kind}`)).body.data.items.map((one: { price?: string }) => one.price)
    expect([await asked("receipt"), await asked("sale"), await asked("writeoff"), await asked("")]).toEqual([["9.00"], ["13.00"], [""], [undefined]])
    as("viewer")
    expect([await asked("receipt"), await asked("sale")]).toEqual([[""], ["13.00"]])
    as("admin")
    // No price, a price in another money and one worked out by quantity are left to the person.
    const bare = (await create({ name: "Qiymətsiz mal", price: 0, purchasePrice: null })).body.data.id as string
    const dollars = (await create({ name: "Dollarla mal", price: 20, purchasePrice: 15 })).body.data.id as string
    const tiered = (await create({ name: "Pilləli mal", price: 30, purchasePrice: 25 })).body.data.id as string
    await rls.runWithRlsBypass(async () => {
      await prisma.product.update({ where: { id: dollars }, data: { currency: "USD" } })
      await prisma.productCost.update({ where: { productId: dollars }, data: { currency: "USD" } })
      await prisma.product.update({ where: { id: tiered }, data: { priceMode: "tiered" } })
    })
    expect(bare).toBeTruthy()
    for (const name of ["Qiymətsiz mal", "Dollarla mal"]) expect([await asked("receipt", name), await asked("sale", name)]).toEqual([[""], [""]])
    expect([await asked("receipt", "Pilləli mal"), await asked("sale", "Pilləli mal")]).toEqual([["25.00"], [""]])
  })

  it("u2-B-206: «Номенклатура» and the CRM catalog are one list, and «Продажа» is the CRM product's price", async () => {
    as("admin")
    const crm = await call(products.POST(new NextRequest("http://localhost:3000/api/v1/products", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: "CRM məhsulu", price: 40, currency: "AZN", unit: "ədəd" }) })))
    expect(crm.status, JSON.stringify(crm.body)).toBe(201)
    const id = crm.body.data.id as string
    // The product made in the CRM stands in the list, and its sale price is the catalog's.
    expect((await level()).body.data.items.map((one: { id: string }) => one.id)).toContain(id)
    const card = (await open(id)).body.data.item
    expect(card).toMatchObject({ price: 40, kindSaid: false, vatRate: null })
    // A price changed in the CRM is the price here …
    const crmPut = (body: object) => call(product.PUT(new NextRequest(`http://localhost:3000/api/v1/products/${id}`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }), ctx({ id })))
    expect((await crmPut({ price: 45 })).status).toBe(200)
    const again = (await open(id)).body.data.item
    expect(again.price).toBe(45)
    // … and the other way round.
    expect((await change(id, { ...fieldsOf(again), price: 47.5, updatedAt: again.updatedAt })).status).toBe(200)
    const crmRead = await call(product.GET(new NextRequest(`http://localhost:3000/api/v1/products/${id}`), ctx({ id })))
    expect(crmRead.body.data.price).toBe(47.5)
    // The first save in the books gives the CRM product the program's rate.
    expect((await open(id)).body.data.item).toMatchObject({ vatRate: "18", kindSaid: true, erpKind: "goods" })
    // An item made in the books is in the CRM catalog.
    const made = (await create({ name: "Anbardan məhsul", price: 3 })).body.data.id
    const catalog = await call(products.GET(new NextRequest("http://localhost:3000/api/v1/products")))
    expect(JSON.stringify(catalog.body)).toContain(made)
    // Another company sees neither.
    as("admin", OTHER)
    expect((await open(id)).status).toBe(404)
    expect((await level()).body.data.items).toEqual([])
  })

  it("u1-A-64#012: the file loads directories only — items, item groups, units — and only for who changes the settings", async () => {
    const { LOADABLE, LOADABLE_NOW } = await import("@/lib/erp/nomenclature")
    expect([...LOADABLE]).toEqual(["nomenclature", "nomenclatureGroups", "units", "warehouses", "bankAccounts"])
    // Warehouses came with card 013, bank accounts with card 031.
    expect([...LOADABLE_NOW]).toEqual([...LOADABLE])
    expect(LOADABLE as readonly string[]).not.toContain("counterparties")
    as("admin")
    const groupsFile = Buffer.from("Adı\nPlitələr\nBoyalar\nPlitələr\n", "utf8")
    expect((await send("counterparties", "k.csv", groupsFile)).status).toBe(400)
    expect((await send("bankAccounts", "k.csv", groupsFile)).status).toBe(400)
    const done = await send("nomenclatureGroups", "qruplar.csv", groupsFile, true)
    expect(done.status).toBe(200)
    expect(done.body.data.created).toBe(2)
    expect(done.body.data.rows.filter((row: { problems: unknown[] }) => row.problems.length > 0).map((row: { row: number; problems: { problem: string }[] }) => [row.row, row.problems[0].problem])).toEqual([[4, "duplicate"]])
    const unitsDone = await send("units", "vahidlər.csv", Buffer.from("Kod;Adı;Tam ad\n715;cüt;Cüt\n7x;rulon;Rulon\n", "utf8"), true)
    expect(unitsDone.body.data.created).toBe(1)
    expect((await call(units.GET(req("/units")))).body.data.units.map((one: { name: string }) => one.name)).toContain("cüt")
    as("manager")
    expect((await send("nomenclatureGroups", "qruplar.csv", groupsFile)).status).toBe(403)
  })

  it("u1-A-65: the blank, the table read row by row, and only the good rows loaded with the bad ones named", async () => {
    as("admin")
    const blank = await load.GET(new NextRequest(`${API}/file-load?catalog=nomenclature`))
    expect(blank.status).toBe(200)
    const workbook = new ExcelJS.Workbook()
    await workbook.xlsx.load(new Uint8Array(await blank.arrayBuffer()) as unknown as ExcelJS.Buffer)
    const headers = (workbook.worksheets[0].getRow(1).values as unknown[]).slice(1)
    expect(headers.slice(0, 5)).toEqual(["Adı", "Qrupa daxildir", "Artikul", "Nomenklaturanın növü", "Vahid"])
    const { BLANKS } = await import("@/lib/erp/nomenclature")
    expect(BLANKS.nomenclature).toHaveLength(20)
    expect(BLANKS.nomenclature.filter((column) => column.required).map((column) => column.key)).toEqual(["Adı", "Nomenklaturanın növü", "Vahid"])
    expect(BLANKS.nomenclature.find((column) => column.key === "Adı")?.max).toBe(150)

    expect(await send("nomenclature", "mallar.xlsx", await table([["Adı", "Vahid"], ["Mismar", "kq"]]))).toMatchObject({ status: 400, body: { code: "FILE_NO_COLUMNS", columns: ["Nomenklaturanın növü"] } })

    const file = await table([
      ["Adı", "Nomenklaturanın növü", "Vahid", "Qrupa daxildir", "Nomenklatura qrupu", "ƏDV-nin %", "ƏDV kodu", "Artikul", "İstehsalçı"],
      ["Mismar 5 sm", "Mallar", "kq", "Metal", "Tikinti", "18%", "7317.00", "M-5", "Zavod"],
      ["Montaj", "Xidmətlər", "saat", "", "", "ƏDV-siz", "", "", ""],
      ["Vint", "Mallar", "", "Metal", "", "", "", "", ""],
      ["Taxta", "Materiallar", "kq", "", "", "", "", "", ""],
      ["Şüşə", "Mallar", "kv.m", "", "", "", "", "", ""],
    ])
    const plan = await send("nomenclature", "mallar.xlsx", file)
    expect(plan.status).toBe(200)
    expect(plan.body.data.created).toBeNull()
    expect(plan.body.data.good).toBe(2)
    expect(plan.body.data.newFolders).toEqual(["Metal"])
    expect(plan.body.data.newGroups).toEqual(["Tikinti"])
    expect(plan.body.data.ignored).toEqual(["İstehsalçı"])
    const named = (rows: { row: number; problems: { column: string; problem: string }[] }[]) =>
      rows.filter((row) => row.problems.length > 0).map((row) => [row.row, row.problems.map((one) => `${one.column}:${one.problem}`).join(",")])
    expect(named(plan.body.data.rows)).toEqual([[4, "Vahid:required"], [5, "Nomenklaturanın növü:kindNotUsed"], [6, "Vahid:unknownUnit"]])
    // Nothing was written by reading.
    expect((await level("?search=Mismar")).body.data.items).toEqual([])

    const done = await send("nomenclature", "mallar.xlsx", file, true)
    expect(done.body.data.created).toBe(2)
    expect(named(done.body.data.rows)).toEqual([[4, "Vahid:required"], [5, "Nomenklaturanın növü:kindNotUsed"], [6, "Vahid:unknownUnit"]])
    const nail = (await level("?search=Mismar")).body.data.items[0]
    const card = (await open(nail.id)).body.data.item
    expect(fieldsOf(card)).toMatchObject({ erpKind: "goods", name: "Mismar 5 sm", sku: "M-5", unit: "kq", vatCode: "7317.00" })
    expect(card.vatRate).toBe("18")
    expect((await open((await level("?search=Montaj")).body.data.items[0].id)).body.data.item).toMatchObject({ erpKind: "services", vatRate: "none" })
    expect((await level("?search=Vint")).body.data.items).toEqual([])
  })

  it("u1-A-65a#pre: until it is seen how the program finds an element, a row with a name already there makes a new one", async () => {
    as("admin")
    const file = await table([["Adı", "Nomenklaturanın növü", "Vahid"], ["Təkrar mal", "Mallar", "ədəd"]])
    await send("nomenclature", "a.xlsx", file, true)
    await send("nomenclature", "b.xlsx", file, true)
    expect((await level("?search=Təkrar mal")).body.data.items).toHaveLength(2)
  })
})
