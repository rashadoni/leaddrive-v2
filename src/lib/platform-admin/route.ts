/**
 * Every route of the platform's own sign-in starts here: it answers on the administration's address
 * only, takes a change only from a page of that address, and names who is asking.
 */
import { NextRequest, NextResponse } from "next/server"
import { checkRateLimit } from "@/lib/rate-limit"
import { clientIp } from "@/lib/request-ip"
import { PLATFORM_ADMIN_HEADER, PLATFORM_ADMIN_ORIGIN, PLATFORM_SESSION_COOKIE } from "./host"
import { deviceLabel } from "./device-label"
import { isFresh, readPlatformSession, type PlatformSessionView } from "./session"
import type { PlatformRequestOrigin } from "./journal"

const PER_MINUTE = { maxRequests: 60, windowMs: 60_000 }

export const isPlatformRequest = (headers: Pick<Headers, "get">) => headers.get(PLATFORM_ADMIN_HEADER) === "1"

/** A change must come from the administration's own page, whatever cookie travels with it. */
export function cameFromPlatformPage(req: { method: string; headers: Pick<Headers, "get"> }): boolean {
  return req.method === "GET" || req.method === "HEAD" || req.headers.get("origin") === PLATFORM_ADMIN_ORIGIN
}

export function platformOrigin(req: { headers: Pick<Headers, "get"> }): PlatformRequestOrigin {
  return { ip: clientIp(req) || null, device: deviceLabel(req.headers.get("user-agent")) }
}

export function platformAnswer(body: unknown, status = 200): NextResponse {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } })
}
export const platformRefusal = (code: string, status: number) => platformAnswer({ code }, status)

export function setPlatformCookie(response: NextResponse, name: string, value: string, maxAgeSeconds: number): void {
  response.cookies.set(name, value, { httpOnly: true, secure: true, sameSite: "strict", path: "/", maxAge: maxAgeSeconds })
}
export const clearPlatformCookie = (response: NextResponse, name: string) => setPlatformCookie(response, name, "", 0)

interface Context { req: NextRequest; origin: PlatformRequestOrigin; session: PlatformSessionView | null }
interface SignedInContext extends Context { session: PlatformSessionView }

async function open(req: NextRequest): Promise<Context | NextResponse> {
  if (!isPlatformRequest(req.headers)) return platformRefusal("NOT_FOUND", 404)
  if (!cameFromPlatformPage(req)) return platformRefusal("WRONG_ORIGIN", 403)
  const origin = platformOrigin(req)
  if (!checkRateLimit(`platform-admin:${origin.ip ?? "?"}`, PER_MINUTE)) return platformRefusal("TOO_MANY", 429)
  return { req, origin, session: await readPlatformSession(req.cookies.get(PLATFORM_SESSION_COOKIE)?.value) }
}

type Params = { params: Promise<Record<string, string>> }

/** Before a person is in. */
export function platformOpenRoute(handler: (ctx: Context) => Promise<NextResponse>) {
  return async (req: NextRequest) => {
    const ctx = await open(req)
    return ctx instanceof NextResponse ? ctx : handler(ctx)
  }
}

/** With a device's session; `fresh` also wants the finger given within ten minutes (the page asks and repeats). */
export function platformRoute(options: { fresh?: boolean }, handler: (ctx: SignedInContext, params: Record<string, string>) => Promise<NextResponse>) {
  return async (req: NextRequest, route?: Params) => {
    const ctx = await open(req)
    if (ctx instanceof NextResponse) return ctx
    if (!ctx.session?.passkeyId) return platformRefusal("SIGN_IN", 401)
    if (options.fresh && !isFresh(ctx.session)) return platformRefusal("FINGER_AGAIN", 403)
    return handler(ctx as SignedInContext, route ? await route.params : {})
  }
}
