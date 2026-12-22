/**
 * The bell row of «Клиент без ответа N минут» (src/lib/inbox/unanswered-alert): its entity, its kind
 * and where a click on it lands.
 *
 * Pure: the bell (a client component), the notifications route and the sender all read it.
 *
 * A notice about one customer carries the conversation's id and opens that conversation. A notice
 * about several («12 customers have waited longer than 10 minutes») carries `UNANSWERED_LIST_ID` and
 * opens the inbox, where «Cavab gözləyir» lists them.
 */

/** `Notification.entityType`; mapped to the omnichannel module in the notification taxonomy. */
export const INBOX_UNANSWERED_NOTIFICATION_ENTITY = "inbox_unanswered"
/** The kind a person switches off for himself in «Настройки уведомлений». */
export const INBOX_UNANSWERED_NOTIFICATION_KIND = "inbox.unanswered"
/** `Notification.entityId` of a notice about several conversations at once. */
export const UNANSWERED_LIST_ID = "list"

export function inboxUnansweredNotificationUrl(entityId: string | null | undefined): string {
  if (!entityId || entityId === UNANSWERED_LIST_ID) return "/inbox"
  return `/inbox?conversation=${encodeURIComponent(entityId)}`
}
