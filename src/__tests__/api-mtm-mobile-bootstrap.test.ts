import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { NextRequest } from "next/server"

vi.mock("@/lib/prisma", async () => {
  const { makeMtmPrismaMock } = await import("./mocks/mtm-prisma")
  return { prisma: makeMtmPrismaMock() }
})
vi.mock("@/lib/mobile-auth", async () => {
  const { makeMobileAuthMock } = await import("./mocks/mobile-auth")
  return makeMobileAuthMock()
})

import { GET } from "@/app/api/v1/mtm/mobile/bootstrap/route"
import { resolveMobileAuth, type MobileAuthResult } from "@/lib/mobile-auth"
import { prisma } from "@/lib/prisma"

const ORG = "org-1"
const AGENT = "agent-1"
const mobileAuth = (role: string): MobileAuthResult => ({
  orgId: ORG,
  agentId: AGENT,
  userId: "user-1",
  email: "agent@example.test",
  name: "Agent",
  role,
  tenantCapabilities: {
    routeField: true,
    workforceHrm: true,
    personnel: true,
    attendanceQr: false,
    attendanceDeviceTrust: false,
  },
})

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(resolveMobileAuth).mockResolvedValue(mobileAuth("AGENT"))
  vi.mocked(prisma.mtmAgent.findFirst).mockResolvedValue({
    id: AGENT,
    name: "Agent",
    email: "agent@example.test",
    role: "AGENT",
    canPlanOwnRoutes: true,
    canSelfPublishRoutes: false,
  } as never)
  vi.mocked(prisma.organization.findUnique).mockResolvedValue({
    plan: "enterprise",
    addons: [],
    features: ["mtm"],
    modules: { mtm: true },
    settings: {},
  } as never)
  vi.mocked(prisma.organization.findFirst).mockResolvedValue({
    id: ORG,
    name: "Mars",
    slug: "mars",
    plan: "enterprise",
    addons: [],
    features: ["mtm", "workforce-hrm"],
    modules: { mtm: true, "workforce-hrm": true },
  } as never)
  vi.mocked(prisma.mtmAgentWorkday.findFirst).mockResolvedValue(null)
  vi.mocked(prisma.mtmSetting.findMany).mockResolvedValue([])
})

afterEach(() => {
  vi.restoreAllMocks()
})

const request = () => new NextRequest("http://localhost:3000/api/v1/mtm/mobile/bootstrap", {
  headers: { Authorization: "Bearer valid-token" },
})

const v2Request = () => new NextRequest("http://localhost:3000/api/v1/mtm/mobile/bootstrap", {
  headers: { Authorization: "Bearer valid-token", "x-field-device-id": "device-1" },
})

