import { beforeEach, describe, expect, it, vi } from "vitest"
import type { NextRequest } from "next/server"

/**
 * The superadmin's module switches, followed to the client's menu: the real route and
 * the real navigation rule (`accessibleNavItems` over `moduleRecordFromOrgFields`, what a
 * session is built from) around a stored organization row.
 */
type Row = { id: string; name: string; slug: string; plan: string; addons: string[]; features: unknown; modules: unknown; settings?: unknown; isActive: boolean; updatedAt: Date }
const state = vi.hoisted(() => ({ row: null as unknown as Row, beforeWrite: null as null | (() => void) }))

vi.mock("@/lib/superadmin-guard", () => ({ requireSuperAdmin: vi.fn(async () => ({ orgId: "platform", userId: "root", role: "superadmin" })) }))
vi.mock("@/lib/prisma", () => {
  const matches = (where: { id: string; updatedAt?: Date }) =>
    where.id === state.row?.id && (!where.updatedAt || where.updatedAt.getTime() === state.row.updatedAt.getTime())
  const write = (data: object) => { state.row = { ...state.row, ...data, updatedAt: new Date(state.row.updatedAt.getTime() + 1) } }
  return {
    logAudit: vi.fn(),
    prisma: {
      organization: {
        findUnique: vi.fn(async ({ where }: { where: { id: string } }) => where.id === state.row?.id ? structuredClone(state.row) : null),
        updateMany: vi.fn(async ({ where, data }: { where: { id: string; updatedAt: Date }; data: object }) => {
          const race = state.beforeWrite
          state.beforeWrite = null
          race?.()
          if (!matches(where)) return { count: 0 }
          write(data)
          return { count: 1 }
        }),
        update: vi.fn(async ({ where, data }: { where: { id: string; updatedAt: Date }; data: object }) => {
          if (!matches(where)) throw Object.assign(new Error("not found"), { code: "P2025" })
          write(data)
          return state.row
        }),
      },
    },
  }
})

import { PATCH } from "@/app/api/v1/admin/tenants/[id]/modules/route"
import { PATCH as PATCH_AI } from "@/app/api/v1/admin/tenants/[id]/ai/route"
import { PUT } from "@/app/api/v1/admin/tenants/[id]/route"
import { moduleRecordFromOrgFields } from "@/lib/modules"
import { accessibleNavItems, orgFromSession } from "@/lib/nav-items"
import { TENANT_AI_SCENARIOS, readTenantAi } from "@/lib/tenant-ai-access"
import { readTenantModules } from "@/lib/tenant-module-access"
import { openTenantRequests } from "@/lib/tenant-requests"

const params = { params: Promise.resolve({ id: "org-1" }) }
const request = (body: unknown) => new Request("http://localhost/api", { method: "PATCH", body: JSON.stringify(body) }) as unknown as NextRequest
const switchModules = (ids: string[], enabled: boolean) => PATCH(request({ ids, enabled }), params)
const menu = () => accessibleNavItems({
  role: "admin", plan: state.row.plan, addons: state.row.addons, modules: moduleRecordFromOrgFields(state.row),
  orgSettings: { attendanceEnabled: true },
} as unknown as Parameters<typeof accessibleNavItems>[0]).map((item) => item.href)

function store(features: unknown, modules: unknown, addons: string[] = []) {
  state.beforeWrite = null
  state.row = { id: "org-1", name: "Zeytun", slug: "zeytun", plan: "enterprise", addons, features, modules, isActive: true, updatedAt: new Date("2026-12-13T18:00:00Z") }
}

beforeEach(() => store(
  ["ai", "analytics", "boards", "crm", "complaints_register", "mtm", "personnel", "pharmacy_phone_orders", "route-field", "sales", "settings", "social", "support"],
  { crm: true, mtm: true, sales: true, boards: true, social: false, booking: false, support: false, settings: false, analytics: false,
    personnel: true, "route-field": true, browserSoftphone: true, complaints_register: true, pharmacy_phone_orders: true },
  ["ai", "channels"],
))

