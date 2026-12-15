import { NextRequest, NextResponse } from "next/server"
import { requireAuth } from "./api-auth"
import { auth } from "./auth"
import { enterRlsBypass } from "./rls-context"
import type { Role } from "./permissions"
import { PLATFORM_SESSION_COOKIE } from "./platform-admin/host"
import { cameFromPlatformPage, isPlatformRequest, platformOrigin } from "./platform-admin/route"
import { readPlatformSession } from "./platform-admin/session"
import { recordPlatformEvent } from "./platform-admin/journal"

interface AuthResult {
  orgId: string
  userId: string
  role: Role
  email: string
  name: string
}

function isAuthError(result: AuthResult | NextResponse): result is NextResponse {
  return result instanceof NextResponse
}

/**
 * On the administration's own address (lib/platform-admin): a session a device opened with a finger,
 * never a CRM one. A change is taken only from a page of that address and leaves a line in the journal.
 */
async function requirePlatformSession(req: NextRequest): Promise<AuthResult | NextResponse> {
  if (!cameFromPlatformPage(req)) return NextResponse.json({ error: "Forbidden", code: "WRONG_ORIGIN" }, { status: 403 })
  const session = await readPlatformSession(req.cookies.get(PLATFORM_SESSION_COOKIE)?.value)
  if (!session?.passkeyId) return NextResponse.json({ error: "Unauthorized", code: "SIGN_IN" }, { status: 401 })
  if (req.method !== "GET" && req.method !== "HEAD") {
    await recordPlatformEvent({
      kind: "changed",
      userId: session.userId,
      detail: { method: req.method, path: new URL(req.url).pathname.slice(0, 200) },
      origin: platformOrigin(req),
    })
  }
  enterRlsBypass()
  return { orgId: session.user.organizationId, userId: session.user.id, role: "superadmin", email: session.user.email, name: session.user.name }
}

/**
 * Guard for API routes: requires superadmin role.
 * Returns AuthResult on success or NextResponse(401/403) on failure.
 */
export async function requireSuperAdmin(req: NextRequest): Promise<AuthResult | NextResponse> {
  if (isPlatformRequest(req.headers)) return requirePlatformSession(req)
  const result = await requireAuth(req)
  if (isAuthError(result)) return result
  if (result.role !== "superadmin") {
    return NextResponse.json(
      { error: "Forbidden: superadmin access required" },
      { status: 403 }
    )
  }
  enterRlsBypass() // superadmin operates cross-tenant; replaces the tenant ctx entered by requireAuth
  return result
}

/** The platform session of the page being rendered; null on every other address. */
export async function platformPageSession() {
  const { cookies, headers } = await import("next/headers")
  if (!isPlatformRequest(await headers())) return null
  const session = await readPlatformSession((await cookies()).get(PLATFORM_SESSION_COOKIE)?.value)
  return session?.passkeyId ? session : null
}

/**
 * Guard for server components: checks if current session is superadmin.
 */
export async function isSuperAdminSession(): Promise<boolean> {
  try {
    const { headers } = await import("next/headers")
    if (isPlatformRequest(await headers())) return await platformPageSession() !== null
    const session = await auth()
    return session?.user?.role === "superadmin"
  } catch {
    return false
  }
}
