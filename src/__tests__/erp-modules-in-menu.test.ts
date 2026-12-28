import { readFileSync } from "node:fs"
import { Prisma, PrismaClient } from "@prisma/client"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { accessibleNavItems, isNavPathRoleBlocked, navItems } from "@/lib/nav-items"
import { GROUP_MODULE_IDS, hasModule, moduleRecordFromOrgFields } from "@/lib/modules"
import { checkPermission, MODULES, PERMISSION_MODULE_TO_MODULE_ID, resolveModuleFromPath } from "@/lib/permissions"
import { resolveCapabilitiesOverview } from "@/lib/capabilities-overview"
import { changeTenantModules, readTenantModules, type TenantModuleFields } from "@/lib/tenant-module-access"
import { TENANT_PLANS } from "@/lib/tenant-plans"
import { applyUserModuleMask, NEW_USER_HIDDEN_MODULES } from "@/lib/user-module-access"

/**
 * ERP card 007: «Склад» and «Бухгалтерия» are two modules with two switches, off for
 * every tenant that exists. What a tenant sees is asked of the same functions its
 * menu, its API gate and the superadmin's card go through.
 */
const ERP = ["warehouse", "accounting"] as const

const contextOf = (row: TenantModuleFields, role = "admin") => ({
  plan: row.plan ?? "enterprise", addons: (row.addons ?? []) as string[], modules: moduleRecordFromOrgFields(row), role,
})
const menuOf = (row: TenantModuleFields, role?: string) => accessibleNavItems(contextOf(row, role)).map((item) => item.href)

const TENANT: TenantModuleFields = {
  plan: "enterprise",
  addons: ["ai", "channels", "finance", "mtm", "voip"],
  features: ["crm", "boards", "sales", "finance", "procurement", "settings"],
  modules: { crm: true, sales: true, finance: true, procurement: true, warehouse: false, accounting: false },
}

describe("two ERP modules, two switches", () => {
  it("one switch opens one section and changes nothing else in the menu", () => {
    const before = menuOf(TENANT)
    expect(before).not.toContain("/warehouse")
    expect(before).not.toContain("/accounting")

    for (const id of ERP) {
      const change = changeTenantModules(TENANT, [id], true)
      if (!change.ok) throw new Error(change.code)
      const row = { ...TENANT, features: change.features, modules: change.modules }
      const opened = menuOf(row).filter((href) => !before.includes(href))
      expect(opened).toContain(`/${id}`)
      // «Məhsul üzrə qazanc» stands in «Analytics», but its figures are the books' own: it comes and goes with them (owner 2026-12-27).
      expect(opened.filter((href) => href !== `/${id}` && !href.startsWith(`/${id}/`))).toEqual(id === "accounting" ? ["/reports/products"] : [])
      expect(before.filter((href) => !menuOf(row).includes(href))).toEqual([])
      expect(readTenantModules(row).features).toContain(id)

      const back = changeTenantModules(row, [id], false)
      if (!back.ok) throw new Error(back.code)
      expect(menuOf({ ...row, features: back.features, modules: back.modules })).toEqual(before)
    }
  })

  it("no plan carries them, and a tenant without them is not offered them", () => {
    for (const plan of Object.values(TENANT_PLANS)) for (const id of ERP) expect(plan.features).not.toContain(id)
    const org = { plan: "enterprise", addons: [], features: TENANT.features, modules: TENANT.modules, settings: {} }
    const offered = (modules: unknown) =>
      resolveCapabilitiesOverview({ ...org, modules }, { role: "admin" }).capabilities.map((item) => item.id)
    expect(offered(org.modules)).not.toContain("warehouse")
    expect(offered(org.modules)).not.toContain("accounting")
    expect(offered({ ...TENANT.modules as object, warehouse: true })).toContain("warehouse")
  })

  it("their API answers to the module, their page to the role, and no API key can hold them", () => {
    for (const id of ERP) {
      expect(resolveModuleFromPath(`/api/v1/${id}/documents`)).toBe(id)
      expect(PERMISSION_MODULE_TO_MODULE_ID[id]).toBe(id)
      expect(MODULES).not.toContain(id)
      expect(checkPermission("admin", id, "write")).toBe(true)
      expect(checkPermission("manager", id, "read")).toBe(true)
      for (const role of ["manager", "procurement", "finance"] as const) expect(checkPermission(role, id, "write"), role).toBe(false)
      const on = { ...TENANT, modules: { ...TENANT.modules as object, [id]: true } }
      for (const role of ["sales", "support", "ticketing"] as const) {
        expect(checkPermission(role, id, "read"), role).toBe(false)
        expect(menuOf(on, role), role).not.toContain(`/${id}`)
        expect(isNavPathRoleBlocked(contextOf(on, role), `/${id}`), role).toBe(true)
      }
    }
  })

  it("the bank and the cash desk stand in the menu of «Бухгалтерия», after the panel and the contracts", () => {
    const books = navItems.filter((item) => item.group === "Accounting" && !item.partOf && !item.menuHidden).map((item) => item.href)
    expect(books.slice(0, 5)).toEqual(expect.arrayContaining(["/accounting", "/accounting/contracts", "/accounting/bank", "/accounting/cash"]))
    expect(books.indexOf("/accounting/cash")).toBe(books.indexOf("/accounting/bank") + 1)
  })

  it("a person whose card hides one still has the other", () => {
    expect(NEW_USER_HIDDEN_MODULES).toEqual(expect.arrayContaining([...ERP]))
    const modules = { ...TENANT.modules as Record<string, boolean>, warehouse: true, accounting: true }
    const org = { plan: "enterprise", addons: [], modules }
    const masked = { ...org, modules: applyUserModuleMask(org, ["accounting"]) }
    expect([hasModule(masked, "warehouse"), hasModule(masked, "accounting")]).toEqual([true, false])
  })
})

