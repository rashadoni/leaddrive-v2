import { beforeEach, describe, expect, it, vi } from "vitest"
import { readFileSync } from "node:fs"

const org = vi.hoisted(() => ({ value: null as Record<string, unknown> | null }))
vi.mock("@/lib/prisma", () => ({ prisma: { organization: { findUnique: async () => org.value } } }))
vi.mock("@/lib/rls-context", () => ({ runWithTenant: (_: string, read: () => unknown) => read() }))

import { companyAppUrl, forgetCompanyBrands } from "@/lib/company-brand"
import { APP_URL } from "@/lib/domains"

const company = (createdAt: string, more = {}) => ({ slug: "numune", plan: "enterprise", addons: [], modules: {}, features: ["crm", "sales"], settings: {}, createdAt: new Date(createdAt), ...more })

describe("where a company's letters lead", () => {
  beforeEach(() => forgetCompanyBrands())

  it("leads a new company to the address it was told", async () => {
    org.value = company("2026-12-30T09:00:00Z")
    expect(await companyAppUrl("o1")).toBe("https://numune.leaddrive.app")
  })

  it("leaves a company that worked before on the address it is signed in at", async () => {
    org.value = company("2026-09-01T09:00:00Z")
    expect(await companyAppUrl("o1")).toBe(APP_URL)
  })

  it("leads StaffDrive's own client to StaffDrive, whenever it came", async () => {
    org.value = company("2026-09-01T09:00:00Z", { settings: { cameFrom: "staffdrive" } })
    expect(await companyAppUrl("o1")).toBe("https://numune.staffdrive.app")
  })

  it("falls back to the common address when the company cannot be read", async () => {
    org.value = null
    expect(await companyAppUrl("o1")).toBe(APP_URL)
  })
})

describe("the shell's event stream in nginx", () => {
  it("has room for the answer's headers, as the rest of the program does", () => {
    const routes = readFileSync("ops/nginx/leaddrive-web-routes.conf", "utf8")
    const stream = routes.slice(routes.indexOf("location = /api/v1/shell/events"))
    // nginx's default is 4k; the session cookie and the policy are more, and every stream got 502.
    expect(stream).toMatch(/^\s*proxy_buffer_size 128k;/m)
    expect(stream).toMatch(/^\s*proxy_busy_buffers_size 256k;/m)
  })
})
