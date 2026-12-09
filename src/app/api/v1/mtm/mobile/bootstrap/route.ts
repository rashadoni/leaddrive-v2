import { mayUseAttendanceSelf } from "@/lib/mtm/attendance-employee-contract"
import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { readOwnAttendanceBreakDay } from "@/lib/mtm/attendance-break-kinds"
import { withMobileRls } from "@/lib/with-mobile-rls"
import { getMtmSettings } from "@/lib/mtm-settings"
import { agentPermissionStates } from "@/lib/mtm/agent-permissions"
import { checkInGeofenceRadius } from "@/lib/mtm/check-in-geofence"
import {
  hasMobilePermission,
  mobileCapabilities,
  mobileFieldPermissions,
} from "@/lib/mtm/mobile-capabilities"
import { cartoBasemapsApiKey } from "@/lib/carto-basemap"
import { basemapProviderFromEnv } from "@/lib/mtm/basemap-provider"
import { routeTargetTypesForPlanning } from "@/lib/mtm/route-target-types"
import { buildMtmMobileCapabilityManifest } from "@/lib/mtm/mobile-capability-manifest"
import { buildMtmMobileOfflineGrant } from "@/lib/mtm/mobile-offline-grant"
import {
  MTM_MOBILE_SYNC_V2_ROUTE_STREAM,
  MTM_MOBILE_SYNC_V2_ROUTE_OFFLINE_HORIZON_DAYS,
  MTM_MOBILE_SYNC_V2_ROUTE_TERMINAL_HISTORY_DAYS,
  MTM_MOBILE_SYNC_V2_TASK_STREAM,
  MTM_MOBILE_SYNC_V2_VISIT_STREAM,
  MTM_MOBILE_SYNC_V2_WORKFORCE_STREAM,
  parseMobileSyncV2DeviceId,
  type MtmMobileSyncV2Stream,
} from "@/lib/mtm/mobile-sync-v2"
import { readMtmMobileMediaUploadPolicy } from "@/lib/mtm/mobile-media-guard"
import { readMtmMobileGpsBatchPilot } from "@/lib/mtm/mobile-gps-guard"
import { recordMtmMobileApkObservation } from "@/lib/mtm/mobile-sync-telemetry"
import { currentDateKey } from "@/lib/mtm/mobile-week"
import { isValidTimezone } from "@/lib/timezone"
import {
  workforceAttendancePolicyManifest,
  type WorkforceAttendanceAction,
} from "@/lib/workforce/attendance-policy"
import {
  resolveCurrentWorkforcePolicy,
  WorkforcePolicyResolutionError,
} from "@/lib/workforce/policy-resolution"
import {
  resolveWorkforceAndroidReleasePolicy,
  WORKFORCE_ANDROID_VERSION_CODE_HEADER,
} from "@/lib/workforce/mobile-release-policy"
import {
  WORKFORCE_MOBILE_BOOTSTRAP_SCHEMA_VERSION,
  WORKFORCE_MOBILE_SCHEMA_SUPPORT,
} from "@/lib/workforce/mobile-schema-support"

type MobileAttendanceManifest = {
  qrEnabled: boolean
  deviceTrustEnabled: boolean
  /** A client may act on requirements only while this is ACTIVE and version 1. */
  status: "NOT_CONFIGURED" | "ACTIVE" | "INVALID"
  enforcementVersion: 1 | null
  configVersion: string | null
  locationRequiredActions: WorkforceAttendanceAction[]
  qrRequiredActions: WorkforceAttendanceAction[]
  deviceTrustRequiredActions: WorkforceAttendanceAction[]
  biometricRequiredActions: WorkforceAttendanceAction[]
  playIntegrityRequiredActions: WorkforceAttendanceAction[]
}

function unconfiguredAttendanceManifest(input: {
  qrEnabled: boolean
  deviceTrustEnabled: boolean
}): MobileAttendanceManifest {
  return {
    ...input,
    status: "NOT_CONFIGURED",
    enforcementVersion: null,
    configVersion: null,
    locationRequiredActions: [],
    qrRequiredActions: [],
    deviceTrustRequiredActions: [],
    biometricRequiredActions: [],
    playIntegrityRequiredActions: [],
  }
}

