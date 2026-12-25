import { NextResponse } from "next/server"
import { getOrgModuleContext, moduleAccessDenial } from "@/lib/api-auth"
import { shownStage } from "@/lib/ai/stage-labels"
import { reportingZone } from "@/lib/crm-metrics"
import { prisma } from "@/lib/prisma"
import { checkRateLimit } from "@/lib/rate-limit"
import { QUESTION_MAX, READY_QUESTIONS, definitionOf, readyDefinition, type ReadyQuestion } from "@/lib/reports/home/ask"
import { reportFailure, requestLocale } from "@/lib/reports/builder-route"
import { runReport } from "@/lib/reports/run-report"
import { zoneDay } from "@/lib/sequence-touch-digest"
import { organizationTimezone } from "@/lib/ticketing/customer-locale"
import { withRls } from "@/lib/with-rls"

const ANSWER_ROWS = 20
const RATE = { maxRequests: 10, windowMs: 60_000 }
const STATUS = { NO_AI: 403, BUDGET: 429, NOT_UNDERSTOOD: 422, FAILED: 502 } as const

/**
 * A question of «Analytics» answered by a report. A GET, because it only reads: whoever sees the page may ask, while
 * saving the answer and mailing it is the builder's own POST with its own right.
 */
export const GET = withRls(async (req, { orgId, session }) => {
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  const fail = (status: number, code: string) => NextResponse.json({ error: "Not answered", code }, { status })
  const search = new URL(req.url).searchParams
  const ready = search.get("ready")
  const question = (search.get("q") ?? "").trim()
  try {
    let definition
    if (ready !== null) {
      if (!(READY_QUESTIONS as readonly string[]).includes(ready)) return fail(400, "INVALID")
      definition = await readyDefinition(ready as ReadyQuestion, orgId)
    } else {
      if (!question || question.length > QUESTION_MAX) return fail(400, "INVALID")
      if (moduleAccessDenial(session, await getOrgModuleContext(orgId), "ai", "read")) return fail(403, "NO_AI")
      if (!checkRateLimit(`reports-ask:${orgId}:${session.userId}`, RATE)) return fail(429, "RATE_LIMITED")
      const organization = await prisma.organization.findUnique({ where: { id: orgId }, select: { settings: true } })
      const asked = await definitionOf(question, { orgId, today: zoneDay(new Date(), reportingZone(null, organizationTimezone(organization?.settings))).day })
      if (!asked.ok) return fail(STATUS[asked.code], asked.code)
      definition = asked.definition
    }
    const locale = requestLocale(req)
    const result = await runReport({ ...session, orgId }, definition, { limit: ANSWER_ROWS, locale })
    // What was counted, said beside the answer: a stage by the name the board shows, once however many spellings it has.
    const conditions = definition.filters.map(({ field, op, value }) => ({
      field, op, value: field === "stage" ? [...new Set(value.split(",").map((stage) => shownStage(stage.trim(), null, locale)))].join(", ") : value,
    }))
    return NextResponse.json({ definition, conditions, ...result })
  } catch (error) {
    return reportFailure(error)
  }
})
