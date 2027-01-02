import { NextResponse } from "next/server"
import type { NextRequest } from "next/server"
import { auth } from "@/lib/auth"
import { proxyDefersSessionRefresh, withSessionRefreshDeferred } from "@/lib/auth-refresh-scope"
// Plan gating disabled — import kept for reference
// import { canAccessModule } from "@/lib/plan-config"
import { checkRateLimit, RATE_LIMIT_CONFIG, hashForRateLimit } from "@/lib/rate-limit"
import { resolveModuleFromPath, PERMISSION_MODULE_TO_MODULE_ID, CATALOG_HOME_MODULES, isCatalogApiPath } from "@/lib/permissions"
import { hasModule, MODULE_REGISTRY, type ModuleId } from "@/lib/modules"
import { isMtmApiPath } from "@/lib/mtm/mobile-api-path"
import { FIELD_TENANT_CAPABILITY_IDS, isTenantCapabilityEnabled } from "@/lib/tenant-capabilities"
import { resolveTenantLandingPath } from "@/lib/tenant-landing"
import { effectiveHiddenModules, hideableIdForUngatedApiPath } from "@/lib/user-module-access"
import { clientNetwork } from "@/lib/request-ip"
import { isDemoRequestApiPath, withDemoRequestCors } from "@/lib/demo-request-cors"
import { SESSION_EXPIRED_CODE } from "@/lib/session-expired"
import { CROSS_TENANT_CODE } from "@/lib/cross-tenant-signal"
import { isWithdrawnCrmPath } from "@/lib/crm-product-availability"
import { redactOpaquePathSegments } from "@/lib/opaque-path-redaction"
import { demoAssistantVoiceEnabled } from "@/lib/demo-center/assistant-voice-switch"
import { REVIEWER_ROLE, reviewerRequestDenial, reviewerUploadScope } from "@/lib/reviewer-access"
import { TRIAL_ENDED_CODE, TRIAL_ENDED_PATH, trialRequestDenial } from "@/lib/trial/trial-gate"
import { heldSectionsForPath } from "@/lib/settings-sections"
import { decidePlatformHostRequest, isPlatformAdminHost, PLATFORM_ADMIN_HEADER, PLATFORM_ADMIN_ORIGIN, PLATFORM_SESSION_COOKIE, platformCookieHeader } from "@/lib/platform-admin/host"

type SessionModuleGateUser = {
  role?: string
  plan?: string
  addons?: string[]
  modules?: Record<string, boolean>
} | null | undefined

/**
 * Whether a session-cookie caller is blocked from a module (the middleware
 * paid-feature gate). Reads the JWT-materialised `modules` off the NextAuth
 * session user — Edge-safe, no DB. Returns false (allow) when: superadmin, or
 * no `modules` present (an API-key/mobile caller — gated by the route's own
 * auth + scope, not here).
 */
function sessionModuleBlocked(authUser: SessionModuleGateUser, moduleId: ModuleId): boolean {
  // No session at all → an API-key/mobile caller (req.auth is null); their
  // access is enforced by the route's own auth + scope, not here. Superadmin
  // bypasses. We do NOT blanket-allow merely because `modules` is absent on a
  // PRESENT session — that would let a stale/pre-materialisation cookie reach
  // any paid module. Instead we pass `modules` straight to hasModule, giving the
  // SAME semantics as nav: `undefined` → BASE_PLAN_MODULES fallback (base only),
  // `{}` → alwaysOn/addons only, populated → authoritative.
  if (!authUser || authUser.role === "superadmin") return false
  return !hasModule(
    { plan: authUser.plan || "enterprise", addons: authUser.addons || [], modules: authUser.modules },
    moduleId,
  )
}

/**
 * API namespaces the tenant module gate looks at. Finance, the cost model and
 * budgeting were built before `/api/v1` existed and never moved under it, so a
 * gate that named only `/api/v1/` let a tenant without the Finance module call
 * all three. Each prefix still has to resolve through ROUTE_MODULE_MAP to be
 * gated; listing one here that resolves to nothing gates nothing.
 */
const MODULE_GATED_API_PREFIXES = ["/api/v1/", "/api/finance/", "/api/cost-model/", "/api/budgeting/"] as const

/**
 * The `/api/v1/mtm/*` namespace is a compatibility container, not one runtime
 * entitlement. Admit a session only when at least one field capability is
 * enabled (a historical `mtm` grant dual-reads as both capabilities). The
 * selected route's RLS wrapper then checks Route & Field or Workforce HRM
 * before loading data; unclassified compatibility endpoints keep their legacy
 * gate until their domain ownership is decided.
 */
function sessionMtmApiBlocked(authUser: SessionModuleGateUser, pathname: string): boolean {
  if (!authUser || authUser.role === "superadmin") return false
  const context = {
    plan: authUser.plan || "enterprise",
    addons: authUser.addons || [],
    modules: authUser.modules,
  }
  // Personnel lives only under /api/v1/mtm/attendance/*: it must not open the
  // field endpoints (routes, visits, clients) for a tenant without them.
  const admitting = isPersonnelApiPath(pathname)
    ? FIELD_TENANT_CAPABILITY_IDS
    : FIELD_TENANT_CAPABILITY_IDS.filter((capabilityId) => capabilityId !== "personnel")
  return !admitting.some((capabilityId) => isTenantCapabilityEnabled(capabilityId, context))
}

function isPersonnelApiPath(pathname: string): boolean {
  return pathname === "/api/v1/mtm/attendance" || pathname.startsWith("/api/v1/mtm/attendance/")
}

// NOTE: /api/v1/tracking/ is PUBLIC by design — email open-pixels and SMS/link
// click redirects are loaded by unauthenticated recipients (email clients, SMS).
// Without this, the auth middleware 307→/login and open/click/attribution silently
// under-count. The routes themselves are RLS-context-wrapped (runWithRlsBypass).
/** Exact: `/api/mcp` must not open anything filed under it later. */
const MCP_PUBLIC_PATHS: readonly string[] = [
  "/api/mcp", "/api/mcp/register", "/api/mcp/token", "/api/mcp/revoke",
  "/.well-known/oauth-protected-resource", "/.well-known/oauth-protected-resource/api/mcp", "/.well-known/oauth-authorization-server",
]
const publicPaths = ["/login", "/start", "/is/", "/forgot-password", "/reset-password", "/api/auth", "/api/v1/auth/forgot-password", "/api/v1/auth/reset-password", "/api/v1/auth/sms-otp", "/api/v1/public", "/api/v1/demo-request", "/api/v1/ping", "/api/v1/sign/", "/api/v1/tracking/", "/sign/", "/ticket-closure/", "/demo-access/", "/demo-open", "/portal", "/home", "/pricing", "/plans", "/features", "/demo", "/about", "/contact", "/blog", "/legal", "/landing", "/marketing", "/embed/", "/s/", "/widget.js", "/track.js", "/offline", "/c/", "/f/", "/share/location/", "/k/", "/q/", "/supplier/", "/allow/", "/field", "/time", "/screen", "/book/", "/board/", "/connect/whatsapp", "/kabinet"]
const publicExactPaths = new Set(["/manifest.json", "/sw.js", "/unsubscribe", ...MCP_PUBLIC_PATHS])

/**
 * Match a public route on a path-segment boundary.
 *
 * A raw `startsWith` made `/contact` match the authenticated CRM route
 * `/contacts`. Besides bypassing the middleware auth context, that response
 * received `Permissions-Policy: microphone=()`, so Chrome could render the
 * global voice orb while being forbidden from opening its microphone. Keep
 * public subtrees working, including entries written with a trailing slash,
 * without letting similarly named app routes inherit the public policy.
 */
function matchesPublicPath(pathname: string, configuredPath: string): boolean {
  const path = configuredPath.endsWith("/") && configuredPath !== "/"
    ? configuredPath.slice(0, -1)
    : configuredPath
  return pathname === path || pathname.startsWith(`${path}/`)
}
const BRIGHT_DATA_WEBHOOK_PATH = "/api/v1/social/providers/bright-data/webhook"
/**
 * Apify's «the run is over» call. It has no CRM session; the route checks the
 * run's own secret. Behind the login every run waited for the quarter-hourly
 * reconcile job instead (found 2026-12-25).
 */
const APIFY_WEBHOOK_PATH = "/api/v1/social/providers/apify/webhook"
/**
 * The Facebook OAuth callback stays behind a session — except for a demo state
 * (`ldd.…`): a prospect connecting his own Page to the demo has no CRM session.
 * The route hands such a state to the demo before it reads anything else
 * (src/lib/demo-center/demo-social-callback.ts), which needs the state's
 * signature, the nonce cookie of the browser that started and a live connection
 * row. The product's own state is base64url and never starts with `ldd.`, so
 * this opens nothing of the product's path.
 */
const FACEBOOK_OAUTH_CALLBACK_PATH = "/api/v1/social/oauth/facebook/callback"
function isDemoSocialOAuthCallback(req: { method: string; nextUrl: URL }, pathname: string): boolean {
  return pathname === FACEBOOK_OAUTH_CALLBACK_PATH
    && req.method === "GET"
    && (req.nextUrl.searchParams.get("state") ?? "").startsWith("ldd.")
}
const FACEBOOK_NATIVE_WORKER_PATHS = new Set([
  "/api/v1/social/providers/facebook-native-search/jobs",
  "/api/v1/social/providers/facebook-native-search/results",
])

/**
 * Caller lookup the 3CX PBX calls on every ringing call — no session exists on
 * that side, so it has to bypass the login redirect. Gated at the route by the
 * per-org secret in the query string.
 *
 * Exact path on purpose: the sibling `/api/v1/calls/threecx/template` and
 * `/setup` hand out that same secret and MUST stay behind a session.
 */
