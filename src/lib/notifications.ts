import { ATTENDANCE_REMINDER_ENTITY, ATTENDANCE_REMINDER_URL } from "@/lib/mtm/attendance-reminder-contract"
import { MTM_ATTENDANCE_INSTALLATION_NOTIFICATION_ENTITY, MTM_ATTENDANCE_INSTALLATION_NOTIFICATION_URL } from "@/lib/mtm/attendance-installation-notification"
import { MTM_ATTENDANCE_RISK_NOTIFICATION_ENTITY, MTM_ATTENDANCE_RISK_NOTIFICATION_URL } from "@/lib/mtm/attendance-risk-notification"
import { PERSONNEL_CERTIFICATE_NOTIFICATION_ENTITY, PERSONNEL_CERTIFICATE_NOTIFICATION_URL, PERSONNEL_DEADLINE_NOTIFICATION_ENTITY, PERSONNEL_DEADLINE_NOTIFICATION_URL, PERSONNEL_FILE_NOTIFICATION_ENTITY, PERSONNEL_HIRING_NOTIFICATION_ENTITY, personnelFileNotificationUrl, personnelHiringNotificationUrl } from "@/lib/mtm/personnel-notices"
import { MTM_ATTENDANCE_REQUEST_NOTIFICATION_ENTITY, MTM_ATTENDANCE_REQUEST_NOTIFICATION_URL } from "@/lib/mtm/attendance-request-notification"
import { createHash } from "node:crypto"
import { Prisma, type Notification as NotificationRow } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { sendPushToUser } from "@/lib/push-send"
import { sendStaffTelegramNotice } from "@/lib/telegram-staff/notify"
import { deriveSection } from "@/lib/notifications/taxonomy"
import { canNotifyEntityType, entityTypeHiddenFromUser } from "@/lib/notifications/access"
import { effectiveHiddenModules } from "@/lib/user-module-access"
import { shouldPush, type NotificationPrefs } from "@/lib/notifications/prefs"
import { getOrgModuleContext } from "@/lib/api-auth"
import type { Role } from "@/lib/permissions"
import { sendEmail } from "@/lib/email"
import { recipientWantsTaskEmails } from "@/lib/notifications/task-emails"
import { companyAppUrl } from "@/lib/company-brand"
import {
  MTM_LOCATION_REQUEST_NOTIFICATION_ENTITY,
  MTM_LOCATION_REQUEST_NOTIFICATION_URL,
} from "@/lib/mtm/customer-location-request-notification"
import { MTM_CONTACT_CREATE_REQUEST_NOTIFICATION_ENTITY, MTM_CONTACT_CREATE_REQUEST_NOTIFICATION_URL } from "@/lib/mtm/contact-create-request-notification"
import {
  MTM_CONTACT_CHANGE_REQUEST_NOTIFICATION_ENTITY,
  MTM_CUSTOMER_CREATE_REQUEST_NOTIFICATION_ENTITY,
  MTM_CUSTOMER_CREATE_REQUEST_NOTIFICATION_URL,
  contactChangeRequestNotificationUrl,
} from "@/lib/mtm/client-request-notification"
import { PUBLIC_CALENDAR_NOTIFICATION_ENTITY, PUBLIC_CALENDAR_NOTIFICATION_URL } from "@/lib/mtm/az-calendar-notification"
import { BOOKING_REPLY_LIMIT_NOTIFICATION_ENTITY, bookingReplyLimitNotificationUrl } from "@/lib/booking/whatsapp-reply-limit-notification"
import { INBOX_UNANSWERED_NOTIFICATION_ENTITY, inboxUnansweredNotificationUrl } from "@/lib/inbox/unanswered-alert-notification"
import { BOOKING_REQUEST_NOTIFICATION_ENTITY, bookingRequestNotificationUrl } from "@/lib/booking/whatsapp-request-notification"
import { BOOKING_BIRTHDAY_NOTIFICATION_ENTITY, bookingBirthdayNotificationUrl } from "@/lib/booking/birthday-notification"
import { AI_BUDGET_NOTIFICATION_ENTITY, AI_BUDGET_NOTIFICATION_URL } from "@/lib/ai/budget-exhausted-notification"
import { COMPANY_MAIL_NOTIFICATION_ENTITY, COMPANY_MAIL_NOTIFICATION_URL } from "@/lib/company-mail/notification"
import { WHATSAPP_NUMBER_NOTIFICATION_ENTITY, WHATSAPP_NUMBER_NOTIFICATION_URL } from "@/lib/whatsapp-number-notice"
import { SEQUENCE_DIGEST_ENTITY, SEQUENCE_DIGEST_URL } from "@/lib/sequence-digest-contract"
import { discussionNoticeUrl } from "@/lib/discussions/model"
import { financeNoticePath } from "@/lib/finance/notice-paths"
import { EXPRESS_NOTICE_ENTITY, expressNoticeUrl } from "@/lib/notifications/erp-express-notice"
import { SUPPLY_NOTICE_ENTITY, SUPPLY_NOTICE_URL } from "@/lib/notifications/erp-supply-notice"
import { RESERVE_NOTICE_ENTITY, RESERVE_NOTICE_URL } from "@/lib/notifications/erp-reserve-notice"

