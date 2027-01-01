/** The menu of a person is what their role opens (owner, 2027-01-01): no entry leads to a page of refusals. */
import { describe, expect, it } from "vitest"
import { accessibleNavItems, menuSectionsOf, navItems, orgFromSession } from "@/lib/nav-items"
import { checkPermission, type Role } from "@/lib/permissions"
import { EDITABLE_ROLES } from "@/lib/role-ids"

const modules = Object.fromEntries([
  "crm", "sales", "boards", "contracts", "marketing", "loyalty", "omnichannel", "social", "voip", "support", "finance", "approvals", "procurement",
  "warehouse", "accounting", "pos", "analytics", "mtm", "booking", "ai", "settings",
].map((id) => [id, true]))
const menu = (role: string) => accessibleNavItems(orgFromSession({ role, plan: "enterprise", addons: [], modules, hiddenModules: [] } as never)).map((item) => item.href)

describe("the menu follows the role", () => {
  it("the storekeeper sees the warehouse and the tasks, not customers, deals or the inbox", () => {
    const seen = menu("storekeeper")
    for (const href of ["/warehouse", "/boards", "/requests", "/dashboard", "/notifications"]) expect(seen.some((one) => one.startsWith(href)), href).toBe(true)
    for (const href of ["/companies", "/contacts", "/deals", "/leads", "/inbox", "/campaigns", "/contracts", "/tickets", "/reports", "/accounting"]) expect(seen, href).not.toContain(href)
  })

  it("support keeps its tickets and loses the leads it was refused anyway", () => {
    const seen = menu("support")
    expect(seen).toContain("/tickets")
    expect(seen).toContain("/deals")
    expect(seen).not.toContain("/leads")
    expect(seen).not.toContain("/campaigns")
  })

  it("the administrator, the manager and the viewer lose nothing that was theirs", () => {
    for (const role of ["admin", "manager", "viewer"]) for (const href of ["/companies", "/deals", "/leads", "/inbox", "/campaigns", "/contracts", "/tickets", "/reports"]) expect(menu(role), `${role} ${href}`).toContain(href)
  })

  it("no role is shown a page every section of which is closed to it", () => {
    for (const role of EDITABLE_ROLES) {
      const seen = new Set(menu(role))
      for (const item of navItems) {
        const sections = menuSectionsOf(item)
        if (!sections || item.group === "Settings" || item.permissionScope || !seen.has(item.href)) continue
        expect(sections.some((scope) => checkPermission(role as Role, scope, "read", {})), `${role} ${item.href}`).toBe(true)
      }
    }
  })
})
