/**
 * Tells the people who can confirm it that a WhatsApp client's time is held
 * for them (whatsapp-request-notification.ts says what, in whose words).
 *
 * Who: exactly those the queue route lets press «Подтвердить запись» for this
 * master (api/v1/bookings/requests) — an administrator, the master himself,
 * and a coordinator allowed to manage the master — among the people who work
 * in «Встречи» (a booking role, the module not hidden). Telling someone who
 * then cannot confirm would only teach them to ignore the bell.
 *
 * One bell row and one push per person per held time: the key is the offer.
 * Never throws — a notice that could not go out must not cost the client the
 * held time, nor the webhook its 200.
 */
import { workingAs } from "@/lib/role-ids"
import { bookingDb as prisma } from "./db"
import { createNotification } from "@/lib/notifications"
import { entityTypeHiddenFromUser } from "@/lib/notifications/access"
import { effectiveHiddenModules } from "@/lib/user-module-access"
import { BOOKING_ROLES } from "./access"
import {
  BOOKING_REQUEST_NOTIFICATION_ENTITY,
  BOOKING_REQUEST_NOTIFICATION_KIND,
  bookingRequestNotificationText,
  type BookingRequestNotice,
} from "./whatsapp-request-notification"

const ADMINISTRATOR_ROLES = new Set(["admin", "superadmin"])

/** Everyone who may confirm a held time of this master, and reads «Встречи». */
export async function bookingRequestDeciders(organizationId: string, hostUserId: string): Promise<{ id: string; preferredLanguage: string | null }[]> {
  const [users, grants]: [
    { id: string; role: string; hiddenModules: string[]; preferredLanguage: string | null }[],
    { coordinatorUserId: string }[],
  ] = await Promise.all([
    prisma.user.findMany({
      where: { organizationId, isActive: true, ...workingAs(...BOOKING_ROLES) },
      orderBy: { id: "asc" },
      select: { id: true, role: true, hiddenModules: true, preferredLanguage: true },
    }),
    prisma.bookingCoordinatorGrant.findMany({
      where: { organizationId, hostUserId, canManage: true },
      select: { coordinatorUserId: true },
    }),
  ])
  const coordinators = new Set(grants.map((grant) => grant.coordinatorUserId))
  return users
    .filter((user) => ADMINISTRATOR_ROLES.has(user.role) || user.id === hostUserId || coordinators.has(user.id))
    .filter((user) => !entityTypeHiddenFromUser(BOOKING_REQUEST_NOTIFICATION_ENTITY, effectiveHiddenModules(user.role, user.hiddenModules)))
    .map(({ id, preferredLanguage }) => ({ id, preferredLanguage }))
}

export async function notifyBookingRequest(input: BookingRequestNotice & {
  organizationId: string
  offerId: string
  hostUserId: string
}): Promise<number> {
  let told = 0
  try {
    for (const person of await bookingRequestDeciders(input.organizationId, input.hostUserId)) {
      const words = bookingRequestNotificationText(person.preferredLanguage, input)
      const row = await createNotification({
        organizationId: input.organizationId,
        userId: person.id,
        type: "warning",
        title: words.title,
        message: words.message,
        entityType: BOOKING_REQUEST_NOTIFICATION_ENTITY,
        entityId: input.offerId,
        kind: BOOKING_REQUEST_NOTIFICATION_KIND,
        push: true,
        idempotencyKey: `booking-request:${input.offerId}`,
      })
      if (row) told += 1
    }
  } catch (error) {
    console.error("[booking request] notice failed:", error)
  }
  return told
}