/** Derive a click-through URL from the entity type + id. */
function deriveNotificationUrl(entityType?: string, entityId?: string): string {
  // A bill and a payment order open their page on «Biz ödəyirik»; a notice about several of them — its list.
  const finance = financeNoticePath(entityType, entityId)
  if (finance) return finance
  // «Overdue invoices: 3» is about no single one of them.
  if (entityType === "invoice" && !entityId) return "/invoices"
  if (!entityType || !entityId) return "/notifications"
  const discussion = discussionNoticeUrl(entityType, entityId)
  if (discussion) return discussion
  switch (entityType) {
    // Phase 1 — CRM core entities
    case "booking": return `/meetings?booking=${encodeURIComponent(entityId)}`
    // The booking agent reached its reply limit: the client is waiting in this conversation.
    case BOOKING_REPLY_LIMIT_NOTIFICATION_ENTITY: return bookingReplyLimitNotificationUrl(entityId)
    // «Клиент без ответа N минут»: the conversation he waits in, or the inbox when it is about several.
    case INBOX_UNANSWERED_NOTIFICATION_ENTITY: return inboxUnansweredNotificationUrl(entityId)
    // A WhatsApp client's time is held for a person: the queue «Ждут подтверждения» on «Встречи».
    case BOOKING_REQUEST_NOTIFICATION_ENTITY: return bookingRequestNotificationUrl()
    // A client's birthday tomorrow: the block «Ad günləri» over the client list.
    case BOOKING_BIRTHDAY_NOTIFICATION_ENTITY: return bookingBirthdayNotificationUrl()
    // The monthly AI limit is used up: it is raised in «Настройки → ИИ и расходы».
    case AI_BUDGET_NOTIFICATION_ENTITY: return AI_BUDGET_NOTIFICATION_URL
    // The company mail got connected, stopped working or was given up: «Настройки → Почта компании».
    case COMPANY_MAIL_NOTIFICATION_ENTITY: return COMPANY_MAIL_NOTIFICATION_URL
    // A WhatsApp number's key or a signing template: the key is replaced in «Настройки → Каналы».
    case WHATSAPP_NUMBER_NOTIFICATION_ENTITY: return WHATSAPP_NUMBER_NOTIFICATION_URL
    case SEQUENCE_DIGEST_ENTITY: return SEQUENCE_DIGEST_URL
    // The night's check of the books: the organization and the month it is about.
    case EXPRESS_NOTICE_ENTITY: return expressNoticeUrl(entityId)
    case SUPPLY_NOTICE_ENTITY: return SUPPLY_NOTICE_URL
    case RESERVE_NOTICE_ENTITY: return RESERVE_NOTICE_URL
    case "task":    return `/tasks/${entityId}`
    // A link that lands on the notifications page when the notification is
    // ABOUT a lead is a small lie the recipient pays for with a search.
    case "lead":    return `/leads/${entityId}`
    case "contact": return `/contacts/${entityId}`
    case "company": return `/companies/${entityId}`
    case "deal":    return `/deals/${entityId}`
    case "ticket":   return `/tickets/${entityId}`
    case "contract_request": return "/contracts/request"
    case "contract": return `/contracts/${entityId}`
    // Phase 2a — CRM + Finance
    case "quote":   return `/quotes/${entityId}`
    case "invoice": return `/invoices/${entityId}`
    case "invoice_act": return `/invoices/reconcile/act-${entityId}`
    // «İmzalar» — the document itself (src/app/(dashboard)/signatures/[id]).
    case "sign_document":  return `/signatures/${entityId}`
    case "approval_request": return `/requests/${entityId}`
    // A disagreement with an answer of the quality checklist: the call's card, where it is decided.
    // The weekly report on calls: the tab that shows that very letter.
    case "call_quality_report": return `/voip/insights?view=report`
    // New complaints about the brands: the unhappy ones that wait.
    case "social_finding": return `/social-monitoring?scope=all&view=mentions&tone=bad`
    // The weekly report of social monitoring; the id is the last day of its week.
    case "social_report": return `/social-monitoring?scope=all&view=reports&days=7&to=${encodeURIComponent(entityId)}`
    case "call_quality_complaint":
    case "call_quality_dispute": return `/voip/insights/${encodeURIComponent(entityId)}`
    // Procurement — the order or request card itself.
    case "phone_order":      return `/orders/${entityId}`
    case "procurement_tender": return `/procurement/tenders/${entityId}`
    case "procurement_auction": return `/procurement/auctions/${entityId}`
    case "procurement_info": return `/procurement/info/${entityId}`
    case "procurement_supplier": return `/procurement/suppliers/${entityId}`
    case "purchase_order":   return `/procurement/orders/${entityId}`
    case "purchase_request": return `/procurement/requests/${entityId}`
    case "production_order": return `/manufacturing/orders/${entityId}`
    // A worker's stage is started and finished on their own list.
    case "production_stage": return `/manufacturing/my-work`
    // Phase 2b — Support + Communication
    case "complaint":     return `/complaints`
    case "inbox_message": return `/inbox`
    // Phase 2c — Route & Field + Marketing
    // «Клиент здесь»: the request is decided in the approvals queue, on a map.
    case ATTENDANCE_REMINDER_ENTITY: return ATTENDANCE_REMINDER_URL
    case MTM_ATTENDANCE_INSTALLATION_NOTIFICATION_ENTITY: return MTM_ATTENDANCE_INSTALLATION_NOTIFICATION_URL
    case MTM_ATTENDANCE_RISK_NOTIFICATION_ENTITY: return MTM_ATTENDANCE_RISK_NOTIFICATION_URL
    case PERSONNEL_CERTIFICATE_NOTIFICATION_ENTITY: return PERSONNEL_CERTIFICATE_NOTIFICATION_URL
    case PERSONNEL_DEADLINE_NOTIFICATION_ENTITY: return PERSONNEL_DEADLINE_NOTIFICATION_URL
    case PERSONNEL_HIRING_NOTIFICATION_ENTITY: return personnelHiringNotificationUrl(entityId)
    case PERSONNEL_FILE_NOTIFICATION_ENTITY: return personnelFileNotificationUrl(entityId)
    case MTM_ATTENDANCE_REQUEST_NOTIFICATION_ENTITY: return MTM_ATTENDANCE_REQUEST_NOTIFICATION_URL
    case PUBLIC_CALENDAR_NOTIFICATION_ENTITY: return PUBLIC_CALENDAR_NOTIFICATION_URL
    case MTM_LOCATION_REQUEST_NOTIFICATION_ENTITY: return MTM_LOCATION_REQUEST_NOTIFICATION_URL
    // «Yeni həkim»: decided in the queue above the clients list.
    case MTM_CONTACT_CREATE_REQUEST_NOTIFICATION_ENTITY: return MTM_CONTACT_CREATE_REQUEST_NOTIFICATION_URL
    // A change to a doctor: decided on the doctor's card; a new place: in «Routes → Approvals».
    case MTM_CONTACT_CHANGE_REQUEST_NOTIFICATION_ENTITY: return contactChangeRequestNotificationUrl(entityId)
    case MTM_CUSTOMER_CREATE_REQUEST_NOTIFICATION_ENTITY: return MTM_CUSTOMER_CREATE_REQUEST_NOTIFICATION_URL
    case "survey":  return `/surveys/${entityId}`
    case "loyalty": return `/loyalty/dashboard`
    default:        return "/notifications"
  }
}

