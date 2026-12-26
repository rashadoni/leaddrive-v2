import { logOperationalFailure } from "./telemetry/operational-failure"
import { NextRequest, NextResponse } from "next/server"
import { auth } from "./auth"
import { actingMayWrite, actingPerson } from "./acting-person"
import { prisma } from "./prisma"
import { readTrialState, trialEnded } from "@/lib/trial/trial"
import { runWithRlsBypass, enterTenantContext } from "./rls-context"
import { preloadTenantDataKeys } from "./crypto/tenant-data-keys"
import { isMtmApiPath } from "./mtm/mobile-api-path"
import { isMtmWebOnlyPath } from "./mtm-web-only"
import { checkPermission, resolveModuleFromPath, methodToAction, PERMISSION_MODULE_TO_MODULE_ID, type Role, type Module, type Action } from "./permissions"
import { hasModule, moduleRecordFromOrgFields, type ModuleId, MODULE_REGISTRY } from "./modules"
import { customerPhonePrivacyEnabled } from "./customer-phone-privacy"
import { effectiveHiddenChannels, effectiveHiddenModules, hideableIdForGateModule } from "./user-module-access"
import { effectiveSettingsSections, settingsGrantAllows } from "./settings-sections"
import { profileAnswer, sessionProfile } from "./erp/access"
import { getMobileAuth, resolveMobileAuth } from "./mobile-auth"
import crypto from "crypto"
import { recordReviewerRead } from "./audit/reviewer-read-log"
import { orgRoleAccess, rememberRoleAccess } from "./role-access-server"

/**
 * The browser's session, or — inside `readAsPerson` (lib/acting-person.ts, MCP Connect) — the person whose access was
 * already proven. Everything below asks that person exactly what it asks a session.
 */
async function currentSession() {
  const person = actingPerson()
  return person ? { user: { ...person, needs2fa: false, needsSetup2fa: false } } : auth()
}

/**
 * Enter the tenant context for the rest of this request and load the
 * organization's data key ring (`src/lib/crypto/tenant-data-keys.ts`), so the
 * route's synchronous PII column reads and writes find it. The preload never
 * throws; it is a Map lookup while the ring is fresh.
 */
async function enterTenant(orgId: string): Promise<void> {
  if (enterTenantContext(orgId)) await preloadTenantDataKeys(orgId)
}

// In-memory cache for org status + module access checks
const orgCache = new Map<string, { checkedAt: number; isActive: boolean; plan: string; addons: string[]; modules: Record<string, boolean> }>()
const ORG_CACHE_INTERVAL = 30_000 // 30 seconds

// In-memory cache for orgId → slug (used for cross-tenant binding check)
const orgSlugCache = new Map<string, { checkedAt: number; slug: string }>()
const ORG_SLUG_CACHE_INTERVAL = 60_000 // 60 seconds — slug rarely changes

/**
 * Module gate for routes that authenticate via getSession/getOrgId (which do
 * NOT gate modules) instead of requireAuth (which gates inline). Reuses the
 * same org cache + features→modules materialisation as requireAuth, so the
 * result is identical.
 *
 * Fail-OPEN on a DB/cache error is DELIBERATE (not inherited-by-analogy): if the
 * org load throws, the DB is down — so the calling route's OWN data query fails
 * too and serves nothing, meaning fail-open here cannot leak paid data, whereas
 * fail-closed would 403 paying customers during a transient blip. (Consistent
 * with requireAuth's non-critical catch.) Callers should skip it for superadmins.
 *
 *   const session = await getSession(req)
 *   const orgId = session?.orgId || (await getOrgId(req))
 *   if (session?.role !== "superadmin" && !(await orgHasModule(orgId, "crm")))
 *     return moduleDisabledResponse("crm")
 */
export async function orgHasModule(orgId: string, moduleId: ModuleId): Promise<boolean> {
  try {
    const ctx = await loadOrgContext(orgId)
    return hasModule({ plan: ctx.plan, addons: ctx.addons, modules: ctx.modules }, moduleId)
  } catch {
    // Fail-OPEN: DB down → route's own data query will fail too → no leak.
    return true
  }
}