/**
 * A mobile manifest makes the first-H5 UX honest without becoming an
 * authorization cache. Invalid or entitlement-mismatched policy material is
 * intentionally fail-closed for the client; the event endpoint independently
 * enforces the same policy inside its transaction.
 */
async function mobileAttendanceManifest(input: {
  organizationId: string
  agentId: string
  workDateKey: string
  workdayStartedAt: Date
  workforceEnabled: boolean
  qrEnabled: boolean
  deviceTrustEnabled: boolean
}): Promise<MobileAttendanceManifest> {
  const disabled = unconfiguredAttendanceManifest({
    qrEnabled: input.qrEnabled,
    deviceTrustEnabled: input.deviceTrustEnabled,
  })
  if (!input.workforceEnabled) return disabled

  let policy: Awaited<ReturnType<typeof resolveCurrentWorkforcePolicy>>
  try {
    policy = await resolveCurrentWorkforcePolicy(prisma, {
      organizationId: input.organizationId,
      agentId: input.agentId,
      workDate: input.workDateKey,
      workdayStartedAt: input.workdayStartedAt,
      resolutionAt: new Date(),
    })
  } catch (error) {
    if (error instanceof WorkforcePolicyResolutionError && error.code === "WORKFORCE_POLICY_MISSING") {
      return disabled
    }
    return { ...disabled, status: "INVALID" }
  }

  const configVersion = `${policy.id}:${policy.version}:${policy.definitionHash}`
  try {
    const attendance = workforceAttendancePolicyManifest(policy.definition)
    if (!attendance) return disabled

    const missingEntitlement = (
      (attendance.qrRequiredActions.length > 0 && !input.qrEnabled) ||
      (attendance.deviceTrustRequiredActions.length > 0 && !input.deviceTrustEnabled)
    )
    if (missingEntitlement) return { ...disabled, status: "INVALID", configVersion }

    return {
      qrEnabled: input.qrEnabled,
      deviceTrustEnabled: input.deviceTrustEnabled,
      status: "ACTIVE",
      enforcementVersion: attendance.enforcementVersion,
      configVersion,
      locationRequiredActions: attendance.locationRequiredActions,
      qrRequiredActions: attendance.qrRequiredActions,
      deviceTrustRequiredActions: attendance.deviceTrustRequiredActions,
      biometricRequiredActions: attendance.biometricRequiredActions,
      playIntegrityRequiredActions: attendance.playIntegrityRequiredActions,
    }
  } catch {
    return { ...disabled, status: "INVALID", configVersion }
  }
}

type StreamV2Pilot = { enrolled: boolean; scopeRevision: bigint; cohortEpoch: string | null }
type MediaUploadPilot = { enrolled: boolean; cohortEpoch: string | null }
type GpsBatchPilot = { enrolled: boolean; cohortEpoch: string | null }

function isMissingAdditiveV2Table(error: unknown): boolean {
  return !!error && typeof error === "object" && "code" in error
    && (error as { code?: unknown }).code === "P2021"
}

/**
 * Keep bootstrap safe through the schema-first rolling-deploy interval. A
 * temporarily older database simply advertises v1; it must not take down
 * login/bootstrap for installed APKs. All other errors remain observable and
 * fail normally rather than silently enrolling a device without a cohort.
 */