/**
 * Decides whether to send a push to the recipient.
 *
 * Returns true iff:
 *   - entityType maps to a known section (unknown → false; Phase 2 will map them)
 *   - the recipient's role+org-feature grants access to that section
 *   - the recipient's stored push pref (+ per-kind) is enabled
 *
 * Best-effort: any error returns false — never breaks createNotification.
 */
async function resolvePushDecision(
  orgId: string,
  recipientUserId: string,
  entityType: string,
  kind?: string
): Promise<boolean> {
  try {
    // FIX A: Gate delivery per-entityType (not per-section) to prevent sibling
    // module leaks. Unknown entityType → fail-closed (canNotifyEntityType returns false).
    // Derive section only for the shouldPush pref lookup (section is the pref key).
    const section = deriveSection(entityType)
    if (!section) return false // unknown entityType → don't push (fail-closed)

    const [recipient, orgCtx, prefRow] = await Promise.all([
      prisma.user.findUnique({ where: { id: recipientUserId }, select: { role: true, hiddenModules: true, erpProfile: true } }),
      getOrgModuleContext(orgId),
      prisma.userPreference.findUnique({ where: { userId: recipientUserId } }),
    ])

    if (!recipient) return false

    const ctx = { role: recipient.role as Role, erpProfile: recipient.erpProfile, ...orgCtx }
    // Use canNotifyEntityType (per-entity gate) for delivery, not canNotifySection (per-section).
    if (!canNotifyEntityType(ctx, entityType)) return false
    // Nor from a module an admin hid from this person — the bell does not list it either.
    if (entityTypeHiddenFromUser(entityType, effectiveHiddenModules(recipient.role, recipient.hiddenModules))) return false

    const prefs: NotificationPrefs =
      ((prefRow?.data as { notificationPreferences?: NotificationPrefs } | null)?.notificationPreferences) ?? {}
    return shouldPush(prefs, section, kind)
  } catch {
    return false
  }
}

function escapeNotificationHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
}

type NotificationPersistenceClient = Pick<Prisma.TransactionClient, "notification">

export async function deliverNotificationPush({
  organizationId,
  userId,
  title,
  message,
  entityType,
  entityId,
  kind,
  notificationId,
}: {
  organizationId: string
  userId?: string
  title: string
  message: string
  entityType?: string
  entityId?: string
  kind?: string
  notificationId?: string
}): Promise<void> {
  if (!userId) return
  try {
    const allowed = await resolvePushDecision(
      organizationId,
      userId,
      entityType ?? "",
      kind,
    )
    if (!allowed) return
    // The same notice in the organization's employee bot, when this person
    // linked their Telegram. Same gate, no switch of its own.
    void sendStaffTelegramNotice({
      organizationId,
      userId,
      title,
      message,
      entityType,
      entityId,
      kind,
      path: deriveNotificationUrl(entityType, entityId),
    })
    await sendPushToUser(organizationId, userId, {
      title,
      body: message,
      url: deriveNotificationUrl(entityType, entityId),
      tag: `ld-${entityType ?? "notif"}-${entityId ?? notificationId ?? "notification"}`,
    }).catch(() => {})
  } catch {
    // Push is deliberately best-effort. The durable in-app row is the record.
  }
}

