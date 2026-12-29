/**
 * «Kabinetim» — the employee's own page from a computer (step 3 of the plan in docs/mtm-attendance/README.md).
 *
 * The page signs in exactly as the Time app does: the same number, the same password, the same WhatsApp code, the
 * same handlers (src/app/api/v1/mtm/mobile/auth/*). What it receives is the same Time token, and it is kept where
 * no script of the page can read it — an httpOnly cookie sent only to the kabinet's own routes. Every request then
 * resolves that token through `resolveMobileAuth`, the very check Time's requests pass: a dismissed employee, a
 * changed password, a switched-off Personnel or a removed participation end the kabinet on the next click.
 *
 * There is no second account and no CRM session: an office employee's CRM user sees no module at all
 * (OFFICE_EMPLOYEE_CRM_ROLE), and the kabinet is not the CRM.
 */
import { NextRequest, NextResponse } from "next/server"
import { resolveMobileAuth, type MobileAuthResult } from "@/lib/mobile-auth"
import { runWithRlsBypass, runWithTenant } from "@/lib/rls-context"
import { AttendanceRequestError } from "@/lib/mtm/attendance-request-contract"
import { EmployeeDocumentProblemError } from "@/lib/mtm/employee-documents-errors"

export const KABINET_COOKIE = "ld_kabinet"
/** The cookie goes to these routes only — not to the page, not to the CRM, not to Time's own API. */
export const KABINET_COOKIE_PATH = "/api/v1/public/kabinet"
/** Time's token lives seven days; the cookie no longer. */
export const KABINET_COOKIE_MAX_AGE_SECONDS = 7 * 86_400
const MAX_TOKEN_LENGTH = 4096

/** What is said here is one person's: never kept by a browser cache or a proxy, never indexed. */
export const KABINET_HEADERS = {
  "Cache-Control": "no-store, no-cache, must-revalidate, private",
  Pragma: "no-cache",
  "X-Robots-Tag": "noindex, nofollow",
}

export function kabinetJson(body: unknown, status = 200, headers: Record<string, string> = {}) {
  return NextResponse.json(body, { status, headers: { ...KABINET_HEADERS, ...headers } })
}

export function kabinetRefusal(code: string, status: number, headers: Record<string, string> = {}) {
  return kabinetJson({ success: false, code }, status, headers)
}

export function setKabinetCookie(response: NextResponse, token: string) {
  response.cookies.set(KABINET_COOKIE, token, { httpOnly: true, secure: true, sameSite: "strict", path: KABINET_COOKIE_PATH, maxAge: KABINET_COOKIE_MAX_AGE_SECONDS })
  return response
}

export function clearKabinetCookie(response: NextResponse) {
  response.cookies.set(KABINET_COOKIE, "", { httpOnly: true, secure: true, sameSite: "strict", path: KABINET_COOKIE_PATH, maxAge: 0 })
  return response
}

export function kabinetToken(req: NextRequest): string | null {
  const token = req.cookies.get(KABINET_COOKIE)?.value?.trim()
  return token && token.length <= MAX_TOKEN_LENGTH && !token.startsWith("ld_") ? token : null
}

function firstForwardedValue(value: string | null): string | null {
  const first = value?.split(",", 1)[0]?.trim().toLowerCase()
  return first || null
}

/**
 * The address the browser sees. Next standalone builds req.nextUrl from its bind address behind nginx, so the
 * public Host and X-Forwarded-Proto decide, as in src/lib/social/review-apply-request.ts.
 */