/**
 * Internal: load (or return cached) org plan/addons/modules for the given orgId.
 * Shared by orgHasModule and getOrgModuleContext so the DB query is never duplicated.
 * Fail-OPEN on DB error (consistent with requireAuth and orgHasModule).
 */
async function loadOrgContext(orgId: string): Promise<{ isActive: boolean; plan: string; addons: string[]; modules: Record<string, boolean> }> {
  const now = Date.now()
  const cached = orgCache.get(orgId)
  if (cached && now - cached.checkedAt < ORG_CACHE_INTERVAL) {
    return cached
  }
  let isActive = false
  let plan = "starter"
  let addons: string[] = []
  const modules: Record<string, boolean> = {}
  try {
    const org = await prisma.organization.findUnique({
      where: { id: orgId },
      select: { isActive: true, plan: true, addons: true, features: true, modules: true },
    })
    isActive = org?.isActive ?? false
    plan = org?.plan || "starter"
    addons = (org?.addons as string[]) || []
    Object.assign(modules, moduleRecordFromOrgFields({
      features: org?.features,
      modules: org?.modules,
    }))
  } catch {
    // Fail-OPEN: DB down → route's own data query will fail too → no leak.
  }
  const ctx = { checkedAt: now, isActive, plan, addons, modules }
  orgCache.set(orgId, ctx)
  return ctx
}

/**
 * Tenant suspension is a revocation event, so it must never use the 30-second
 * module/plan cache. A stale "active" value would otherwise keep browser
 * sessions usable after an administrator disables the organization. Database
 * errors fail closed because this check is part of authentication, not an
 * optional feature gate.
 */
async function organizationSecurityFresh(orgId: string) {
  try {
    const organization = await runWithRlsBypass(() => prisma.organization.findUnique({
      where: { id: orgId },
      select: { isActive: true, settings: true },
    }))
    return { active: organization?.isActive === true, phonePrivacy: customerPhonePrivacyEnabled(organization?.settings) }
  } catch {
    return { active: false, phonePrivacy: false }
  }
}

/**
 * Returns the org's plan/addons/modules for use with canNotifySection / NotificationAccessCtx.
 * Reuses the same in-memory cache as orgHasModule.
 * Fail-OPEN on DB error (never blocks API responses).
 */
export async function getOrgModuleContext(orgId: string): Promise<{ plan: string; addons: string[]; modules: Record<string, boolean> }> {
  const { plan, addons, modules } = await loadOrgContext(orgId)
  return { plan, addons, modules }
}

/**
 * 403 for a module the tenant has but an admin hid from the caller. Worded
 * apart from `moduleDisabledResponse` so support can tell "not bought" from
 * "not granted to you" in a bug report.
 */
function userModuleHiddenResponse(moduleId: string): NextResponse {
  return NextResponse.json(
    { error: "Forbidden", message: `Module "${moduleId}" is not available to your account.` },
    { status: 403 }
  )
}

/** Standard 403 for a disabled module (shared by getOrgId-based route guards). */
export function moduleDisabledResponse(moduleId: string): NextResponse {
  return NextResponse.json(
    { error: "Forbidden", message: `Module "${moduleId}" is not enabled for your organization.` },
    { status: 403 }
  )
}

async function getOrgSlug(orgId: string): Promise<string> {
  const now = Date.now()
  const cached = orgSlugCache.get(orgId)
  if (cached && now - cached.checkedAt < ORG_SLUG_CACHE_INTERVAL) return cached.slug
  try {
    // RLS: runs during auth bootstrap (before tenant context exists);
    // organizations is a global table today, wrapped anyway for future-proofing.
    const org = await runWithRlsBypass(() => prisma.organization.findUnique({
      where: { id: orgId },
      select: { slug: true },
    }))
    const slug = org?.slug || ""
    orgSlugCache.set(orgId, { checkedAt: now, slug })
    return slug
  } catch {
    return cached?.slug ?? ""
  }
}

