import { ATTENDANCE_EXPLANATION_NOTIFICATION_ENTITY, ATTENDANCE_EXPLANATION_NOTIFICATION_URL } from "@/lib/mtm/attendance-explanation-notification"
import { PERSONNEL_CERTIFICATE_NOTIFICATION_ENTITY, PERSONNEL_CERTIFICATE_NOTIFICATION_URL, PERSONNEL_DEADLINE_NOTIFICATION_ENTITY, PERSONNEL_DEADLINE_NOTIFICATION_URL, PERSONNEL_FILE_NOTIFICATION_ENTITY, PERSONNEL_HIRING_NOTIFICATION_ENTITY, personnelFileNotificationUrl, personnelHiringNotificationUrl } from "@/lib/mtm/personnel-notices"
import { attendanceReminderWebFilter } from "@/lib/mtm/attendance-reminder-notification"
import { ATTENDANCE_REMINDER_ENTITY, ATTENDANCE_REMINDER_URL } from "@/lib/mtm/attendance-reminder-contract"
import { MTM_ATTENDANCE_RISK_NOTIFICATION_ENTITY, MTM_ATTENDANCE_RISK_NOTIFICATION_URL } from "@/lib/mtm/attendance-risk-notification"
import { MTM_ATTENDANCE_REQUEST_NOTIFICATION_ENTITY, MTM_ATTENDANCE_REQUEST_NOTIFICATION_URL } from "@/lib/mtm/attendance-request-notification"
import { financeNoticePath } from "@/lib/finance/notice-paths"
import { EXPRESS_NOTICE_ENTITY, expressNoticeUrl } from "@/lib/notifications/erp-express-notice"
import { SUPPLY_NOTICE_ENTITY, SUPPLY_NOTICE_URL } from "@/lib/notifications/erp-supply-notice"
import { RESERVE_NOTICE_ENTITY, RESERVE_NOTICE_URL } from "@/lib/notifications/erp-reserve-notice"
import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { getOrgModuleContext } from "@/lib/api-auth"
import { withRls } from "@/lib/with-rls"
import { PAGE_SIZE } from "@/lib/constants"
import type { Role } from "@/lib/permissions"
import { ENTITY_TO_MODULE } from "@/lib/notifications/taxonomy"
import { canNotifyEntityType, entityTypeHiddenFromUser } from "@/lib/notifications/access"
import { effectiveHiddenModules } from "@/lib/user-module-access"
import {
  MTM_LOCATION_REQUEST_NOTIFICATION_ENTITY,
  MTM_LOCATION_REQUEST_NOTIFICATION_URL,
} from "@/lib/mtm/customer-location-request-notification"
import { MTM_CONTACT_CREATE_REQUEST_NOTIFICATION_ENTITY, MTM_CONTACT_CREATE_REQUEST_NOTIFICATION_URL } from "@/lib/mtm/contact-create-request-notification"
import {
  MTM_CONTACT_CHANGE_REQUEST_NOTIFICATION_ENTITY,
  MTM_CUSTOMER_CREATE_REQUEST_NOTIFICATION_ENTITY,
  MTM_CUSTOMER_CREATE_REQUEST_NOTIFICATION_URL,
} from "@/lib/mtm/client-request-notification"
import { BOOKING_REPLY_LIMIT_NOTIFICATION_ENTITY, bookingReplyLimitNotificationUrl } from "@/lib/booking/whatsapp-reply-limit-notification"
import { INBOX_UNANSWERED_NOTIFICATION_ENTITY, inboxUnansweredNotificationUrl } from "@/lib/inbox/unanswered-alert-notification"
import { BOOKING_REQUEST_NOTIFICATION_ENTITY, bookingRequestNotificationUrl } from "@/lib/booking/whatsapp-request-notification"
import { BOOKING_BIRTHDAY_NOTIFICATION_ENTITY, bookingBirthdayNotificationUrl } from "@/lib/booking/birthday-notification"
import { AI_BUDGET_NOTIFICATION_ENTITY, AI_BUDGET_NOTIFICATION_URL } from "@/lib/ai/budget-exhausted-notification"
import { COMPANY_MAIL_NOTIFICATION_ENTITY, COMPANY_MAIL_NOTIFICATION_URL } from "@/lib/company-mail/notification"
import { WHATSAPP_NUMBER_NOTIFICATION_ENTITY, WHATSAPP_NUMBER_NOTIFICATION_URL } from "@/lib/whatsapp-number-notice"
import { readAttendanceFeature } from "@/lib/mtm/attendance-feature"
import { SEQUENCE_DIGEST_ENTITY, SEQUENCE_DIGEST_URL } from "@/lib/sequence-digest-contract"
import { discussionNoticeUrl } from "@/lib/discussions/model"

