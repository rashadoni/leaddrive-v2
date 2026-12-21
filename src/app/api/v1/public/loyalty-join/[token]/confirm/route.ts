/**
 * POST /api/v1/public/loyalty-join/<token>/confirm  body: { name, phone, code, locale? }
 *
 * The customer names the code sent to their number and gets their card (owner
 * 2026-12-06, «Клиент получает карту сам»): a number that has no card gets a
 * new one with the gift for joining, a number that has one gets that card
 * back. The answer is the card's own link token — `/k/<token>`.
 */
import { NextRequest, NextResponse } from "next/server"
import { checkRateLimit } from "@/lib/rate-limit"
import { clientIp } from "@/lib/request-ip"
import { runWithTenant } from "@/lib/rls-context"
import { readJoinCode, readJoinLocale, readJoinName, readJoinToken } from "@/lib/loyalty/self-join"
import { confirmJoin } from "@/lib/loyalty/self-join-store"

export const dynamic = "force-dynamic"

/** A shop's guests share one address; a wrong code is counted on the number itself. */
const CONFIRM_RATE_LIMIT = { maxRequests: 90, windowMs: 10 * 60_000 }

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
  if (!checkRateLimit(`loyalty-join-confirm:${clientIp(req)}`, CONFIRM_RATE_LIMIT)) {
    return answer(429, { success: false, code: "SLOW_DOWN", retryAfterSeconds: 600 }, { "Retry-After": "600" })
  }
  const body = (await req.json().catch(() => null)) as { name?: unknown; phone?: unknown; code?: unknown; locale?: unknown } | null
  const name = readJoinName(body?.name)
  if (!name) return answer(400, { success: false, code: "BAD_NAME" })
  const code = readJoinCode(body?.code)
  if (!code) return answer(400, { success: false, code: "CODE_REQUIRED" })
  try {
    const outcome = await runWithTenant(orgId, () => confirmJoin(orgId, { name, phone: body?.phone, code, locale: readJoinLocale(body?.locale) }))
    switch (outcome.kind) {
      case "off":
        return answer(404, { success: false, code: "INVALID" })
      case "bad_phone":
        return answer(400, { success: false, code: "BAD_PHONE" })
      case "unavailable":
        return answer(503, { success: false, code: "UNAVAILABLE" })
      case "full":
        // The plan's contact limit: the company has to make room, the customer cannot.
        return answer(409, { success: false, code: "FULL" })
      case "code":
        return answer(422, {
          success: false,
          code: `CODE_${outcome.reason.toUpperCase()}`,
          ...(outcome.reason === "wrong" ? { attemptsLeft: outcome.attemptsLeft } : {}),
        })
      case "joined":
        return answer(200, { success: true, token: outcome.token, existing: outcome.existing, welcomePoints: outcome.welcomePoints })
    }
  } catch (error) {
    console.error("[loyalty-join] confirm failed", error instanceof Error ? error.name : typeof error)
    return answer(500, { success: false, code: "ERROR" })
  }
}
