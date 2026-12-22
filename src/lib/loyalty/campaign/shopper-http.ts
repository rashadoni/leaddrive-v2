/**
 * Receipt campaigns — the outside of `/api/v1/public/loyalty-win/<token>`: the
 * token names the organization, the shopper's session is a cookie no script of
 * the page can read, and every write must come from the page itself.
 */
import { NextResponse, type NextRequest } from "next/server"
import { checkRateLimit } from "@/lib/rate-limit"
import { clientIp } from "@/lib/request-ip"
import { newDeviceKey } from "./store"
import { PLAYER_SESSION_SECONDS, readCampaignToken } from "./tokens"

const COOKIE_PATH = "/api/v1/public/loyalty-win"
const DEVICE_COOKIE = "ld_win_device"
const HEADERS = { "Cache-Control": "no-store, no-cache, must-revalidate, private", Pragma: "no-cache", "X-Robots-Tag": "noindex, nofollow" }
const DEVICE = /^[0-9a-f]{32}$/

export type ShopperContext = { params: Promise<{ token: string }> }
export interface Shopper {
  orgId: string
  campaignId: string
  storeId: string | null
  session: string | null
  deviceKey: string | null
  firstVisit: boolean
}

export const say = (status: number, body: Record<string, unknown>, headers: Record<string, string> = {}) => NextResponse.json({ success: status < 400, ...body }, { status, headers: { ...HEADERS, ...headers } })

const cookieOf = (campaignId: string, kind: "me" | "seen") => `ld_win_${kind}_${campaignId.slice(-10)}`
const cookie = (maxAge: number) => ({ httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax" as const, path: COOKIE_PATH, maxAge })

export function keepSession(response: NextResponse, campaignId: string, session: string): NextResponse {
  response.cookies.set(cookieOf(campaignId, "me"), session, cookie(PLAYER_SESSION_SECONDS))
  return response
}

export function keepVisit(response: NextResponse, shopper: Shopper): NextResponse {
  if (shopper.firstVisit) response.cookies.set(cookieOf(shopper.campaignId, "seen"), "1", cookie(PLAYER_SESSION_SECONDS))
  return keepDevice(response, shopper.deviceKey ?? newDeviceKey())
}

export function keepDevice(response: NextResponse, deviceKey: string): NextResponse {
  response.cookies.set(DEVICE_COOKIE, deviceKey, cookie(365 * 24 * 60 * 60))
  return response
}

/** The page's own request, or a tool that says nothing about where it comes from — never another site's form. */
function fromAnotherSite(req: NextRequest): boolean {
  const site = req.headers.get("sec-fetch-site")
  return site !== null && site !== "same-origin" && site !== "none"
}

export async function forShopper(
  req: NextRequest,
  context: ShopperContext,
  limit: { name: string; maxRequests: number; windowMs: number },
  handler: (shopper: Shopper) => Promise<NextResponse>,
): Promise<NextResponse> {
  if (req.method !== "GET" && fromAnotherSite(req)) return say(403, { code: "FOREIGN" })
  if (!checkRateLimit(`loyalty-win-${limit.name}:${clientIp(req)}`, limit)) return say(429, { code: "SLOW_DOWN" }, { "Retry-After": "60" })
  const claim = readCampaignToken((await context.params).token)
  if (!claim) return say(404, { code: "GONE" })
  const device = req.cookies.get(DEVICE_COOKIE)?.value ?? ""
  const shopper: Shopper = {
    ...claim,
    session: req.cookies.get(cookieOf(claim.campaignId, "me"))?.value ?? null,
    deviceKey: DEVICE.test(device) ? device : null,
    firstVisit: !req.cookies.has(cookieOf(claim.campaignId, "seen")),
  }
  try {
    return await handler(shopper)
  } catch (error) {
    console.error(`[loyalty-win] ${limit.name} failed`, error instanceof Error ? error.name : typeof error)
    return say(500, { code: "FAILED" })
  }
}
