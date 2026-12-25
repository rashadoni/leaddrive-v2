import { describe, expect, it, vi } from "vitest"
import {
  applyMtmWorkdayEvent,
  parseMtmWorkdayEvent,
  workforceAttendanceClaimReview,
} from "@/lib/mtm/workday"
import { WorkforceEvidenceEnvelopeSchema } from "@/lib/workforce/evidence-envelope"
import {
  evaluateWorkforceSnapshottedGeofence,
  WorkforceSnapshottedCircleGeofenceSchema,
} from "@/lib/workforce/geofence-evaluation"
import { assessWorkforceLocationEvidence } from "@/lib/workforce/location-evidence-policy"
import {
  workforceScheduledSnapshotSegment,
  workforceSnapshottedSegmentAt,
  workforceSnapshottedSiteGeofence,
} from "@/lib/workforce/snapshot-writer"
import { resolveWorkforceHistoricalTeamMembership } from "@/lib/workforce/team-membership"
import { calculateWorkforceTimesheetDay } from "@/lib/workforce/timesheet-calculation"
import { replayWorkforceWorkdayFacts } from "@/lib/workforce/workday-facts-replay"
import { makeMtmPrismaMock } from "./mocks/mtm-prisma"

const SCOPE = { organizationId: "org-leaddrive", agentId: "employee-1" }
const WORKDAY_ID = "workday-multi-site-1"
const WORKDAY_STARTED_AT = new Date("2026-08-30T05:00:00.000Z") // 09:00 Asia/Baku

const siteA = WorkforceSnapshottedCircleGeofenceSchema.parse({
  revisionId: "site-a-geofence-r1",
  kind: "CIRCLE",
  centerLatitude: 40.4093,
  centerLongitude: 49.8671,
  radiusMeters: 100,
})

const siteB = WorkforceSnapshottedCircleGeofenceSchema.parse({
  revisionId: "site-b-geofence-r1",
  kind: "CIRCLE",
  centerLatitude: 40.425,
  centerLongitude: 49.9,
  radiusMeters: 100,
})

const scheduledSegments = [
  { id: "segment-site-a", mode: "SITE", siteId: "site-a", startTime: "09:00", endTime: "12:00" },
  { id: "segment-travel", mode: "TRAVEL", siteId: null, startTime: "12:00", endTime: "14:00" },
  { id: "segment-site-b", mode: "SITE", siteId: "site-b", startTime: "14:00", endTime: "18:00" },
]

const snapshottedSites = [
  {
    id: "site-a",
    geofenceRevision: {
      id: "site-a-geofence-r1",
      kind: "CIRCLE",
      centerLatitude: 40.4093,
      centerLongitude: 49.8671,
      radiusMeters: 100,
    },
  },
  {
    id: "site-b",
    geofenceRevision: {
      id: "site-b-geofence-r1",
      kind: "CIRCLE",
      centerLatitude: 40.425,
      centerLongitude: 49.9,
      radiusMeters: 100,
    },
  },
]

function locationEvidence(input: {
  capturedAt: string
  latitude: number
  longitude: number
  accuracyMeters: number
}) {
  return WorkforceEvidenceEnvelopeSchema.parse({
    schemaVersion: 1,
    source: "LOCATION",
    capturedAt: input.capturedAt,
    operationReference: "operation-multi-site-0001",
    sessionReference: "session-multi-site-0001",
    deviceReference: "device-multi-site-0001",
    app: { platform: "ANDROID", version: "1.0.0", buildReference: "build-multi-site-0001" },
    location: {
      availability: "AVAILABLE",
      latitude: input.latitude,
      longitude: input.longitude,
      accuracyMeters: input.accuracyMeters,
      provider: "FUSED",
      isMock: false,
    },
    methodReference: null,
  })
}

