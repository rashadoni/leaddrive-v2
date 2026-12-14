import { organizationTimezone } from "@/lib/ticketing/customer-locale"
import { zoneDay } from "@/lib/sequence-touch-digest"

/** Most of the platform's organizations work in Baku, and no zone is set on the production host. */
const DEFAULT_ZONE = "Asia/Baku"

/**
 * The organization's own day. `today` is that day as a due date is kept — a day typed into a form, midnight UTC — so
 * what was due before it is late, and what is due on it is still in time.
 */
export function organizationToday(orgSettings: unknown, now: Date): { today: Date; hour: number } {
  const { day, hour } = zoneDay(now, organizationTimezone(orgSettings) ?? DEFAULT_ZONE)
  return { today: new Date(`${day}T00:00:00.000Z`), hour }
}
