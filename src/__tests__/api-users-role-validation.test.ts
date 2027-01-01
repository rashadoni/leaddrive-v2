import { describe, it, expect, vi, beforeEach } from "vitest"
import { NextRequest } from "next/server"
import { NextResponse } from "next/server"

/**
 * Role validation for user create/update.
 *
 * Two invariants:
 *  1. Editing a user who already holds an extended/custom role (e.g. the
 *     built-in "marketing") must NOT fail — regression guard for the reported
 *     bug where PUT /users/[id] hard-coded a 4-value enum and rejected the
 *     form's re-sent current role. The route skips role validation when the
 *     role is unchanged.
 *  2. NEWLY assigning a role only succeeds for roles the permission engine
 *     enforces (admin/manager/sales/support/viewer). Extended/custom roles
 *     resolve to deny-all in checkPermission(), so assigning them is blocked to
 *     avoid silently locking the user out. superadmin is never assignable.
 */

const state: { authOk: boolean; user: any; lastUpdate: any; lastCreate: any } = {
  authOk: true, user: null, lastUpdate: null, lastCreate: null,
}

const phoneFence = vi.hoisted(() => ({ allowed: true }))
vi.mock("@/lib/identity/legacy-credential-write", () => ({
  withLegacyCredentialMaintenance: vi.fn(async (client: any, _org: string, _principals: unknown, work: (tx: any) => Promise<unknown>) =>
    phoneFence.allowed ? { allowed: true, value: await work(client) } : { allowed: false }),
}))
vi.mock("@/lib/identity/legacy-credential-boundary", () => ({
  readLegacyPhoneAssignmentBoundaryInTransaction: vi.fn(async () => "LEGACY"),
}))

vi.mock("@/lib/api-auth", () => ({
  getOrgId: vi.fn(async () => (state.authOk ? "org_1" : null)),
  getSession: vi.fn(async () =>
    state.authOk ? { userId: "admin_1", orgId: "org_1", role: "admin", email: "a@b.com", name: "A" } : null
  ),
  requireAuth: vi.fn(async () => {
    if (!state.authOk) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    return { userId: "admin_1", orgId: "org_1", role: "admin", email: "a@b.com", name: "A" }
  }),
  requireSessionAuth: vi.fn(async () => {
    if (!state.authOk) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    return { userId: "admin_1", orgId: "org_1", role: "admin", email: "a@b.com", name: "A" }
  }),
  orgHasModule: vi.fn(async () => true),
  moduleDisabledResponse: vi.fn((moduleId: string) =>
    NextResponse.json({ error: "Forbidden", message: `Module "${moduleId}" is not enabled.` }, { status: 403 })),
  isAuthError: vi.fn((x: any) => x instanceof NextResponse),
}))

vi.mock("@/lib/plan-limits", () => ({ checkUserLimit: vi.fn(async () => ({ allowed: true })) }))

vi.mock("@/lib/prisma", () => ({
  logAudit: vi.fn(),
  prisma: {
    organization: { findUnique: vi.fn(async () => ({ settings: { ownRoles: [{ id: "sales~aaaa1111", name: "Baş satıcı", icon: "star" }] } })) },
    user: {
      findFirst: vi.fn(async () => state.user),
      findUnique: vi.fn(async () => state.user),
      update: vi.fn(async ({ where, data }: any) => {
        state.lastUpdate = { where, data }
        return { ...state.user, ...data }
      }),
      create: vi.fn(async ({ data }: any) => {
        state.lastCreate = data
        return { id: "new_1", ...data }
      }),
    },
    // No card of a deleted user carries the new user's number here (lib/mtm/user-field-card-on-create).
    mtmAgent: { findMany: vi.fn(async () => []) },
    channelConfig: {
      // This organization owns wa-1 and fb-1.
      count: vi.fn(async ({ where }: any) => (where.id.in as string[]).filter((id) => ["wa-1", "fb-1"].includes(id)).length),
    },
  },
}))

vi.mock("bcryptjs", () => ({ default: { hash: vi.fn(async (p: string) => `H(${p})`) } }))

import { PUT } from "@/app/api/v1/users/[id]/route"
import { POST } from "@/app/api/v1/users/route"
import { logAudit, prisma } from "@/lib/prisma"
import { readLegacyPhoneAssignmentBoundaryInTransaction } from "@/lib/identity/legacy-credential-boundary"

function putReq(body: any): NextRequest {
  return new NextRequest("https://example.com/api/v1/users/u1", {
    method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  })
}
function postReq(body: any): NextRequest {
  return new NextRequest("https://example.com/api/v1/users", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  })
}
const params = { params: Promise.resolve({ id: "u1" }) }

