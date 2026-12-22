// «Kassa» as a module (owner 2026-12-22, docs/module-plans/trial-and-pos.md): off for every company until it is given,
// given to a person like Təchizat, with its own place on the wall and in the sidebar. The till itself is held by
// pos-postgres.test.ts (routes) and pos-screens-ui.test.ts (screens).
import { existsSync, readFileSync } from "node:fs"
import path from "node:path"
import { describe, expect, it } from "vitest"
import { GROUP_MODULE_IDS, hasModule } from "@/lib/modules"
import { accessibleNavItems, navItems } from "@/lib/nav-items"
import { checkPermission, ROUTE_MODULE_MAP } from "@/lib/permissions"
import { WALL_MODULES } from "@/lib/module-wall"
import { MODULE_LINE_ICONS } from "@/lib/module-line-icons"
import { applyUserModuleMask, NEW_USER_HIDDEN_MODULES, USER_HIDEABLE_MODULE_IDS } from "@/lib/user-module-access"
import { TENANT_PLANS } from "@/lib/tenant-plans"

const ROOT = process.cwd()
const read = (file: string) => readFileSync(path.join(ROOT, file), "utf8")
const items = navItems.filter((item) => item.module === "pos")

describe("«Kassa» is a module of its own", () => {
  it("is registered, and no plan carries it", () => {
    expect(GROUP_MODULE_IDS).toContain("pos")
    for (const plan of Object.values(TENANT_PLANS)) expect((plan as { features: readonly string[] }).features).not.toContain("pos")
    expect(ROUTE_MODULE_MAP["/api/v1/pos"]).toBe("pos")
  })

  it("is off unless the company's card says otherwise — whatever the plan and the feature list say", () => {
    expect(hasModule({ plan: "enterprise", addons: [], modules: { crm: true, sales: true, finance: true } }, "pos")).toBe(false)
    expect(hasModule({ plan: "enterprise", addons: ["pos"], modules: { crm: true, pos: false } }, "pos")).toBe(false)
    expect(hasModule({ plan: "starter", addons: [], modules: { crm: true, pos: true } }, "pos")).toBe(true)
  })

  it("stands in the menu as two pages of one group, on the wall with a picture and in the sidebar with a line icon", () => {
    expect(items.map((item) => [item.href, item.group, item.permissionScope])).toEqual([["/pos", "POS", "pos"], ["/pos/shift", "POS", "pos"]])
    expect(WALL_MODULES.filter((module) => module.id === "pos")).toEqual([{ id: "pos", block: "money", groups: ["POS"] }])
    expect(existsSync(path.join(ROOT, "public/icons/modules/pos.svg"))).toBe(true)
    expect(MODULE_LINE_ICONS.pos).toBeTruthy()
    for (const locale of ["az", "ru", "en"]) {
      const messages = JSON.parse(read(`messages/${locale}.json`))
      expect(messages.nav.groups.POS, locale).toBeTruthy()
      expect(String(messages.nav.groupsShort.POS).length, locale).toBeLessThanOrEqual(11)
      expect(messages.moduleWall.modules.pos.name, locale).toBeTruthy()
      // A page is not named after its own group.
      expect(messages.nav.posTill, locale).not.toBe(messages.nav.groups.POS)
    }
  })

  it("shows its pages only where the company has the module and the person's card does not hide it", () => {
    const hrefs = (modules: Record<string, boolean>, role: string, hidden: string[] = []) => {
      const org = { plan: "professional", addons: [] as string[], modules }
      return accessibleNavItems({ ...org, modules: applyUserModuleMask(org, hidden) ?? modules, role }).map((item) => item.href).filter((href) => href.startsWith("/pos"))
    }
    expect(hrefs({ crm: true, sales: true }, "admin")).toEqual([])
    expect(hrefs({ crm: true, sales: true, pos: true }, "admin")).toEqual(["/pos", "/pos/shift"])
    expect(hrefs({ crm: true, sales: true, pos: true }, "sales")).toEqual(["/pos", "/pos/shift"])
    expect(hrefs({ crm: true, sales: true, pos: true }, "sales", ["pos"])).toEqual([])
    expect(hrefs({ crm: true, sales: true, pos: true }, "support")).toEqual([])
  })

  it("is given to a person: a new card starts without it, and the cashier is a seller who was given the till", () => {
    expect(USER_HIDEABLE_MODULE_IDS).toContain("pos")
    expect(NEW_USER_HIDDEN_MODULES).toContain("pos")
    expect([checkPermission("sales", "pos", "read", null), checkPermission("sales", "pos", "write", null), checkPermission("sales", "pos", "delete", null)]).toEqual([true, true, false])
    expect([checkPermission("manager", "pos", "write", null), checkPermission("manager", "pos", "delete", null)]).toEqual([true, true])
    expect([checkPermission("finance", "pos", "read", null), checkPermission("finance", "pos", "write", null)]).toEqual([true, false])
    for (const role of ["support", "ticketing", "procurement"] as const) expect(checkPermission(role, "pos", "read", null), role).toBe(false)
    expect([checkPermission("viewer", "pos", "read", null), checkPermission("viewer", "pos", "write", null)]).toEqual([true, false])
  })

  it("is switched off for every company that exists and hidden in every restricted card, by its migrations", () => {
    const off = read("prisma/migrations/20270307090000_pos_module_off/migration.sql")
    expect(off).toContain(`SET "modules" = "modules" || '{"pos": false}'::jsonb`)
    const hidden = read("prisma/migrations/20270307090100_user_hidden_pos/migration.sql")
    expect(hidden).toContain(`"hiddenModules" || ARRAY['pos']`)
    expect(hidden).toContain(`"role" NOT IN ('admin', 'superadmin')`)
  })

  it("keeps the receipts through a demo reset: money that was taken is not demo content", () => {
    const provisioning = read("src/lib/tenant-provisioning.ts")
    const preserved = provisioning.slice(provisioning.indexOf("const CONTENT_PURGE_PRESERVE"), provisioning.indexOf("async function clearTenantContentInner"))
    expect(preserved).toContain(`"pos_shifts", "pos_sales",`)
    expect(preserved).not.toContain("pos_barcodes")
  })
})