function browserOrigin(req: NextRequest): string | null {
  const host = req.headers.get("host")?.trim()
  if (!host) return req.nextUrl.origin
  if (host.length > 512 || /[\\/?#@\s,]/u.test(host)) return null
  const protocol = firstForwardedValue(req.headers.get("x-forwarded-proto")) ?? req.nextUrl.protocol.replace(/:$/u, "").toLowerCase()
  if (protocol !== "http" && protocol !== "https") return null
  try {
    const parsed = new URL(`${protocol}://${host}`)
    return parsed.username || parsed.password || parsed.pathname !== "/" || parsed.search || parsed.hash ? null : parsed.origin
  } catch {
    return null
  }
}

/**
 * A write must come from the kabinet's own page. The cookie is SameSite=Strict already; this is the second lock,
 * for a browser that sends it anyway. A request that names another site, or no site at all, writes nothing.
 */
export function sameSiteWrite(req: NextRequest): boolean {
  if (req.method === "GET" || req.method === "HEAD") return true
  const fetchSite = req.headers.get("sec-fetch-site")?.trim().toLowerCase()
  if (fetchSite && fetchSite !== "same-origin") return false
  const origin = req.headers.get("origin")
  if (!origin) return false
  try {
    const expected = browserOrigin(req)
    return Boolean(expected) && new URL(origin).origin === expected
  } catch {
    return false
  }
}

/**
 * Time's own check, unchanged. `resolveMobileAuth` admits an office employee only on the paths Time uses
 * (officeAttendanceMobilePath), so the token is shown to it as Time's profile request — a path every Time token may
 * read. What each kabinet route then does is the employee's own business, checked again by the store it calls.
 */
const PROBE_PATH = "/api/v1/mtm/mobile/profile"

/** The person this Time token names, if the kabinet may open for them now. */
export async function kabinetAuthOfToken(token: string, origin: string): Promise<MobileAuthResult | null> {
  if (!token || token.length > MAX_TOKEN_LENGTH || token.startsWith("ld_")) return null
  const probe = new NextRequest(new URL(PROBE_PATH, origin), { method: "GET", headers: { authorization: `Bearer ${token}` } })
  try {
    const auth = await runWithRlsBypass(() => resolveMobileAuth(probe))
    // The kabinet is Personnel's. A field agent, or a token of a company without Personnel, opens nothing here.
    if (!auth || auth.tenantCapabilities.personnel !== true || auth.role === "AGENT") return null
    return auth
  } catch (error) {
    console.error("[kabinet] auth resolve threw:", error instanceof Error ? error.name : typeof error)
    return null
  }
}

export async function resolveKabinetAuth(req: NextRequest): Promise<MobileAuthResult | null> {
  const token = kabinetToken(req)
  return token ? kabinetAuthOfToken(token, req.nextUrl.origin) : null
}

export type KabinetSelf = { organizationId: string; agentId: string; role: string; userId: string }

type KabinetHandler<C> = (req: NextRequest, self: KabinetSelf, ctx: C) => Promise<Response> | Response

/**
 * A kabinet route: the write comes from its own page, the cookie still names a person Time would let in, and the
 * handler runs as that person's organization. A gone session clears the cookie, so the page goes back to sign-in.
 */
export function withKabinet<C = unknown>(handler: KabinetHandler<C>) {
  return async (req: NextRequest, ctx?: C): Promise<Response> => {
    if (!sameSiteWrite(req)) return kabinetRefusal("KABINET_CROSS_SITE", 403)
    const auth = await resolveKabinetAuth(req)
    if (!auth) return clearKabinetCookie(kabinetRefusal("KABINET_SIGNED_OUT", 401))
    const self: KabinetSelf = { organizationId: auth.orgId, agentId: auth.agentId, role: auth.role, userId: auth.userId }
    try {
      return await runWithTenant(auth.orgId, () => handler(req, self, ctx as C))
    } catch (error) {
      return kabinetFailure(error)
    }
  }
}

/** A refusal of the stores the kabinet calls, by its code; anything else is not said. */
export function kabinetFailure(error: unknown) {
  // An answer refused at its field: `problem` says which and why, the page puts it there.
  if (error instanceof EmployeeDocumentProblemError && error.problem) return kabinetJson({ success: false, code: error.code, problem: error.problem }, error.status)
  if (error instanceof AttendanceRequestError) return kabinetRefusal(error.code, error.status)
  console.error("[kabinet] failed:", error instanceof Error ? error.message : typeof error)
  return kabinetRefusal("KABINET_FAILED", 500)
}