beforeEach(() => {
  phoneFence.allowed = true
  state.authOk = true
  state.lastUpdate = null
  state.lastCreate = null
  state.user = {
    id: "u1", organizationId: "org_1", name: "Mehriban", email: "m@client-b.example", role: "viewer", isActive: true,
  }
  vi.clearAllMocks()
})

describe("PUT /api/v1/users/[id] — role validation", () => {
  it("refuses phone clearing when canonical ownership wins the final writer fence", async () => {
    phoneFence.allowed = false
    const res = await PUT(putReq({ phone: null, name: "Renamed" }), params)
    expect(res.status).toBe(409)
    expect((await res.json()).code).toBe("IDENTITY_CREDENTIAL_FLOW_REQUIRED")
    expect(state.lastUpdate).toBeNull()
    expect(logAudit).not.toHaveBeenCalled()
  })

  it("refuses another canonical person's number before any user or audit write", async () => {
    vi.mocked(readLegacyPhoneAssignmentBoundaryInTransaction).mockResolvedValueOnce("MIGRATED")
    const res = await PUT(putReq({ phone: "+994501234567" }), params)
    expect(res.status).toBe(409)
    expect((await res.json()).code).toBe("IDENTITY_CREDENTIAL_FLOW_REQUIRED")
    expect(state.lastUpdate).toBeNull()
    expect(logAudit).not.toHaveBeenCalled()
  })

  it("refuses a stale phone form after another user update", async () => {
    const before = { ...state.user, phone: "+994501234567", updatedAt: new Date("2026-10-25T00:00:00Z") }
    vi.mocked(prisma.user.findFirst).mockResolvedValueOnce(before).mockResolvedValueOnce({ ...before, updatedAt: new Date("2026-10-25T00:00:01Z") })
    const res = await PUT(putReq({ phone: "+994501234568" }), params)
    expect(res.status).toBe(409)
    expect((await res.json()).code).toBe("IDENTITY_LEGACY_CONTACT_CHANGED")
    expect(state.lastUpdate).toBeNull()
    expect(logAudit).not.toHaveBeenCalled()
  })

  it("rejects password changes through the general edit endpoint", async () => {
    const res = await PUT(putReq({ name: "Mehriban", password: "Valid-Test-Pass-2026!" }), params)
    const json = await res.json()

    expect(res.status).toBe(400)
    expect(json.error).toContain("reset-password")
    expect(state.lastUpdate).toBeNull()
  })

  it("audits who disabled the selected user", async () => {
    const res = await PUT(putReq({ isActive: false }), params)

    expect(res.status).toBe(200)
    expect(logAudit).toHaveBeenCalledWith(
      "org_1",
      "user_deactivated",
      "user",
      "u1",
      "m@client-b.example",
      expect.objectContaining({
        userId: "admin_1",
        oldValue: expect.objectContaining({ isActive: true }),
        newValue: expect.objectContaining({ isActive: false }),
      }),
    )
  })

  it("edits a user who already holds 'marketing' without failing (the reported bug)", async () => {
    state.user.role = "marketing" // form re-sends the current role on every save
    const res = await PUT(putReq({ role: "marketing", phone: "+994501234567" }), params)
    expect(res.status).toBe(200)
    expect(state.lastUpdate.data.phone).toBe("+994501234567")
  })

  it("allows changing to an enforce-able role (manager)", async () => {
    const res = await PUT(putReq({ role: "manager" }), params)
    expect(res.status).toBe(200)
    expect(state.lastUpdate.data.role).toBe("manager")
    expect(state.lastUpdate.data.passwordChangedAt).toEqual(expect.any(Date))
  })

  it("does not revoke sessions for an ordinary profile-only edit", async () => {
    const res = await PUT(putReq({ name: "Renamed" }), params)
    expect(res.status).toBe(200)
    expect(state.lastUpdate.data.passwordChangedAt).toBeUndefined()
  })

  it("blocks a role this organization does not have", async () => {
    const res = await PUT(putReq({ role: "sales~zzzz9999" }), params)
    expect(res.status).toBe(400)
    expect(state.lastUpdate).toBeNull()
  })

  it("rejects an unknown role", async () => {
    const res = await PUT(putReq({ role: "wizard" }), params)
    expect(res.status).toBe(400)
    expect(state.lastUpdate).toBeNull()
  })

  it("gives the company's own role, and the HR role together with the HR grant", async () => {
    expect((await PUT(putReq({ role: "sales~aaaa1111" }), params)).status).toBe(200)
    expect(state.lastUpdate.data.role).toBe("sales~aaaa1111")
    expect(state.lastUpdate.data).not.toHaveProperty("mtmAttendanceAll")
    expect((await PUT(putReq({ role: "hr" }), params)).status).toBe(200)
    expect(state.lastUpdate.data).toMatchObject({ role: "hr", mtmAttendanceAll: true })
  })

  it("blocks privilege escalation to superadmin", async () => {
    const res = await PUT(putReq({ role: "superadmin" }), params)
    expect(res.status).toBe(400)
    expect(state.lastUpdate).toBeNull()
  })

  it("keeps an existing legacy/custom role while editing other fields", async () => {
    state.user.role = "legacy_role"
    const res = await PUT(putReq({ role: "legacy_role", name: "Renamed" }), params)
    expect(res.status).toBe(200)
    expect(state.lastUpdate.data.name).toBe("Renamed")
  })

  it("normalizes administrator-edited email and rejects non-E.164 phone values", async () => {
    vi.mocked(prisma.user.findFirst)
      .mockResolvedValueOnce(state.user)
      .mockResolvedValueOnce(null)
    const normalized = await PUT(putReq({ email: "  NEW.User@Example.COM  ", phone: "" }), params)
    expect(normalized.status).toBe(200)
    expect(state.lastUpdate.data.email).toBe("new.user@example.com")
    expect(state.lastUpdate.data.phone).toBeNull()

    state.lastUpdate = null
    const invalid = await PUT(putReq({ phone: "+0000000" }), params)
    expect(invalid.status).toBe(400)
    expect(state.lastUpdate).toBeNull()
  })
})

