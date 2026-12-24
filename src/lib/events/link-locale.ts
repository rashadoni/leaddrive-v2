/**
 * The language of an event's public registration page (`/events/<id>/register`) its reader has not chosen
 * one for: the organizer's own (`settings.language`), like a booking link's. A `?lang=` in the link and the
 * `NEXT_LOCALE` cookie come first — the proxy puts either into `x-locale`, and then nobody asks here.
 */
import type { Locale } from "@/i18n/routing"
import { prisma } from "@/lib/prisma"
import { runWithRlsBypass, runWithTenant } from "@/lib/rls-context"
import { loadOrganizationLocale } from "@/lib/ticketing/customer-locale"

const REGISTRATION_PAGE = /^\/events\/([^/]+)\/register\/?$/

/** Null for any other page and for a link that leads to no event. Never throws. */
export async function eventLinkLocale(pathname: string): Promise<Locale | null> {
  const page = REGISTRATION_PAGE.exec(pathname)
  if (!page) return null
  try {
    const event = await runWithRlsBypass(() => prisma.event.findFirst({ where: { id: decodeURIComponent(page[1]) }, select: { organizationId: true } }))
    return event ? await runWithTenant(event.organizationId, () => loadOrganizationLocale(event.organizationId)) : null
  } catch (error) {
    console.error("[events/link-locale] falling back to the default language:", error instanceof Error ? error.message : "unknown")
    return null
  }
}