/**
 * Entity-type allowlist filter, shared by GET (read-gate) and PATCH (mark-read
 * gate) so both honour the SAME access rule. A row is in scope iff its
 * entityType is null (system/global) OR maps to a module the user may access.
 * Fail-CLOSED: any ctx error → only null-entityType rows.
 */
async function computeEntityTypeFilter(orgId: string, role: Role, hiddenModules: readonly string[] = [], erpProfile?: string) {
  let allowed: string[] = []
  try {
    const orgCtx = await getOrgModuleContext(orgId)
    const ctx = { role, erpProfile, ...orgCtx }
    // A module an admin hid from this person brings them no notices either (2026-11-20).
    allowed = Object.keys(ENTITY_TO_MODULE).filter((et) => canNotifyEntityType(ctx, et) && !entityTypeHiddenFromUser(et, hiddenModules))
    const attendanceOnly = [MTM_ATTENDANCE_REQUEST_NOTIFICATION_ENTITY, MTM_ATTENDANCE_RISK_NOTIFICATION_ENTITY, ATTENDANCE_EXPLANATION_NOTIFICATION_ENTITY, PERSONNEL_CERTIFICATE_NOTIFICATION_ENTITY, PERSONNEL_DEADLINE_NOTIFICATION_ENTITY, PERSONNEL_HIRING_NOTIFICATION_ENTITY, PERSONNEL_FILE_NOTIFICATION_ENTITY]
    if (allowed.some((entity) => attendanceOnly.includes(entity))) {
      if (!await readAttendanceFeature(prisma, orgId)) allowed = allowed.filter((entity) => !attendanceOnly.includes(entity))
    }
  } catch {
    // fail-closed: keep allowed=[] so only null-entityType rows pass
  }
  return allowed.length > 0
    ? { OR: [{ entityType: null }, { entityType: { in: allowed } }] }
    : { entityType: null }
}

type NotificationTarget = {
  entityType: string | null
  entityId: string | null
}

const notificationEntityUrls: Record<string, string> = {
  task: "/tasks",
  deal: "/deals",
  lead: "/leads",
  contact: "/contacts",
  // A change to a doctor: the row names the doctor, whose card holds the request.
  [MTM_CONTACT_CHANGE_REQUEST_NOTIFICATION_ENTITY]: "/mtm/contacts",
  company: "/companies",
  ticket: "/tickets",
  campaign: "/campaigns",
  // A new answer or a low score: the survey's own page, where the answer and the client's name stand.
  survey: "/surveys",
  contract: "/contracts",
  complaint: "/complaints",
  invoice: "/invoices",
  // The card finds the customer and the period by the act (src/lib/invoices/reconcile).
  invoice_act: "/invoices/reconcile/act-",
  quote: "/quotes",
  sign_document: "/signatures",
  approval_request: "/requests",
  call_quality_dispute: "/voip/insights",
  call_quality_report: "/voip/insights",
  social_report: "/social-monitoring?scope=all&view=reports",
  social_finding: "/social-monitoring?scope=all&view=mentions&tone=bad",
  call_quality_complaint: "/voip/insights",
  phone_order: "/orders",
  purchase_order: "/procurement/orders",
  procurement_tender: "/procurement/tenders",
  procurement_supplier: "/procurement/suppliers",
  procurement_auction: "/procurement/auctions",
  procurement_info: "/procurement/info",
  purchase_request: "/procurement/requests",
  production_order: "/manufacturing/orders",
}