/**
 * Cross-tenant binding defense-in-depth: middleware already redirects browser
 * traffic on a tenant subdomain whose session belongs to a different org, but
 * direct API calls (or a race where middleware didn't block) get a second
 * check here. Compares the x-tenant-slug header (set by middleware from the
 * {slug}.leaddrivecrm.org host) against the slug of the authenticated org.
 * Superadmin is intentionally not exempt: cross-tenant admin work belongs on
 * the app-host admin surface, not on a tenant's normal CRM/API subdomain.
 * Returns true if allowed, false if mismatch.
 */
async function tenantBindingOk(req: NextRequest, orgId: string): Promise<boolean> {
  const tenantSlug = req.headers.get("x-tenant-slug")
  if (!tenantSlug) return true // not on a tenant subdomain
  if (!orgId) return false
  const orgSlug = await getOrgSlug(orgId)
  return orgSlug === tenantSlug
}

export interface AuthResult {
  orgId: string
  userId: string
  role: Role
  email: string
  name: string
  /**
   * Authentication provenance. Production resolvers always set this. It is
   * optional at the type boundary for compatibility with narrow internal/test
   * AuthResult fixtures; security-sensitive consumers must compare it to an
   * exact value and therefore fail closed when older fixtures omit it.
   */
  principalType?: "session" | "api_key"
  /**
   * Modules an admin hid from this person (see user-module-access.ts). Set for
   * browser sessions only, already empty for admin/superadmin, and re-read from
   * the user row on every request by auth(). An API key is the organization's
   * credential, not a person's, so it never carries one. Absent, not empty,
   * for an unrestricted person — the result of everyone nobody has restricted
   * is exactly what it was before this field existed.
   */
  hiddenModules?: string[]
  /**
   * Inbox numbers and pages an admin hid from this person (lib/inbox/channel-access). Same
   * provenance as `hiddenModules`: the user row re-read by auth() on every request; absent for an
   * admin, an API key or anyone nobody has restricted.
   */
  hiddenChannelConfigIds?: string[]
  /**
   * Sections of Settings an admin ticked for this person (lib/settings-sections). Same provenance
   * as `hiddenModules`; absent for an admin, a reviewer, an API key or anyone with no tick.
   */
  settingsSections?: string[]
  /**
   * The profile of «Склад» and «Бухгалтерия» an administrator gave this person (lib/erp/access). Same provenance as
   * `hiddenModules`; absent for an API key and for whoever has none.
   */
  erpProfile?: string
  /** Fresh server-side organization policy. Never copied from JWT/client claims.
   * Absent means the default, unrestricted policy for legacy internal fixtures. */
  hideCustomerPhoneForOperators?: boolean
}

function sessionHiddenModules(role: Role, stored: unknown): { hiddenModules?: string[] } {
  const hiddenModules = effectiveHiddenModules(role, stored)
  return hiddenModules.length > 0 ? { hiddenModules } : {}
}

function sessionSettingsSections(role: Role, stored: unknown): { settingsSections?: string[] } {
  const settingsSections = effectiveSettingsSections(role, stored)
  return settingsSections.length > 0 ? { settingsSections } : {}
}

function sessionErpProfile(role: Role, stored: unknown): { erpProfile?: string } {
  const erpProfile = sessionProfile(role, stored)
  return erpProfile ? { erpProfile } : {}
}

function sessionHiddenChannels(role: Role, stored: unknown): { hiddenChannelConfigIds?: string[] } {
  const hiddenChannelConfigIds = effectiveHiddenChannels(role, stored)
  return hiddenChannelConfigIds.length > 0 ? { hiddenChannelConfigIds } : {}
}

/**
 * Narrow escape hatch for a compatibility split where an existing permission
 * scope (`mtm`) is retained but its historical tenant-module entitlement is
 * replaced by a capability check inside the tenant RLS frame. This is kept
 * deliberately closed to every module except `mtm`; callers must pair it with
 * `requireTenantCapabilityAccessResponse` before reading domain data.
 */