describe("POST /api/v1/users — role validation", () => {
  beforeEach(() => { state.user = null })

  it("creates a user with an enforce-able role (manager)", async () => {
    const res = await POST(postReq({ name: "Bob", email: "bob@x.az", password: "SecurePass123!", role: "manager" }))
    expect(res.status).toBe(201)
    expect(state.lastCreate.role).toBe("manager")
  })

  it("refuses a role this organization does not have with 400 — no silent coercion to sales", async () => {
    const res = await POST(postReq({ name: "Bob", email: "bob@x.az", password: "SecurePass123!", role: "sales~zzzz9999" }))
    expect(res.status).toBe(400)
    expect(state.lastCreate).toBeNull()
  })

  it("rejects an unknown role with 400", async () => {
    const res = await POST(postReq({ name: "Bob", email: "bob@x.az", password: "SecurePass123!", role: "wizard" }))
    expect(res.status).toBe(400)
    expect(state.lastCreate).toBeNull()
  })

  it("defaults an absent role to least-privilege viewer", async () => {
    const res = await POST(postReq({ name: "Bob", email: "bob@x.az", password: "SecurePass123!" }))
    expect(res.status).toBe(201)
    expect(state.lastCreate.role).toBe("viewer")
  })

  it("normalizes a valid email and persists only canonical E.164 phone values", async () => {
    const res = await POST(postReq({
      name: " Bob ",
      email: "  BOB@Example.COM  ",
      password: "SecurePass123!",
      phone: "+994501234567",
    }))

    expect(res.status).toBe(201)
    expect(state.lastCreate).toEqual(expect.objectContaining({
      name: "Bob",
      email: "bob@example.com",
      phone: "+994501234567",
    }))
  })

  it.each([
    ["not-an-email", "+994501234567"],
    ["bob@example.com", "994501234567"],
    ["bob@example.com", "+0000000"],
    ["bob@example.com", "+994 50 123 45 67"],
  ])("rejects invalid contact fields (%s, %s)", async (email, phone) => {
    const res = await POST(postReq({
      name: "Bob",
      email,
      password: "SecurePass123!",
      phone,
    }))

    expect(res.status).toBe(400)
    expect(state.lastCreate).toBeNull()
  })
})

