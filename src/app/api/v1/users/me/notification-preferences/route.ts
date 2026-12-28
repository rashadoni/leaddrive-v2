import { MTM_ATTENDANCE_RISK_NOTIFICATION_KIND } from "@/lib/mtm/attendance-risk-notification"
import { readAttendanceFeature } from "@/lib/mtm/attendance-feature"
/**
 * GET  /api/v1/users/me/notification-preferences
 *   → { success: true, data: { sections: SectionRow[] } }
 *
 * PUT  /api/v1/users/me/notification-preferences
 *   body: { section: string, push?: boolean, types?: Record<string, boolean> }
 *   → { success: true, data: { section: SectionRow } }
 *   body: { taskEmails: boolean }
 *   → { success: true, data: { taskEmails: boolean } }
 *
 * `taskEmails` is the person's one switch for mail about tasks
 * (src/lib/notifications/task-emails.ts); GET returns it beside the sections.
 *
 * Accessibility-aware: sections the viewer's role+org-feature can't access are
 * returned with accessible=false (GET) and are rejected with 400 (PUT).
 * The stored prefs are merged into UserPreference.data.notificationPreferences,
 * preserving other keys (favorites/recents/etc.).
 */
import { NextResponse } from "next/server"
import { z } from "zod"
import { prisma } from "@/lib/prisma"
import { getOrgModuleContext } from "@/lib/api-auth"
import { withRlsSessionAuth } from "@/lib/with-rls"
import type { Role } from "@/lib/permissions"
import {
  NAV_GROUP_ORDER,
  kindsForSection,
} from "@/lib/notifications/taxonomy"
import { MTM_ATTENDANCE_REQUEST_NOTIFICATION_KIND } from "@/lib/mtm/attendance-request-notification"
import { canNotifySection } from "@/lib/notifications/access"
import {
  type NotificationPrefs,
  DEFAULT_SECTION_PUSH,
} from "@/lib/notifications/prefs"
import { TASK_EMAILS_KEY, taskEmailsOn } from "@/lib/notifications/task-emails"

const putSchema = z.object({
  section: z.string().min(1),
  push: z.boolean().optional(),
  types: z.record(z.string(), z.boolean()).optional(),
})

const taskEmailsSchema = z.object({ taskEmails: z.boolean() }).strict()

async function attendanceNotificationsEnabled(orgId: string) {
  return readAttendanceFeature(prisma, orgId)
}

/** Build one SectionRow from stored prefs + access ctx. */
function buildSectionRow(
  section: string,
  stored: NotificationPrefs,
  accessible: boolean,
  attendanceEnabled: boolean
) {
  const kinds = kindsForSection(section).filter((kind) => attendanceEnabled || (kind !== MTM_ATTENDANCE_REQUEST_NOTIFICATION_KIND && kind !== MTM_ATTENDANCE_RISK_NOTIFICATION_KIND))
  return {
    key: section,
    accessible,
    push: stored[section]?.push ?? DEFAULT_SECTION_PUSH[section] ?? false,
    types: kinds.map((k) => ({
      key: k,
      enabled: stored[section]?.types?.[k] ?? true,
    })),
  }
}