export interface RequireAuthOptions {
  deferLegacyModuleGate?: "mtm"
}

type SessionUserSecurityClaims = {
  needs2fa?: boolean
  needsSetup2fa?: boolean
}

type CookieSessionResolution =
  | { session: AuthResult; denial?: never }
  | { session?: never; denial: "unauthenticated" | "2fa" | "inactive_organization" }

/**
 * Resolve only an Auth.js browser session. This helper deliberately has no
 * API-key or mobile-token fallback: callers use it for self-service operations
 * whose target identity must be the human represented by the session cookie.
 *
 * auth()'s JWT callback performs the fresh password/session-fingerprint check.
 * The checks below add the same MFA and active-tenant floor used by the public
 * auth helpers before a route can receive an AuthResult.
 */
async function resolveCookieSession(): Promise<CookieSessionResolution> {
  try {
    const rawSession = await currentSession()
    if (!rawSession?.user) return { denial: "unauthenticated" }

    const securityClaims = rawSession.user as SessionUserSecurityClaims
    if (securityClaims.needs2fa || securityClaims.needsSetup2fa) {
      return { denial: "2fa" }
    }

    const sessionRole = (rawSession.user.role || "viewer") as Role
    const session: AuthResult = {
      orgId: rawSession.user.organizationId || "",
      userId: rawSession.user.id || "",
      role: sessionRole,
      email: rawSession.user.email || "",
      name: rawSession.user.name || "",
      principalType: "session",
      ...sessionHiddenModules(sessionRole, rawSession.user.hiddenModules),
      ...sessionHiddenChannels(sessionRole, rawSession.user.hiddenChannelConfigIds),
    ...sessionSettingsSections(sessionRole, rawSession.user.settingsSections),
    ...sessionErpProfile(sessionRole, rawSession.user.erpProfile),
    }
    if (!session.orgId || !session.userId) {
      return { denial: "unauthenticated" }
    }

    if (session.role !== "superadmin") {
      const security = await organizationSecurityFresh(session.orgId)
      if (!security.active) return { denial: "inactive_organization" }
      if (security.phonePrivacy) session.hideCustomerPhoneForOperators = true
    }

    return { session }
  } catch {
    return { denial: "unauthenticated" }
  }
}

/**
 * Get authenticated session with organization context.
 * SECURITY: Always uses organizationId from the authenticated session JWT,
 * never trusts the x-organization-id header directly (prevents tenant bypass).
 */
export async function getSession(req: NextRequest): Promise<AuthResult | null> {
  const resolved = await resolveCookieSession()
  if (!resolved.session) return null

  // RLS: enter the tenant context here too. Many routes resolve the org via
  // `getSession(req)` and short-circuit before ever calling getOrgId/requireAuth
  // (e.g. `session?.orgId || await getOrgId(req)`), so without this the Postgres
  // RLS policies would fail-closed and return zero rows on that path. Mirrors the
  // entry getOrgId/requireAuth already do; enterTenantContext refuses empty orgId.
  await enterTenant(resolved.session.orgId)
  recordReviewerRead(req, resolved.session)
  return resolved.session
}

/**
 * Require an Auth.js browser session, with no API-key or mobile-token fallback.
 * Use this for `/users/me`-style routes: an API key has a creator id for audit
 * purposes, but it must never impersonate that creator for personal-account
 * mutations (email, password, avatar, delegations, session revocation, etc.).
 */
