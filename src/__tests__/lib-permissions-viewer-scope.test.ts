import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"
import { checkPermission, VIEWER_CLOSED_SCOPES } from "@/lib/permissions"

// Regression for the Strix pentest finding H-1 / #2: the read-only `viewer` role
// held a wildcard read (`viewer: { "*": ["read"] }`) that reached the tenant
// audit log and — because several sensitive settings reads were gated only at
// `settings:read` — the SMTP relay config, the field-permission matrix and the
// sharing rules. Fix: close `audit` for viewer, and raise those three reads to
// `settings:admin`. `overrides: null` pins the built-in matrix so the test does
// not depend on per-tenant role-access.

describe("viewer role scope (pentest H-1)", () => {
  it("cannot read the tenant audit log", () => {
    expect(checkPermission("viewer", "audit", "read", null)).toBe(false)
    expect(checkPermission("viewer", "audit", "write", null)).toBe(false)
  })

  it("keeps its benign reads: business data, the team roster, and its own settings pages", () => {
    for (const mod of ["deals", "contacts", "companies", "invoices", "contracts", "reports"]) {
      expect(checkPermission("viewer", mod, "read", null)).toBe(true)
    }
    expect(checkPermission("viewer", "users", "read", null)).toBe(true) // roster (names)
    expect(checkPermission("viewer", "settings", "read", null)).toBe(true) // /settings/organization etc.
  })

  it("remains read-only (no writes to business data)", () => {
    for (const mod of ["deals", "contacts", "companies"]) {
      expect(checkPermission("viewer", mod, "write", null)).toBe(false)
      expect(checkPermission("viewer", mod, "delete", null)).toBe(false)
    }
  })

  it("settings admin is still denied to viewer (sensitive reads are now settings:admin)", () => {
    expect(checkPermission("viewer", "settings", "admin", null)).toBe(false)
    // admin keeps full access to the sensitive surface
    expect(checkPermission("admin", "settings", "admin", null)).toBe(true)
    expect(checkPermission("admin", "audit", "read", null)).toBe(true)
  })

  it("closed-scope set is exactly audit", () => {
    expect([...VIEWER_CLOSED_SCOPES]).toEqual(["audit"])
  })
})

describe("sensitive settings reads require settings:admin (pentest #2)", () => {
  const routes = {
    "settings/smtp": "src/app/api/v1/settings/smtp/route.ts",
    "settings/field-permissions": "src/app/api/v1/settings/field-permissions/route.ts",
    "settings/sharing-rules": "src/app/api/v1/settings/sharing-rules/route.ts",
  }
  for (const [name, path] of Object.entries(routes)) {
    it(`${name} GET is gated on settings:admin`, () => {
      const src = readFileSync(path, "utf8")
      const get = src.match(/export const GET = (withRls\w*)\(([^)]*)/)
      expect(get, `${name} must export a GET`).toBeTruthy()
      // must be an authorized gate, not the bare withRls (any authenticated user)
      expect(get![1]).toBe("withRlsAuth")
      expect(get![2]).toContain('"settings", "admin"')
    })
  }
})
