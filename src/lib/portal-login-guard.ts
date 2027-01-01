import { createHmac, randomBytes, timingSafeEqual } from "node:crypto"
import type { NextRequest, NextResponse } from "next/server"
import { hashForRateLimit, type RateLimitConfig } from "@/lib/rate-limit"
import { clientNetwork } from "@/lib/request-ip"

/**
 * Who may try a portal password, and how often. Until 2027-01-01 an account had five tries a minute for everybody
 * together, so a stranger who knew a customer's e-mail kept him out by spending them.
 */
const PER_NETWORK = { maxRequests: 5, windowMs: 60_000 }
/** Guessing from many networks at once still meets a wall; a browser that has signed in before is not behind it. */
const PER_ACCOUNT = { maxRequests: 20, windowMs: 60_000 }
const PER_DEVICE = { maxRequests: 5, windowMs: 60_000 }

const DEVICE_COOKIE = "portal-device"

const sign = (email: string, id: string) =>
  createHmac("sha256", process.env.NEXTAUTH_SECRET!).update(`portal-device:${email.trim().toLowerCase()}:${id}`).digest("base64url")

/** The id of a browser that has signed in to this e-mail's portal before. It opens nothing by itself. */
function knownDevice(req: NextRequest, email: string): string | null {
  const [id, signature, extra] = (req.cookies.get(DEVICE_COOKIE)?.value ?? "").split(".")
  if (!id || !signature || extra !== undefined) return null
  const given = Buffer.from(signature)
  const expected = Buffer.from(sign(email, id))
  return given.length === expected.length && timingSafeEqual(given, expected) ? id : null
}

/** Called with the right password, or with the link from the customer's own mail. */
export function rememberPortalDevice(res: NextResponse, email: string): void {
  const id = randomBytes(16).toString("base64url")
  res.cookies.set(DEVICE_COOKIE, `${id}.${sign(email, id)}`, {
    httpOnly: true, secure: true, sameSite: "strict", path: "/api/v1/public/portal-auth", maxAge: 180 * 86_400,
  })
}

/** What one try is counted against, in this order: a try refused by the first limit does not count against the second. */
export async function portalPasswordLimits(req: NextRequest, account: string, email: string): Promise<Array<[key: string, config: RateLimitConfig]>> {
  // Hashed: neither the address nor the company enters the limiter's memory or its log.
  const key = await hashForRateLimit(`portal-login:${account}:${email}`)
  const device = knownDevice(req, email)
  if (device) return [[`portal-login-device:${key}:${device}`, PER_DEVICE]]
  return [[`portal-login:${key}:${clientNetwork(req)}`, PER_NETWORK], [`portal-login:${key}`, PER_ACCOUNT]]
}

/**
 * Another site's page must not sign this browser in to the portal: the visitor would write to the company as somebody
 * else. A browser names the page that asks; the mobile app names none.
 */
export function asksFromAnotherSite(req: NextRequest): boolean {
  const site = req.headers.get("sec-fetch-site")?.trim().toLowerCase()
  if (site) return site !== "same-origin" && site !== "none"
  const origin = req.headers.get("origin")
  if (!origin) return false
  try {
    return new URL(origin).host !== (req.headers.get("host") ?? req.nextUrl.host)
  } catch {
    return true
  }
}
