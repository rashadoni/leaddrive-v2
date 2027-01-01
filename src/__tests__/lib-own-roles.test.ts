/** Roles a company makes itself and the four new ready ones: what each may do, asked of `checkPermission` itself. */
import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"
import { checkPermission, isAdmin, type Action, type Role } from "@/lib/permissions"
import { isManagerOrAbove } from "@/lib/constants"
import { readOwnRoles, readRoleAccess, readRoleReach } from "@/lib/role-access"
import { baseRoleOf, EDITABLE_ROLES, isOwnRole, isStaffRole, workingAs } from "@/lib/role-ids"
import { grantsOfRole } from "@/lib/role-grants"
import { appRoleName } from "@/lib/role-names"
import { effectiveProfile } from "@/lib/erp/profiles"
import { levelsOfTemplate, TEMPLATES } from "@/components/roles/model"

const SENIOR = "sales~aaaa1111", CASHIER = "own~bbbb2222"
const settings = {
  ownRoles: [{ id: SENIOR, name: "Baş satıcı", icon: "star" }, { id: CASHIER, name: "Kassir", icon: "till" }],
  roleAccess: { [SENIOR]: { contracts: "full", leads: "none" }, [CASHIER]: { pos: "edit" }, "sales~gone0000": { finance: "full" } },
  roleReach: { [SENIOR]: "team", manager: "own", admin: "own", [CASHIER]: "everything" },
}
const access = readRoleAccess(settings)
const may = (role: string, scope: string, action: Action = "read", map = access) => checkPermission(role as Role, scope, action, map)

describe("a role the company made", () => {
  it("starts with the rights of the role it grew from and follows its own levels", () => {
    expect(may(SENIOR, "deals", "delete")).toBe(true)
    expect(may(SENIOR, "contracts", "delete")).toBe(true)
    expect(may(SENIOR, "leads")).toBe(false)
    // The ready role itself is untouched.
    expect(may("sales", "contracts", "write")).toBe(false)
    expect(may("sales", "leads", "write")).toBe(true)
  })

  it("made from scratch opens only what was named", () => {
    expect(may(CASHIER, "pos", "write")).toBe(true)
    for (const scope of ["deals", "contacts", "finance", "settings", "users", "audit", "mtm", "bookings"]) expect(may(CASHIER, scope), scope).toBe(false)
  })

  it("is refused everything once it is deleted, even if somebody still carries it", () => {
    expect(access).not.toHaveProperty("sales~gone0000")
    for (const scope of ["deals", "finance", "contacts"]) expect(may("sales~gone0000", scope), scope).toBe(false)
  })

  it("cannot be grown into an administrator, a platform administrator or a reviewer", () => {
    for (const id of ["admin~aaaa1111", "superadmin~aaaa1111", "reviewer~aaaa1111", "sales~x", "sales~AAAA1111", "~aaaa1111"]) {
      expect(isOwnRole(id), id).toBe(false)
      expect(isStaffRole(id), id).toBe(false)
      expect(checkPermission(id as Role, "deals", "read", {}), id).toBe(false)
      expect(readOwnRoles({ ownRoles: [{ id, name: "x", icon: "star" }] }), id).toEqual([])
    }
  })

  it("made from the manager is not taken for one where a place knows managers by name", () => {
    expect(baseRoleOf("manager~aaaa1111")).toBe("manager")
    expect(isManagerOrAbove("manager~aaaa1111")).toBe(false)
    expect(isAdmin("manager~aaaa1111" as Role)).toBe(false)
  })

  it("keeps whose records it sees; the manager and the administrator are never narrowed", () => {
    expect(readRoleReach(settings)).toEqual({ [SENIOR]: "team" })
  })

  it("is found among the people who work as the role it grew from", () => {
    expect(workingAs("sales")).toEqual({ OR: [{ role: { in: ["sales"] } }, { role: { startsWith: "sales~" } }] })
  })
})

describe("the ready roles", () => {
  it("HR does not see customers or money, the storekeeper no purchase prices, the marketer no finance", () => {
    for (const scope of ["companies", "contacts", "deals", "invoices", "finance"]) expect(may("hr", scope), scope).toBe(false)
    expect(may("storekeeper", "warehouse", "write")).toBe(true)
    expect(may("storekeeper", "procurement-costs")).toBe(false)
    expect(may("marketing", "campaigns", "delete")).toBe(true)
    expect(may("marketing", "finance")).toBe(false)
    expect(may("accountant", "accounting", "write")).toBe(true)
  })

  it("never open settings, users or the audit log", () => {
    for (const role of ["accountant", "storekeeper", "hr", "marketing"]) {
      for (const scope of ["settings", "users", "audit"]) expect(may(role, scope), `${role} ${scope}`).toBe(false)
    }
  })

  it("the accountant and the storekeeper work under their profile unless the person was given another", () => {
    expect(effectiveProfile("accountant", null)).toBe("accountant")
    expect(effectiveProfile("storekeeper~aaaa1111", null)).toBe("storekeeper")
    expect(effectiveProfile("accountant", "chief")).toBe("chief")
    expect(effectiveProfile("sales", null)).toBeNull()
  })

  it("are called the same on the server and on screen", () => {
    ;(["az", "ru", "en"] as const).forEach((locale, index) => {
      const words = JSON.parse(readFileSync(`messages/${locale}.json`, "utf8")) as { settings: Record<string, string>; rolesBoard: { what: Record<string, string> } }
      for (const role of ["admin", ...EDITABLE_ROLES]) {
        expect(words.settings[`role_${role}`], `${locale} ${role}`).toBe(appRoleName(role)[index])
        expect(words.rolesBoard.what[role], `${locale} ${role}`).toBeTruthy()
      }
    })
  })
})

describe("what giving a role changes on the card", () => {
  const all = ["procurement", "manufacturing", "warehouse", "accounting", "pos", "personnel"]
  const give = (to: string, from: string | null = null) => grantsOfRole({ from, to, hiddenModules: all, roleAccess: access })

  it("opens the modules the role is the work of and leaves the rest hidden", () => {
    expect(give("storekeeper").hiddenModules).not.toContain("warehouse")
    expect(give("storekeeper").hiddenModules).toContain("accounting")
    expect(give(CASHIER).hiddenModules).not.toContain("pos")
    expect(give(CASHIER).hiddenModules).toContain("warehouse")
    expect(give("sales").hiddenModules).toHaveLength(all.length)
  })

  it("the HR grant comes with the HR role and goes with it; nobody else's is touched", () => {
    expect(give("hr")).toMatchObject({ mtmAttendanceAll: true })
    expect(give("hr").hiddenModules).not.toContain("personnel")
    expect(give("sales", "hr")).toMatchObject({ mtmAttendanceAll: false })
    expect(give("sales", "manager")).not.toHaveProperty("mtmAttendanceAll")
  })
})

it("a template closes every section it does not name", () => {
  for (const template of TEMPLATES) {
    const levels = levelsOfTemplate(template)
    const named = Object.values(template.levels).flat()
    for (const scope of named) expect(levels, `${template.id} ${scope}`).toHaveProperty(scope)
    expect(Object.entries(levels).filter(([, level]) => level !== "none").map(([scope]) => scope).sort()).toEqual([...named].sort())
  }
})