describe("GET /api/v1/mtm/mobile/bootstrap", () => {
  it("issues offline drafts only for the authenticated agent and supplied installation", async () => {
    const response = await GET(v2Request())
    expect(response.status).toBe(200)
    const { data } = await response.json()
    expect(data.offlineGrant).toMatchObject({ version: 1, kind: "LOCAL_FIELD_DRAFTS", tenantId: ORG, principalId: AGENT, deviceId: "device-1" })
    expect(Date.parse(data.offlineGrant.expiresAt) - Date.parse(data.offlineGrant.issuedAt)).toBe(7 * 24 * 60 * 60 * 1000)
  })
  it("does not issue an installation-independent offline grant to an older client", async () => {
    expect((await (await GET(request())).json()).data.offlineGrant).toBeNull()
  })
  it("does not grant offline drafts after the authenticated entitlement was withdrawn", async () => {
    const auth = mobileAuth("AGENT")
    auth.tenantCapabilities!.routeField = false
    vi.mocked(resolveMobileAuth).mockResolvedValue(auth)
    expect((await (await GET(v2Request())).json()).data.offlineGrant).toBeNull()
  })
  it.each(["AGENT", "EMPLOYEE"])("hides attendance for excluded %s without granting field access", async role => {
    vi.mocked(resolveMobileAuth).mockResolvedValue(mobileAuth(role))
    vi.mocked(prisma.mtmAgent.findFirst).mockResolvedValue({ id: AGENT, role, attendanceParticipant: true, attendanceExcluded: true, name: "Fictional employee", canPlanOwnRoutes: true } as never)
    vi.mocked(prisma.mtmSetting.findMany).mockResolvedValue([{ key: "attendanceEnabled", value: true }] as never)
    const response = await GET(request()); expect(response.status).toBe(200)
    const json = await response.json()
    expect(json.data.policies.agentPermissions).toMatchObject({ attendanceRequests: false, attendanceWorkday: false, attendanceLocation: false, attendanceInstallation: false })
    expect(json.data.policies).not.toHaveProperty("attendanceMarkVersion")
    expect(json.data.permissions.includes("ROUTE_EXECUTE")).toBe(role === "AGENT")
    expect(json.data.permissions.includes("WORKTIME_SELF_MUTATE")).toBe(role === "AGENT")
  })
  it.each([["AGENT", false], ["EMPLOYEE", true]] as const)("gives an enrolled %s requests and day marks only when it is office staff", async (role, office) => {
    // Owner, 2026-10-14: a field agent's day is for the field manager, not HR
    // attendance; 2026-10-20: «у полевого агента всё кадровое убрать совсем» —
    // no leave or time-correction requests either.
    vi.mocked(resolveMobileAuth).mockResolvedValue(mobileAuth(role))
    vi.mocked(prisma.mtmAgent.findFirst).mockResolvedValue({ id: AGENT, role, attendanceParticipant: true, attendanceExcluded: false, name: "Fictional employee", canPlanOwnRoutes: true } as never)
    vi.mocked(prisma.mtmSetting.findMany).mockResolvedValue([{ key: "attendanceEnabled", value: true }, { key: "attendanceBranchQrEnabled", value: true }] as never)
    const json = await (await GET(request())).json()
    expect(json.data.policies.agentPermissions).toMatchObject({ attendanceRequests: office, attendanceWorkday: office, attendanceLocation: office, attendanceInstallation: office, attendanceBranchQr: office })
    expect(json.data.policies.attendanceMarkVersion === 1).toBe(office)
    expect(json.data.policies.attendanceBranchQrVersion === 1).toBe(office)
    // The agent's own "Start day" stays its field session.
    expect(json.data.permissions.includes("WORKTIME_SELF_MUTATE")).toBe(role === "AGENT")
  })
  // The office shell opens its attendance screens from these keys. They were
  // matrix switches until 2026-10-20 and are not any more; the shape the
  // phone receives must not move with that: absent until Attendance is on,
  // and the branch QR key only while the QR rule is on as well.
  it.each([
    [[], []],
    [[{ key: "attendanceEnabled", value: false }, { key: "attendanceBranchQrEnabled", value: true }], []],
    [[{ key: "attendanceEnabled", value: true }], ["attendanceRequests", "attendanceWorkday", "attendanceLocation", "attendanceInstallation"]],
    [[{ key: "attendanceEnabled", value: true }, { key: "attendanceBranchQrEnabled", value: true }], ["attendanceRequests", "attendanceWorkday", "attendanceLocation", "attendanceInstallation", "attendanceBranchQr"]],
  ] as const)("sends an enrolled office employee the attendance keys it always had (%j)", async (stored, keys) => {
    vi.mocked(resolveMobileAuth).mockResolvedValue(mobileAuth("EMPLOYEE"))
    vi.mocked(prisma.mtmAgent.findFirst).mockResolvedValue({ id: AGENT, role: "EMPLOYEE", attendanceParticipant: true, attendanceExcluded: false, name: "Fictional employee", canPlanOwnRoutes: false } as never)
    vi.mocked(prisma.mtmSetting.findMany).mockResolvedValue(stored as never)
    const permissions = (await (await GET(request())).json()).data.policies.agentPermissions as Record<string, boolean>
    expect(Object.entries(permissions).filter(([key]) => key.startsWith("attendance"))).toEqual(keys.map((key) => [key, true]))
  })
  it("gives an office employee of a Personnel-only tenant its attendance and no field surface", async () => {
    // Personnel is sold apart from routes (owner, 2026-10-14). The app opens
    // its office tabs from these attendance flags, whatever routeField says.
    vi.mocked(resolveMobileAuth).mockResolvedValue({ ...mobileAuth("EMPLOYEE"), tenantCapabilities: { routeField: false, workforceHrm: false, personnel: true } })
    vi.mocked(prisma.mtmAgent.findFirst).mockResolvedValue({ id: AGENT, role: "EMPLOYEE", attendanceParticipant: true, attendanceExcluded: false, name: "Fictional employee", canPlanOwnRoutes: false } as never)
    vi.mocked(prisma.mtmSetting.findMany).mockResolvedValue([{ key: "attendanceEnabled", value: true }] as never)
    const response = await GET(request())
    expect(response.status).toBe(200)
    const json = await response.json()
    expect(json.data.policies.agentPermissions).toMatchObject({ attendanceRequests: true, attendanceWorkday: true })
    expect(json.data.policies.attendanceMarkVersion).toBe(1)
    expect(json.data.modules.routeField.enabled).toBe(false)
    expect(json.data.routeTargetTypes).toEqual([])
    expect(json.data.sync.streams).toBeUndefined()
    expect(prisma.mtmAgentWorkday.findFirst).toHaveBeenCalled()
  })
  it("gives no attendance to a tenant with routes but without Personnel", async () => {
    vi.mocked(resolveMobileAuth).mockResolvedValue({ ...mobileAuth("AGENT"), tenantCapabilities: { routeField: true, workforceHrm: false, personnel: false } })
    vi.mocked(prisma.mtmAgent.findFirst).mockResolvedValue({ id: AGENT, role: "AGENT", attendanceParticipant: true, attendanceExcluded: false, name: "Fictional agent", canPlanOwnRoutes: true } as never)
    vi.mocked(prisma.mtmSetting.findMany).mockResolvedValue([{ key: "attendanceEnabled", value: true }] as never)
    const json = await (await GET(request())).json()
    expect(json.data.policies.agentPermissions).toMatchObject({ attendanceRequests: false, attendanceWorkday: false })
    expect(json.data.modules.routeField.enabled).toBe(true)
  })
  it("returns tenant, principal, capabilities and explicit unversioned state", async () => {
    const response = await GET(request())
    expect(response.status).toBe(200)
    const json = await response.json()
    expect(json.data).toMatchObject({
      tenant: { id: ORG, slug: "mars" },
      principal: { id: AGENT, role: "AGENT" },
      schemaVersion: 1,
      permissions: ["ROUTE_SELF_READ", "ROUTE_EXECUTE", "ROUTE_SELF_PLAN", "WORKTIME_SELF_READ", "WORKTIME_SELF_MUTATE"],
      capabilities: ["FIELD_EXECUTE", "FIELD_TRACK"],
      modules: {
        routeField: { enabled: true, scopeVersion: null },
        workforceHrm: { enabled: true, scopeVersion: null },
        workforce: {
          enabled: true,
          capabilityId: "workforce-hrm",
          release: { platform: "ANDROID", status: "NOT_CONFIGURED", maySubmitNewWorkforceActions: true },
          wireSchemas: {
            bootstrapResponse: { current: 1, supported: [1] },
            workdayRequest: { preferred: 5, supported: [1, 2, 3, 4, 5] },
            workdayResponse: { current: 1, supported: [1] },
            evidenceEnvelope: { preferred: 1, supported: [1] },
            siteTransitionRequest: { preferred: 1, supported: [1] },
          },
        },
        routes: { enabled: true, capabilityId: "route-field" },
      },
      policies: { canPlanOwnRoutes: true, canSelfPublishRoutes: false, workforce: { enabled: true } },
      routeTargetTypes: expect.arrayContaining([
        expect.objectContaining({ id: "doctors", direction: "DOCTOR" }),
        expect.objectContaining({ id: "pharmacies", direction: "PHARMACY" }),
      ]),
      sync: {
        horizon: "ACTIVE_FIELD_SCOPE",
        scopeVersion: null,
        configVersion: null,
        offlineHorizon: { routeDays: 7, terminalHistoryDays: 0 },
      },
      manifest: {
        version: 1,
        protocol: { min: 1, preferred: 1 },
        tenant: { id: ORG, timezone: "Asia/Baku" },
        principal: { id: AGENT, role: "AGENT" },
        modules: {
          routeField: { enabled: true, scopeVersion: null },
          workforceHrm: { enabled: true, scopeVersion: null },
          commercial: { enabled: false, scopeVersion: null },
        },
        policiesVersion: null,
      },
    })
  })

  it("returns a fail-closed forced-update response without changing legacy bootstrap status", async () => {
    vi.stubEnv("WORKFORCE_ANDROID_MIN_VERSION_CODE", "100")
    vi.stubEnv("WORKFORCE_ANDROID_RECOMMENDED_VERSION_CODE", "120")
    try {
      const oldClient = new NextRequest("http://localhost:3000/api/v1/mtm/mobile/bootstrap", {
        headers: {
          Authorization: "Bearer valid-token",
          "x-workforce-app-version-code": "99",
        },
      })
      const response = await GET(oldClient)
      const json = await response.json()

      expect(response.status).toBe(200)
      expect(json.data.modules.workforce.release).toMatchObject({
        policyVersion: "android-v1:100:120:open",
        status: "UPDATE_REQUIRED",
        clientVersionCode: 99,
        minimumVersionCode: 100,
        recommendedVersionCode: 120,
        maySubmitNewWorkforceActions: false,
        recovery: "DRAIN_THEN_UPDATE",
      })
      expect(json.data.policies.workforce.release).toEqual(json.data.modules.workforce.release)
    } finally {
      vi.unstubAllEnvs()
    }
  })

  it("hands the field app the CARTO basemap key of this build (audit B16)", async () => {
    vi.stubEnv("NEXT_PUBLIC_CARTO_BASEMAPS_API_KEY", " carto-test-key ")
    try {
      const json = await (await GET(request())).json()
      expect(json.data.maps).toEqual({ cartoBasemapsApiKey: "carto-test-key", basemap: { primary: "carto", backup: null } })
    } finally {
      vi.unstubAllEnvs()
    }
  })

  it("returns no map key when the build has none", async () => {
    vi.stubEnv("NEXT_PUBLIC_CARTO_BASEMAPS_API_KEY", "")
    try {
      const json = await (await GET(request())).json()
      expect(json.data.maps).toEqual({ cartoBasemapsApiKey: null, basemap: { primary: "carto", backup: null } })
    } finally {
      vi.unstubAllEnvs()
    }
  })

  // CARTO's free tiles may be cut off without warning; the deployment can
  // name a backup provider and make it the background without a release
  // (src/lib/mtm/basemap-provider.ts). The phone is told what the web is told.
  it("tells the field app the deployment's backup tile provider, and whether it is the background now", async () => {
    const url = "https://tiles.backup.example/{z}/{y}/{x}?token=browser-key"
    vi.stubEnv("NEXT_PUBLIC_CARTO_BASEMAPS_API_KEY", "carto-test-key")
    vi.stubEnv("MTM_BASEMAP_BACKUP_TILE_URL", url)
    vi.stubEnv("MTM_BASEMAP_BACKUP_TILE_ATTRIBUTION", "Powered by Backup")
    vi.stubEnv("MTM_BASEMAP_BACKUP_TILE_SIZE", "512")
    try {
      const waiting = await (await GET(request())).json()
      expect(waiting.data.maps).toEqual({
        cartoBasemapsApiKey: "carto-test-key",
        basemap: { primary: "carto", backup: { url, attribution: "Powered by Backup", tileSize: 512 } },
      })

      // Changed on the running server: the next answer says so, with no new build.
      vi.stubEnv("MTM_BASEMAP_PRIMARY", "backup")
      const moved = await (await GET(request())).json()
      expect(moved.data.maps.basemap.primary).toBe("backup")
      // The key older builds read is still there: they stay on CARTO and keep working.
      expect(moved.data.maps.cartoBasemapsApiKey).toBe("carto-test-key")
    } finally {
      vi.unstubAllEnvs()
    }
  })

  it("keeps an older APK on the v1 manifest while recording only a safe census observation", async () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => undefined)
    const legacy = new NextRequest("http://localhost:3000/api/v1/mtm/mobile/bootstrap", {
      headers: { Authorization: "Bearer valid-token", "x-field-apk-version": "1.0.0" },
    })

    const response = await GET(legacy)
    const json = await response.json()

    expect(response.status).toBe(200)
    expect(json.data.manifest.protocol).toEqual({ min: 1, preferred: 1 })
    expect(String(info.mock.calls.find(([prefix]) => prefix === "[mtm-mobile-apk-telemetry]")?.[1] ?? "")).toContain('"apkVersion":"1.0.0"')
  })

  it("adds the split manifest without changing legacy v1 sync fields", async () => {
    vi.mocked(resolveMobileAuth).mockResolvedValue({
      ...mobileAuth("AGENT"),
      tenantCapabilities: { routeField: false, workforceHrm: true },
    })
    vi.mocked(prisma.organization.findFirst).mockResolvedValue({
      id: ORG,
      name: "Mars",
      slug: "mars",
      plan: "enterprise",
      addons: [],
      features: ["mtm", "workforce-hrm"],
      modules: { mtm: true, "route-field": false, "workforce-hrm": true },
    } as never)

    const json = await (await GET(request())).json()

    expect(json.data.sync).toMatchObject({ horizon: "ACTIVE_FIELD_SCOPE", scopeVersion: null, configVersion: null })
    expect(json.data.manifest.modules).toEqual({
      routeField: { enabled: false, scopeVersion: null },
      workforceHrm: { enabled: true, scopeVersion: null },
      commercial: { enabled: false, scopeVersion: null },
    })
    expect(json.data.manifest.streams).toEqual(["workforce"])
  })

  it("advertises route sync v2 only for an exact enrolled device cohort", async () => {
    vi.mocked(prisma.mtmMobileSyncCohort.findFirst).mockImplementation(async (args) => (
      args.where.stream === "routes"
        ? { updatedAt: new Date("2026-08-28T12:00:00.000Z") } as never
        : null as never
    ))
    vi.mocked(prisma.mtmMobileSyncAgentScope.findUnique).mockResolvedValue({ scopeRevision: 4n } as never)

    const json = await (await GET(v2Request())).json()

    expect(json.data.sync).toMatchObject({ horizon: "ACTIVE_FIELD_SCOPE", scopeVersion: null, configVersion: null })
    expect(json.data.manifest).toMatchObject({
      protocol: { min: 1, preferred: 2 },
      syncV2: { routes: true, routesEpoch: "2026-08-28T12:00:00.000Z:routes:4" },
      media: { uploads: false, uploadsEpoch: null },
      modules: { routeField: { enabled: true, scopeVersion: "routes:4" } },
    })
  })

  it("advertises visits/tasks only for their own exact cohort and never reuses route scope", async () => {
    vi.mocked(prisma.mtmMobileSyncCohort.findFirst).mockImplementation(async (args) => {
      if (args.where.stream === "visits") return { updatedAt: new Date("2026-08-29T09:00:00.000Z") } as never
      if (args.where.stream === "tasks") return { updatedAt: new Date("2026-08-29T09:01:00.000Z") } as never
      return null as never
    })
    vi.mocked(prisma.mtmMobileSyncAgentScope.findUnique).mockImplementation(async (args) => ({
      scopeRevision: args.where.organizationId_stream_agentId.stream === "visits" ? 7n : 11n,
    } as never))

    const json = await (await GET(v2Request())).json()

    expect(json.data.manifest).toMatchObject({
      protocol: { min: 1, preferred: 2 },
      syncV2: {
        routes: false,
        routesEpoch: null,
        visits: true,
        visitsEpoch: "2026-08-29T09:00:00.000Z:visits:7",
        tasks: true,
        tasksEpoch: "2026-08-29T09:01:00.000Z:tasks:11",
      },
      modules: { routeField: { enabled: true, scopeVersion: null } },
    })
  })

  it("advertises active-workday v2 only for its exact workforce cohort", async () => {
    vi.mocked(prisma.mtmMobileSyncCohort.findFirst).mockImplementation(async (args) => (
      args.where.stream === "workforce"
        ? { updatedAt: new Date("2026-08-29T10:00:00.000Z") } as never
        : null as never
    ))
    vi.mocked(prisma.mtmMobileSyncAgentScope.findUnique).mockImplementation(async (args) => (
      args.where.organizationId_stream_agentId.stream === "workforce"
        ? { scopeRevision: 9n } as never
        : null as never
    ))

    const json = await (await GET(v2Request())).json()

    expect(json.data.manifest).toMatchObject({
      protocol: { min: 1, preferred: 2 },
      syncV2: {
        routes: false,
        visits: false,
        tasks: false,
        workforce: true,
        workforceEpoch: "2026-08-29T10:00:00.000Z:workforce:9",
      },
      modules: { workforceHrm: { enabled: true, scopeVersion: "workforce:9" } },
    })
  })

  it("advertises isolated media only for its own exact server cohort", async () => {
    vi.mocked(prisma.mtmMobileSyncCohort.findFirst).mockImplementation(async (args) => (
      args.where.stream === "media"
        ? { updatedAt: new Date("2026-08-28T13:00:00.000Z") } as never
        : null as never
    ))

    const json = await (await GET(v2Request())).json()

    expect(json.data.manifest).toMatchObject({
      protocol: { min: 1, preferred: 1 },
      syncV2: { routes: false, routesEpoch: null },
      media: { uploads: true, uploadsEpoch: "2026-08-28T13:00:00.000Z:media" },
    })
  })

  it("advertises GPS batching only for its own exact server cohort", async () => {
    vi.mocked(prisma.mtmMobileSyncCohort.findFirst).mockImplementation(async (args) => (
      args.where.stream === "gps"
        ? { updatedAt: new Date("2026-08-28T14:00:00.000Z") } as never
        : null as never
    ))

    const json = await (await GET(v2Request())).json()

    expect(json.data.manifest).toMatchObject({
      protocol: { min: 1, preferred: 2 },
      syncV2: { routes: false, routesEpoch: null },
      gps: { batches: true, batchesEpoch: "2026-08-28T14:00:00.000Z:gps" },
      media: { uploads: false, uploadsEpoch: null },
    })
  })

  it("fails safe to the v1 manifest while an additive v2 table is not deployed yet", async () => {
    vi.mocked(prisma.mtmMobileSyncCohort.findFirst).mockRejectedValue({ code: "P2021" } as never)

    const response = await GET(v2Request())
    const json = await response.json()

    expect(response.status).toBe(200)
    expect(json.data.manifest).toMatchObject({
      protocol: { min: 1, preferred: 1 },
      syncV2: { routes: false, routesEpoch: null },
      gps: { batches: false, batchesEpoch: null },
      media: { uploads: false, uploadsEpoch: null },
      modules: { routeField: { enabled: true, scopeVersion: null } },
    })
  })

  it("returns a split HRM-only manifest without route data and retains the workday query", async () => {
    vi.mocked(resolveMobileAuth).mockResolvedValue({
      ...mobileAuth("AGENT"),
      tenantCapabilities: { routeField: false, workforceHrm: true },
    })
    vi.mocked(prisma.organization.findUnique).mockResolvedValue({
      plan: "enterprise",
      addons: [],
      features: ["workforce-hrm"],
      modules: { "workforce-hrm": true },
      settings: {},
    } as never)
    vi.mocked(prisma.organization.findFirst).mockResolvedValue({
      id: ORG,
      name: "Mars",
      slug: "mars",
      plan: "enterprise",
      addons: [],
      features: ["workforce-hrm"],
      modules: { mtm: false, "route-field": false, "workforce-hrm": true },
    } as never)

    const response = await GET(request())
    const json = await response.json()

    expect(response.status).toBe(200)
    expect(json.data.modules).toMatchObject({
      routeField: { enabled: false },
      workforceHrm: { enabled: true },
      routes: { enabled: false },
      workforce: { enabled: true },
    })
    expect(json.data.routeTargetTypes).toEqual([])
    expect(json.data.sync.streams).toBeUndefined()
    expect(json.data.permissions).toEqual(["WORKTIME_SELF_READ", "WORKTIME_SELF_MUTATE"])
    expect(json.data.sync.streams).toBeUndefined()
    expect(prisma.mtmAgentWorkday.findFirst).toHaveBeenCalledTimes(1)
  })

  it("lets a manager discover self-location sharing without granting field tracking", async () => {
    vi.mocked(resolveMobileAuth).mockResolvedValue(mobileAuth("MANAGER"))
    vi.mocked(prisma.mtmAgent.findFirst).mockResolvedValue({
      id: AGENT,
      name: "Manager",
      email: "manager@example.test",
      role: "MANAGER",
      canPlanOwnRoutes: false,
      canSelfPublishRoutes: false,
    } as never)

    const json = await (await GET(request())).json()
    expect(json.data.capabilities).toEqual(["TEAM_READ", "TEAM_DECIDE", "SELF_LOCATION_SHARE"])
    expect(json.data.capabilities).not.toContain("FIELD_TRACK")
  })

  it("fails closed when the principal or tenant is inactive", async () => {
    vi.mocked(prisma.organization.findFirst).mockResolvedValue(null)
    expect((await GET(request())).status).toBe(403)
  })

  it("reports the photo watermark as off for a tenant that never configured it", async () => {
    // The plaque burns a customer name and GPS into the image itself, so the
    // default must be off — a tenant has to opt in, never inherit it silently.
    const json = await (await GET(request())).json()
    expect(json.data.policies).toMatchObject({
      photoWatermark: false,
      canPlanOwnRoutes: true,
      canSelfPublishRoutes: false,
      workforce: { enabled: true },
    })
  })

  it("reports the photo watermark as on once the tenant enables it", async () => {
    vi.mocked(prisma.mtmSetting.findMany).mockResolvedValue([
      { key: "photoWatermarkEnabled", value: "true" },
    ] as never)
    const json = await (await GET(request())).json()
    expect(json.data.policies).toMatchObject({
      photoWatermark: true,
      canPlanOwnRoutes: true,
      canSelfPublishRoutes: false,
      workforce: { enabled: true },
    })
  })

  it("reports field contacts as enabled for a tenant that never configured the switch", async () => {
    const json = await (await GET(request())).json()
    expect(json.data.policies.fieldContactsEnabled).toBe(true)
    // The app shows «вернуться к работе» only where the server says it can answer the tap.
    expect(json.data.policies.workdayReturn).toBe(true)
    expect(json.data.routeTargetTypes.map((target: { direction: string }) => target.direction)).toContain("DOCTOR")
    // UI visibility only: the contact stream stays advertised either way.
    expect(json.data.sync.streams).toContain("contacts")
  })

  it("reports field contacts as disabled once an administrator turns them off", async () => {
    vi.mocked(prisma.mtmSetting.findMany).mockResolvedValue([
      { key: "fieldContactsEnabled", value: false },
    ] as never)
    const json = await (await GET(request())).json()
    expect(json.data.policies.fieldContactsEnabled).toBe(false)
    expect(json.data.policies).toMatchObject({ photoWatermark: false, canPlanOwnRoutes: true })
    expect(json.data.sync.streams).toContain("contacts")
    // Planning categories are independent from the full contacts directory.
    const directions = json.data.routeTargetTypes.map((target: { direction: string }) => target.direction)
    expect(directions).toContain("DOCTOR")
    expect(directions).toContain("PHARMACY")
  })

  it("sends the organization's check-in zone as check-in enforces it", async () => {
    expect((await (await GET(request())).json()).data.policies.checkInGeofenceRadiusMeters).toBe(100)

    vi.mocked(prisma.mtmSetting.findMany).mockResolvedValue([{ key: "geofenceRadius", value: 250 }] as never)
    expect((await (await GET(request())).json()).data.policies.checkInGeofenceRadiusMeters).toBe(250)

    // Clamped like check-in: a stored 50000 is enforced as 10000.
    vi.mocked(prisma.mtmSetting.findMany).mockResolvedValue([{ key: "geofenceRadius", value: 50000 }] as never)
    expect((await (await GET(request())).json()).data.policies.checkInGeofenceRadiusMeters).toBe(10000)
  })

  it("reports pharmacy promotions as enabled for a tenant that never configured the switch", async () => {
    const json = await (await GET(request())).json()
    expect(json.data.policies.pharmacyPromotionsEnabled).toBe(true)
  })

  it("reports pharmacy promotions as disabled once an administrator turns them off", async () => {
    vi.mocked(prisma.mtmSetting.findMany).mockResolvedValue([
      { key: "pharmacyPromotionsEnabled", value: false },
    ] as never)
    const json = await (await GET(request())).json()
    expect(json.data.policies.pharmacyPromotionsEnabled).toBe(false)
    // Independent of the contacts switch and of route planning.
    expect(json.data.policies).toMatchObject({ fieldContactsEnabled: true, canPlanOwnRoutes: true })
  })

  it("sends the client classes the tenant grades with, A–D for one that never chose", async () => {
    const classes = async () => (await (await GET(request())).json()).data.policies.contactClasses
    expect(await classes()).toEqual(["A", "B", "C", "D"])

    // Stored in whatever order the settings form sent; delivered in the order
    // the web card offers them, so the app and the web list the same sequence.
    vi.mocked(prisma.mtmSetting.findMany).mockResolvedValue([
      { key: "contactClasses", value: ["VIP", "C", "A", "B"] },
    ] as never)
    expect(await classes()).toEqual(["A", "B", "C", "VIP"])

    // A damaged setting must not leave the app with nothing to choose from.
    vi.mocked(prisma.mtmSetting.findMany).mockResolvedValue([
      { key: "contactClasses", value: ["Z"] },
    ] as never)
    expect(await classes()).toEqual(["A", "B", "C", "D"])
  })

  it("sends the tenant's specialties, so «Yeni həkim» picks one instead of typing it", async () => {
    vi.mocked(prisma.mtmSetting.findMany).mockResolvedValue([
      { key: "contactSpecialties", value: ["Terapevt", "Kardioloq", "Nevropatoloq"] },
    ] as never)
    const specialties = (await (await GET(request())).json()).data.policies.contactSpecialties
    expect(specialties).toEqual(expect.arrayContaining(["Terapevt", "Kardioloq", "Nevropatoloq"]))
    expect(specialties).toHaveLength(3)
  })

  it("tells the app which functions the organization allows its agents", async () => {
    const permissions = async () => (await (await GET(request())).json()).data.policies.agentPermissions
    // Nothing configured: exactly what agents could do before the matrix existed.
    expect(await permissions()).toEqual({
      teamSchedule: false,
      contactCreateRequest: true,
      contactChangeRequest: true,
      customerCreateRequest: true,
      customerLocationRequest: true,
      checkInOutsideZone: false,
      taskSelfCreate: true,
      taskSelfRecurring: true,
    })

    vi.mocked(prisma.mtmSetting.findMany).mockResolvedValue([
      { key: "agentContactCreateRequests", value: false },
      { key: "taskSelfCreate", value: false },
    ] as never)
    expect(await permissions()).toMatchObject({
      contactCreateRequest: false,
      contactChangeRequest: true,
      taskSelfCreate: false,
      // Recurring own tasks mean nothing without own tasks.
      taskSelfRecurring: false,
    })
  })

  it("advertises enabled attendance add-ons without claiming an enforcement policy", async () => {
    vi.mocked(resolveMobileAuth).mockResolvedValue({
      ...mobileAuth("AGENT"),
      tenantCapabilities: {
        routeField: true,
        workforceHrm: true,
        attendanceQr: true,
        attendanceDeviceTrust: true,
      },
    })

    vi.mocked(prisma.workforcePolicy.findMany).mockResolvedValue([{
      id: "attendance-policy-1",
      teamId: null,
      version: 4,
      status: "ACTIVE",
      name: "Attendance policy",
      effectiveFrom: new Date("2020-01-01T00:00:00.000Z"),
      effectiveTo: null,
      activatedAt: new Date("2020-01-01T00:00:00.000Z"),
      retiredAt: null,
      definition: {
        attendance: {
          enforcementVersion: 1,
          location: { requiredActions: ["START", "FINISH"] },
          qr: { requiredActions: ["START"] },
          deviceTrust: {
            requiredActions: ["START", "FINISH"],
          },
        },
      },
      definitionHash: "a".repeat(64),
    }] as never)

    const json = await (await GET(request())).json()

    expect(json.data.modules.workforce.attendance).toEqual({
      qrEnabled: true,
      deviceTrustEnabled: true,
      status: "ACTIVE",
      enforcementVersion: 1,
      configVersion: `attendance-policy-1:4:${"a".repeat(64)}`,
      locationRequiredActions: ["START", "FINISH"],
      qrRequiredActions: ["START"],
      deviceTrustRequiredActions: ["START", "FINISH"],
      biometricRequiredActions: [],
      playIntegrityRequiredActions: [],
    })
    expect(json.data.policies.workforce.attendance).toEqual(json.data.modules.workforce.attendance)
  })

  it("fails closed in the manifest when an enabled attendance policy is malformed", async () => {
    vi.mocked(resolveMobileAuth).mockResolvedValue({
      ...mobileAuth("AGENT"),
      tenantCapabilities: {
        routeField: true,
        workforceHrm: true,
        attendanceQr: true,
        attendanceDeviceTrust: false,
      },
    })
    vi.mocked(prisma.workforcePolicy.findMany).mockResolvedValue([{
      id: "attendance-policy-invalid",
      teamId: null,
      version: 1,
      status: "ACTIVE",
      name: "Malformed attendance policy",
      effectiveFrom: new Date("2020-01-01T00:00:00.000Z"),
      effectiveTo: null,
      activatedAt: new Date("2020-01-01T00:00:00.000Z"),
      retiredAt: null,
      definition: { attendance: { enforcementVersion: 2 } },
      definitionHash: "b".repeat(64),
    }] as never)

    const json = await (await GET(request())).json()

    expect(json.data.modules.workforce.attendance).toEqual({
      qrEnabled: true,
      deviceTrustEnabled: false,
      status: "INVALID",
      enforcementVersion: null,
      configVersion: `attendance-policy-invalid:1:${"b".repeat(64)}`,
      locationRequiredActions: [],
      qrRequiredActions: [],
      deviceTrustRequiredActions: [],
      biometricRequiredActions: [],
      playIntegrityRequiredActions: [],
    })
  })

  it("fails closed when an active policy requires an attendance add-on the tenant lacks", async () => {
    vi.mocked(resolveMobileAuth).mockResolvedValue({
      ...mobileAuth("AGENT"),
      tenantCapabilities: {
        routeField: true,
        workforceHrm: true,
        attendanceQr: false,
        attendanceDeviceTrust: true,
      },
    })
    vi.mocked(prisma.workforcePolicy.findMany).mockResolvedValue([{
      id: "attendance-policy-mismatch",
      teamId: null,
      version: 2,
      status: "ACTIVE",
      name: "QR-required attendance policy",
      effectiveFrom: new Date("2020-01-01T00:00:00.000Z"),
      effectiveTo: null,
      activatedAt: new Date("2020-01-01T00:00:00.000Z"),
      retiredAt: null,
      definition: {
        attendance: { enforcementVersion: 1, qr: { requiredActions: ["START"] } },
      },
      definitionHash: "c".repeat(64),
    }] as never)

    const json = await (await GET(request())).json()

    expect(json.data.modules.workforce.attendance).toEqual({
      qrEnabled: false,
      deviceTrustEnabled: true,
      status: "INVALID",
      enforcementVersion: null,
      configVersion: `attendance-policy-mismatch:2:${"c".repeat(64)}`,
      locationRequiredActions: [],
      qrRequiredActions: [],
      deviceTrustRequiredActions: [],
      biometricRequiredActions: [],
      playIntegrityRequiredActions: [],
    })
  })

  it("fails closed in the manifest when a published policy remains after both add-ons are disabled", async () => {
    vi.mocked(resolveMobileAuth).mockResolvedValue({
      ...mobileAuth("AGENT"),
      tenantCapabilities: {
        routeField: true,
        workforceHrm: true,
        attendanceQr: false,
        attendanceDeviceTrust: false,
      },
    })
    vi.mocked(prisma.workforcePolicy.findMany).mockResolvedValue([{
      id: "attendance-policy-disabled",
      teamId: null,
      version: 3,
      status: "ACTIVE",
      name: "QR-required attendance policy",
      effectiveFrom: new Date("2020-01-01T00:00:00.000Z"),
      effectiveTo: null,
      activatedAt: new Date("2020-01-01T00:00:00.000Z"),
      retiredAt: null,
      definition: {
        attendance: { enforcementVersion: 1, qr: { requiredActions: ["START"] } },
      },
      definitionHash: "d".repeat(64),
    }] as never)

    const json = await (await GET(request())).json()

    expect(json.data.modules.workforce.attendance).toEqual({
      qrEnabled: false,
      deviceTrustEnabled: false,
      status: "INVALID",
      enforcementVersion: null,
      configVersion: `attendance-policy-disabled:3:${"d".repeat(64)}`,
      locationRequiredActions: [],
      qrRequiredActions: [],
      deviceTrustRequiredActions: [],
      biometricRequiredActions: [],
      playIntegrityRequiredActions: [],
    })
  })

  it("honestly hides self-planning when an administrator disables it for an agent", async () => {
    vi.mocked(prisma.mtmAgent.findFirst).mockResolvedValue({
      id: AGENT,
      name: "Agent",
      email: "agent@example.test",
      role: "AGENT",
      canPlanOwnRoutes: false,
      canSelfPublishRoutes: true,
    } as never)

    const json = await (await GET(request())).json()
    expect(json.data.policies.canPlanOwnRoutes).toBe(false)
    expect(json.data.policies.canSelfPublishRoutes).toBe(false)
  })

  // 2026-10-06: the grant on the agent's card is the whole rule. The
  // organization that hit this had never stored the old switch at all, and a
  // row left over from before must not take the grant away either.
  it.each([
    ["never stored", []],
    ["left over as off", [{ key: "routeSelfPublish", value: false }]],
  ])("advertises self-publishing on the manager's grant alone — old organization switch %s", async (_state, stored) => {
    vi.mocked(prisma.mtmAgent.findFirst).mockResolvedValue({
      id: AGENT,
      name: "Agent",
      email: "agent@example.test",
      role: "AGENT",
      canPlanOwnRoutes: true,
      canSelfPublishRoutes: true,
    } as never)
    vi.mocked(prisma.mtmSetting.findMany).mockResolvedValue(stored as never)

    const json = await (await GET(request())).json()

    expect(json.data.policies).toMatchObject({
      canPlanOwnRoutes: true,
      canSelfPublishRoutes: true,
    })
    expect(json.data.permissions).toContain("ROUTE_SELF_PUBLISH")
  })

  it("does not advertise self-publishing to an agent whose card lacks the grant", async () => {
    vi.mocked(prisma.mtmAgent.findFirst).mockResolvedValue({
      id: AGENT,
      name: "Agent",
      email: "agent@example.test",
      role: "AGENT",
      canPlanOwnRoutes: true,
      canSelfPublishRoutes: false,
    } as never)

    const json = await (await GET(request())).json()

    expect(json.data.policies.canSelfPublishRoutes).toBe(false)
    expect(json.data.permissions).not.toContain("ROUTE_SELF_PUBLISH")
  })

  it("restores a still-open shift from a previous tenant date", async () => {
    vi.mocked(prisma.mtmAgentWorkday.findFirst).mockResolvedValue({
      id: "workday-yesterday",
      workDate: new Date("2026-08-22T00:00:00.000Z"),
      status: "STARTED",
      startedAt: new Date("2026-08-22T05:00:00.000Z"),
      pausedAt: null,
      completedAt: null,
    } as never)

    const json = await (await GET(request())).json()

    expect(json.data.workday).toMatchObject({
      id: "workday-yesterday",
      status: "STARTED",
      completedAt: null,
    })
    expect(prisma.mtmAgentWorkday.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        organizationId: ORG,
        agentId: AGENT,
        OR: expect.arrayContaining([
          { status: { in: ["STARTED", "PAUSED"] } },
          expect.objectContaining({ workDate: expect.any(Date) }),
        ]),
      }),
    }))
  })

  it("tells the phone the latest mark of a still-open day, so «Günü bağla» cannot finish before it", async () => {
    // Owner's phone, 2026-10-18: 18:30 asked for a day with a break at 22:18.
    vi.mocked(prisma.mtmAgentWorkday.findFirst).mockResolvedValue({
      id: "workday-left-open",
      workDate: new Date("2026-08-22T00:00:00.000Z"),
      status: "STARTED",
      startedAt: new Date("2026-08-22T05:00:00.000Z"),
      pausedAt: null,
      completedAt: null,
    } as never)
    vi.mocked(prisma.mtmAgentWorkdayEvent.findFirst).mockResolvedValue({ occurredAt: new Date("2026-08-22T18:18:57.116Z") } as never)

    const json = await (await GET(request())).json()

    expect(json.data.workday).toMatchObject({ id: "workday-left-open", lastMarkAt: "2026-08-22T18:18:57.116Z" })
    expect(prisma.mtmAgentWorkdayEvent.findFirst).toHaveBeenCalledWith({
      where: { organizationId: ORG, agentId: AGENT, workdayId: "workday-left-open" },
      orderBy: { occurredAt: "desc" },
      select: { occurredAt: true },
    })
  })

  it("looks up today's shift by the stored date, not the tenant-midnight instant", async () => {
    vi.useFakeTimers({ toFake: ["Date"] })
    // 18:30 in Asia/Baku (UTC+4) on 2026-09-15.
    vi.setSystemTime(new Date("2026-09-15T14:30:00.000Z"))
    try {
      vi.mocked(prisma.mtmAgentWorkday.findFirst).mockResolvedValue({
        id: "workday-today",
        workDate: new Date("2026-09-15T00:00:00.000Z"),
        status: "COMPLETED",
        startedAt: new Date("2026-09-15T05:00:00.000Z"),
        pausedAt: null,
        completedAt: new Date("2026-09-15T10:23:00.000Z"),
      } as never)

      const json = await (await GET(request())).json()

      expect(json.data.workday).toMatchObject({ id: "workday-today", status: "COMPLETED" })
      const where = vi.mocked(prisma.mtmAgentWorkday.findFirst).mock.calls.at(-1)?.[0]?.where as { OR: Array<{ workDate?: Date }> }
      const byDate = where.OR.find((clause) => clause.workDate)
      // workday.ts writes `${workDateKey}T00:00:00.000Z`; 2026-09-14T20:00Z
      // would be read by the @db.Date column as the day before.
      expect(byDate?.workDate?.toISOString()).toBe("2026-09-15T00:00:00.000Z")
    } finally {
      vi.useRealTimers()
    }
  })

  it("advertises HRM-only mode without route UI data or route capability", async () => {
    vi.mocked(resolveMobileAuth).mockResolvedValue({
      ...mobileAuth("AGENT"),
      tenantCapabilities: { routeField: false, workforceHrm: true },
    })
    vi.mocked(prisma.organization.findFirst).mockResolvedValue({
      id: ORG,
      name: "Mars",
      slug: "mars",
      plan: "enterprise",
      addons: [],
      features: ["workforce-hrm"],
      modules: { mtm: false, "workforce-hrm": true },
    } as never)

    const json = await (await GET(request())).json()

    expect(json.data.modules).toMatchObject({
      workforce: { enabled: true },
      routes: { enabled: false },
    })
    expect(json.data.permissions).toEqual(["WORKTIME_SELF_READ", "WORKTIME_SELF_MUTATE"])
    expect(json.data.policies).toMatchObject({ canPlanOwnRoutes: false, workforce: { enabled: true } })
    expect(json.data.routeTargetTypes).toEqual([])
    expect(json.data.sync.streams).toBeUndefined()
  })

  it("preserves workday bootstrap data for an old MTM-only tenant", async () => {
    vi.mocked(resolveMobileAuth).mockResolvedValue({
      ...mobileAuth("AGENT"),
      tenantCapabilities: { routeField: true, workforceHrm: true },
    })
    vi.mocked(prisma.organization.findFirst).mockResolvedValue({
      id: ORG,
      name: "Mars",
      slug: "mars",
      plan: "enterprise",
      addons: [],
      features: ["mtm"],
      modules: { mtm: true },
    } as never)

    const json = await (await GET(request())).json()

    expect(json.data.modules).toMatchObject({
      workforce: { enabled: true },
      routes: { enabled: true },
    })
    expect(prisma.mtmAgentWorkday.findFirst).toHaveBeenCalledTimes(1)
  })

  it("returns only the agent's field-session workday after an explicit Routes-only split", async () => {
    vi.mocked(resolveMobileAuth).mockResolvedValue({
      ...mobileAuth("AGENT"),
      tenantCapabilities: { routeField: true, workforceHrm: false },
    })
    vi.mocked(prisma.organization.findFirst).mockResolvedValue({
      id: ORG,
      name: "Mars",
      slug: "mars",
      plan: "enterprise",
      addons: [],
      features: ["mtm"],
      modules: { mtm: true, "workforce-hrm": false },
    } as never)
    vi.mocked(prisma.mtmAgentWorkday.findFirst).mockResolvedValue({
      id: "route-session-1",
      workDate: new Date("2026-08-30T00:00:00.000Z"),
      status: "STARTED",
      startedAt: new Date("2026-08-30T08:00:00.000Z"),
      pausedAt: null,
      completedAt: null,
    } as never)

    const json = await (await GET(request())).json()

    expect(json.data.modules).toMatchObject({
      workforce: { enabled: false },
      routes: { enabled: true },
    })
    expect(json.data.permissions).toEqual(["ROUTE_SELF_READ", "ROUTE_EXECUTE", "ROUTE_SELF_PLAN"])
    expect(json.data.workday).toMatchObject({ id: "route-session-1", status: "STARTED" })
    expect(prisma.mtmAgentWorkday.findFirst).toHaveBeenCalledTimes(1)
  })
})
