/**
 * POST /api/v1/public/trial/ask  body: { ticket, email, from? }
 *
 * The third step: the ticket a right code gave and the e-mail the answer goes to send the
 * registration to the owner (src/lib/access-gate) — nothing opens yet. Asked again while it waits, it
 * corrects the e-mail and tells nobody twice.
 */
import { NextRequest } from "next/server"
import { tellOwnerOfAsk } from "@/lib/access-gate/asks"
import { consumePublicRateLimit } from "@/lib/public-abuse-guard"
import { askTrial } from "@/lib/trial/signup-store"
import { clientIp } from "@/lib/request-ip"
import { trialAnswer, trialSlowDown } from "@/lib/trial/public-answer"

export const dynamic = "force-dynamic"

const PER_ADDRESS = { maxRequests: 10, windowSeconds: 10 * 60 }

export async function POST(req: NextRequest) {
  const limited = trialSlowDown(await consumePublicRateLimit("trial-ask", clientIp(req), PER_ADDRESS), PER_ADDRESS.windowSeconds)
  if (limited) return limited
  const body = (await req.json().catch(() => null)) as { ticket?: unknown; email?: unknown; from?: unknown } | null
  try {
    const outcome = await askTrial({ ticket: body?.ticket, email: body?.email, from: body?.from })
    switch (outcome.kind) {
      case "bad_ticket":
        return trialAnswer(401, { success: false, code: "TICKET_OVER" })
      case "bad_email":
        return trialAnswer(400, { success: false, code: "BAD_EMAIL", field: "email" })
      case "email_taken":
        return trialAnswer(409, { success: false, code: "EMAIL_TAKEN", field: "email" })
      case "used":
        return trialAnswer(409, { success: false, code: "NUMBER_USED" })
      case "asked":
        if (outcome.first) await tellOwnerOfAsk("trial", outcome.rowId)
        return trialAnswer(200, { success: true, email: outcome.email })
    }
  } catch (error) {
    console.error("[trial] ask failed", error instanceof Error ? error.name : typeof error)
    return trialAnswer(500, { success: false, code: "ERROR" })
  }
}