describe("Workforce multi-site day scenario", () => {
  it("keeps Site A, travel and Site B facts separate while weak or wrong-site GPS remains reviewable", () => {
    const siteAArrival = locationEvidence({
      capturedAt: "2026-08-30T05:00:00.000Z",
      latitude: 40.4093,
      longitude: 49.8671,
      accuracyMeters: 10,
    })
    const wrongSiteAtB = locationEvidence({
      capturedAt: "2026-08-30T10:00:00.000Z",
      latitude: 40.4093,
      longitude: 49.8671,
      accuracyMeters: 10,
    })
    const weakGpsAtB = locationEvidence({
      capturedAt: "2026-08-30T10:00:00.000Z",
      latitude: 40.425,
      longitude: 49.9,
      accuracyMeters: 101,
    })

    expect(workforceScheduledSnapshotSegment(scheduledSegments, "segment-site-a")).toEqual({
      id: "segment-site-a", mode: "SITE", siteId: "site-a",
    })
    expect(workforceScheduledSnapshotSegment(scheduledSegments, "segment-travel")).toEqual({
      id: "segment-travel", mode: "TRAVEL", siteId: null,
    })
    expect(workforceScheduledSnapshotSegment(scheduledSegments, "segment-site-b")).toEqual({
      id: "segment-site-b", mode: "SITE", siteId: "site-b",
    })
    expect(workforceSnapshottedSegmentAt({
      workDate: new Date("2026-08-30T00:00:00.000Z"),
      timezone: "Asia/Baku",
      segments: scheduledSegments,
      occurredAt: new Date("2026-08-30T10:00:00.000Z"),
    })).toEqual({ id: "segment-site-b", mode: "SITE", siteId: "site-b" })
    expect(workforceSnapshottedSegmentAt({
      workDate: new Date("2026-08-30T00:00:00.000Z"),
      timezone: "Asia/Baku",
      segments: scheduledSegments,
      occurredAt: new Date("2026-08-30T09:00:00.000Z"),
    })).toEqual({ id: "segment-travel", mode: "TRAVEL", siteId: null })
    expect(workforceSnapshottedSiteGeofence(snapshottedSites, "site-b")).toEqual(siteB)

    expect(assessWorkforceLocationEvidence({
      evidence: siteAArrival,
      now: new Date("2026-08-30T05:01:00.000Z"),
    })).toMatchObject({ status: "ELIGIBLE_FOR_GEOFENCE", reasonCodes: ["LOCATION_READY_FOR_GEOFENCE"] })
    expect(evaluateWorkforceSnapshottedGeofence({ geofence: siteA, evidence: siteAArrival })).toMatchObject({
      verdict: "INSIDE",
      reasonCode: "INSIDE_WITH_ACCURACY",
    })

    expect(evaluateWorkforceSnapshottedGeofence({ geofence: siteB, evidence: wrongSiteAtB })).toMatchObject({
      verdict: "OUTSIDE",
      reasonCode: "OUTSIDE_WITH_ACCURACY",
    })
    expect(assessWorkforceLocationEvidence({
      evidence: weakGpsAtB,
      now: new Date("2026-08-30T10:01:00.000Z"),
    })).toMatchObject({
      status: "REVIEW_REQUIRED",
      reasonCodes: ["LOCATION_ACCURACY_EXCEEDED"],
    })
    expect(evaluateWorkforceSnapshottedGeofence({ geofence: siteB, evidence: weakGpsAtB })).toMatchObject({
      verdict: "UNKNOWN",
      reasonCode: "BOUNDARY_ACCURACY_OVERLAP",
    })

    const facts = replayWorkforceWorkdayFacts({
      workdayId: WORKDAY_ID,
      events: [
        { id: "start-site-a", type: "START", occurredAt: "2026-08-30T05:00:00.000Z" },
        { id: "travel-break", type: "PAUSE", occurredAt: "2026-08-30T09:00:00.000Z" },
        { id: "resume-site-b", type: "RESUME", occurredAt: "2026-08-30T10:00:00.000Z" },
        { id: "finish-site-b", type: "FINISH", occurredAt: "2026-08-30T14:00:00.000Z" },
      ],
    })
    const timesheet = calculateWorkforceTimesheetDay({
      asOf: "2026-08-30T14:00:00.000Z",
      schedule: {
        shiftSnapshotId: "shift-multi-site-r1",
        workDate: "2026-08-30",
        timezone: "Asia/Baku",
        plannedStartAt: "2026-08-30T05:00:00.000Z",
        plannedEndAt: "2026-08-30T14:00:00.000Z",
      },
      policySnapshot: {
        snapshotId: "policy-leaddrive-baku-r1",
        expectedWorkSeconds: 8 * 60 * 60,
        lateGraceSeconds: 15 * 60,
        undertimeToleranceSeconds: 0,
        overtimeThresholdSeconds: 15 * 60,
        longPauseThresholdSeconds: 60 * 60,
      },
      facts,
    })

    expect(timesheet).toMatchObject({
      status: "COMPLETED",
      fact: { workedSeconds: 8 * 60 * 60, pausedSeconds: 60 * 60 },
      deviations: { lateStartSeconds: 0, undertimeSeconds: 0, overtimeSeconds: 0, longPauseSeconds: 0 },
      exceptions: [],
    })
  })
})

// Exercise the preserved HRM engine and tenant-denial contracts after product
// withdrawal. Real shipped availability is covered separately without this
// fixture override in crm-workforce-withdrawal and workforce-withdrawal-access.
vi.mock("@/lib/crm-product-availability", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/crm-product-availability")>(),
  isCrmCapabilityAvailable: () => true,
}))