describe("a module switched in the admin", () => {
  it("appears in the client's menu, and leaves it when switched off", async () => {
    expect(menu()).not.toContain("/meetings")
    expect((await switchModules(["booking"], true)).status).toBe(200)
    expect(menu()).toContain("/meetings")
    expect((await switchModules(["booking"], false)).status).toBe(200)
    expect(menu()).not.toContain("/meetings")
  })

  it("works where the list already said «on» and the map said «off»", async () => {
    expect(menu()).not.toContain("/tickets")
    expect(readTenantModules(state.row).features).not.toContain("support")
    await switchModules(["support"], true)
    expect(menu()).toContain("/tickets")
  })

  it("changes nothing else the client has", async () => {
    const before = menu()
    await switchModules(["booking"], true)
    expect(menu().filter((href) => !href.startsWith("/meetings"))).toEqual(before)
    expect(state.row.features).toContain("ai")
    expect((state.row.modules as Record<string, boolean>).browserSoftphone).toBe(true)
  })

  it("turns off a module an addon or the map alone had granted", async () => {
    store(["crm"], { crm: true, loyalty: true }, ["channels"])
    expect(menu()).toEqual(expect.arrayContaining(["/inbox", "/loyalty/dashboard"]))
    await switchModules(["loyalty", "omnichannel"], false)
    expect(menu()).not.toContain("/inbox")
    expect(menu()).not.toContain("/loyalty/dashboard")
  })

  it("turns off a page the map kept a stale copy of", async () => {
    expect(menu()).toContain("/orders")
    await switchModules(["pharmacy_phone_orders"], false)
    expect(menu()).not.toContain("/orders")
    expect(menu()).toContain("/deals")
  })

  it("keeps routes and personnel apart", async () => {
    await switchModules(["route-field", "mtm"], false)
    expect(menu()).not.toContain("/mtm")
    expect(menu()).toContain("/mtm/attendance")
  })

  it("reads a tenant that never had a map the way its menu does", async () => {
    store(["core", "deals"], {})
    const before = menu()
    await switchModules(["booking"], true)
    expect(menu()).toEqual(expect.arrayContaining(before))
    expect(menu()).toContain("/meetings")
  })

  it("refuses to take the base module from under Support, and an unknown id", async () => {
    store(["crm", "support"], {})
    const refused = await switchModules(["crm"], false)
    expect(refused.status).toBe(409)
    expect(await refused.json()).toMatchObject({ code: "MODULE_REQUIRED", requiredBy: ["support"] })
    expect((await switchModules(["workforce-hrm"], true)).status).toBe(400)
    expect(state.row.features).toEqual(["crm", "support"])
  })

  it("reads again when somebody saved in between, and keeps their change", async () => {
    state.beforeWrite = () => {
      state.row = { ...state.row, features: [...(state.row.features as string[]), "ai_semantic_search"], updatedAt: new Date("2026-12-13T18:00:05Z") }
    }
    expect((await switchModules(["booking"], true)).status).toBe(200)
    expect(state.row.features).toEqual(expect.arrayContaining(["booking", "ai_semantic_search"]))
  })
})

describe("the tenant editor's save", () => {
  it("changes a flag and leaves a module switched on meanwhile", async () => {
    await switchModules(["booking"], true)
    const response = await PUT(request({ name: "Zeytun", flagChanges: { ai_auto_triage: true, ai: false } }), params)
    expect(response.status).toBe(200)
    expect(state.row.features).toContain("ai_auto_triage")
    expect(state.row.features).not.toContain("ai")
    expect(menu()).toContain("/meetings")
  })

  it("does not take a module for a flag", async () => {
    for (const flag of ["booking", "pharmacy_phone_orders", "route-field", "workforce-hrm"]) {
      expect((await PUT(request({ flagChanges: { [flag]: true } }), params)).status, flag).toBe(400)
    }
  })
})

