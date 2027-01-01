/**
 * POST /api/v1/public/trial/code  body: { voen, company?, name, phone, noCopy, wants?, locale?, challenge, website? }
 *
 * The first step of registering a company for a trial (src/lib/trial): the company is checked at the
 * tax registry by its VÖEN (`company` is read only when the registry does not answer, or from a
 * visitor abroad, who has no VÖEN), and the code
 * that proves the phone number is sent in WhatsApp from LeadDrive's own number.
 *
 * Each code is a paid message to a number a stranger typed, so four things stand before it: the bot
 * check the page solved, this address (five in ten minutes), the number (one a minute, five an hour —
 * on its own row) and the platform as a whole (two hundred a day). The answer never says whether the
 * number has registered before.
 */
import { NextRequest } from "next/server"
import { consumePublicRateLimit } from "@/lib/public-abuse-guard"
import { verifyDemoFormSolution } from "@/lib/demo-center/form-challenge"
import { requestTrialCode } from "@/lib/trial/signup-store"
import { abroadCountry } from "@/lib/access-gate/abroad"
import { clientIp } from "@/lib/request-ip"
import { trialAnswer, trialSlowDown } from "@/lib/trial/public-answer"

export const dynamic = "force-dynamic"

const PER_ADDRESS = { maxRequests: 5, windowSeconds: 10 * 60 }
const PER_PLATFORM = { maxRequests: 200, windowSeconds: 24 * 60 * 60 }

type Body = { voen?: unknown; noCopy?: unknown; company?: unknown; name?: unknown; phone?: unknown; wants?: unknown; locale?: unknown; challenge?: unknown; website?: unknown }

/** What a script gets, whichever check stopped it: the answer a sent code gets, and nothing sent. */
const quietlyDropped = () => trialAnswer(200, { success: true, sentTo: "", expiresInSeconds: 600, resendInSeconds: 60 })

export async function POST(req: NextRequest) {
  const limited = trialSlowDown(await consumePublicRateLimit("trial-code", clientIp(req), PER_ADDRESS), PER_ADDRESS.windowSeconds)
  if (limited) return limited
  const body = (await req.json().catch(() => null)) as Body | null
  if (!body || typeof body !== "object") return trialAnswer(400, { success: false, code: "BAD_REQUEST" })
  // A field no person sees or fills.
  if (typeof body.website === "string" && body.website.trim()) return quietlyDropped()

  const verdict = verifyDemoFormSolution(body.challenge)
  // These two happen to a person: the check did not load, or the tab sat open for hours.
  if (verdict === "missing" || verdict === "expired") return trialAnswer(400, { success: false, code: "CHECK_AGAIN" })
  if (verdict !== "ok") {
    console.warn("[trial] bot check refused", { verdict })
    return quietlyDropped()
  }
  const challengeSalt = (body.challenge as { salt: string }).salt

  const everyone = await consumePublicRateLimit("trial-code-all", "platform", PER_PLATFORM)
  if (!everyone.allowed) return trialAnswer(503, { success: false, code: "FULL" })

  try {
    const outcome = await requestTrialCode({ voen: body.voen, noCopy: body.noCopy, company: body.company, name: body.name, phone: body.phone, wants: body.wants, locale: body.locale, country: abroadCountry(req.headers), challengeSalt })
    switch (outcome.kind) {
      case "bad_voen":
        return trialAnswer(400, { success: false, code: "VOEN_REQUIRED", field: "voen" })
      case "company_missing":
        return trialAnswer(400, { success: false, code: "VOEN_NOT_FOUND", field: "voen" })
      case "company_closed":
        return trialAnswer(400, { success: false, code: "COMPANY_CLOSED", field: "voen" })
      case "no_consent":
        return trialAnswer(400, { success: false, code: "CONSENT_REQUIRED", field: "noCopy" })
      case "bad_company":
        return trialAnswer(400, { success: false, code: "BAD_COMPANY", field: "company" })
      case "bad_name":
        return trialAnswer(400, { success: false, code: "BAD_NAME", field: "name" })
      case "bad_phone":
        return trialAnswer(400, { success: false, code: "BAD_PHONE", field: "phone" })
      case "unavailable":
        return trialAnswer(503, { success: false, code: "CODE_UNAVAILABLE" })
      case "full":
        return trialAnswer(503, { success: false, code: "FULL" })
      case "dropped":
        return quietlyDropped()
      case "refused":
        return trialAnswer(
          429,
          { success: false, code: outcome.reason === "too_soon" ? "CODE_TOO_SOON" : "CODE_TOO_MANY", retryAfterSeconds: outcome.retryAfterSeconds },
          { "Retry-After": String(outcome.retryAfterSeconds) },
        )
      case "not_sent":
        return trialAnswer(502, { success: false, code: "CODE_NOT_SENT", noWhatsApp: outcome.noWhatsApp })
      case "sent":
        return trialAnswer(200, { success: true, sentTo: outcome.sentTo, expiresInSeconds: outcome.expiresInSeconds, resendInSeconds: outcome.resendInSeconds })
    }
  } catch (error) {
    console.error("[trial] code failed", error instanceof Error ? error.name : typeof error)
    return trialAnswer(500, { success: false, code: "ERROR" })
  }
}
