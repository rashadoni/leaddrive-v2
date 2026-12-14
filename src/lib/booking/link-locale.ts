/**
 * The language of a booking link its reader has not chosen one for.
 *
 * Whoever opens `/book/<slug>` is a customer: no account and, as a rule, no
 * language cookie. The proxy cannot name a language for them — it knows no
 * organization — so until 2026-12-14 every such page opened in the application
 * default, Russian, for the customers of an Azerbaijani salon too. The link
 * itself names the organization, and the organization its language
 * (`settings.language`, «Язык общения с клиентами») — the same default a quote's
 * page (/q/<token>) and a loyalty card (/k/<token>) have.
 *
 * A `?lang=` in the link and the language the reader chose before (the
 * `NEXT_LOCALE` cookie) come first: the proxy puts either into `x-locale`, and
 * then nobody asks here (src/i18n/request.ts).
 */
import type { Locale } from "@/i18n/routing"
import { runWithTenant } from "@/lib/rls-context"
import { loadOrganizationLocale } from "@/lib/ticketing/customer-locale"
import { findBookingByToken, findBookingPageBySlug } from "./book"

const CANCEL_LINK = /^\/book\/cancel\/([^/]+)\/?$/
const PAGE_LINK = /^\/book\/([^/]+)\/?$/

/** The organization a booking link belongs to; a service that is closed now still has its owner's language. */
async function organizationOfLink(pathname: string): Promise<string | null> {
  const cancel = CANCEL_LINK.exec(pathname)
  if (cancel) return (await findBookingByToken(decodeURIComponent(cancel[1])))?.orgId ?? null
  const page = PAGE_LINK.exec(pathname)
  if (page) return (await findBookingPageBySlug(decodeURIComponent(page[1]), true))?.orgId ?? null
  return null
}

/** Null when the link leads to nobody: that page stays in the application default. Never throws. */
export async function bookingLinkLocale(pathname: string): Promise<Locale | null> {
  try {
    const organizationId = await organizationOfLink(pathname)
    return organizationId ? await runWithTenant(organizationId, () => loadOrganizationLocale(organizationId)) : null
  } catch (error) {
    console.error("[booking/link-locale] falling back to the default language:", error instanceof Error ? error.message : "unknown")
    return null
  }
}