export async function createNotification({
  organizationId,
  userId,
  type = "info",
  title,
  message,
  entityType,
  entityId,
  push,
  kind,
  awaitPush,
  email,
  idempotencyKey,
  client,
}: {
  organizationId: string
  userId?: string
  type?: "info" | "warning" | "error" | "success"
  title: string
  message: string
  entityType?: string
  entityId?: string
  /** When true, fires a best-effort browser push to the userId's subscriptions. */
  push?: boolean
  /** Optional event kind (e.g. "task.created") used by the push-gate pref check. */
  kind?: string
  /** Wait for the best-effort push attempt before resolving. */
  awaitPush?: boolean
  /**
   * Also send this to the recipient's inbox.
   *
   * For the things a person must act on when they are NOT looking at the CRM —
   * being handed a lead, being handed a task. A bell they will see tomorrow is
   * not a handover; the owner asked for this in as many words, and the same
   * reasoning already sends the call-commitment email.
   *
   * Opt-in per call site rather than automatic: every notification by email is
   * how a mailbox becomes a folder nobody opens.
   */
  email?: boolean
  /**
   * Internal semantic key for jobs that must survive retries and an uncertain
   * INSERT result. The stored id is a tenant/recipient-scoped hash; callers do
   * not control Notification.id and the raw key never reaches the database.
   */
  idempotencyKey?: string
  /**
   * Internal transaction client for callers that atomically couple the row to
   * another state transition. External push/email is deferred by that caller
   * until after commit.
   */
  client?: NotificationPersistenceClient
}) {
  const storedUserId = userId || ""
  const deterministicId = idempotencyKey !== undefined
    ? `notif_idem_${createHash("sha256")
        .update(JSON.stringify([organizationId, storedUserId, idempotencyKey]))
        .digest("hex")}`
    : null

  try {
    const data = {
      ...(deterministicId ? { id: deterministicId } : {}),
      organizationId,
      userId: storedUserId,
      type,
      title,
      message,
      entityType,
      entityId,
    }
    // A unique violation aborts a PostgreSQL transaction even if JavaScript
    // catches it. `createMany(skipDuplicates)` gives transactional callers a
    // non-throwing insert result and, unlike upsert, tells them whether this
    // tick actually created the row (so they do not redeliver the same push).
    let createdNow: boolean | undefined
    let notification: NotificationRow
    if (client && deterministicId) {
      const inserted = await client.notification.createMany({
        data,
        skipDuplicates: true,
      })
      createdNow = inserted.count === 1
      const existing = await client.notification.findFirst({
        where: {
          id: deterministicId,
          organizationId,
          userId: storedUserId,
          entityType: entityType ?? null,
          entityId: entityId ?? null,
        },
      })
      if (!existing) throw new Error("notification_identity_conflict")
      notification = existing
    } else if (client) {
      notification = await client.notification.create({ data })
      createdNow = true
    } else {
      notification = await prisma.notification.create({ data })
    }

    // Best-effort email. Never blocks and never throws into the create path:
    // the notification row is the record, the email is a courtesy on top of it.
    if (!client && email === true && userId && userId.length > 0) {
      void (async () => {
        try {
          const recipient = await prisma.user.findFirst({
            where: { id: userId, organizationId, isActive: true },
            select: { email: true },
          })
          if (!recipient?.email) return
          // A person may switch off mail about tasks; the bell and push stay (task-emails.ts).
          if (entityType === "task" && !(await recipientWantsTaskEmails(userId))) return
          const link = `${await companyAppUrl(organizationId)}${deriveNotificationUrl(entityType, entityId)}`
          await sendEmail({
            to: recipient.email,
            organizationId,
            transactional: true,
            subject: title.slice(0, 180),
            text: `${message}\n\n${link}`,
            html: `<p>${escapeNotificationHtml(message)}</p><p><a href="${link}">${escapeNotificationHtml(link)}</a></p>`,
          })
        } catch {
          // A mail transport that is down must never cost the notification.
        }
      })()
    }

    // Best-effort browser push — gated by recipient's access + push prefs.
    // Never throws into the create path.
    if (!client && push === true && userId && userId.length > 0) {
      const pushDelivery = deliverNotificationPush({
        organizationId,
        userId,
        title,
        message,
        entityType,
        entityId,
        kind,
        notificationId: notification.id,
      })
      if (awaitPush === true) await pushDelivery
      else void pushDelivery
    }

    return client ? { ...notification, createdNow: createdNow === true } : notification
  } catch (e) {
    // A timeout after COMMIT is indistinguishable from a failed INSERT to the
    // caller. With a semantic key, prove whether the exact row exists before
    // deciding to retry. Returning the winner without re-running push/email
    // closes the crash window without pretending those external transports
    // are exactly-once.
    if (deterministicId && !client) {
      const existing = await prisma.notification.findFirst({
        where: {
          id: deterministicId,
          organizationId,
          userId: storedUserId,
          entityType: entityType ?? null,
          entityId: entityId ?? null,
        },
      }).catch(() => null)
      if (existing) return existing
    }
    console.error("Failed to create notification:", e)
    return null
  }
}