/** Entities that open a list, not a card of their own: the id is not part of the address. */
const notificationListUrls: Record<string, string> = {
  [ATTENDANCE_REMINDER_ENTITY]: ATTENDANCE_REMINDER_URL,
  production_stage: "/manufacturing/my-work",
  contract_request: "/contracts/request",
  [MTM_LOCATION_REQUEST_NOTIFICATION_ENTITY]: MTM_LOCATION_REQUEST_NOTIFICATION_URL,
  [MTM_CONTACT_CREATE_REQUEST_NOTIFICATION_ENTITY]: MTM_CONTACT_CREATE_REQUEST_NOTIFICATION_URL,
  [MTM_CUSTOMER_CREATE_REQUEST_NOTIFICATION_ENTITY]: MTM_CUSTOMER_CREATE_REQUEST_NOTIFICATION_URL,
  [MTM_ATTENDANCE_RISK_NOTIFICATION_ENTITY]: MTM_ATTENDANCE_RISK_NOTIFICATION_URL,
  [MTM_ATTENDANCE_REQUEST_NOTIFICATION_ENTITY]: MTM_ATTENDANCE_REQUEST_NOTIFICATION_URL,
  [ATTENDANCE_EXPLANATION_NOTIFICATION_ENTITY]: ATTENDANCE_EXPLANATION_NOTIFICATION_URL,
  [PERSONNEL_CERTIFICATE_NOTIFICATION_ENTITY]: PERSONNEL_CERTIFICATE_NOTIFICATION_URL,
  [PERSONNEL_DEADLINE_NOTIFICATION_ENTITY]: PERSONNEL_DEADLINE_NOTIFICATION_URL,
  [SEQUENCE_DIGEST_ENTITY]: SEQUENCE_DIGEST_URL,
}

function getNotificationUrl(notification: NotificationTarget) {
  if (!notification.entityType) return null
  if (notification.entityType === BOOKING_REPLY_LIMIT_NOTIFICATION_ENTITY) return bookingReplyLimitNotificationUrl(notification.entityId)
  if (notification.entityType === INBOX_UNANSWERED_NOTIFICATION_ENTITY) return inboxUnansweredNotificationUrl(notification.entityId)
  if (notification.entityType === BOOKING_REQUEST_NOTIFICATION_ENTITY) return bookingRequestNotificationUrl()
  if (notification.entityType === BOOKING_BIRTHDAY_NOTIFICATION_ENTITY) return bookingBirthdayNotificationUrl()
  if (notification.entityType === AI_BUDGET_NOTIFICATION_ENTITY) return AI_BUDGET_NOTIFICATION_URL
  if (notification.entityType === COMPANY_MAIL_NOTIFICATION_ENTITY) return COMPANY_MAIL_NOTIFICATION_URL
  if (notification.entityType === WHATSAPP_NUMBER_NOTIFICATION_ENTITY) return WHATSAPP_NUMBER_NOTIFICATION_URL
  if (notification.entityType === PERSONNEL_HIRING_NOTIFICATION_ENTITY) return personnelHiringNotificationUrl(notification.entityId)
  if (notification.entityType === PERSONNEL_FILE_NOTIFICATION_ENTITY) return personnelFileNotificationUrl(notification.entityId)
  if (notification.entityType === EXPRESS_NOTICE_ENTITY) return expressNoticeUrl(notification.entityId)
  if (notification.entityType === SUPPLY_NOTICE_ENTITY) return SUPPLY_NOTICE_URL
  if (notification.entityType === RESERVE_NOTICE_ENTITY) return RESERVE_NOTICE_URL
  const discussion = discussionNoticeUrl(notification.entityType, notification.entityId)
  if (discussion) return discussion
  const finance = financeNoticePath(notification.entityType, notification.entityId)
  if (finance) return finance
  const list = notificationListUrls[notification.entityType]
  if (list) return list
  const base = notificationEntityUrls[notification.entityType]
  if (!base) return null
  if (base.endsWith("-")) return notification.entityId ? `${base}${notification.entityId}` : null
  return notification.entityId ? `${base}/${notification.entityId}` : base
}

async function enrichNotificationTargets<T extends NotificationTarget>(
  notifications: T[],
  orgId: string,
) {
  const dealIds = Array.from(
    new Set(
      notifications
        .filter((notification) => notification.entityType === "deal" && notification.entityId)
        .map((notification) => notification.entityId as string),
    ),
  )

  const existingDealIds = new Set<string>()
  if (dealIds.length > 0) {
    const deals: Array<{ id: string }> = await prisma.deal.findMany({
      where: { organizationId: orgId, id: { in: dealIds } },
      select: { id: true },
    })
    deals.forEach((deal) => existingDealIds.add(deal.id))
  }

  return notifications.map((notification) => {
    if (
      notification.entityType === "deal" &&
      notification.entityId &&
      !existingDealIds.has(notification.entityId)
    ) {
      return {
        ...notification,
        url: notificationEntityUrls.deal,
        targetMissing: true,
      }
    }

    return {
      ...notification,
      url: getNotificationUrl(notification),
      targetMissing: false,
    }
  })
}