export const GET = withRlsSessionAuth(async (req, session) => {
  const { userId, orgId, role } = session

  try {
    const orgCtx = await getOrgModuleContext(orgId)
    const ctx = { role: role as Role, erpProfile: session.erpProfile, ...orgCtx }
    const attendanceEnabled = await attendanceNotificationsEnabled(orgId)

    const pref = await prisma.userPreference.findUnique({ where: { userId } })
    const stored: NotificationPrefs =
      ((pref?.data as { notificationPreferences?: NotificationPrefs } | null)?.notificationPreferences) ?? {}

    const sections = NAV_GROUP_ORDER.filter(
      (section) => kindsForSection(section).length > 0
    ).map((section) =>
      buildSectionRow(section, stored, canNotifySection(ctx, section), attendanceEnabled)
    )

    return NextResponse.json({ success: true, data: { sections, taskEmails: taskEmailsOn(pref?.data) } })
  } catch (e) {
    console.error("[notification-preferences GET]", e)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})

export const PUT = withRlsSessionAuth(async (req, session) => {
  const { userId, orgId, role } = session

  let body: unknown
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 })
  }

  // The switch for mail about tasks is the person's own and belongs to no section.
  const taskEmails = taskEmailsSchema.safeParse(body)
  if (taskEmails.success) {
    try {
      const existing = await prisma.userPreference.findUnique({ where: { userId } })
      const data = { ...((existing?.data as Record<string, unknown>) ?? {}), [TASK_EMAILS_KEY]: taskEmails.data.taskEmails }
      await prisma.userPreference.upsert({
        where: { userId },
        create: { userId, organizationId: orgId, data },
        update: { data },
      })
      return NextResponse.json({ success: true, data: { taskEmails: taskEmails.data.taskEmails } })
    } catch (e) {
      console.error("[notification-preferences PUT taskEmails]", e)
      return NextResponse.json({ error: "Internal server error" }, { status: 500 })
    }
  }

  const parsed = putSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Validation error", details: parsed.error.flatten() },
      { status: 400 }
    )
  }

  const { section, push, types } = parsed.data

  // FIX E: validate types keys against kindsForSection; reject unknown keys with 400.
  if (types !== undefined) {
    const validKinds = new Set(kindsForSection(section))
    const unknownKeys = Object.keys(types).filter((k) => !validKinds.has(k))
    if (unknownKeys.length > 0) {
      return NextResponse.json(
        {
          error: "Validation error",
          message: `Unknown notification type key(s): ${unknownKeys.join(", ")}. Valid keys for section "${section}": ${[...validKinds].join(", ") || "(none)"}`,
        },
        { status: 400 }
      )
    }
  }

  try {
    const orgCtx = await getOrgModuleContext(orgId)
    const ctx = { role: role as Role, erpProfile: session.erpProfile, ...orgCtx }
    const attendanceEnabled = await attendanceNotificationsEnabled(orgId)

    if (!canNotifySection(ctx, section)) {
      return NextResponse.json(
        { error: "Cannot set preferences for an inaccessible section" },
        { status: 400 }
      )
    }

    if (!attendanceEnabled && types && (MTM_ATTENDANCE_REQUEST_NOTIFICATION_KIND in types || MTM_ATTENDANCE_RISK_NOTIFICATION_KIND in types)) {
      return NextResponse.json({ error: "Cannot set preferences for an unavailable notification type" }, { status: 400 })
    }

    // Load current stored prefs to do a deep merge (preserve other data keys).
    const existing = await prisma.userPreference.findUnique({ where: { userId } })
    const existingData: Record<string, unknown> = (existing?.data as Record<string, unknown>) ?? {}
    const storedPrefs: NotificationPrefs =
      (existingData.notificationPreferences as NotificationPrefs) ?? {}

    // Merge: only overwrite what was provided in the body.
    const currentSection = storedPrefs[section] ?? {}
    const updatedSection: { push: boolean; types?: Record<string, boolean> } = {
      push: push !== undefined ? push : (currentSection.push ?? DEFAULT_SECTION_PUSH[section] ?? false),
      types: types !== undefined
        ? { ...(currentSection.types ?? {}), ...types }
        : currentSection.types,
    }

    const updatedPrefs: NotificationPrefs = {
      ...storedPrefs,
      [section]: updatedSection,
    }

    await prisma.userPreference.upsert({
      where: { userId },
      create: {
        userId,
        organizationId: orgId,
        data: {
          ...existingData,
          notificationPreferences: updatedPrefs,
        },
      },
      update: {
        data: {
          ...existingData,
          notificationPreferences: updatedPrefs,
        },
      },
    })

    const sectionRow = buildSectionRow(section, updatedPrefs, true, attendanceEnabled)
    return NextResponse.json({ success: true, data: { section: sectionRow } })
  } catch (e) {
    console.error("[notification-preferences PUT]", e)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})
