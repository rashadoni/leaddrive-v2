/**
 * POST /api/v1/public/trial/finish  body: { ticket, email, password, from? }
 *
 * The last step: the ticket a right code gave, the e-mail the person will sign in with and the
 * password they set make the company (src/lib/trial/signup-store.ts). The page signs in with the same
 * e-mail and password right after — this route sets no session itself.
 *
 * It runs bcrypt and creates a company, so this address gets five in ten minutes.
 */
import { NextRequest } from "next/server"
import { consumePublicRateLimit } from "@/lib/public-abuse-guard"
import { finishTrial } from "@/lib/trial/signup-store"
import { clientIp } from "@/lib/request-ip"
import { trialAnswer, trialSlowDown } from "@/lib/trial/public-answer"

export const dynamic = "force-dynamic"

const PER_ADDRESS = { maxRequests: 5, windowSeconds: 10 * 60 }

export async function POST(req: NextRequest) {
  const limited = trialSlowDown(await consumePublicRateLimit("trial-finish", clientIp(req), PER_ADDRESS), PER_ADDRESS.windowSeconds)
  if (limited) return limited
  const body = (await req.json().catch(() => null)) as { ticket?: unknown; email?: unknown; password?: unknown; from?: unknown } | null
  try {
    const outcome = await finishTrial({ ticket: body?.ticket, email: body?.email, password: body?.password, from: body?.from })
    switch (outcome.kind) {
      case "bad_ticket":
        return trialAnswer(401, { success: false, code: "TICKET_OVER" })
      case "bad_email":
        return trialAnswer(400, { success: false, code: "BAD_EMAIL", field: "email" })
      case "email_taken":
        return trialAnswer(409, { success: false, code: "EMAIL_TAKEN", field: "email" })
      case "password":
        return trialAnswer(400, { success: false, code: `PASSWORD_${outcome.problem.toUpperCase()}`, field: "password" })
      case "used":
        return trialAnswer(409, { success: false, code: "NUMBER_USED" })
      case "full":
        return trialAnswer(503, { success: false, code: "FULL" })
      case "busy":
        return trialAnswer(409, { success: false, code: "BUSY" })
      case "failed":
        return trialAnswer(500, { success: false, code: "ERROR" })
      case "made":
        return trialAnswer(200, { success: true, email: outcome.email })
    }
  } catch (error) {
    console.error("[trial] finish failed", error instanceof Error ? error.name : typeof error)
    return trialAnswer(500, { success: false, code: "ERROR" })
  }
}