describe("module access (hiddenModules)", () => {
  const newUser = { name: "Aysel", email: "aysel@client-a.example", password: "Valid-Test-Pass-2026!" }

  it("stores the modules an admin hid from an existing user and audits the change", async () => {
    state.user.role = "sales"
    state.user.hiddenModules = []
    const res = await PUT(putReq({ hiddenModules: ["finance", "marketing"] }), params)

    expect(res.status).toBe(200)
    // Catalog order, not the order the form sent.
    expect(state.lastUpdate.data.hiddenModules).toEqual(["marketing", "finance"])
    expect(logAudit).toHaveBeenCalledWith(
      "org_1", "user_updated", "user", "u1", "m@client-b.example",
      expect.objectContaining({
        oldValue: expect.objectContaining({ hiddenModules: [] }),
        newValue: expect.objectContaining({ hiddenModules: ["marketing", "finance"] }),
      }),
    )
  })

  it("rejects an id that is not hideable instead of silently not applying it", async () => {
    for (const bad of ["settings", "salez"]) {
      const res = await PUT(putReq({ hiddenModules: ["sales", bad] }), params)
      expect(res.status).toBe(400)
    }
    expect(state.lastUpdate).toBeNull()
  })

  it("never stores a list for an admin", async () => {
    state.user.role = "admin"
    state.user.hiddenModules = ["finance"]
    const res = await PUT(putReq({ hiddenModules: ["sales"] }), params)
    expect(res.status).toBe(200)
    expect(state.lastUpdate.data.hiddenModules).toEqual([])
  })

  // The form re-sends the list on every save.
  it("does not write or audit a list that did not change", async () => {
    state.user.role = "sales"
    state.user.hiddenModules = ["finance"]
    const res = await PUT(putReq({ name: "Renamed", hiddenModules: ["finance"] }), params)
    expect(res.status).toBe(200)
    expect(state.lastUpdate.data).not.toHaveProperty("hiddenModules")
    const audit = vi.mocked(logAudit).mock.calls[0][5] as { newValue: object }
    expect(audit.newValue).not.toHaveProperty("hiddenModules")
  })

  it("clears the list on promotion to admin, so a later demotion does not revive it", async () => {
    state.user.role = "sales"
    state.user.hiddenModules = ["finance"]
    const res = await PUT(putReq({ role: "admin" }), params)
    expect(res.status).toBe(200)
    expect(state.lastUpdate.data.hiddenModules).toEqual([])
  })

  it("keeps the list when the role changes between two ordinary roles", async () => {
    state.user.role = "sales"
    state.user.hiddenModules = ["finance"]
    const res = await PUT(putReq({ role: "manager" }), params)
    expect(res.status).toBe(200)
    expect(state.lastUpdate.data).not.toHaveProperty("hiddenModules")
  })

  it("leaves the list alone on an edit that does not mention it", async () => {
    state.user.hiddenModules = ["finance"]
    const res = await PUT(putReq({ name: "Renamed" }), params)
    expect(res.status).toBe(200)
    expect(state.lastUpdate.data).not.toHaveProperty("hiddenModules")
  })

  it("creates a restricted user in one step", async () => {
    state.user = null
    const res = await POST(postReq({ ...newUser, role: "sales", hiddenModules: ["finance", "analytics"] }))
    expect(res.status).toBe(201)
    expect(state.lastCreate.hiddenModules).toEqual(["finance", "analytics"])
  })

  it("rejects an unknown module on create and creates nothing", async () => {
    state.user = null
    const res = await POST(postReq({ ...newUser, role: "sales", hiddenModules: ["nope"] }))
    expect(res.status).toBe(400)
    expect(state.lastCreate).toBeNull()
  })

  it("creates an admin unrestricted whatever the form sent", async () => {
    state.user = null
    const res = await POST(postReq({ ...newUser, role: "admin", hiddenModules: ["sales"] }))
    expect(res.status).toBe(201)
    expect(state.lastCreate).not.toHaveProperty("hiddenModules")
  })
})

/**
 * «İstifadəçi əlavə et» with numbers and pages ticked off (Zeytun, 2026-11-12): the create form sends
 * the same `hiddenChannelConfigIds` as the edit form, and the create route refused it as
 * «Unrecognized key».
 */
describe("POST /api/v1/users — hidden numbers and pages", () => {
  beforeEach(() => { state.authOk = true; state.user = null; state.lastCreate = null })
  const base = { name: "Togrul", email: "t@client-a.example", password: "SecurePass123!", role: "sales" }

  it("creates the person with those channels hidden", async () => {
    const res = await POST(postReq({ ...base, hiddenChannelConfigIds: ["fb-1", "wa-1", "wa-1"] }))
    expect(res.status).toBe(201)
    expect(state.lastCreate.hiddenChannelConfigIds).toEqual(["fb-1", "wa-1"])
  })

  it("refuses a channel of another organization and creates nobody", async () => {
    const res = await POST(postReq({ ...base, hiddenChannelConfigIds: ["wa-1", "theirs"] }))
    expect(res.status).toBe(400)
    expect(state.lastCreate).toBeNull()
  })

  it("an admin is never narrowed: the list is dropped", async () => {
    const res = await POST(postReq({ ...base, role: "admin", hiddenChannelConfigIds: ["wa-1"] }))
    expect(res.status).toBe(201)
    expect(state.lastCreate.hiddenChannelConfigIds).toBeUndefined()
  })

  it("without the field nothing changes", async () => {
    expect((await POST(postReq(base))).status).toBe(201)
    expect(state.lastCreate.hiddenChannelConfigIds).toBeUndefined()
  })
})