export async function requireSessionAuth(req: NextRequest): Promise<AuthResult | NextResponse> {
  const resolved = await resolveCookieSession()
  if (!resolved.session) {
    if (resolved.denial === "2fa") {
      return NextResponse.json({ error: "2FA verification required" }, { status: 403 })
    }
    if (resolved.denial === "inactive_organization") {
      return NextResponse.json(
        { error: "Organization is deactivated. Contact your administrator." },
        { status: 403 },
      )
    }
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  if (!(await tenantBindingOk(req, resolved.session.orgId))) {
    // Keep tenant-binding denials indistinguishable from other authorization
    // failures. Revealing the mismatch gives an attacker an organization-slug
    // enumeration oracle without helping a legitimate client recover.
    return NextResponse.json({ error: "Forbidden" }, { status: 403 })
  }

  await enterTenant(resolved.session.orgId)
  recordReviewerRead(req, resolved.session)
  return resolved.session
}

/**
 * Authenticate via API key (Authorization: Bearer ld_...).
 * Returns AuthResult if valid, null otherwise.
 * Updates lastUsedAt on successful auth.
 */
type ApiKeyAuthResult = AuthResult & {
  principalType: "api_key"
  scopes: string[]
  moduleContext: { plan: string; addons: string[]; modules: Record<string, boolean> }
}

function apiKeyHasModule(authResult: ApiKeyAuthResult, resolvedModule: string): boolean {
  const gateModule = PERMISSION_MODULE_TO_MODULE_ID[resolvedModule] ?? resolvedModule
  if (!(gateModule in MODULE_REGISTRY)) return true
  return hasModule(authResult.moduleContext, gateModule as ModuleId)
}

async function getApiKeyAuth(req: NextRequest): Promise<ApiKeyAuthResult | null> {
  const authHeader = req.headers.get("authorization")
  if (!authHeader?.startsWith("Bearer ld_")) return null

  const rawKey = authHeader.slice(7) // Remove "Bearer "
  const keyHash = crypto.createHash("sha256").update(rawKey).digest("hex")

  try {
    // RLS: api_keys lookup happens BEFORE any tenant context exists — bypass-wrapped.
    const apiKey = await runWithRlsBypass(() => prisma.apiKey.findFirst({
      where: { keyHash, isActive: true },
      include: {
        organization: {
          select: { isActive: true, plan: true, addons: true, features: true, modules: true, settings: true },
        },
      },
    }))
    if (!apiKey) return null
    if (apiKey.organization?.isActive !== true) return null
    // A key has no session for the proxy to stop: a company whose trial is over (lib/trial) is closed here.
    if (trialEnded(readTrialState(apiKey.organization?.settings)?.endsAt)) return null
    if (apiKey.expiresAt && apiKey.expiresAt < new Date()) return null

    // Update lastUsedAt (non-blocking)
    runWithRlsBypass(() => prisma.apiKey.update({ where: { id: apiKey.id }, data: { lastUsedAt: new Date() } })).catch(() => {})

    return {
      orgId: apiKey.organizationId,
      userId: apiKey.createdBy,
      role: "admin" as Role,
      email: "",
      name: `API Key: ${apiKey.name}`,
      principalType: "api_key",
      scopes: apiKey.scopes,
      moduleContext: {
        plan: apiKey.organization.plan || "starter",
        addons: (apiKey.organization.addons as string[]) || [],
        modules: moduleRecordFromOrgFields({
          features: apiKey.organization.features,
          modules: apiKey.organization.modules,
        }),
      },
    }
  } catch {
    return null
  }
}

/**
 * Get organizationId from authenticated session or API key.
 * For API key: also validates scopes against the request method and path.
 *
 * SECURITY (FIX 2): mobile JWTs are accepted ONLY when the request path is
 * under an explicit versioned MTM namespace. Presenting a mobile token on any other path is silently
 * rejected (treated as unauthenticated) — a fail-loud warn is logged so any
 * unexpected cross-path hit is visible in PM2 logs.
 */
export async function getOrgId(req: NextRequest): Promise<string | null> {
  const session = await getSession(req)
  if (session?.orgId) {
    await enterTenant(session.orgId)
    return session.orgId
  }

  // Try mobile JWT auth (field agent app) — ONLY for approved MTM API paths.
  // FIX 2: restrict mobile JWT scope to the MTM namespace.
  // FIX 3: run the revocation check (agent ACTIVE + org isActive) on every hit.
  const pathname = (() => {
    try { return new URL(req.url).pathname } catch { return "" }
  })()
  if (isMtmApiPath(pathname) && !isMtmWebOnlyPath(pathname)) {
    const mobileAuth = await resolveMobileAuth(req)
    if (mobileAuth?.orgId) {
      await enterTenant(mobileAuth.orgId)
      return mobileAuth.orgId
    }
  } else {
    // A mobile token presented outside /mtm/ OR on a web-only MTM route — fail
    // loud, do not accept (the route then 401s for the mobile principal).
    const quickDecode = getMobileAuth(req)
    if (quickDecode) {
      logOperationalFailure("auth-mobile-scope-rejected", "warn")
    }
  }

  const apiKeyAuth = await getApiKeyAuth(req)
  if (!apiKeyAuth) return null

  // Enforce scope check for API key requests
  const resolvedModule = resolveModuleFromPath(pathname)
  const resolvedAction = methodToAction(req.method)
  // API keys are deny-by-default on routes without an explicit scope mapping.
  // Browser sessions can still use those routes under their route-level guard,
  // but an arbitrary active key must not inherit a fail-open tenant principal.
  if (!resolvedModule) return null
  const requiredScope = `${resolvedAction === "read" ? "read" : "write"}:${resolvedModule}`
  if (!apiKeyAuth.scopes.includes(requiredScope) && !apiKeyAuth.scopes.includes(`write:${resolvedModule}`)) {
    return null // Deny — missing scope
  }
  if (!apiKeyHasModule(apiKeyAuth, resolvedModule)) return null

  await enterTenant(apiKeyAuth.orgId)
  return apiKeyAuth.orgId
}

/**
 * The module half of requireAuth, for a person already authenticated: may this
 * role do `action` on `module`, has the tenant got the module, and has an admin
 * hidden it from this person. Returns the 403 requireAuth would answer, or null.
 * `orgContext` null skips the tenant-module gate, as requireAuth does for a
 * superadmin. One request that serves several modules (the shell's event
 * stream) asks this once per module instead of re-running requireAuth.
 */
export function moduleAccessDenial(
  session: Pick<AuthResult, "role" | "hiddenModules" | "settingsSections" | "erpProfile"> & { orgId?: string },
  orgContext: { plan: string; addons: string[]; modules: Record<string, boolean> } | null,
  module: Module | string,
  action: Action,
  options?: RequireAuthOptions,
  pathname?: string,
): NextResponse | null {
  // A section of Settings an admin ticked for this person opens that section's
  // own routes, and nothing else (lib/settings-sections.ts).
  const bySection = pathname !== undefined && settingsGrantAllows(session, pathname, module, action)
  // The organization's own level for this role, if it set one (role-access.ts).
  // In «Склад» and «Бухгалтерия» a person's profile decides instead of the role (lib/erp/access.ts).
  const byProfile = profileAnswer(session, module, action, pathname)
  const allowed = (byProfile ?? checkPermission(session.role, module, action, orgRoleAccess(session.orgId))) || bySection
  if (!allowed) {
    return NextResponse.json(
      {
        error: "Forbidden",
        message: `Role "${session.role}" cannot "${action}" on "${module}"`,
      },
      { status: 403 }
    )
  }

  // Check if the module is enabled for this organization. Bridge the
  // permissions name → ModuleId first so renamed modules (kb→knowledge-base,
  // inbox→omnichannel, energy-utilities→energy) are gated, not skipped.
  const gateModule = PERMISSION_MODULE_TO_MODULE_ID[module] ?? module
  const deferLegacyMtmGate =
    options?.deferLegacyModuleGate === "mtm" &&
    module === "mtm" &&
    gateModule === "mtm"
  if (orgContext && gateModule in MODULE_REGISTRY && !deferLegacyMtmGate) {
    if (!hasModule(orgContext, gateModule as ModuleId)) {
      return NextResponse.json(
        { error: "Forbidden", message: `Module "${gateModule}" is not enabled for your organization.` },
        { status: 403 }
      )
    }
  }

  // The tenant has the module; has an admin hidden it from this person? The
  // proxy already refuses these by URL from the masked JWT record, but a route
  // can name a module its path does not resolve to, and `orgContext` above is
  // read fresh from the organization row — it knows nothing about the user.
  //
  // The MTM deferral applies here too, for the same reason it exists: the
  // `mtm` scope is a container for two capabilities, and only the wrapper
  // that asked for the deferral knows which one this route belongs to. It
  // makes the per-user check itself, off `session.hiddenModules`.
  //
  // Not for a route of a section of Settings ticked for this person: an admin
  // there is never narrowed, and a tick gives the section as an admin has it
  // (e.g. the WhatsApp part of Channels answers to the inbox's scope).
  if (!deferLegacyMtmGate && !bySection && session.hiddenModules?.includes(hideableIdForGateModule(gateModule))) {
    return userModuleHiddenResponse(gateModule)
  }
  return null
}

/**
 * Require authentication + permission check.
 *
 * Usage in API routes:
 *   const auth = await requireAuth(req, "projects", "write")
 *   if (auth instanceof NextResponse) return auth  // 401 or 403
 *   // auth is AuthResult — proceed
 *
 * Or auto-resolve from URL:
 *   const auth = await requireAuth(req)
 *   if (auth instanceof NextResponse) return auth
 */
export async function requireAuth(
  req: NextRequest,
  module?: Module | string,
  action?: Action,
  options?: RequireAuthOptions,
): Promise<AuthResult | NextResponse> {
  // Whoever is acted for only reads, whatever the route is — but for the one request they confirmed.
  if (actingPerson() && !actingMayWrite(req) && (req.method !== "GET" || (action ?? "read") !== "read")) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 })
  }

  // Try session auth first, then API key
  const rawSession = await currentSession()
  if (!rawSession?.user) {
    // SECURITY (FIX 1): mobile JWTs are NOT permitted on requireAuth routes.
    // requireAuth enforces RBAC, org-status, tenant-binding, and password-changed
    // checks that are irrelevant to or incompatible with the mobile JWT principal.
    // The MTM mobile app authenticates via requireMobileAuth / getOrgId exclusively.
    const mobileAuth = getMobileAuth(req)
    if (mobileAuth) {
      logOperationalFailure("auth-mobile-permission-rejected", "warn")
      return NextResponse.json(
        { error: "Unauthorized", message: "Mobile tokens are not permitted on this endpoint" },
        { status: 401 }
      )
    }

    // Fallback to API key auth
    const apiKeyAuth = await getApiKeyAuth(req)
    if (apiKeyAuth) {
      // Check scope permission for API key
      const resolvedModule = module || resolveModuleFromPath(new URL(req.url).pathname)
      const resolvedAction = action || methodToAction(req.method)
      if (!resolvedModule) {
        return NextResponse.json(
          { error: "Forbidden", message: "API keys are not permitted on an unscoped route" },
          { status: 403 },
        )
      }
      const requiredScope = `${resolvedAction === "read" ? "read" : "write"}:${resolvedModule}`
      if (!apiKeyAuth.scopes.includes(requiredScope) && !apiKeyAuth.scopes.includes(`write:${resolvedModule}`)) {
        return NextResponse.json({ error: "Forbidden", message: `API key missing scope: ${requiredScope}` }, { status: 403 })
      }
      const gateModule = PERMISSION_MODULE_TO_MODULE_ID[resolvedModule] ?? resolvedModule
      const deferLegacyMtmGate =
        options?.deferLegacyModuleGate === "mtm" &&
        resolvedModule === "mtm" &&
        gateModule === "mtm"
      if (!deferLegacyMtmGate && !apiKeyHasModule(apiKeyAuth, resolvedModule)) {
        return moduleDisabledResponse(gateModule)
      }
      if (!(await tenantBindingOk(req, apiKeyAuth.orgId))) {
        return NextResponse.json({ error: "Forbidden" }, { status: 403 })
      }
      await enterTenant(apiKeyAuth.orgId)
      return apiKeyAuth
    }
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  // SECURITY: Block API access if 2FA verification is pending
  const securityClaims = rawSession.user as SessionUserSecurityClaims
  const needs2fa = securityClaims.needs2fa
  const needsSetup2fa = securityClaims.needsSetup2fa
  if (needs2fa || needsSetup2fa) {
    return NextResponse.json({ error: "2FA verification required" }, { status: 403 })
  }

  const sessionRole = (rawSession.user.role || "viewer") as Role
  const session: AuthResult = {
    orgId: rawSession.user.organizationId || "",
    userId: rawSession.user.id || "",
    role: sessionRole,
    email: rawSession.user.email || "",
    name: rawSession.user.name || "",
    principalType: "session",
    ...sessionHiddenModules(sessionRole, rawSession.user.hiddenModules),
    ...sessionHiddenChannels(sessionRole, rawSession.user.hiddenChannelConfigIds),
    ...sessionSettingsSections(sessionRole, rawSession.user.settingsSections),
    ...sessionErpProfile(sessionRole, rawSession.user.erpProfile),
  }

  // SECURITY: Cross-tenant binding check (defense-in-depth; middleware enforces
  // the primary check on page navigation, this catches direct API calls).
  if (!(await tenantBindingOk(req, session.orgId))) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 })
  }

  // Password/session revocation is validated inside auth()'s JWT callback on
  // every cookie resolution using an exact DB-derived fingerprint. There is no
  // request-local or process-local TTL here: a password write that commits
  // before this request is resolved invalidates the cookie immediately, and a
  // DB validation error makes auth() return no session (fail closed).

  // SECURITY: Check org status + module access (tenant deactivation + feature gating).
  // Organization status is intentionally loaded fresh on every request: tenant
  // suspension is session revocation and must not inherit the module cache TTL.
  let orgContext: { plan: string; addons: string[]; modules: Record<string, boolean> } | null = null
  if (session.orgId && session.role !== "superadmin") {
    try {
      const now = Date.now()
      // RLS: org-status check runs before tenant context is entered — bypass-wrapped.
      const org = await runWithRlsBypass(() => prisma.organization.findUnique({
        where: { id: session.orgId },
        select: { isActive: true, plan: true, addons: true, features: true, modules: true, settings: true },
      }))
      const isActive = org?.isActive === true
      const plan = org?.plan || "starter"
      const addons = (org?.addons as string[]) || []
      const modules = moduleRecordFromOrgFields({
        features: org?.features,
        modules: org?.modules,
      })
      orgCache.set(session.orgId, { checkedAt: now, isActive, plan, addons, modules })

      if (!isActive) {
        return NextResponse.json({ error: "Organization is deactivated. Contact your administrator." }, { status: 403 })
      }
      if (customerPhonePrivacyEnabled(org?.settings)) session.hideCustomerPhoneForOperators = true
      // The gate below and the route itself read the organization's role rights as this row has them.
      rememberRoleAccess(session.orgId, org?.settings)
      orgContext = { plan, addons, modules }
    } catch {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }
  }

  // Resolve module and action from request if not explicitly provided
  const requestPath = new URL(req.url).pathname
  const resolvedModule = module || resolveModuleFromPath(requestPath)
  const resolvedAction = action || methodToAction(req.method)

  // Check permission if we could resolve a module
  if (resolvedModule) {
    const denied = moduleAccessDenial(session, orgContext, resolvedModule, resolvedAction, options, requestPath)
    if (denied) return denied
  }

  // RLS: bind tenant context to the remainder of this request. MUST stay the
  // last statement before the single success return — every 401/403 gate above
  // returns without entering a context (fail-closed). Superadmin sessions enter
  // their own org here; requireSuperAdmin upgrades to bypass right after.
  await enterTenant(session.orgId)
  recordReviewerRead(req, session)
  return session
}

/**
 * Helper to check if requireAuth returned an error response.
 */
export function isAuthError(result: AuthResult | NextResponse): result is NextResponse {
  return result instanceof NextResponse
}