const THREECX_LOOKUP_PATH = "/api/v1/calls/threecx/lookup"
// The PBX has no browser session. This exact route authenticates its bearer
// token in the handler, so middleware must not redirect it to /login.
const VOICE_AGENT_RUNTIME_CONFIG_PATH = "/api/internal/voice-agent/runtime-config"
const VOICE_AGENT_CALL_RESULT_PATH = "/api/internal/voice-agent/call-result"
// Same trust boundary as the prompt endpoint above: the PBX asks it which
// channel a customer came from and authenticates with the same bearer token in
// the handler. Membership here is exact-match, so a route added under
// /api/internal/voice-agent that is not listed is silently redirected to the
// login page and the PBX gets an HTML sign-in form where it expected JSON.
const VOICE_AGENT_CALL_SOURCE_PATH = "/api/internal/voice-agent/call-source"
const ASTERISK_HUMAN_CALL_LIFECYCLE_PATH = "/api/internal/asterisk/call-lifecycle"
const ASTERISK_INBOUND_BROWSER_READY_PATH = "/api/internal/asterisk/inbound-browser-ready"
// After the AI leg of an inbound call ends, the station asks here whether the
// agent handed the call to a person (owner, 2026-10-27). Same bearer token.
const ASTERISK_INBOUND_HANDOFF_PATH = "/api/internal/asterisk/inbound-handoff"
// The relay asks this one whether a browser's parking ticket is genuine; it
// authenticates with a shared secret header and never sees a session cookie.
// Omitted when the softphone shipped, and the omission is invisible from the
// outside: the relay got a 307 to the sign-in page, read it as "ticket not
// verified", and refused the browser. The station had already answered and
// parked, so a real call connected and then sat in silence in BOTH directions
// until it timed out. Measured on production 2026-08-25.
const SOFTPHONE_VERIFY_TICKET_PATH = "/api/internal/softphone/verify-ticket"
// The relay posts a recorded call's two tracks here, a minute at a time
// (src/lib/calls/track-recordings.ts). Its own secret and a per-call grant
// authorize it; without this line every part would get the sign-in page.
const SOFTPHONE_CALL_AUDIO_PATH = "/api/internal/softphone/call-audio"
// Same omission, different feature: the PBX posts here to ask whether a call
// should be continued, and has been getting the sign-in page instead.
const VOICE_AGENT_CALL_CONTINUATION_PATH = "/api/internal/voice-agent/call-continuation"
const VOICE_AGENT_INTERNAL_PATHS = new Set([
  "/api/internal/voice-agent/control-plane-test",
  "/api/internal/voice-agent/maintenance-attestation",
  "/api/internal/voice-agent/pharmacy-inbound",
  // Our own voice service: an organization's key and a call's spend, by the pass of that call.
  "/api/internal/voice-agent/live-chain",
  // The line watch: no token, only yes/no answers (route comment).
  "/api/internal/voice-agent/line-health",
  // The station's once-a-minute report; same bearer token as its other routes.
  "/api/internal/asterisk/station-heartbeat",
  // A finished line call's recording (owner, 2026-10-31); same bearer token.
  "/api/internal/asterisk/call-recording",
  // Whether to record a call an employee's own phone took (owner, 2026-12-21); same bearer token.
  "/api/internal/asterisk/call-recording-grant",
  // That call's two tracks, a minute at a time; same bearer token and the call's grant.
  "/api/internal/asterisk/call-tracks",
  VOICE_AGENT_RUNTIME_CONFIG_PATH,
  VOICE_AGENT_CALL_RESULT_PATH,
  VOICE_AGENT_CALL_SOURCE_PATH,
  ASTERISK_HUMAN_CALL_LIFECYCLE_PATH,
  ASTERISK_INBOUND_BROWSER_READY_PATH,
  ASTERISK_INBOUND_HANDOFF_PATH,
  SOFTPHONE_VERIFY_TICKET_PATH,
  SOFTPHONE_CALL_AUDIO_PATH,
  VOICE_AGENT_CALL_CONTINUATION_PATH,
])

// `/demo-open` skips the login redirect and is deliberately NOT a marketing
// path: it is a full-screen product surface, so it must not inherit the
// marketing layout (navbar, footer, floating buttons, live-chat widget) the
// way anything under `/demo/` does. It sits beside `/demo-access` and
// `/demo-preview` at the app root for that reason. Since 2026-10-18 the page
// itself admits only the signed-in superadmin and sends anyone else to /demo.

// Marketing-only paths served on leaddrivecrm.org
const marketingPaths = ["/home", "/pricing", "/plans", "/features", "/demo", "/about", "/contact", "/blog", "/legal", "/landing", "/marketing"]

// The marketing apex currently sits behind a Cloudflare-managed site that
// redirects unknown paths to `/`. Keep the demo request and legal pages
// available on the application host as stable fallbacks. Meta App Review must
// be able to open the policies without relying on a separate edge route table.
const appHostedMarketingPaths = ["/demo", "/legal"]