async function readStreamV2Pilot(input: {
  organizationId: string
  agentId: string
  deviceId: string | null
  now: Date
  stream: MtmMobileSyncV2Stream
}): Promise<StreamV2Pilot> {
  if (!input.deviceId) return { enrolled: false, scopeRevision: BigInt(0), cohortEpoch: null }
  try {
    const [cohort, scope] = await Promise.all([
      prisma.mtmMobileSyncCohort.findFirst({
        where: {
          organizationId: input.organizationId,
          stream: input.stream,
          agentId: input.agentId,
          deviceId: input.deviceId,
          enabled: true,
          OR: [{ expiresAt: null }, { expiresAt: { gt: input.now } }],
        },
        select: { updatedAt: true },
      }),
      prisma.mtmMobileSyncAgentScope.findUnique({
        where: {
          organizationId_stream_agentId: {
            organizationId: input.organizationId,
            stream: input.stream,
            agentId: input.agentId,
          },
        },
        select: { scopeRevision: true },
      }),
    ])
    return {
      enrolled: !!cohort,
      scopeRevision: scope?.scopeRevision ?? BigInt(0),
      cohortEpoch: cohort?.updatedAt.toISOString() ?? null,
    }
  } catch (error) {
    if (isMissingAdditiveV2Table(error)) return { enrolled: false, scopeRevision: BigInt(0), cohortEpoch: null }
    throw error
  }
}

async function readMediaUploadPilot(input: {
  organizationId: string
  agentId: string
  deviceId: string | null
  now: Date
}): Promise<MediaUploadPilot> {
  const policy = await readMtmMobileMediaUploadPolicy({
    auth: { orgId: input.organizationId, agentId: input.agentId },
    deviceId: input.deviceId,
    now: input.now,
  })
  return { enrolled: policy.isolated, cohortEpoch: policy.cohortEpoch }
}

async function readGpsBatchPilot(input: {
  organizationId: string
  agentId: string
  deviceId: string | null
  now: Date
}): Promise<GpsBatchPilot> {
  const pilot = await readMtmMobileGpsBatchPilot({
    auth: { orgId: input.organizationId, agentId: input.agentId },
    deviceId: input.deviceId,
    now: input.now,
  })
  return { enrolled: pilot.enrolled, cohortEpoch: pilot.cohortEpoch }
}

/**
 * GET /api/v1/mtm/mobile/bootstrap
 *
 * The first authenticated mobile contract after login. Legacy v1 sync fields
 * remain deliberately null; a real revision is advertised only inside the
 * additive manifest for an exact v2 route-pilot cohort. Clients must treat a
 * null version as "legacy/unversioned", never as "cache is current".
 */
