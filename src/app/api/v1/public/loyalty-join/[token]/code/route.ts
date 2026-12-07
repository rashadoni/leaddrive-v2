/**
 * POST /api/v1/public/loyalty-join/<token>/code  body: { phone, locale? }
 *
 * Send the code that confirms the customer's number (owner 2026-12-06,
 * «Клиент получает карту сам»). It goes by WhatsApp from LeadDrive's own
 * number, in the template the sign-in and signature codes use.
 *
 * Each code is a paid message to a number somebody typed, so three limits
 * stand before it: this address, the number (one a minute,
 * five an hour) and the company's link as a whole. The answer never says
 * whether the number already has a card.
 */
import { NextRequest, NextResponse } from "next/server"
import { checkRateLimit } from "@/lib/rate-limit"
import { clientIp } from "@/lib/request-ip"
import { runWithTenant } from "@/lib/rls-context"
import { readJoinLocale, readJoinToken } from "@/lib/loyalty/self-join"
import { requestJoinCode } from "@/lib/loyalty/self-join-store"

export const dynamic = "force-dynamic"

/**
 * One address: thirty codes in ten minutes. A shop's guests share its Wi-Fi
 * and so its address, so this is a queue on an opening day, not one person —
 * the number's own limit and the company's hourly one stand behind it.
 */
const CODE_RATE_LIMIT = { maxRequests: 30, windowMs: 10 * 60_000 }

const ANSWER_HEADERS = {
  "Cache-Control": "no-store, no-cache, must-revalidate, private",
  Pragma: "no-cache",
  "X-Robots-Tag": "noindex, nofollow",
}

function answer(status: number, body: Record<string, unknown>, headers: Record<string, string> = {}) {
  return NextResponse.json(body, { status, headers: { ...ANSWER_HEADERS, ...headers } })
}

export async function POST(req: NextRequest, context: { params: Promise<{ token: string }> }) {
  const { token } = await context.params
  const orgId = readJoinToken(token)
  if (!orgId) return answer(404, { success: false, code: "INVALID" })
  if (!checkRateLimit(`loyalty-join-code:${clientIp(req)}`, CODE_RATE_LIMIT)) {
    return answer(429, { success: false, code: "SLOW_DOWN", retryAfterSeconds: 600 }, { "Retry-After": "600" })
  }
  const body = (await req.json().catch(() => null)) as { phone?: unknown; locale?: unknown } | null
  try {
    const outcome = await runWithTenant(orgId, () => requestJoinCode(orgId, { phone: body?.phone, locale: readJoinLocale(body?.locale) }))
    switch (outcome.kind) {
      case "off":
        return answer(404, { success: false, code: "INVALID" })
      case "bad_phone":
        return answer(400, { success: false, code: "BAD_PHONE" })
      case "unavailable":
        return answer(503, { success: false, code: "CODE_UNAVAILABLE" })
      case "busy":
        return answer(429, { success: false, code: "BUSY", retryAfterSeconds: 600 }, { "Retry-After": "600" })
      case "refused":
        return answer(
          429,
          {
            success: false,
            code: outcome.reason === "too_soon" ? "CODE_TOO_SOON" : "CODE_TOO_MANY",
            retryAfterSeconds: outcome.retryAfterSeconds,
            sentTo: outcome.sentTo,
          },
          { "Retry-After": String(outcome.retryAfterSeconds) },
        )
      case "not_sent":
        return answer(502, { success: false, code: "CODE_NOT_SENT", noWhatsApp: outcome.noWhatsApp })
      case "sent":
        return answer(200, { success: true, sentTo: outcome.sentTo, expiresInSeconds: outcome.expiresInSeconds, resendInSeconds: outcome.resendInSeconds })
    }
  } catch (error) {
    console.error("[loyalty-join] code failed", error instanceof Error ? error.name : typeof error)
    return answer(500, { success: false, code: "ERROR" })
  }
}
