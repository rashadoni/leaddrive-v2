/**
 * POST /api/v1/public/trial/verify  body: { phone, code }
 *
 * The second step: the code from WhatsApp. A right code works once and answers with a ticket —
 * half an hour to set an e-mail and a password. Five wrong tries spend the code (the number's own
 * row counts them); this address gets thirty tries in ten minutes whatever the number.
 */
import { NextRequest } from "next/server"
import { consumePublicRateLimit } from "@/lib/public-abuse-guard"
import { readSigningCode } from "@/lib/esign/signing-code"
import { verifyTrialCode } from "@/lib/trial/signup-store"
import { clientIp } from "@/lib/request-ip"
import { trialAnswer, trialSlowDown } from "@/lib/trial/public-answer"

export const dynamic = "force-dynamic"

const PER_ADDRESS = { maxRequests: 30, windowSeconds: 10 * 60 }

export async function POST(req: NextRequest) {
  const limited = trialSlowDown(await consumePublicRateLimit("trial-verify", clientIp(req), PER_ADDRESS), PER_ADDRESS.windowSeconds)
  if (limited) return limited
  const body = (await req.json().catch(() => null)) as { phone?: unknown; code?: unknown } | null
  const code = readSigningCode(body?.code)
  if (!code) return trialAnswer(400, { success: false, code: "CODE_WRONG", field: "code" })
  try {
    const outcome = await verifyTrialCode({ phone: body?.phone, code })
    switch (outcome.kind) {
      case "bad_phone":
        return trialAnswer(400, { success: false, code: "BAD_PHONE", field: "phone" })
      case "unavailable":
        return trialAnswer(503, { success: false, code: "CODE_UNAVAILABLE" })
      case "used":
        return trialAnswer(409, { success: false, code: "NUMBER_USED" })
      case "code":
        return outcome.reason === "wrong"
          ? trialAnswer(400, { success: false, code: "CODE_WRONG", field: "code", attemptsLeft: outcome.attemptsLeft })
          : trialAnswer(400, { success: false, code: outcome.reason === "locked" ? "CODE_LOCKED" : "CODE_EXPIRED", field: "code" })
      case "ok":
        return trialAnswer(200, { success: true, ticket: outcome.ticket })
    }
  } catch (error) {
    console.error("[trial] verify failed", error instanceof Error ? error.name : typeof error)
    return trialAnswer(500, { success: false, code: "ERROR" })
  }
}