const databaseUrl = process.env.ERP_TEST_DATABASE_URL

describe.skipIf(!databaseUrl)("the migrations that switch them off, on a real Postgres", () => {
  const SCHEMA = "erp_007_modules"
  let db: PrismaClient

  const migration = (name: string) => readFileSync(`prisma/migrations/${name}/migration.sql`, "utf8")
  const run = async () => {
    await db.$executeRawUnsafe(migration("20270301090000_erp_modules_off"))
    await db.$executeRawUnsafe(migration("20270301090100_user_hidden_erp_modules"))
  }

  beforeAll(async () => {
    const url = new URL(databaseUrl!)
    url.searchParams.set("schema", SCHEMA)
    db = new PrismaClient<Prisma.PrismaClientOptions>({ datasources: { db: { url: url.toString() } } }) as PrismaClient
    await db.$executeRawUnsafe(`DROP SCHEMA IF EXISTS "${SCHEMA}" CASCADE`)
    await db.$executeRawUnsafe(`CREATE SCHEMA "${SCHEMA}"`)
    await db.$executeRawUnsafe(`CREATE TABLE "${SCHEMA}"."organizations" (id text PRIMARY KEY, plan text, addons text[], features jsonb, modules jsonb NOT NULL DEFAULT '{}')`)
    await db.$executeRawUnsafe(`CREATE TABLE "${SCHEMA}"."users" (id text PRIMARY KEY, role text NOT NULL, "hiddenModules" text[] NOT NULL DEFAULT '{}')`)
    await db.$executeRawUnsafe(`ALTER TABLE "${SCHEMA}"."users" ENABLE ROW LEVEL SECURITY`)
    await db.$executeRawUnsafe(`ALTER TABLE "${SCHEMA}"."users" FORCE ROW LEVEL SECURITY`)
  })
  afterAll(async () => {
    await db?.$executeRawUnsafe(`DROP SCHEMA IF EXISTS "${SCHEMA}" CASCADE`)
    await db?.$disconnect()
  })

  it("leaves both off for every tenant, whatever was written earlier, and every other module as it was", async () => {
    await db.$executeRawUnsafe(`INSERT INTO "organizations" (id, plan, addons, features, modules) VALUES
      ('plain', 'enterprise', '{ai,finance}', '["crm","sales","finance"]', '{"crm": true, "sales": true, "support": false}'),
      ('empty', 'starter', '{}', '["core","campaigns"]', '{}'),
      ('stray', 'enterprise', '{warehouse}', '["crm","accounting"]', '{"crm": true, "warehouse": true}'),
      ('string', 'professional', '{}', to_jsonb('["crm","warehouse"]'::text), '{"crm": true}')`)
    const read = async () => {
      const rows = await db.$queryRawUnsafe<(TenantModuleFields & { id: string })[]>(`SELECT * FROM "organizations" ORDER BY id`)
      return Object.fromEntries(rows.map((row) => [row.id, GROUP_MODULE_IDS.filter((id) => hasModule(contextOf(row), id))]))
    }
    const before = await read()
    expect(before.stray).toEqual(expect.arrayContaining(["warehouse", "accounting"]))

    await run()
    const after = await read()
    for (const [id, modules] of Object.entries(before)) {
      expect(after[id], id).toEqual(modules.filter((name) => !(ERP as readonly string[]).includes(name)))
    }
    await run()
    expect(await read()).toEqual(after)
  })

  it("hides both on the cards an administrator restricted, and only there", async () => {
    await db.$executeRawUnsafe(`INSERT INTO "users" (id, role, "hiddenModules") VALUES
      ('agent', 'sales', '{crm,finance}'), ('half', 'manager', '{warehouse}'), ('free', 'manager', '{}'), ('admin', 'admin', '{crm}')`)
    await run()
    await run()
    const rows = await db.$queryRawUnsafe<{ id: string; hiddenModules: string[] }[]>(`SELECT id, "hiddenModules" FROM "users"`)
    expect(Object.fromEntries(rows.map((row) => [row.id, row.hiddenModules]))).toEqual({
      agent: ["crm", "finance", "warehouse", "accounting"], half: ["warehouse", "accounting"], free: [], admin: ["crm"],
    })
    const [table] = await db.$queryRawUnsafe<{ on: boolean; forced: boolean }[]>(
      `SELECT relrowsecurity AS "on", relforcerowsecurity AS "forced" FROM pg_class WHERE oid = 'users'::regclass`)
    expect(table).toEqual({ on: true, forced: true })
  })
})