export const GET = withMobileRls(async (req, auth) => {
  try {
    const deviceId = parseMobileSyncV2DeviceId(req.headers.get("x-field-device-id"))
    const now = new Date()
    const [agent, organization, settings, routeSyncV2Pilot, visitV2Pilot, taskV2Pilot, workforceV2Pilot, gpsBatchPilot, mediaUploadPilot] = await Promise.all([
      prisma.mtmAgent.findFirst({
        where: { id: auth.agentId, organizationId: auth.orgId, status: "ACTIVE" },
        select: {
          id: true,
          name: true,
          email: true,
          role: true,
          attendanceParticipant: true,
          attendanceExcluded: true,
          canPlanOwnRoutes: true,
          canSelfPublishRoutes: true,
        },
      }),
      prisma.organization.findFirst({
        where: { id: auth.orgId, isActive: true },
        select: {
          id: true,
          name: true,
          slug: true,
          plan: true,
          addons: true,
          features: true,
          modules: true,
        },
      }),
      getMtmSettings(auth.orgId),
      // An absent device header keeps old APK bootstrap behavior exactly as it
      // was. A valid header still has no power by itself: both this manifest
      // advertisement and the v2 endpoint independently require this exact
      // server-owned agent/device cohort row.
      readStreamV2Pilot({
        organizationId: auth.orgId,
        agentId: auth.agentId,
        deviceId,
        now,
        stream: MTM_MOBILE_SYNC_V2_ROUTE_STREAM,
      }),
      readStreamV2Pilot({
        organizationId: auth.orgId,
        agentId: auth.agentId,
        deviceId,
        now,
        stream: MTM_MOBILE_SYNC_V2_VISIT_STREAM,
      }),
      readStreamV2Pilot({
        organizationId: auth.orgId,
        agentId: auth.agentId,
        deviceId,
        now,
        stream: MTM_MOBILE_SYNC_V2_TASK_STREAM,
      }),
      readStreamV2Pilot({
        organizationId: auth.orgId,
        agentId: auth.agentId,
        deviceId,
        now,
        stream: MTM_MOBILE_SYNC_V2_WORKFORCE_STREAM,
      }),
      readGpsBatchPilot({
        organizationId: auth.orgId,
        agentId: auth.agentId,
        deviceId,
        now,
      }),
      readMediaUploadPilot({
        organizationId: auth.orgId,
        agentId: auth.agentId,
        deviceId,
        now,
      }),
    ])

    if (!agent || !organization) {
      return NextResponse.json({ error: "Mobile principal is no longer active" }, { status: 403 })
    }
    if (!auth.tenantCapabilities.routeField && !auth.tenantCapabilities.workforceHrm && auth.tenantCapabilities.personnel !== true) {
      return NextResponse.json({
        success: false,
        code: "TENANT_CAPABILITY_DISABLED",
        capabilityId: null,
        error: "Route & Field, Workforce HRM or Personnel is not enabled for this tenant.",
      }, { status: 403 })
    }

    const timezone = isValidTimezone(settings.timezone) ? settings.timezone : "UTC"
    // The mobile auth resolver read these entitlements together with token
    // revocation. Reuse that snapshot for both legacy bootstrap fields and
    // the additive manifest so a capability transition cannot split them.
    const routeFieldEnabled = auth.tenantCapabilities.routeField
    const workforceEnabled = auth.tenantCapabilities.workforceHrm
    const canPlanOwnRoutes = routeFieldEnabled
      && hasMobilePermission(auth.role, "ROUTE_SELF_PLAN")
      && (agent.role !== "AGENT" || agent.canPlanOwnRoutes)
    // Publishing remains manager-controlled unless this specific field agent
    // was granted it on their card (canPublishMtmRoute).
    const canSelfPublishRoutes = routeFieldEnabled && (["ADMIN", "MANAGER", "SUPERVISOR"].includes(agent.role) || (
      canPlanOwnRoutes
      && agent.canSelfPublishRoutes === true
    ))
    const permissions = mobileFieldPermissions(auth.role, {
      routeField: routeFieldEnabled,
      workforceHrm: workforceEnabled,
      canPlanOwnRoutes,
      canSelfPublishRoutes,
    })
    const manifest = buildMtmMobileCapabilityManifest({
      organization,
      auth,
      timezone,
      routeSyncV2Pilot,
      visitSyncV2Pilot: visitV2Pilot,
      taskSyncV2Pilot: taskV2Pilot,
      workforceSyncV2Pilot: workforceV2Pilot,
      gpsBatchPilot,
      mediaUploadPilot,
    })
    // All supported Field clients call bootstrap. This provides the S7 fleet
    // census without storing client state or withholding the v1 contract from
    // an old APK. The telemetry helper hashes tenant/principal identifiers and
    // rejects unsafe version strings before logging.
    const buildSha = req.headers.get("x-workforce-app-build")
    const platform = req.headers.get("x-workforce-client-platform")
    const deviceClass = req.headers.get("x-workforce-device-class")
    recordMtmMobileApkObservation({
      organizationId: auth.orgId,
      agentId: auth.agentId,
      apkVersion: req.headers.get("x-workforce-app-version") ?? req.headers.get("x-field-apk-version"),
      protocolPreferred: manifest.protocol.preferred,
      cohorts: {
        routes: manifest.syncV2.routes,
        visits: manifest.syncV2.visits,
        tasks: manifest.syncV2.tasks,
        workforce: manifest.syncV2.workforce,
        gps: manifest.gps.batches,
        media: manifest.media.uploads,
      },
      ...(buildSha || platform || deviceClass
        ? { diagnostics: { buildSha, platform, deviceClass } }
        : {}),
    })
    const date = currentDateKey(now, timezone)
    // workDate is a @db.Date written as `${workDateKey}T00:00:00.000Z`
    // (lib/mtm/workday.ts). The tenant-midnight instant from
    // localDateKeyToUtc is the previous UTC day in Asia/Baku, so today's
    // finished shift never matched and the app offered START again, which the
    // server refused with MTM_WORKDAY_ALREADY_EXISTS (Redmi Pad SE, 2026-09-15).
    const todayWorkDate = new Date(`${date}T00:00:00.000Z`)
    // A Route Field agent needs only their own field-session boundary to
    // start a route and transmit GPS. This is deliberately narrower than the
    // Workforce module: it does not expose a workforce stream, attendance
    // policy, requests, timesheets, or team data. When Workforce is enabled
    // its stricter read permission continues to provide the same canonical
    // workday projection.
    // Own attendance (marks and requests, for office staff only) is the
    // Personnel module, sold apart from routes since 2026-10-14. A field
    // agent's day is still its Route & Field session.
    const attendanceSelf = auth.tenantCapabilities.personnel === true && mayUseAttendanceSelf(auth.role, settings.attendanceEnabled, agent.attendanceParticipant, agent.attendanceExcluded)
    const fieldSessionEnabled = auth.role === "AGENT" ? routeFieldEnabled : attendanceSelf
    // A field agent is outside HR accounting (owner, 2026-10-14; 2026-10-20:
    // «у полевого агента всё кадровое убрать совсем»): no mark envelope,
    // location consent, phone approval or branch QR, and no own requests —
    // mayUseAttendanceSelf already says no to AGENT. Its "Start day" is the
    // field session above.
    const attendanceMarks = attendanceSelf && auth.role !== "AGENT"
    const workday = fieldSessionEnabled || (workforceEnabled && hasMobilePermission(auth.role, "WORKTIME_SELF_READ"))
      ? await prisma.mtmAgentWorkday.findFirst({
          where: {
            organizationId: auth.orgId,
            agentId: auth.agentId,
            // A shift may remain open past tenant midnight (for example after a
            // lost connection). Returning only today's row made the app forget
            // that shift and offer a second START which the server then rejected.
            // Include the current local date for completed-day history, but always
            // keep a still-open STARTED/PAUSED shift visible for remediation.
            OR: [
              { status: { in: ["STARTED", "PAUSED"] } },
              { workDate: todayWorkDate },
            ],
          },
          orderBy: { startedAt: "desc" },
          select: { id: true, workDate: true, status: true, startedAt: true, pausedAt: true, completedAt: true },
      })
      : null
    // An open day's latest mark. «Günü bağla» on a day left open from an
    // earlier date asks for the finish; no finish can precede a mark the day
    // already has (owner's phone, 2026-10-18: 18:30 for a day with a break at
    // 22:18). The phone says so before anything is sent.
    const workdayLastMark = workday && workday.status !== "COMPLETED"
      ? await prisma.mtmAgentWorkdayEvent.findFirst({
          where: { organizationId: auth.orgId, agentId: auth.agentId, workdayId: workday.id },
          orderBy: { occurredAt: "desc" },
          select: { occurredAt: true },
        })
      : null
    // Kinds of a break, when the company asks for them (owner, 2026-11-04): the
    // list, today's minutes of each and the kind of the break going on now.
    // Older APKs ignore the key and keep «Fasilə» as one tap.
    const attendanceBreaks = attendanceMarks ? await readOwnAttendanceBreakDay(prisma, { organizationId: auth.orgId, agentId: auth.agentId }, workday?.id ?? null) : null
    const qrEnabled = workforceEnabled && auth.tenantCapabilities.attendanceQr === true
    const deviceTrustEnabled = workforceEnabled && auth.tenantCapabilities.attendanceDeviceTrust === true
    const attendance = await mobileAttendanceManifest({
      organizationId: auth.orgId,
      agentId: auth.agentId,
      workDateKey: workday?.workDate.toISOString().slice(0, 10) ?? date,
      workdayStartedAt: workday?.startedAt ?? new Date(),
      workforceEnabled,
      qrEnabled,
      deviceTrustEnabled,
    })
    const workforceRelease = resolveWorkforceAndroidReleasePolicy({
      workforceEnabled,
      clientVersionCode: req.headers.get(WORKFORCE_ANDROID_VERSION_CODE_HEADER),
    })

    return NextResponse.json({
      success: true,
      data: {
        schemaVersion: WORKFORCE_MOBILE_BOOTSTRAP_SCHEMA_VERSION,
        protocol: { min: 1, preferred: 1 },
        tenant: { id: organization.id, name: organization.name, slug: organization.slug },
        principal: { id: agent.id, name: agent.name, email: agent.email, role: agent.role },
        // `capabilities` remains for legacy APKs. New clients use the split
        // modules and granular permissions below.
        capabilities: mobileCapabilities(auth.role),
        permissions,
        modules: {
          routeField: { enabled: routeFieldEnabled, scopeVersion: null },
          workforceHrm: { enabled: workforceEnabled, scopeVersion: null },
          workforce: {
            enabled: workforceEnabled,
            capabilityId: "workforce-hrm",
            configVersion: attendance.configVersion,
            cursor: null,
            attendance,
            release: workforceRelease,
            wireSchemas: WORKFORCE_MOBILE_SCHEMA_SUPPORT,
          },
          routes: {
            enabled: routeFieldEnabled,
            capabilityId: "route-field",
            configVersion: null,
          },
        },
        timezone,
        // Tenant policies the field app must obey. Server-authoritative: the
        // app has no local override, so a tenant that turns the plaque off
        // cannot have it reappear from a stale build's default.
        policies: {
          photoWatermark: routeFieldEnabled ? settings.photoWatermarkEnabled : false,
          // The server remains the enforcement point; this is an honest UI
          // capability so a field agent never sees a route-planning action
          // that their administrator has turned off.
          canPlanOwnRoutes,
          canSelfPublishRoutes,
          // UI visibility only. OFF hides the app's contact screens; the
          // contact stream and APIs keep working so visits never lose the
          // contact they reference. Older APKs ignore the key and keep showing
          // contacts, which is the safe side of this switch.
          fieldContactsEnabled: settings.fieldContactsEnabled !== false,
          // Same contract for pharmacy promotions: OFF hides the app's promotion
          // screens and entry points; promotion APIs keep answering and older
          // APKs keep showing them.
          pharmacyPromotionsEnabled: settings.pharmacyPromotionsEnabled !== false,
          // The classes this tenant grades clients with (A, B, C, VIP…), in the
          // order the web card offers them. The app listed a hard-coded A–D, so
          // an agent of a tenant grading "A, B, C, VIP" could not propose VIP.
          // Never empty (getMtmSettings coerces it). Older APKs ignore the key
          // and keep their A–D.
          contactClasses: settings.contactClasses,
          // The tenant's specialties, as the web card offers them: «Yeni həkim»
          // picks the doctor's specialty from this list (owner 2026-12-09, Saida
          // typed «Ter» and got no «Terapevt»). Older APKs ignore the key and
          // keep their free text.
          contactSpecialties: settings.contactSpecialties,
          // "What an agent may do" — the organization's switches, one boolean
          // per function (src/lib/mtm/agent-permissions.ts). UI visibility
          // only: every endpoint behind a switch refuses on its own. Older
          // APKs ignore the key and keep showing the entry points; the server
          // then answers MTM_AGENT_PERMISSION_DISABLED.
          agentPermissions: {
            ...agentPermissionStates(settings),
            // Own attendance. Not switches of the matrix: a field agent is
            // outside HR accounting and is sent false here (2026-10-14,
            // 2026-10-20). The office shell of the same app opens its
            // attendance screens from these keys; absent while Attendance is off.
            ...(settings.attendanceEnabled ? { attendanceRequests: attendanceSelf, attendanceWorkday: attendanceMarks, attendanceLocation: attendanceMarks, attendanceInstallation: attendanceMarks, ...(settings.attendanceBranchQrEnabled === true ? { attendanceBranchQr: attendanceMarks } : {}) } : {}),
          },
          ...(attendanceMarks ? { attendanceMarkVersion: 1 } : {}),
          ...(attendanceBreaks ? { attendanceBreakKinds: attendanceBreaks } : {}),
          ...(attendanceMarks && settings.attendanceBranchQrEnabled === true ? { attendanceBranchQrVersion: 1 } : {}),
          // This server lets an employee return to the workday they closed
          // earlier today (POST …/route-field/workday-return). Not a switch —
          // the owner removed the restriction for everyone on 2026-10-13 — but
          // the app shows the button only where the server says it can answer:
          // against a server from before this key the tap would be a 404.
          workdayReturn: true,
          // The organization's check-in zone, as check-in enforces it. The app
          // checked a hard-coded 100 m before sending and turned agents back at
          // 150 m when the zone was 250 m (Redmi Pad SE, 2026-09-15). A
          // customer's own radius still arrives with its route point.
          checkInGeofenceRadiusMeters: checkInGeofenceRadius(null, settings.geofenceRadius),
          workforce: {
            enabled: workforceEnabled,
            configVersion: attendance.configVersion,
            attendance,
            release: workforceRelease,
          },
        },
        // The same tenant-owned labels and data scopes drive both web and
        // mobile planners. The APK must never fall back to hard-coded
        // "doctor/pharmacy" buttons after an administrator changes them.
        // Planning categories remain administrator-owned even when the full
        // contacts directory is hidden; assigned doctors can still be routed.
        routeTargetTypes: routeFieldEnabled
          ? routeTargetTypesForPlanning(settings.routeTargetTypes)
          : [],
        sync: routeFieldEnabled ? {
          horizon: "ACTIVE_FIELD_SCOPE",
          scopeVersion: null,
          configVersion: null,
          streams: ["routes", "visits", "customers", "contacts", "tasks"],
          // This announces the approved device-cache policy without enabling
          // v2. The current v1 cache does not consume or act on this policy.
          offlineHorizon: {
            routeDays: MTM_MOBILE_SYNC_V2_ROUTE_OFFLINE_HORIZON_DAYS,
            terminalHistoryDays: MTM_MOBILE_SYNC_V2_ROUTE_TERMINAL_HISTORY_DAYS,
          },
        } : { horizon: "ACTIVE_FIELD_SCOPE", scopeVersion: null, configVersion: null },
        serverTime: now.toISOString(),
        // Explicit bounded permission to retain this installation's already
        // admitted field UI/drafts during transport failure. Missing on old
        // servers means no offline admission; it never authorizes a push.
        offlineGrant: buildMtmMobileOfflineGrant({ manifest, deviceId, now }),
        // Additive v1 field. Older APKs ignore it; newer APKs use it to avoid
        // disabled endpoints before the corresponding mutation is attempted.
        manifest,
        workday: workday ? { ...workday, ...(workdayLastMark ? { lastMarkAt: workdayLastMark.occurredAt } : {}) } : workday,
        // Field UX audit 2026-09-05, task B16: the app's GPS and live maps
        // render CARTO raster tiles in a WebView and showed "API KEY REQUIRED"
        // without a key. The key is the same browser-facing, referrer-bound
        // value the web maps use (src/lib/carto-basemap.ts); it is inlined at
        // build time, so older builds simply return null here.
        //
        // `basemap` is what the web maps are told as well (the deployment's
        // backup tile provider and whether it is the background now —
        // src/lib/mtm/basemap-provider.ts). An app build that knows the field
        // draws its maps from it; older builds read only the key above and
        // stay on CARTO.
        maps: {
          cartoBasemapsApiKey: routeFieldEnabled ? cartoBasemapsApiKey() : null,
          basemap: routeFieldEnabled ? basemapProviderFromEnv() : null,
        },
      },
    })
  } catch (error) {
    console.error("[MTM/mobile/bootstrap GET]", error)
    return NextResponse.json({ error: "Failed to load mobile bootstrap" }, { status: 500 })
  }
})
