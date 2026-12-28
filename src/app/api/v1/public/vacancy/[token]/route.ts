/**
 * Somebody applies for a vacancy from its own page, `/is/<token>` (src/lib/mtm/hiring-store.ts). No login: the signed token
 * names the vacancy.
 *
 *   GET  → a fresh bot check (src/lib/demo-center/form-challenge.ts), solved by the page while the person types
 *   POST → a form: `input` — JSON { name, phone, consent, source, challenge, website }, `file` — a resume, if there is one
 *
 * A made-up link, a closed vacancy and a page that is not open (HIRING_PAGE_OPEN) are one answer. So are a first letter and a
 * second one from the same number: whether somebody has applied is said to nobody.
 */
import type { NextRequest } from "next/server"
import { issueDemoFormChallenge, verifyDemoFormSolution } from "@/lib/demo-center/form-challenge"
import { EmployeeDocumentProblemError } from "@/lib/mtm/employee-documents-errors"
import { readCandidateForm } from "@/lib/mtm/hiring-http"
import { hiringPageOpen, readVacancyToken } from "@/lib/mtm/hiring-link"
import { applyForVacancy } from "@/lib/mtm/hiring-store"
import { consumePublicRateLimit } from "@/lib/public-abuse-guard"
import { clientIp } from "@/lib/request-ip"
import { trialAnswer as answer, trialSlowDown as slowDown } from "@/lib/trial/public-answer"

export const dynamic = "force-dynamic"
type Context = { params: Promise<{ token: string }> }

const PER_ADDRESS = { maxRequests: 6, windowSeconds: 10 * 60 }
const PER_VACANCY = { maxRequests: 300, windowSeconds: 24 * 60 * 60 }
/** A solved check is good for one person putting a mistake right, not for a list of numbers. */
const PER_CHECK = { maxRequests: 5, windowSeconds: 2 * 60 * 60 }
const gone = () => answer(404, { success: false, code: "GONE" })
/** What a script gets whichever check stopped it: the answer a letter gets, and nothing kept. */
const quietlyDropped = () => answer(200, { success: true })

export async function GET(_req: NextRequest, context: Context) {
  const { token } = await context.params
  return hiringPageOpen() && readVacancyToken(token) ? answer(200, { ...issueDemoFormChallenge() }) : gone()
}

export async function POST(req: NextRequest, context: Context) {
  const { token } = await context.params, named = hiringPageOpen() ? readVacancyToken(token) : null
  if (!named) return gone()
  const limited = slowDown(await consumePublicRateLimit("vacancy-apply", clientIp(req), PER_ADDRESS), PER_ADDRESS.windowSeconds)
  if (limited) return limited
  try {
    const { input, file } = await readCandidateForm(req), body = (input && typeof input === "object" ? input : {}) as { website?: unknown; challenge?: unknown }
    // A field no person sees or fills.
    if (typeof body.website === "string" && body.website.trim()) return quietlyDropped()
    const verdict = verifyDemoFormSolution(body.challenge)
    if (verdict === "missing" || verdict === "expired") return answer(400, { success: false, code: "CHECK_AGAIN" })
    if (verdict !== "ok") { console.warn("[hiring] bot check refused", { verdict }); return quietlyDropped() }
    for (const [scope, key, policy] of [["vacancy-check", (body.challenge as { salt: string }).salt, PER_CHECK], ["vacancy-all", named.vacancyId, PER_VACANCY]] as const) {
      const over = slowDown(await consumePublicRateLimit(scope, key, policy), policy.windowSeconds)
      if (over) return over
    }
    return (await applyForVacancy(token, input, file)).applied ? answer(200, { success: true }) : gone()
  } catch (error) {
    if (error instanceof EmployeeDocumentProblemError) return answer(error.status, { success: false, code: "INVALID", problem: error.problem })
    console.error("[hiring] application failed", error instanceof Error ? error.name : typeof error)
    return answer(500, { success: false, code: "ERROR" })
  }
}