// Hostnames for domain-based routing (from env or defaults)
function getMarketingHosts(): string[] {
  const url = process.env.NEXT_PUBLIC_MARKETING_URL || "https://leaddrivecrm.org"
  const host = url.replace(/^https?:\/\//, "").replace(/\/.*$/, "")
  return [host, `www.${host}`]
}
function getAppHosts(): string[] {
  const url = process.env.NEXT_PUBLIC_APP_URL || "https://app.leaddrivecrm.org"
  const host = url.replace(/^https?:\/\//, "").replace(/\/.*$/, "")
  return [host, `www.${host}`]
}
const MARKETING_HOSTS = getMarketingHosts()
const APP_HOSTS = getAppHosts()
// When app and marketing share the same domain, disable marketing routing (CRM-only mode)
const CRM_ONLY_MODE = MARKETING_HOSTS[0] === APP_HOSTS[0]

function isMarketingHost(host: string): boolean {
  return MARKETING_HOSTS.includes(host)
}

function isAppHost(host: string): boolean {
  return APP_HOSTS.includes(host)
}

function isMarketingPath(pathname: string): boolean {
  return marketingPaths.some((p) => pathname === p || pathname.startsWith(p + "/"))
}

function isAppHostedMarketingPath(pathname: string): boolean {
  return appHostedMarketingPaths.some((p) => pathname === p || pathname.startsWith(p + "/"))
}

// Tenant Builder: subdomain routing for {slug}.leaddrivecrm.org
// The helper + reserved list live in src/lib/tenant-domain.ts so the
// login form parses subdomains identically (F-36).
import { getOrgSubdomain } from "@/lib/tenant-domain"
import { handOverToStartingAddress } from "@/lib/oauth-starting-address"
import { isStaffDriveHost, ownDomainOfHost, withSessionCookieOfHost } from "@/lib/brand"

// Paths that should be rate-limited more aggressively
const RATE_LIMITED_PATHS = ["/api/auth", "/login", "/forgot-password", "/api/v1/auth/forgot-password", "/api/v1/auth/reset-password", "/api/v1/auth/2fa", "/api/v1/auth/totp", "/api/v1/auth/verify-2fa", "/api/v1/auth/verify-sms-2fa", "/api/v1/auth/resend-sms-2fa", "/api/v1/auth/sms-otp", "/api/v1/auth/sms-2fa"]

// CSP policy lives in src/lib/csp.ts (unit-testable, see tests)
import { buildCsp, CSP_REPORT_URI, type FrameAncestorsMode } from "@/lib/csp"
import { WEB_VITALS_URI } from "@/lib/telemetry/web-vitals"
import { CLIENT_ERROR_URI } from "@/lib/telemetry/client-error"
import { SITE_STEP_URI } from "@/lib/site-steps/steps"

// Paths that are allowed to be embedded in same-origin iframes (e.g. invoice preview)
const IFRAME_ALLOWED_PATHS = ["/api/v1/invoices/"]

function isIframeAllowedPath(pathname: string): boolean {
  return IFRAME_ALLOWED_PATHS.some((p) => pathname.startsWith(p) && (pathname.includes("/pdf") || pathname.includes("/act")))
}

// Paths embeddable from ANY origin (web chat widget on customer sites).
// allowedOrigins whitelist is still enforced at the API layer (session/message endpoints).
const CROSS_ORIGIN_EMBEDDABLE = ["/embed/chat/"]

function isCrossOriginEmbeddable(pathname: string): boolean {
  return CROSS_ORIGIN_EMBEDDABLE.some(p => pathname.startsWith(p))
}

// Microphone (voice control of the CRM).
//
// This used to be a one-path allowlist (`/ai/voice`) because the console lived
// on its own page. The voice orb is now mounted in the dashboard layout so it
// can follow the user across sections, which means the grant has to cover the
// whole signed-in app. That IS a widening — stated plainly rather than buried.
//
// What keeps it bounded is where the flag is set, not a path list: it is passed
// only from the final authenticated app response in this file. Marketing pages,
// /embed widgets, public routes, login and every redirect keep microphone=()
// because those branches return earlier and never pass it. A path list would
// have had to enumerate the entire (dashboard) route group and would silently
// grant any new public path that happened to match a prefix.
const MIC_DENIED_APP_PATHS = ["/embed", "/portal"]

function isMicAllowedInApp(pathname: string): boolean {
  return !MIC_DENIED_APP_PATHS.some((p) => pathname === p || pathname.startsWith(p + "/"))
}

// Apply CSP + nonce headers to any response
function withCspHeaders(response: NextResponse, nonce: string, allowSameOriginFrame = false, pathname?: string, cspReportOnly = false, micAllowed = false): NextResponse {
  response.headers.set("x-nonce", nonce)
  // XSS hardening — Phase 2 (ENFORCE, 2026-07-17). Report-Only ran 2026-07-08
  // → 07-17; the violation review + allowlist decisions are documented in
  // src/lib/csp.ts. The marketing host stays Report-Only (cspReportOnly=true)
  // until Cloudflare Email Obfuscation stops injecting a nonce-less script
  // there. report-uri stays on after enforce so regressions keep surfacing in
  // the [csp-report] log; it is a relative path so it resolves to each host's
  // own origin (app / marketing / tenant subdomains).
  const crossOriginEmbeddable = !!pathname && isCrossOriginEmbeddable(pathname)
  const frameAncestors: FrameAncestorsMode = crossOriginEmbeddable ? "omit" : allowSameOriginFrame ? "self" : "none"
  // /sw.js gets NO CSP header: a CSP delivered with a worker script governs
  // the WORKER itself, and serwist's defaultCache has a cross-origin catch-all
  // (`!sameOrigin` → NetworkFirst) that re-issues page subresource requests
  // through worker fetch(). Enforcing our connect-src on the worker would
  // silently break every cross-origin image/font the pages legitimately load
  // under img-src https:. The worker is first-party static code (built from
  // src/sw.ts, no eval / importScripts), and page policies are unaffected.
  if (pathname !== "/sw.js") {
    response.headers.set(
      cspReportOnly ? "Content-Security-Policy-Report-Only" : "Content-Security-Policy",
      buildCsp(nonce, frameAncestors),
    )
  }
  if (crossOriginEmbeddable) {
    // Widget iframes — no X-Frame-Options and no frame-ancestors: embeddable
    // from any origin. The allowedOrigins whitelist is enforced at the API
    // layer (session/message endpoints), not by frame policy.
  } else if (allowSameOriginFrame) {
    // Embeddable HTML (e.g. invoice preview): same-origin iframe only.
    response.headers.set("X-Frame-Options", "SAMEORIGIN")
  } else {
    response.headers.set("X-Frame-Options", "DENY")
  }
  response.headers.set("X-Content-Type-Options", "nosniff")
  const isPrivateDemo = !!pathname && matchesPublicPath(pathname, "/demo-access/")
  response.headers.set("Referrer-Policy", isPrivateDemo ? "no-referrer" : "strict-origin-when-cross-origin")
  if (isPrivateDemo) {
    response.headers.set("Cache-Control", "no-store, no-cache, must-revalidate, private")
    response.headers.set("Pragma", "no-cache")
  }
  // A loyalty member's card (/k/<token>, src/lib/loyalty/card-link.ts): the
  // token in the address is the card, so no other site is told the address,
  // nothing keeps a copy and no search engine lists it. The page loads nothing
  // from another host, so nothing needs the referrer.
  if (!!pathname && matchesPublicPath(pathname, "/k/")) {
    response.headers.set("Referrer-Policy", "no-referrer")
    response.headers.set("Cache-Control", "no-store, no-cache, must-revalidate, private")
    response.headers.set("Pragma", "no-cache")
    response.headers.set("X-Robots-Tag", "noindex, nofollow")
  }
  // «Kabinetim» (/kabinet): one employee's own leave, requests and documents — nothing keeps a copy, no search
  // engine lists it, and no other site is told it was opened.
  if (!!pathname && matchesPublicPath(pathname, "/kabinet")) {
    response.headers.set("Referrer-Policy", "no-referrer")
    response.headers.set("Cache-Control", "no-store, no-cache, must-revalidate, private")
    response.headers.set("Pragma", "no-cache")
    response.headers.set("X-Robots-Tag", "noindex, nofollow")
  }
  // A quote's own page for its customer (/q/<token>, src/lib/cpq/client-link.ts): the token in the
  // address is the right to read and answer the quote — the same treatment as the member's card.
  // The supplier's page (/supplier/offer/<token>, src/lib/procurement/inquiry) is the same kind of right: what is asked and at what price.
  if (!!pathname && (matchesPublicPath(pathname, "/q/") || matchesPublicPath(pathname, "/supplier/"))) {
    response.headers.set("Referrer-Policy", "no-referrer")
    response.headers.set("Cache-Control", "no-store, no-cache, must-revalidate, private")
    response.headers.set("Pragma", "no-cache")
    response.headers.set("X-Robots-Tag", "noindex, nofollow")
  }
  // A vacancy for people outside (/is/<token>, src/lib/mtm/hiring-link.ts): put up for everybody to open, but what is written
  // on the page is a person's own name and number.
  if (!!pathname && matchesPublicPath(pathname, "/is/")) {
    response.headers.set("Referrer-Policy", "no-referrer")
    response.headers.set("Cache-Control", "no-store, no-cache, must-revalidate, private")
    response.headers.set("Pragma", "no-cache")
    response.headers.set("X-Robots-Tag", "noindex, nofollow")
  }
  // The owner's answer to «let me see the program» (/allow/<token>, src/lib/access-gate): the token in the address
  // is the right to answer, and the page names a person and their phone.
  if (!!pathname && matchesPublicPath(pathname, "/allow/")) {
    response.headers.set("Referrer-Policy", "no-referrer")
    response.headers.set("Cache-Control", "no-store, no-cache, must-revalidate, private")
    response.headers.set("Pragma", "no-cache")
    response.headers.set("X-Robots-Tag", "noindex, nofollow")
  }
  // «Ссылка на местоположение» (/share/location/<token>): the page shows
  // where a named person is right now, so nothing may keep a copy of it and
  // no search engine may list it. Unlike the demo link above it keeps the
  // default Referrer-Policy on purpose: the map's tiles are fetched with a
  // CARTO key that is restricted by referrer, and `no-referrer` would leave
  // the visitor a grey map. The default already sends other sites the origin
  // alone, so the token in the address does not travel.
  if (!!pathname && matchesPublicPath(pathname, "/share/location/")) {
    response.headers.set("Cache-Control", "no-store, no-cache, must-revalidate, private")
    response.headers.set("Pragma", "no-cache")
    response.headers.set("X-Robots-Tag", "noindex, nofollow")
  }
  response.headers.set("X-XSS-Protection", "1; mode=block")
  // `pathname` is optional here — 29 of the 31 call sites omit it (marketing-host
  // redirects among them), so the guard is what keeps this from throwing on
  // `undefined`, exactly like crossOriginEmbeddable above.
  // Default deny. Only the signed-in app response opts in, so every other
  // branch — marketing, public, login, redirects — stays microphone=().
  const signedInApp = micAllowed && !!pathname && isMicAllowedInApp(pathname)
  // «Səslə soruşun» (owner, 2026-10-20): the private demo page — a capability
  // link bound to one browser's session — may ask for the microphone while the
  // demo's voice switch is on, and only then. Its button is pressed for each
  // clip, and the routes behind it refuse anything but that granted session.
  // The open demo (/demo-open), the marketing pages and every API answer stay
  // denied; the admin preview (/demo-preview) is a signed-in page and keeps
  // the signed-in app's policy, but no voice button is drawn there.
  const privateDemoMicrophone = isPrivateDemo && demoAssistantVoiceEnabled()
  const micPolicy = signedInApp || privateDemoMicrophone ? "microphone=(self)" : "microphone=()"
  // Location («Моё местоположение» in the organization's map picker, owner
  // 2026-10-06). The grant follows the microphone's, for the same reason: the
  // document that was loaded first decides for every later in-app navigation,
  // so a grant on `/mtm` alone would work only for someone who typed that
  // address or pressed reload there. It is a widening, stated plainly: any
  // signed-in page may now ASK; the browser still shows its own prompt, and
  // marketing, public, login, /embed, /portal and API responses stay denied.
  // The branch screen (/screen, no account) must say where it stands before it
  // is given a code (owner, 2026-10-30): it may ask too, and only it.
  const branchScreen = !!pathname && matchesPublicPath(pathname, "/screen")
  const geoPolicy = signedInApp || branchScreen ? "geolocation=(self)" : "geolocation=()"
  // The camera (the loyalty till's QR) follows them too. Until 2026-12-13 only `/loyalty/pos` carried the grant, so the
  // till opened from the menu — the way everyone opens it — had no camera: «Kameraya giriş alınmadı», with no prompt.
  const cameraPolicy = signedInApp ? "camera=(self)" : "camera=()"
  response.headers.set("Permissions-Policy", `${cameraPolicy}, ${micPolicy}, ${geoPolicy}`)
  response.headers.set("Strict-Transport-Security", "max-age=31536000; includeSubDomains")
  return response
}

// What one address may ask, in a minute, of the answers that are opened by a
// token in the path (a «ссылка на местоположение», a demo link) — across all
// tokens together. An open page asks twice a minute, so this is 150 pages
// open behind one office address; a caller making tokens up is stopped here.
const CAPABILITY_ADDRESS_RATE_LIMIT = { maxRequests: 300, windowMs: 60_000 }

// Structured one-line warning every time a 429 is returned. Format is grep-
// friendly so operators can tail PM2 logs and spot abuse patterns per
// category/key/path. The `key` field is already safe to log — keys are
// either IP-derived (public/auth/webhook) or SHA-256 truncated hashes
// (apikey) — never raw secrets.
function log429(category: string, key: string, pathname: string) {
  console.warn(`[rate-limit-429] category=${category} key=${key} path=${pathname}`)
}

/**
 * Build the request headers forwarded by middleware without trusting a
 * caller-supplied tenant context. `x-tenant-slug` is authoritative only when
 * it was derived from the request hostname above; app/marketing/localhost
 * requests must reach route handlers without that header at all.
 */
function trustedRequestHeaders(req: NextRequest, tenantSlug: string | null): Headers {
  const headers = new Headers(req.headers)
  // These are application-internal identity/context headers. Never forward a
  // caller's values: authenticated branches below re-inject only values derived
  // from verified server state, while API-key/public branches receive none.
  for (const name of [
    "x-request-pathname",
    "x-tenant-slug",
    "x-user-id",
    "x-user-role",
    "x-organization-id",
    "x-nonce",
    PLATFORM_ADMIN_HEADER,
  ]) headers.delete(name)
  headers.set("x-request-pathname", req.nextUrl.pathname)
  if (tenantSlug) headers.set("x-tenant-slug", tenantSlug)
  return headers
}

/**
 * Whether a session-less API request came from a script in a browser — a
 * `fetch()` or XHR, which can parse an answer but can never show a login page.
 *
 * Browsers label every request with `Sec-Fetch-Mode`; a navigation (address
 * bar, link, `window.open`, download) says `navigate`. A caller that sends no
 * such header — a PBX, a webhook source, curl — is deliberately left on the
 * redirect it has always received: this is about the browser, not about them.
 */
function isBrowserScriptRequest(req: NextRequest): boolean {
  const mode = req.headers.get("sec-fetch-mode")
  return !!mode && mode !== "navigate"
}

/** Forward sanitized headers to the route, never reflect them to the client. */
function nextWithTrustedTenant(req: NextRequest, tenantSlug: string | null): NextResponse {
  return NextResponse.next({ request: { headers: trustedRequestHeaders(req, tenantSlug) } })
}

const authMiddleware = auth(async (req) => {
  const { pathname } = req.nextUrl
  const nonce = crypto.randomUUID()
  const host = req.headers.get("host")?.replace(/:\d+$/, "").toLowerCase() || ""

  // Tenant subdomain routing: {slug}.leaddrivecrm.org → treat as app host with tenant context
  const tenantSlug = getOrgSubdomain(host)
  // Redirects stay on the address the person opened. Auth.js rewrites req.url to NEXTAUTH_URL (the app host), so a
  // company's address, and any at the other two domains — where the app host's session does not exist — is rebuilt from Host.
  const here = tenantSlug || ownDomainOfHost(host) ? `${req.headers.get("x-forwarded-proto") || "https"}://${host}` : req.url

  // CSP is ENFORCED everywhere except the marketing host, which stays
  // Report-Only: Cloudflare Email Obfuscation parser-injects
  // /cdn-cgi/.../email-decode.min.js there without a nonce, and under
  // 'strict-dynamic' no host allowlist can permit it. Flip this once the CF
  // zone feature is disabled. (Marketing documents are only ever served via
  // the publicPaths branch below — every other branch returns redirects/JSON,
  // where the header name doesn't affect rendering.)
  const cspReportOnly = !CRM_ONLY_MODE && isMarketingHost(host)

  // This product is no longer served by CRM, including legacy mobile URLs.
  // Apply before public/cron/API-key bypasses; no tenant or role can enable it.
  if (isWithdrawnCrmPath(pathname)) {
    const response = pathname.startsWith("/api/")
      ? NextResponse.json({ error: "This module is unavailable in CRM.", code: "CRM_MODULE_UNAVAILABLE" }, { status: 410 })
      : new NextResponse(null, { status: 404 })
    response.headers.set("Cache-Control", "private, no-store")
    return withCspHeaders(response, nonce)
  }

  // Domain-based routing: leaddrivecrm.org serves marketing, app.leaddrivecrm.org serves CRM
  // In CRM_ONLY_MODE (same domain for app+marketing), skip marketing routing entirely
  if (!CRM_ONLY_MODE && isMarketingHost(host)) {
    // On marketing domain: "/" → /home
    if (pathname === "/") {
      return withCspHeaders(NextResponse.redirect(new URL(`${process.env.NEXT_PUBLIC_MARKETING_URL || "https://leaddrivecrm.org"}/home`)), nonce)
    }
    // On marketing domain: allow marketing paths + static assets + sw.js
    if (isMarketingPath(pathname) || pathname.startsWith("/api/") || pathname.startsWith("/_next/") || pathname === "/sw.js" || pathname === "/manifest.json" || pathname === "/widget.js" || pathname.startsWith("/embed/") || pathname.startsWith("/s/")) {
      // Let it through — will be handled by publicPaths check below
    } else {
      // Non-marketing paths (dashboard, auth, etc.) → redirect to app subdomain
      const appUrl = new URL(`${process.env.NEXT_PUBLIC_APP_URL || "https://app.leaddrivecrm.org"}${pathname}`)
      appUrl.search = req.nextUrl.search
      return withCspHeaders(NextResponse.redirect(appUrl), nonce)
    }
  }

  if (!CRM_ONLY_MODE && isAppHost(host)) {
    // On app domain: marketing paths → redirect to marketing domain
    if (isMarketingPath(pathname) && !isAppHostedMarketingPath(pathname)) {
      const marketingUrl = new URL(`${process.env.NEXT_PUBLIC_MARKETING_URL || "https://leaddrivecrm.org"}${pathname}`)
      marketingUrl.search = req.nextUrl.search
      return withCspHeaders(NextResponse.redirect(marketingUrl), nonce)
    }
  }

  // Cross-tenant binding: the session cookie is shared across
  // *.leaddrivecrm.org (COOKIE_DOMAIN=.leaddrivecrm.org), so a user logged
  // into tenant X could land on tenant Y's subdomain and operate with X's
  // session, seeing their own org's data under Y's URL. Enforce that the
  // session's organizationSlug matches the subdomain slug. Runs BEFORE the
  // publicPaths bypass so tenant-domain binding is checked before any
  // intentionally public route is served.
  //
  // Exceptions:
  //   - Superadmin does NOT bypass tenant subdomain binding here. Cross-tenant
  //     inspection must happen through the admin surface on the app host, not
  //     by carrying a superadmin session onto another tenant's normal CRM URL.
  //   - Auth-related paths (login, OAuth callback, SMS-OTP etc.) must
  //     remain reachable so the user can re-authenticate after being
  //     kicked out. Without this the logout→/login redirect would loop.
  //   - Unauthenticated requests (no req.auth) fall through to the
  //     standard unauth redirect below; no cookie to clear.
  const AUTH_BYPASS_FOR_XTENANT = [
    "/login",
    "/api/auth",
    "/api/v1/auth",
    "/api/health",
    "/_next",
  ]
  const isXTenantAuthBypass = AUTH_BYPASS_FOR_XTENANT.some(
    (p) => pathname === p || pathname.startsWith(p + "/"),
  )
  if (tenantSlug && req.auth && !isXTenantAuthBypass) {
    const xtSession = req.auth as any
    const xtSessionSlug = xtSession?.user?.organizationSlug as string | undefined
    if (xtSessionSlug !== tenantSlug) {
      // Refuse, but leave the cookie alone. It is shared across
      // *.leaddrivecrm.org and holds the session of the tenant the person
      // signed into LAST. Clearing it here signed them out of that tenant
      // whenever a tab of the previous one was still open: its background
      // polls (/api/v1/notifications, every few seconds) arrived here and
      // wiped the new session. Production, 2026-10-25 15:32–15:42 UTC: four
      // successful Zeytun sign-ins, each undone within seconds by
      // `session-slug=zeytun host-slug=leaddrive path=/api/v1/notifications`;
      // the owner saw it as "the password changed". The refusal alone keeps
      // tenant X's session out of tenant Y's data; signing in on Y replaces
      // the cookie anyway.
      let response: NextResponse
      if (pathname.startsWith("/api/")) {
        // Its own code, not SESSION_EXPIRED_CODE: the session is alive, it just belongs to another
        // organisation, and the browser needs to say which (lib/cross-tenant-signal). Without it the
        // tab went quiet — a refusal nobody could see is how this looked like a broken workspace.
        response = NextResponse.json(
          { error: "Unauthorized", code: CROSS_TENANT_CODE, sessionSlug: xtSessionSlug ?? null, hostSlug: tenantSlug },
          { status: 401 },
        )
      } else {
        const proto = req.headers.get("x-forwarded-proto") || "https"
        const loginUrl = new URL("/login", `${proto}://${host}`)
        loginUrl.searchParams.set("error", "cross-tenant")
        response = NextResponse.redirect(loginUrl)
      }
      // The path without anybody's link in it: a page opened by a token in
      // its address (/share/location/<token>) must not leave that token here.
      console.warn(
        `[cross-tenant-block] session-slug=${xtSessionSlug || "(none)"} host-slug=${tenantSlug} path=${redactOpaquePathSegments(pathname)} user=${xtSession?.user?.id || "?"}`,
      )
      return withCspHeaders(response, nonce)
    }
  }

  // Sign-in to the phone apps (Time, MTM). An office signs its people in from one
  // Wi-Fi address — 50 at a meeting when Time is rolled out — and each first
  // sign-in is three requests (code, code check, password). In the shared
  // 10/min `auth:` bucket the fourth person in a minute was refused. Each route
  // keeps its own per-address and per-number limits; this is the flood ceiling.
  if (pathname.startsWith("/api/v1/mtm/mobile/auth") && req.method === "POST") {
    const ip = clientNetwork(req)
    const key = `mobile-auth:${ip}`
    if (!checkRateLimit(key, RATE_LIMIT_CONFIG.mobileAuth)) {
      log429("mobile-auth", key, pathname)
      return withCspHeaders(
        NextResponse.json({ error: "Too many requests. Please try again later." }, { status: 429 }),
        nonce,
      )
    }
  }

  // Rate limit auth-related endpoints
  if (RATE_LIMITED_PATHS.some((p) => pathname.startsWith(p)) && req.method === "POST") {
    const ip = clientNetwork(req)
    const key = `auth:${ip}`
    if (!checkRateLimit(key, RATE_LIMIT_CONFIG.public)) {
      log429("auth", key, pathname)
      return withCspHeaders(
        NextResponse.json({ error: "Too many requests. Please try again later." }, { status: 429 }),
        nonce,
      )
    }
  }

  // Public token-authed e-sign signing portal: rate-limit (the HMAC token is the
  // auth; brute-force/abuse defense) then fall through to the publicPaths bypass.
  if (pathname.startsWith("/api/v1/sign/")) {
    const ip = clientNetwork(req)
    const signKey = `sign:${ip}`
    if (!checkRateLimit(signKey, RATE_LIMIT_CONFIG.api)) {
      log429("sign", signKey, pathname)
      return withCspHeaders(
        NextResponse.json({ error: "Too many requests. Please try again later." }, { status: 429 }),
        nonce,
      )
    }
  }

  // CSP violation reports: rate-limit BEFORE the publicPaths bypass below
  // (which returns early for all of /api/v1/public/*). With enforce on, every
  // full page load POSTs ~1 report (webpack's benign globalThis-shim eval), so
  // the browser-driven volume needs its own generous bucket as a flood cap.
  // Page-speed beacons (src/lib/telemetry/web-vitals.ts): one per page view
  // from every open CRM tab — an office behind one address would exhaust the
  // 10/min public lead-form bucket, so they get their own, like CSP reports.
  if (pathname === WEB_VITALS_URI && req.method === "POST") {
    const ip = clientNetwork(req)
    const webVitalsKey = `web-vitals:${ip}`
    if (!checkRateLimit(webVitalsKey, RATE_LIMIT_CONFIG.api)) {
      log429("web-vitals", webVitalsKey, pathname)
      return withCspHeaders(new NextResponse(null, { status: 429 }), nonce)
    }
  }

  // A page that broke in the browser reports itself (src/lib/telemetry/client-error.ts). A broken
  // release breaks it for a whole office behind one address at once — its own bucket, so those
  // reports neither drown nor use up the 10/min public lead-form one.
  if (pathname === CLIENT_ERROR_URI && req.method === "POST") {
    const ip = clientNetwork(req)
    const clientErrorKey = `client-error:${ip}`
    if (!checkRateLimit(clientErrorKey, RATE_LIMIT_CONFIG.api)) {
      log429("client-error", clientErrorKey, pathname)
      return withCspHeaders(new NextResponse(null, { status: 429 }), nonce)
    }
  }

  // The marketing site counts an opened page and a pressed button (src/lib/site-steps): its own bucket, so a visitor
  // who walks through the pages does not use up the 10/min the request form of the same address needs.
  if (pathname === SITE_STEP_URI && req.method === "POST") {
    const siteStepKey = `site-step:${clientNetwork(req)}`
    if (!checkRateLimit(siteStepKey, RATE_LIMIT_CONFIG.api)) {
      log429("site-step", siteStepKey, pathname)
      return withCspHeaders(new NextResponse(null, { status: 429 }), nonce)
    }
  }

  if (pathname === CSP_REPORT_URI && req.method === "POST") {
    const ip = clientNetwork(req)
    const cspReportKey = `csp-report:${ip}`
    if (!checkRateLimit(cspReportKey, RATE_LIMIT_CONFIG.api)) {
      log429("csp-report", cspReportKey, pathname)
      return withCspHeaders(new NextResponse(null, { status: 429 }), nonce)
    }
  }

  // «Kabinetim», the employee's page (src/lib/mtm/kabinet): every request of it, whatever the method, in a bucket of
  // its own — an office opens it from one address, and the 10/min lead-form bucket would refuse the fourth person.
  const kabinetApi = pathname.startsWith("/api/v1/public/kabinet/")
  if (kabinetApi) {
    const key = `kabinet:${clientNetwork(req)}`
    if (!checkRateLimit(key, RATE_LIMIT_CONFIG.kabinet)) {
      log429("kabinet", key, pathname)
      return withCspHeaders(
        NextResponse.json({ error: "Too many requests. Please try again later.", code: "KABINET_TOO_MANY" }, { status: 429 }),
        nonce,
      )
    }
  }

  // «MCP Connect» (src/lib/mcp): the assistants' own servers call these without a session, and all their customers come
  // from a few addresses — so this is only a flood ceiling; the route limits each connection by itself.
  if (MCP_PUBLIC_PATHS.includes(pathname)) {
    const key = `mcp:${clientNetwork(req)}`
    if (!checkRateLimit(key, RATE_LIMIT_CONFIG.mcp)) {
      log429("mcp", key, pathname)
      return withCspHeaders(NextResponse.json({ error: "Too many requests" }, { status: 429 }), nonce)
    }
  }

  // Rate limit public API POST endpoints (these bypass auth but must not bypass
  // rate limits). This must run BEFORE the public-path early return below.
  if (
    ((pathname.startsWith("/api/v1/public/") && !kabinetApi && pathname !== CSP_REPORT_URI && pathname !== WEB_VITALS_URI && pathname !== CLIENT_ERROR_URI && pathname !== SITE_STEP_URI)
      || pathname === "/api/v1/demo-request")
    && req.method === "POST"
  ) {
    const ip = clientNetwork(req)

    // A guided demo emits lifecycle events while the prospect navigates. Give
    // each capability link its own API-sized bucket so normal interaction (or
    // colleagues sharing one corporate NAT) cannot exhaust the 10/min public
    // lead-form bucket. Hash the bearer token before it enters memory/logs.
    if (pathname.startsWith("/api/v1/public/demo-access/")) {
      const capability = pathname.split("/")[5] || pathname
      const capabilityHash = await hashForRateLimit(capability)
      const key = `demo:${ip}:${capabilityHash}`
      if (!checkRateLimit(key, RATE_LIMIT_CONFIG.api)) {
        log429("demo", key, pathname.replace(capability, "[redacted]"))
        return withCspHeaders(
          NextResponse.json({ error: "Too many demo requests. Please slow down." }, { status: 429 }),
          nonce,
        )
      }
    // Branch and desk screens poll by design; each route limits itself per
    // address, so they get their own ceiling instead of the lead-form bucket.
    } else if (pathname.startsWith("/api/v1/public/attendance-screen/")) {
      const key = `attendance-screen:${ip}`
      if (!checkRateLimit(key, RATE_LIMIT_CONFIG.attendanceScreen)) {
        log429("attendance-screen", key, pathname)
        return withCspHeaders(
          NextResponse.json({ error: "Too many requests. Please try again later." }, { status: 429 }),
          nonce,
        )
      }
    // Shoppers of one store share its address; the campaign's routes limit each number themselves.
    } else if (pathname.startsWith("/api/v1/public/loyalty-win/")) {
      const key = `loyalty-win:${ip}`
      if (!checkRateLimit(key, RATE_LIMIT_CONFIG.loyaltyCampaign)) {
        log429("loyalty-win", key, "/api/v1/public/loyalty-win/[token]")
        return withCspHeaders(
          NextResponse.json({ success: false, code: "SLOW_DOWN" }, { status: 429 }),
          nonce,
        )
      }
    // Stricter limit for AI chat (expensive)
    } else if (pathname.includes("/portal-chat")) {
      const key = `chat:${ip}`
      if (!checkRateLimit(key, RATE_LIMIT_CONFIG.ai)) {
        log429("chat", key, pathname)
        return withCspHeaders(
          NextResponse.json({ error: "Too many requests. Please try again later." }, { status: 429 }),
          nonce,
        )
      }
    } else {
      // General public endpoint limit (leads, events, demo-request, etc.)
      const key = `public:${ip}`
      if (!checkRateLimit(key, RATE_LIMIT_CONFIG.public)) {
        log429("public-post", key, pathname)
        const response = NextResponse.json(
          { error: "Too many requests. Please try again later." },
          { status: 429 },
        )
        if (isDemoRequestApiPath(pathname)) {
          withDemoRequestCors(req, response)
        }
        return withCspHeaders(
          response,
          nonce,
        )
      }
    }
  }

  // Rate limit public API GET endpoints before the public-path bypass below;
  // otherwise enumeration requests return early without consuming a bucket.
  if (pathname.startsWith("/api/v1/public/") && !kabinetApi && req.method === "GET") {
    const ip = clientNetwork(req)
    const isDemoAccess = pathname.startsWith("/api/v1/public/demo-access/")
    // The answer behind a «ссылка на местоположение». Its token is the whole
    // secret, exactly as a demo link's is: it gets a bucket of its own keyed
    // by a hash (an open page asks twice a minute, and must not be starved by
    // the web chat of the same office), and it never reaches the log below.
    const isLocationShareLink = pathname.startsWith("/api/v1/public/location-share/")
    const capability = isDemoAccess || isLocationShareLink ? pathname.split("/")[5] || pathname : null
    // A bucket per link holds one link's visitors, and nobody who invents a
    // new token for every request: each such request opened a bucket of its
    // own, was never refused, cost a lookup in the database, and enough of
    // them pushed other buckets — the login limit among them — out of the
    // limiter's memory. So everything one address asks of these answers also
    // shares one ceiling, asked FIRST: a request refused here opens no bucket.
    if (capability && !checkRateLimit(`cap-addr:${ip}`, CAPABILITY_ADDRESS_RATE_LIMIT)) {
      log429("cap-addr", `cap-addr:${ip}`, pathname.replace(capability, "[redacted]"))
      return withCspHeaders(
        NextResponse.json({ error: "Too many requests" }, { status: 429 }),
        nonce,
      )
    }
    const capabilityHash = capability ? await hashForRateLimit(capability) : null
    const category = isDemoAccess ? "demo" : isLocationShareLink ? "share" : "public-get"
    const key = capabilityHash ? `${category}:${ip}:${capabilityHash}` : `pub-get:${ip}`
    if (!checkRateLimit(key, RATE_LIMIT_CONFIG.api)) {
      log429(category, key, capability ? pathname.replace(capability, "[redacted]") : pathname)
      return withCspHeaders(
        NextResponse.json({ error: "Too many requests" }, { status: 429 }),
        nonce,
      )
    }
  }

  // Allow public paths
  if (publicExactPaths.has(pathname) || publicPaths.some((p) => matchesPublicPath(pathname, p))) {
    const requestHeaders = trustedRequestHeaders(req, tenantSlug)
    requestHeaders.set("x-nonce", nonce)
    // Legal documents expose stable reviewer-facing language links. next-intl loads the message
    // bundle from x-locale before the page renders, so reading ?lang= only inside the page is too
    // late: every link otherwise renders in the request default (currently Russian). A valid legal
    // query wins over the browser cookie; malformed values fall back to the normal cookie/default.
    const localeCookie = req.cookies.get("NEXT_LOCALE")?.value
    // A «ссылка на местоположение» carries `?lang=` for the same reason: it is
    // the language of the manager who made it. Whoever opens it has no account
    // and usually no language cookie, and would otherwise always read Russian.
    // So does the ticket-closure link a customer gets by WhatsApp or e-mail: it
    // is the language that customer is written to in. An invoice link carries
    // the invoice's document language.
    // The app download pages are public links with an AZ · RU · EN switch.
    const appDownloadPage = matchesPublicPath(pathname, "/field") || matchesPublicPath(pathname, "/time")
    // The branch screen (a tablet at the entrance, no account) has the same switch.
    const branchScreenPage = matchesPublicPath(pathname, "/screen")
    // «Kabinetim» is opened by people with no language cookie on a new computer; it speaks Azerbaijani until they
    // choose, and its AZ · RU · EN switch is a `?lang=` link like the app pages'.
    const kabinetPage = matchesPublicPath(pathname, "/kabinet")
    // The trial's sign-up page (src/lib/trial): the site's «try it» buttons lead here, to people with no
    // language cookie. It starts in Azerbaijani too, and its AZ · RU · EN switch is a `?lang=` link.
    const startPage = matchesPublicPath(pathname, "/start")
    // A vacancy's page is opened by candidates, in Azerbaijani until they choose.
    const vacancyPage = matchesPublicPath(pathname, "/is/")
    const linkLocaleQuery = pathname.startsWith("/legal/")
      || pathname.startsWith("/share/location/")
      || pathname.startsWith("/ticket-closure/")
      || pathname.startsWith("/portal/invoice/")
      || pathname.startsWith("/portal/act/")
      || pathname.startsWith("/book/")
      // A survey's link speaks the language its client was written to in.
      || pathname.startsWith("/s/")
      // The WhatsApp signup window on the app host speaks the language of the tenant tab that opened it.
      || matchesPublicPath(pathname, "/connect/whatsapp")
      || appDownloadPage
      || branchScreenPage
      || kabinetPage
      || startPage
      || vacancyPage
      ? req.nextUrl.searchParams.get("lang")
      : null
    // The guided demo exists in exactly one language — the scenario's — so it
    // is pinned here rather than by nesting a second provider inside the page.
    // Nesting worked, but the visitor then downloaded two complete message
    // bundles: the root one in their cookie language plus Azerbaijani on top,
    // 3.1 MB of HTML on the page whose whole job is to sell the product.
    // Setting the locale before the root provider renders means one bundle.
    // The literal is guarded against the manifest by a test; importing the
    // scenario here would drag it into the middleware bundle.
    const demoLocale =
      matchesPublicPath(pathname, "/demo-open") || matchesPublicPath(pathname, "/demo-access/")
        ? "az"
        : null
    const publicLocale = demoLocale
      ?? (linkLocaleQuery === "en" || linkLocaleQuery === "ru" || linkLocaleQuery === "az"
        ? linkLocaleQuery
        // An agent opening the link for the first time has no language cookie;
        // these apps are used in Azerbaijan, so their pages start in Azerbaijani.
        : localeCookie ?? (appDownloadPage || branchScreenPage || kabinetPage || startPage || vacancyPage ? "az" : undefined))
    if (publicLocale) {
      requestHeaders.set("x-locale", publicLocale)
    }
    return withCspHeaders(
      NextResponse.next({ request: { headers: requestHeaders } }),
      nonce,
      false,
      pathname,
      cspReportOnly,
    )
  }

  // Allow health check
  if (pathname === "/api/health") {
    return withCspHeaders(nextWithTrustedTenant(req, tenantSlug), nonce)
  }

  // Allow public event registration pages
  if (/^\/events\/[^/]+\/register/.test(pathname)) {
    const requestHeaders = trustedRequestHeaders(req, tenantSlug)
    requestHeaders.set("x-nonce", nonce)
    // The language the guest chose; without one the page opens in the organizer's (src/i18n/request.ts).
    const asked = req.nextUrl.searchParams.get("lang") ?? req.cookies.get("NEXT_LOCALE")?.value
    if (asked === "az" || asked === "ru" || asked === "en") requestHeaders.set("x-locale", asked)
    return withCspHeaders(NextResponse.next({ request: { headers: requestHeaders } }), nonce)
  }

  // Authenticated AI-cost endpoints: each call burns paid upstream
  // tokens (Whisper ~$0.018/call, Anthropic for analyze). Without
  // a per-source bucket, a compromised session can burn a budget
  // fast. IP-keyed because the session JWT isn't easily decoded at
  // middleware layer; ai bucket = 20 req/min.
  if (/^\/api\/v1\/calls\/[^/]+\/(transcribe|analyze)\b/.test(pathname) && req.method === "POST") {
    const ip = clientNetwork(req)
    const key = `ai-calls:${ip}`
    if (!checkRateLimit(key, RATE_LIMIT_CONFIG.ai)) {
      log429("ai-calls", key, pathname)
      return withCspHeaders(
        NextResponse.json({ error: "Too many transcription requests. Please try again later." }, { status: 429 }),
        nonce,
      )
    }
  }

  // T8 Cobrowse signaling: WebRTC ICE trickle bursts demand a
  // dedicated bucket (see RATE_LIMIT_CONFIG.cobrowseSignal). Agent
  // side keyed by the session id from the URL; customer side by
  // joinToken hash from the body (cheap parse via clone) — but
  // body access in middleware is async + complex, so for slice-2b
  // we key the customer side by IP and let the per-IP cap absorb
  // typical home/office network egress. Slice-2c can move to a
  // token-keyed bucket if necessary.
  if (/^\/api\/v1\/cobrowse\/sessions\/[^/]+\/signal$/.test(pathname) && req.method === "POST") {
    const sessionId = pathname.split("/")[5] || "unknown"
    const key = `cobrowse-sig-agent:${sessionId}`
    if (!checkRateLimit(key, RATE_LIMIT_CONFIG.cobrowseSignal)) {
      log429("cobrowse-signal", key, pathname)
      return withCspHeaders(
        NextResponse.json({ error: "Cobrowse signal rate limit exceeded." }, { status: 429 }),
        nonce,
      )
    }
  }
  if (pathname === "/api/v1/public/cobrowse/signal" && req.method === "POST") {
    const ip = clientNetwork(req)
    const key = `cobrowse-sig-cust:${ip}`
    if (!checkRateLimit(key, RATE_LIMIT_CONFIG.cobrowseSignal)) {
      log429("cobrowse-signal", key, pathname)
      return withCspHeaders(
        NextResponse.json({ error: "Cobrowse signal rate limit exceeded." }, { status: 429 }),
        nonce,
      )
    }
  }

  // SECURITY (FIX 4): defense-in-depth mobile-token scope guard.
  // If the Authorization header contains a Bearer token that decodes (without
  // DB verification) as a mobile JWT (has `agentId` claim), and the path is NOT
  // under an explicit versioned MTM namespace, reject immediately with 401.
  // This is a SECONDARY guard — FIX 1 (requireAuth) and FIX 2 (getOrgId) are
  // the primary enforcement. This layer catches any route that neither calls
  // requireAuth nor getOrgId but receives a raw mobile Bearer token.
  // We deliberately do NOT do a heavy DB re-check here (Edge runtime, no prisma)
  // — a best-effort JWT decode is sufficient for this defense-in-depth layer.
  //
  // EDGE SAFETY: Buffer.from(..., "base64url") is a Node.js API NOT available in
  // the Edge runtime — calling it here would throw and the catch would fail open.
  // We use atob() (available in Edge/browser globals) after converting base64url
  // to standard base64 (replace `-`→`+`, `_`→`/`, add `=` padding) instead.
  if (
    pathname.startsWith("/api/") &&
    !isMtmApiPath(pathname) &&
    !pathname.startsWith("/api/auth/") // exclude NextAuth callbacks
  ) {
    const authorizationHeader = req.headers.get("authorization")
    if (authorizationHeader?.startsWith("Bearer ") && !authorizationHeader.startsWith("Bearer ld_")) {
      // Best-effort decode — no signature verification (Edge-safe, no Node.js crypto).
      // Enough to detect the agentId claim that distinguishes mobile from web JWTs.
      try {
        const token = authorizationHeader.slice(7)
        const parts = token.split(".")
        if (parts.length === 3) {
          // Size guard: cap the base64-encoded payload segment to 8 kB to prevent
          // a crafted oversized token from causing excessive memory use in atob/JSON.parse.
          // A legitimate mobile JWT payload (agentId, userId, orgId, email, name, role)
          // is well under 1 kB when base64-encoded.
          if (parts[1].length <= 8192) {
            // Convert base64url → standard base64 (atob requires standard base64).
            const b64 = parts[1].replace(/-/g, "+").replace(/_/g, "/").padEnd(
              parts[1].length + (4 - (parts[1].length % 4)) % 4,
              "=",
            )
            const payloadJson = atob(b64)
            const payload = JSON.parse(payloadJson)
            // Both legacy actor tokens and canonical app tokens are mobile.
            // This unverified hint can only deny; route handlers verify crypto.
            // Web/session tokens, API keys (already excluded via ld_ prefix),
            // and other Bearer tokens do NOT have agentId → fall through normally.
            if (payload?.agentId || payload?.iss === "leaddrive:identity:mobile:v1") {
              console.warn(
                `[mobile-auth][middleware-reject] mobile JWT rejected on non-MTM path — agentId=${payload.agentId} path=${pathname}`
              )
              return withCspHeaders(
                NextResponse.json(
                  { error: "Unauthorized", message: "Mobile tokens are not permitted on this endpoint" },
                  { status: 401 },
                ),
                nonce,
              )
            }
          }
        }
      } catch {
        // Malformed JWT or decode error — let the route handler reject it.
      }
    }
  }

  // MTM API: mobile JWT + session auth are handled inside route handlers, and
  // this branch returns before the central /api/v1/* gate below. `isMtmApiPath`
  // preserves the v1 compatibility namespace and admits only reviewed v2
  // mobile handlers. Session callers need field-suite admission here; each
  // handler's capability wrapper remains the exact Route & Field / Workforce
  // boundary.
  if (isMtmApiPath(pathname)) {
    if (sessionMtmApiBlocked((req as any).auth?.user, pathname)) {
      return withCspHeaders(
        NextResponse.json(
          { error: "Forbidden", message: "No field capability is enabled for your organization." },
          { status: 403 },
        ),
        nonce,
      )
    }
    return withCspHeaders(nextWithTrustedTenant(req, tenantSlug), nonce)
  }

  // Rate-limit webhook source endpoints by client IP. Runs BEFORE signature
  // verification in the handlers — caps HMAC-verification CPU burn and naive
  // single-source flooding. Legitimate upstreams (Meta, Telegram, WhatsApp)
  // arrive from distributed IP ranges, so per-IP bucketing rarely affects
  // real traffic. The namespace per provider prevents one source's flood
  // from starving another.
  // Excludes /api/v1/webhooks/manage/* (authenticated user CRUD, not a webhook).
  const isWebhookManage =
    pathname === "/api/v1/webhooks/manage" || pathname.startsWith("/api/v1/webhooks/manage/")
  const isWebhookSource =
    (pathname.startsWith("/api/v1/webhooks/") && !isWebhookManage) ||
    pathname.startsWith("/api/v1/calls/webhook") ||
    pathname === THREECX_LOOKUP_PATH ||
    VOICE_AGENT_INTERNAL_PATHS.has(pathname) ||
    pathname.startsWith("/api/v1/calendar/feed/") ||
    pathname.startsWith("/api/v1/payment-webhooks/") ||
    pathname === BRIGHT_DATA_WEBHOOK_PATH ||
    pathname === APIFY_WEBHOOK_PATH ||
    FACEBOOK_NATIVE_WORKER_PATHS.has(pathname)
  if (isWebhookSource) {
    const ip = clientNetwork(req)
    let namespace = "other"
    let webhookLimit = RATE_LIMIT_CONFIG.webhook
    if (pathname.startsWith("/api/v1/webhooks/")) {
      namespace = pathname.split("/")[4] || "other"
    } else if (pathname.startsWith("/api/v1/calls/webhook") || pathname === THREECX_LOOKUP_PATH) {
      namespace = "calls"
    } else if (pathname === ASTERISK_INBOUND_BROWSER_READY_PATH) {
      namespace = "asterisk-inbound-readiness"
      webhookLimit = RATE_LIMIT_CONFIG.inboundReadiness
    } else if (VOICE_AGENT_INTERNAL_PATHS.has(pathname)) {
      namespace = "voice-agent-runtime"
    } else if (pathname.startsWith("/api/v1/calendar/feed/")) {
      namespace = "calendar"
    } else if (pathname.startsWith("/api/v1/payment-webhooks/")) {
      namespace = "payments"
    } else if (pathname === BRIGHT_DATA_WEBHOOK_PATH) {
      namespace = "bright-data"
    } else if (pathname === APIFY_WEBHOOK_PATH) {
      namespace = "apify"
    } else if (FACEBOOK_NATIVE_WORKER_PATHS.has(pathname)) {
      namespace = "facebook-native-worker"
    }
    const webhookKey = `webhook:${namespace}:${ip}`
    if (!checkRateLimit(webhookKey, webhookLimit)) {
      log429("webhook", webhookKey, pathname)
      return withCspHeaders(
        NextResponse.json(
          {
            error: `Webhook rate limit exceeded. Max ${webhookLimit.maxRequests} req/min per source IP.`,
          },
          { status: 429 },
        ),
        nonce,
      )
    }
  }

  // Allow public API (web-to-lead, calendar feed, journey processor, webhooks, payment webhooks).
  // Bright Data uses its route-level context-bound bearer secret; middleware
  // must let the exact callback path reach that verifier without opening the
  // surrounding social provider namespace.
  if (pathname.startsWith("/api/v1/public/") || pathname.startsWith("/api/v1/calendar/feed/") || pathname.startsWith("/api/v1/webhooks/") || pathname === "/api/v1/journeys/process" || pathname.startsWith("/api/v1/calls/webhook") || pathname === THREECX_LOOKUP_PATH || VOICE_AGENT_INTERNAL_PATHS.has(pathname) || pathname.startsWith("/api/v1/calls/twiml") || pathname.startsWith("/api/cron/") || pathname.startsWith("/api/v1/social/cron/") || pathname.startsWith("/api/v1/payment-webhooks/") || pathname === BRIGHT_DATA_WEBHOOK_PATH || pathname === APIFY_WEBHOOK_PATH || FACEBOOK_NATIVE_WORKER_PATHS.has(pathname) || isDemoSocialOAuthCallback(req, pathname)) {
    return withCspHeaders(nextWithTrustedTenant(req, tenantSlug), nonce)
  }

  // API-key authenticated requests (Bearer ld_...) — rate-limit by hashed key BEFORE
  // bypassing session auth. Auth itself is verified in src/lib/api-auth.ts. A leaked
  // key would otherwise allow unbounded flooding until manual revocation.
  if (pathname.startsWith("/api/") && req.headers.get("authorization")?.startsWith("Bearer ld_")) {
    const apiKey = req.headers.get("authorization")!.slice("Bearer ".length)
    const keyHash = await hashForRateLimit(apiKey)
    const apiKeyLimitKey = `apikey:${keyHash}`
    if (!checkRateLimit(apiKeyLimitKey, RATE_LIMIT_CONFIG.apiKey)) {
      log429("apikey", apiKeyLimitKey, pathname)
      return withCspHeaders(
        NextResponse.json(
          { error: "API key rate limit exceeded. Max 300 req/min." },
          { status: 429 },
        ),
        nonce,
      )
    }
    return withCspHeaders(nextWithTrustedTenant(req, tenantSlug), nonce)
  }

  // Check authentication — unauthenticated users go to login
  if (!req.auth) {
    // …except a script. fetch() follows the redirect below and receives the
    // login page with a 200, so the caller's `response.json()` dies on
    // "Unexpected token '<'" — which is what an admin saw on 2026-10-02 after
    // resetting their own password killed the session the page was running on.
    // An API call gets an answer it can parse; a navigation keeps the redirect.
    if (pathname.startsWith("/api/") && isBrowserScriptRequest(req)) {
      return withCspHeaders(
        NextResponse.json({ error: "Unauthorized", code: SESSION_EXPIRED_CODE }, { status: 401 }),
        nonce,
      )
    }
    // For tenant subdomains, build redirect URL from Host header (not req.url which NextAuth
    // overrides with NEXTAUTH_URL). This keeps users on zeytunpharm.leaddrivecrm.org/login
    // instead of redirecting to app.leaddrivecrm.org/login.

    if (pathname === "/") {
      return withCspHeaders(NextResponse.redirect(new URL("/login", here)), nonce)
    }
    const loginUrl = new URL("/login", here)
    // A page keeps its query: `?task=<id>` is which card a colleague's link opens.
    loginUrl.searchParams.set("callbackUrl", pathname.startsWith("/api/") ? pathname : `${pathname}${req.nextUrl.search}`)
    return withCspHeaders(NextResponse.redirect(loginUrl), nonce)
  }

  // 2FA enforcement — redirect to verify/setup if needed
  const session2fa = req.auth as any
  if (session2fa?.user?.needs2fa && !pathname.startsWith("/login/verify-2fa") && !pathname.startsWith("/api/")) {
    return withCspHeaders(NextResponse.redirect(new URL("/login/verify-2fa", here)), nonce)
  }
  if (session2fa?.user?.needsSetup2fa && !pathname.startsWith("/login/setup-2fa") && !pathname.startsWith("/api/")) {
    return withCspHeaders(NextResponse.redirect(new URL("/login/setup-2fa", here)), nonce)
  }

  // A company whose self-registered trial is over (src/lib/trial): the CRM is closed to it — every
  // page goes to the «trial ended» screen, every API call but that screen's own answers 403. Decided
  // here from the token, before the root redirect and any route. Nothing is deleted.
  if (trialRequestDenial({ pathname, role: session2fa?.user?.role, trialEndsAt: session2fa?.user?.trialEndsAt })) {
    return withCspHeaders(
      pathname.startsWith("/api/")
        ? NextResponse.json({ error: "The trial is over", code: TRIAL_ENDED_CODE }, { status: 403 })
        : NextResponse.redirect(new URL(TRIAL_ENDED_PATH, here)),
      nonce,
    )
  }

  // Redirect root to dashboard to avoid Next.js 16 standalone InvariantError on "/".
  // On tenant subdomains, req.url is normalised by NextAuth to NEXTAUTH_URL
  // (=app.leaddrivecrm.org), which would bounce authed tenant users off their
  // own subdomain onto the main app host. Rebuild the base URL from the Host
  // header so the client stays on {tenant}.leaddrivecrm.org/dashboard.
  if (pathname === "/") {
    // Куда именно — решает стартовая страница тенанта: заданная суперадмином
    // либо первый доступный пункт меню. Жёсткий /dashboard упирался в гейт у
    // тенантов без модуля `crm` (напр. чистый соцмониторинг).
    const landing = resolveTenantLandingPath({
      plan: (req.auth as any)?.user?.plan || "enterprise",
      addons: (req.auth as any)?.user?.addons || [],
      modules: (req.auth as any)?.user?.modules,
      role: (req.auth as any)?.user?.role,
      // The menu withholds org-wide pages from a person with hidden modules;
      // without the list here, the landing could be a page the layout refuses.
      hiddenModules: (req.auth as any)?.user?.hiddenModules,
      landingPath: (req.auth as any)?.user?.landingPath,
    }, isStaffDriveHost(host))
    return withCspHeaders(NextResponse.redirect(new URL(landing, here)), nonce)
  }

  // Inject organization context + nonce into headers for server components
  const session = req.auth as any
  const headers = trustedRequestHeaders(req, tenantSlug)
  headers.set("x-nonce", nonce)
  const orgId = session?.user?.organizationId
  const role = session?.user?.role
  const userId = session?.user?.id
  if (orgId) {
    headers.set("x-organization-id", String(orgId))
  }
  if (userId) {
    headers.set("x-user-id", String(userId))
  }
  if (role) {
    headers.set("x-user-role", String(role))
  }

  // Inject locale from cookie for i18n
  const localeCookie = req.cookies.get("NEXT_LOCALE")?.value
  if (localeCookie) {
    headers.set("x-locale", localeCookie)
  }

  // Admin-only settings routes (security-sensitive)
  const ADMIN_ONLY_SETTINGS = ["/settings/roles", "/settings/security", "/settings/billing"]
  if (ADMIN_ONLY_SETTINGS.some((p) => pathname === p || pathname.startsWith(p + "/")) && role !== "admin" && role !== "superadmin") {
    return withCspHeaders(NextResponse.redirect(new URL("/", here)), nonce)
  }

  // An outside reviewer under NDA (src/lib/reviewer-access.ts): read-only, no
  // settings, no users, no journal, no export, and nothing after the end date —
  // decided here from the token, before any route runs. The module gates below
  // still apply on top: the sections the admin did not tick arrive hidden.
  if (role === REVIEWER_ROLE) {
    const denial = reviewerRequestDenial({
      pathname,
      method: req.method,
      accessUntil: session?.user?.reviewerAccessUntil,
    })
    const uploadScope = denial ? null : reviewerUploadScope(pathname)
    const uploadModule = uploadScope ? (PERMISSION_MODULE_TO_MODULE_ID[uploadScope] ?? uploadScope) as ModuleId : null
    const uploadBlocked = Boolean(uploadModule && uploadModule in MODULE_REGISTRY && sessionModuleBlocked(session?.user, uploadModule))
    if (denial === "expired") {
      return withCspHeaders(
        pathname.startsWith("/api/")
          ? NextResponse.json({ error: "Unauthorized", code: SESSION_EXPIRED_CODE }, { status: 401 })
          : NextResponse.redirect(new URL("/login", here)),
        nonce,
      )
    }
    if (denial === "forbidden" || uploadBlocked) {
      return withCspHeaders(
        pathname.startsWith("/api/") || pathname.startsWith("/uploads/")
          ? NextResponse.json({ error: "Forbidden", message: "Not available to a reviewer" }, { status: 403 })
          : NextResponse.redirect(new URL("/", here)),
        nonce,
      )
    }
  }

  // Module gating for API routes: block requests to a module the tenant hasn't
  // enabled. This is the CENTRAL gate that closes the leak where getSession/
  // getOrgId routes (which don't call requireAuth) skip the per-route module
  // check. Page routes are covered by the dashboard layout guard, so we gate
  // API namespaces only here: `/api/v1/*` and the three finance namespaces that
  // predate it (see MODULE_GATED_API_PREFIXES). Uses the JWT's materialised
  // modules (session.user.modules) — Edge-safe, no DB. Skips: superadmin;
  // callers with no session modules (API-key/mobile — the route's own auth
  // handles them); public/webhook/auth paths already returned earlier; paths
  // whose module can't be resolved or isn't a real ModuleId (the bridge handles
  // renamed ones).
  //
  // A route of a section of Settings ticked for this person answers as it does
  // for an admin, whom no mask narrows: the gate reads the organization's own
  // modules, and the per-user check below is skipped (lib/settings-sections.ts;
  // Channels' WhatsApp part answers to the inbox, which may be hidden from them).
  const tickedSectionPath = pathname.startsWith("/api/") && heldSectionsForPath(session?.user ?? {}, pathname).length > 0
  const moduleGateUser = tickedSectionPath && session?.user?.sectionTenantModules
    ? { ...session.user, modules: session.user.sectionTenantModules }
    : session?.user
  if (MODULE_GATED_API_PREFIXES.some((prefix) => pathname.startsWith(prefix))) {
    const resolved = resolveModuleFromPath(pathname)
    if (resolved) {
      const moduleId = (PERMISSION_MODULE_TO_MODULE_ID[resolved] ?? resolved) as ModuleId
      // The product catalog answers to every module that picks lines from it, not to Finance alone
      // (permissions.ts, CATALOG_HOME_MODULES): it is closed only when all of them are.
      const blocked = isCatalogApiPath(pathname)
        ? CATALOG_HOME_MODULES.every((id) => sessionModuleBlocked(moduleGateUser, id))
        : sessionModuleBlocked(moduleGateUser, moduleId)
      if (moduleId in MODULE_REGISTRY && blocked) {
        return withCspHeaders(
          NextResponse.json(
            { error: "Forbidden", message: `Module "${moduleId}" is not enabled for your organization.` },
            { status: 403 },
          ),
          nonce,
        )
      }
    }
  }

  // The same question for ONE person, on the namespaces the gate above never
  // looks at (see hideableIdForUngatedApiPath). Everything that gate does cover
  // is already per-user: `session.user.modules` arrives masked. A caller with
  // no session (API key, mobile JWT) has no list and is left to the route.
  const userHiddenId = hideableIdForUngatedApiPath(pathname)
  if (
    userHiddenId
    && !tickedSectionPath
    && effectiveHiddenModules(session?.user?.role, session?.user?.hiddenModules).includes(userHiddenId)
  ) {
    return withCspHeaders(
      NextResponse.json(
        { error: "Forbidden", message: `Module "${userHiddenId}" is not available to your account.` },
        { status: 403 },
      ),
      nonce,
    )
  }

  return withCspHeaders(
    NextResponse.next({ request: { headers } }),
    nonce,
    isIframeAllowedPath(pathname),
    pathname,
    false,
    !pathname.startsWith("/api/"),
  )
}) as unknown as (req: NextRequest, ...rest: unknown[]) => NextResponse

/**
 * The administration's own address (lib/platform-admin/host.ts). It is answered before the CRM's
 * sign-in is looked at: no CRM session is read here, and none of its cookies go further.
 */
function platformAdminProxy(req: NextRequest): NextResponse {
  const { pathname } = req.nextUrl
  const nonce = crypto.randomUUID()
  const finish = (response: NextResponse) => {
    withCspHeaders(response, nonce, false, pathname)
    if (!pathname.startsWith("/_next/")) response.headers.set("Cache-Control", "no-store")
    response.headers.set("Referrer-Policy", "no-referrer")
    response.headers.set("X-Robots-Tag", "noindex, nofollow")
    response.headers.set("Cross-Origin-Opener-Policy", "same-origin")
    return response
  }
  // The browser's own reports, which a page sends wherever it is open.
  if (req.method === "POST" && (pathname === CSP_REPORT_URI || pathname === WEB_VITALS_URI || pathname === CLIENT_ERROR_URI)) {
    return finish(new NextResponse(null, { status: 204 }))
  }
  const decision = decidePlatformHostRequest(pathname, req.cookies.has(PLATFORM_SESSION_COOKIE))
  if (decision.kind === "no_crm_session") return finish(NextResponse.json(null))
  if (decision.kind === "not_found") return finish(new NextResponse(null, { status: 404 }))
  if (decision.kind === "redirect") return finish(NextResponse.redirect(new URL(decision.to, PLATFORM_ADMIN_ORIGIN)))
  const headers = trustedRequestHeaders(req, null)
  headers.set(PLATFORM_ADMIN_HEADER, "1")
  headers.set("x-nonce", nonce)
  headers.set("cookie", platformCookieHeader(req.headers.get("cookie")))
  const locale = pathname.startsWith("/demo-open") ? "az" : req.cookies.get("NEXT_LOCALE")?.value
  if (locale) headers.set("x-locale", locale)
  return finish(NextResponse.next({ request: { headers } }))
}

/**
 * API calls resolve the session from the cookie here and leave the database refresh to the route,
 * which runs it anyway (lib/auth-refresh-scope). Pages and auth endpoints keep the full refresh.
 */
export default function proxy(req: NextRequest, ...rest: unknown[]) {
  const host = req.headers.get("host")
  if (isPlatformAdminHost(host)) return platformAdminProxy(req)
  const startedElsewhere = handOverToStartingAddress(req)
  if (startedElsewhere) return startedElsewhere
  const answer = proxyDefersSessionRefresh(req.nextUrl.pathname)
    ? withSessionRefreshDeferred(() => authMiddleware(req, ...rest))
    : authMiddleware(req, ...rest)
  // The session is renewed on every request, so its cookie leaves from here too (lib/brand.ts).
  return ownDomainOfHost(host) ? Promise.resolve(answer).then((response) => {
    if (!(response instanceof Response)) return response
    // The same pages as at app.leaddrivecrm.org: search engines listed LeadDrive's prices and demo under StaffDrive's name.
    response.headers.set("X-Robots-Tag", "noindex, nofollow")
    return withSessionCookieOfHost(response, host)
  }) : answer
}

export const config = {
  // Only concrete public asset namespaces and exact root assets bypass the
  // auth proxy. Never exempt an extension globally: dynamic dashboard routes
  // accept arbitrary `[id]` strings, so `/contacts/foo.png` is still a CRM
  // page and must be redirected when no session exists.
  //
  // F-41 uploads of every supported extension bypass this middleware only
  // under the exact `uploads/` root so the beforeFiles rewrite can reach the
  // authorization-aware `/api/v1/uploads/*` handler.
  // The proxy route itself requires a browser session for private paths and
  // permits anonymous reads only for its exact hardened email/logo namespace,
  // so this matcher bypass does not decide upload authorization.
  // `api/help-videos/*` is also bypassed because the route has its own filename whitelist
  // and streams local tutorial assets; otherwise mp4 Range requests are
  // redirected by auth before the video element can load metadata.
  matcher: [
    "/((?!_next/(?:static|image)(?:/|$)|api/help-videos(?:/|$)|uploads/.*\\.(?:png|jpg|jpeg|gif|svg|webp|ico|heic|pdf|docx?|xlsx?|pptx?|csv|txt|zip|rar)$|(?:icons|marketing|wallpapers|sounds|vendor)(?:/|$)|(?:favicon\\.ico|favicon\\.svg|favicon-32\\.png|apple-touch-icon\\.png|android-(?:192|512)\\.png|meta-app-icon-1024\\.png|file\\.svg|globe\\.svg|logo\\.svg|next\\.svg|vercel\\.svg|window\\.svg|leaflet\\.css|ldtrack\\.js|track\\.js|widget\\.js|robots\\.txt|sitemap\\.xml)$).*)",
  ],
}
