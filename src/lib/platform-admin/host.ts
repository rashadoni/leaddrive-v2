/**
 * The address the platform is administered from (owner, 2026-12-14: «Да, делай» on the mock-up of a
 * separate sign-in). It serves the administration and nothing of any tenant's CRM, knows nobody's CRM
 * session, and its own cookies never leave it (`__Host-`).
 *
 * Pure: the proxy asks this before anything else runs.
 */

export const PLATFORM_ADMIN_HOST = (
  process.env.PLATFORM_ADMIN_HOST || `admin.${(process.env.NEXT_PUBLIC_BASE_DOMAIN || "leaddrivecrm.org").replace(/^\./, "")}`
).toLowerCase()

/** The exact origin a finger is asked for and every change must come from. */
export const PLATFORM_ADMIN_ORIGIN = process.env.PLATFORM_ADMIN_ORIGIN || `https://${PLATFORM_ADMIN_HOST}`

/** Set by the proxy alone, on requests of this host; a caller's own value is removed (src/proxy.ts). */
export const PLATFORM_ADMIN_HEADER = "x-platform-admin"

export const PLATFORM_SESSION_COOKIE = "__Host-ld-platform"
/** The browser's own half of one unfinished step: a challenge waiting for a finger. */
export const PLATFORM_STEP_COOKIE = "__Host-ld-platform-step"
/** The same for adding a device: the letter's code, then the paper one or another device. */
export const PLATFORM_DEVICE_COOKIE = "__Host-ld-platform-device"

const FORWARDED_COOKIES = new Set<string>([
  PLATFORM_SESSION_COOKIE, PLATFORM_STEP_COOKIE, PLATFORM_DEVICE_COOKIE, "NEXT_LOCALE",
])

export const PLATFORM_SIGN_IN_PATH = "/sign-in"
export const PLATFORM_SETUP_PATH = "/setup"

const OPEN_PAGES: readonly string[] = [PLATFORM_SIGN_IN_PATH, PLATFORM_SETUP_PATH]
/** Admitted with a session: the administration and the two demo pages only its administrator opens. */
const SESSION_PAGES: readonly string[] = ["/admin", "/demo-open", "/demo-preview"]
const PASSED_API: readonly string[] = ["/api/v1/admin", "/api/v1/platform"]

const under = (pathname: string, roots: readonly string[]) =>
  roots.some((root) => pathname === root || pathname.startsWith(`${root}/`))

export function isPlatformAdminHost(host: string | null | undefined): boolean {
  return !!host && host.replace(/:\d+$/, "").toLowerCase() === PLATFORM_ADMIN_HOST.replace(/:\d+$/, "")
}

export type PlatformHostDecision =
  | { kind: "pass" }
  | { kind: "no_crm_session" }
  | { kind: "redirect"; to: string }
  | { kind: "not_found" }

/**
 * What this host answers with. Whether the session cookie is worth anything is decided by the page and
 * the route, from the database (`superadmin-guard.ts`); here it only saves a person without one a trip.
 */
export function decidePlatformHostRequest(pathname: string, hasSessionCookie: boolean): PlatformHostDecision {
  const path = pathname.replace(/\/+$/, "") || "/"
  // next-auth's provider in the root layout asks this of every page; here the answer is «nobody».
  if (path === "/api/auth/session") return { kind: "no_crm_session" }
  if (path.startsWith("/_next/") || under(path, PASSED_API) || OPEN_PAGES.includes(path)) return { kind: "pass" }
  if (under(path, SESSION_PAGES)) return hasSessionCookie ? { kind: "pass" } : { kind: "redirect", to: PLATFORM_SIGN_IN_PATH }
  if (path.startsWith("/api/")) return { kind: "not_found" }
  // «/», a CRM address typed here, or the guard's own «back to the dashboard».
  if (path === "/" || path === "/dashboard" || path === "/login") {
    return { kind: "redirect", to: hasSessionCookie && path === "/" ? "/admin" : PLATFORM_SIGN_IN_PATH }
  }
  return { kind: "not_found" }
}

/** Only this host's cookies and the language reach the application: a CRM session means nothing here. */
export function platformCookieHeader(cookieHeader: string | null): string {
  return (cookieHeader ?? "")
    .split(";")
    .map((part) => part.trim())
    .filter((part) => FORWARDED_COOKIES.has(part.slice(0, Math.max(part.indexOf("="), 0))))
    .join("; ")
}
