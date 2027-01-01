/**
 * POST /api/v1/public/trial/finish  body: { invite, password, timezone? }
 *
 * The last step, open only after the owner's «allow» (src/lib/access-gate): the invite from the letter
 * and the password the person sets make the company (src/lib/trial/signup-store.ts). The page signs in
 * with them right after — this route sets no session itself.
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
  const body = (await req.json().catch(() => null)) as { invite?: unknown; password?: unknown; timezone?: unknown } | null
  try {
    const outcome = await finishTrial({ invite: body?.invite, password: body?.password, browserZone: body?.timezone })
    switch (outcome.kind) {
      case "bad_invite":
        return trialAnswer(401, { success: false, code: "INVITE_OVER" })
      case "email_taken":
        return trialAnswer(409, { success: false, code: "EMAIL_TAKEN" })
      case "password":
        return trialAnswer(400, { success: false, code: `PASSWORD_${outcome.problem.toUpperCase()}`, field: "password" })
      case "used":
        return trialAnswer(409, { success: false, code: "NUMBER_USED" })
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
