// @vitest-environment jsdom
/**
 * The sections that left the menu on 2026-12-27 (owner on the finance audit: «убирай лишние разделы»): the subscriptions
 * nobody could create, the profitability and the price list of one IT company, the sales plan by departments nobody could
 * add. Out of the menu, the wall, the search and the spoken sections; the pages, their gates and the data stay.
 */
import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"
import { accessibleNavItems, isMenuEntry, isNavPathRoleBlocked, matchNavItem, navItems, type OrgNavContext } from "@/lib/nav-items"
import { buildModuleWall } from "@/lib/module-wall"
import { VOICE_SECTIONS } from "@/lib/ai/voice/sections"
import { groupsOf, type PricingData } from "@/lib/pricing"

const GONE = ["/billing/subscriptions", "/profitability", "/pricing", "/settings/sales-forecast"]
const org: OrgNavContext = { plan: "enterprise", role: "admin", modules: { core: true, deals: true, leads: true, tasks: true, sales: true, finance: true, invoices: true } }

describe("the sections out of the menu", () => {
  it("are in no menu, on no wall and in no list of spoken sections", () => {
    const menu = navItems.filter(isMenuEntry)
    expect(menu.filter((item) => GONE.includes(item.href))).toEqual([])
    const wall = buildModuleWall(menu)
    expect(wall.blocks.flatMap((block) => block.modules).flatMap((module) => module.sections).filter((section) => GONE.includes(section.item.href))).toEqual([])
    expect(Object.values(VOICE_SECTIONS).filter((path) => GONE.includes(path))).toEqual([])
    // The search asks the same mark (command-search.tsx).
    expect(GONE.map((href) => navItems.find((item) => item.href === href)?.menuHidden)).toEqual([true, true, true, true])
  })

  it("leave «Финансы» with what a company works in", () => {
    expect(accessibleNavItems(org).filter(isMenuEntry).filter((item) => item.group === "Finance").map((item) => item.href))
      .toEqual(["/invoices", "/finance/pay", "/finance/bank", "/finance/funds", "/finance/e-qaime", "/finance/forecast", "/finance", "/settings/invoice-settings", "/settings/finance-notifications"])
  })

  it("still open by address, behind the same module and role", () => {
    expect(GONE.map((path) => matchNavItem(path)?.module)).toEqual(["finance", "finance", "finance", "sales"])
    expect(isNavPathRoleBlocked(org, "/profitability")).toBe(false)
    expect(isNavPathRoleBlocked({ ...org, role: "sales" }, "/profitability")).toBe(true)
  })
})

describe("the groups of the price list", () => {
  const company = (group: string) => ({ group, categories: {}, monthly: 1, annual: 12 })

  it("are the company's own, in the order the data comes: no list of names in the code", () => {
    const data = { a: company("Beta"), b: company("Alpha"), c: company("Beta") } as unknown as PricingData
    expect(groupsOf(data)).toEqual(["Beta", "Alpha"])
    expect(groupsOf({})).toEqual([])
    for (const file of ["src/lib/pricing.ts", "src/lib/pricing-export.ts", "scripts/migrate-pricing-to-db.ts"]) {
      expect(readFileSync(file, "utf8"), file).not.toMatch(/GROUP_ORDER = \[/)
    }
  })
})