describe("what AI does at a tenant", () => {
  const choose = (id: string, mode: string) => PATCH_AI(request({ id, mode }), params)
  const flags = () => state.row.features as string[]

  it.each(TENANT_AI_SCENARIOS.filter((scenario) => scenario.suggest))("$id: one choice leaves one flag, the one its job reads", async ({ id, auto, suggest }) => {
    store(["crm", auto, suggest!], { crm: true, [auto]: true })
    expect(readTenantAi(state.row).modes[id]).toBe("auto")
    expect((await choose(id, "suggest")).status).toBe(200)
    expect([flags().includes(auto), flags().includes(suggest!)]).toEqual([false, true])
    expect(moduleRecordFromOrgFields(state.row)[auto]).toBeUndefined()
    await choose(id, "auto")
    expect([flags().includes(auto), flags().includes(suggest!)]).toEqual([true, false])
    await choose(id, "off")
    expect(flags()).toEqual(["crm"])
  })

  it("opens MCP Connect's page in the client's menu, and closes it", async () => {
    const page = () => accessibleNavItems(orgFromSession({ plan: "enterprise", addons: [], role: "admin", modules: moduleRecordFromOrgFields(state.row) }))
      .some((item) => item.href === "/settings/mcp-connect")
    expect(page()).toBe(false)
    expect((await choose("mcpConnect", "auto")).status).toBe(200)
    expect(page()).toBe(true)
    expect((await choose("mcpConnect", "suggest")).status).toBe(400)
    expect((await choose("mcpConnect", "off")).status).toBe(200)
    expect(page()).toBe(false)
  })

  it("switches the assistant off over a paid package, and nothing else with it", async () => {
    store(["crm", "analytics", "ai"], null, ["ai"])
    const before = menu()
    expect(before).toContain("/ai-command-center")
    expect((await choose("assistant", "off")).status).toBe(200)
    expect(readTenantAi(state.row).assistant).toBe(false)
    expect(menu()).not.toContain("/ai-command-center")
    expect((await choose("assistant", "auto")).status).toBe(200)
    expect(menu()).toEqual(before)
  })

  it("saves over the tenant as it is now, not as the page had it", async () => {
    state.beforeWrite = () => { state.row = { ...state.row, features: [...flags(), "ai_daily_briefing"], updatedAt: new Date("2026-12-13T19:00:00Z") } }
    expect((await choose("hotLead", "suggest")).status).toBe(200)
    expect(flags()).toEqual(expect.arrayContaining(["ai_daily_briefing", "ai_auto_hot_lead_shadow"]))
  })

  it("saves a whole section together, or none of it", async () => {
    const together = (changes: { id: string; mode: string }[]) => PATCH_AI(request({ changes }), params)
    expect((await together([{ id: "hotLead", mode: "suggest" }, { id: "followup", mode: "auto" }])).status).toBe(200)
    expect(flags()).toEqual(expect.arrayContaining(["ai_auto_hot_lead_shadow", "ai_auto_followup"]))
    const before = structuredClone(state.row)
    expect((await together([{ id: "hotLead", mode: "auto" }, { id: "briefing", mode: "suggest" }])).status).toBe(400)
    expect((await together([])).status).toBe(400)
    expect(state.row).toEqual(before)
  })

  it.each([["nothing", "auto"], ["briefing", "suggest"], ["assistant", "suggest"], ["hotLead", "maybe"]])("refuses %s / %s and writes nothing", async (id, mode) => {
    const before = structuredClone(state.row)
    expect((await choose(id, mode)).status).toBe(400)
    expect(state.row).toEqual(before)
  })
})

describe("paid packages are a mark, not a switch", () => {
  const setAddons = (addons: string[]) => PUT(request({ addons }), params)

  it.each([
    ["a tenant its switches have already saved", ["crm", "analytics"], { crm: true, analytics: true, finance: false }],
    ["a tenant nobody has saved since the old editor", ["crm", "analytics"], null],
  ])("%s keeps its menu when the marks change", async (_name, features, modules) => {
    store(features, modules, ["channels", "ai"])
    const before = menu()
    expect((await setAddons(["finance", "mtm", "loyalty"])).status).toBe(200)
    expect(state.row.addons).toEqual(["finance", "mtm", "loyalty"])
    expect(menu()).toEqual(before)
    expect(readTenantAi(state.row).assistant).toBe(true)
  })

  it("writes neither column when the marks did not change", async () => {
    const before = structuredClone([state.row.features, state.row.modules])
    await setAddons(["channels", "ai"])
    expect([state.row.features, state.row.modules]).toEqual(before)
  })
})

describe("what the client asked for", () => {
  const asked = (requested: Record<string, boolean>) => { state.row.settings = { language: "az", marketplaceCapabilities: { requested } } }

  it("waits for an answer until the module is on, and the switch is the answer", async () => {
    asked({ "brand-monitoring": true, "route-field": true, "slack-deal-notifier": true, "workforce-hrm": true })
    // Route & Field is on already; HRM is withdrawn from the product.
    expect(openTenantRequests(state.row)).toEqual(["brand-monitoring", "slack-deal-notifier"])
    await switchModules(["social"], true)
    expect(openTenantRequests(state.row)).toEqual(["slack-deal-notifier"])
    expect((state.row.settings as { language: string }).language).toBe("az")
    await switchModules(["social"], false)
    expect(openTenantRequests(state.row)).toEqual(["slack-deal-notifier"])
  })
})