export const GET = withRls(async (req, { orgId, session }) => {
  // FIX D: require an end-user session — no API key / null-session all-org path
  const userId = session?.userId
  if (!userId) {
    // No legitimate non-web caller hits /api/v1/notifications (confirmed by grep).
    // Fail with 401 so the all-org default (userFilter={}) is impossible.
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  const role = (session?.role || "viewer") as Role

  const { searchParams } = new URL(req.url)
  const page = parseInt(searchParams.get("page") || "1")
  const limit = PAGE_SIZE.DEFAULT

  if (isNaN(page) || page < 1) {
    return NextResponse.json({ error: "Invalid page" }, { status: 400 })
  }

  try {
    // ALLOWLIST read-gate (shared with PATCH via computeEntityTypeFilter):
    // unknown entityTypes fail closed; entityType IS NULL (system/global) always
    // visible. Same filter on the list + both counts so they stay consistent.
    const recipientFilter = { OR: [{ userId }, { userId: "" }] }
    const entityTypeFilter = await computeEntityTypeFilter(orgId, role, effectiveHiddenModules(role, session?.hiddenModules), session?.erpProfile)
    const reminderFilter = await attendanceReminderWebFilter(orgId, userId)

    // Optional entityType scope — lets a caller (e.g. the sidebar Inbox badge) narrow the unread count
    // to one kind (e.g. inbox_message). Still AND-ed with the allowlist gate below, so it can only
    // narrow, never widen, what this user may see.
    const entityTypeParam = searchParams.get("entityType")
    const scopeFilter = entityTypeParam ? { entityType: entityTypeParam } : {}
    const baseWhere = {
      organizationId: orgId,
      AND: [recipientFilter, entityTypeFilter, scopeFilter, reminderFilter],
    }

    const [notifications, unreadCount, total] = await Promise.all([
      prisma.notification.findMany({
        where: baseWhere,
        orderBy: { createdAt: "desc" },
        skip: (page - 1) * limit,
        take: limit,
      }),
      prisma.notification.count({
        where: { ...baseWhere, isRead: false },
      }),
      prisma.notification.count({
        where: baseWhere,
      }),
    ])
    const notificationsWithTargets = await enrichNotificationTargets(notifications, orgId)

    return NextResponse.json({
      success: true,
      data: {
        notifications: notificationsWithTargets,
        unreadCount,
        total,
        page,
        limit,
        hasMore: page * limit < total,
      },
    })
  } catch (e) {
    console.error(e)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})

export const PATCH = withRls(async (req, { orgId, session }) => {
  // FIX D: require an end-user session for PATCH too
  const userId = session?.userId
  if (!userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  const role = (session?.role || "viewer") as Role

  const body = await req.json()
  const { ids, markAll, entityType, entityId } = body

  // Gate-consistency: PATCH honours the SAME entityType allowlist as GET, so a
  // user can't mark inaccessible-section notifications read (mark state must match
  // what the read-gate shows). + recipient scope (FIX C: IDOR).
  const recipientFilter = { OR: [{ userId }, { userId: "" }] }
  const entityTypeFilter = await computeEntityTypeFilter(orgId, role, effectiveHiddenModules(role, session?.hiddenModules), session?.erpProfile)
  const reminderFilter = await attendanceReminderWebFilter(orgId, userId)

  try {
    if (markAll) {
      await prisma.notification.updateMany({
        where: {
          organizationId: orgId,
          AND: [recipientFilter, entityTypeFilter, reminderFilter],
          isRead: false,
        },
        data: { isRead: true },
      })
    } else if (typeof entityType === "string" && typeof entityId === "string") {
      // Scoped mark — reading a conversation clears ITS OWN unread notifications (e.g. the sidebar
      // Inbox badge for inbox_message). entityTypeFilter still gates which sections may be marked;
      // recipientFilter still prevents IDOR across users.
      await prisma.notification.updateMany({
        where: {
          organizationId: orgId,
          entityType,
          entityId,
          AND: [recipientFilter, entityTypeFilter, reminderFilter],
          isRead: false,
        },
        data: { isRead: true },
      })
    } else if (ids && Array.isArray(ids)) {
      await prisma.notification.updateMany({
        where: {
          id: { in: ids },
          organizationId: orgId,
          AND: [recipientFilter, entityTypeFilter, reminderFilter],
        },
        data: { isRead: true },
      })
    }

    return NextResponse.json({ success: true })
  } catch (e) {
    console.error(e)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})
