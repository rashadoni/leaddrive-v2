import { NextResponse } from "next/server"
import { z } from "zod"
import { randomBytes } from "crypto"
import { prisma, logAudit } from "@/lib/prisma"
import { withRlsAuth } from "@/lib/with-rls"
import { defaultQuestions, defaultThanks } from "@/lib/surveys/survey-texts"
import { loadOrganizationLocale } from "@/lib/ticketing/customer-locale"

export const GET = withRlsAuth("campaigns", "read", async (_req, auth) => {
  const orgId = auth.orgId

  const surveys = await prisma.survey.findMany({
    where: { organizationId: orgId },
    orderBy: { createdAt: "desc" },
  })

  // Each survey's own figure: the recommendation index of an NPS, the average score of the others — until
  // 2026-12-23 a satisfaction survey showed «NPS 0», whatever its clients answered.
  type R = { category: string | null; score: number | null }
  const enriched = await Promise.all(
    surveys.map(async (s: { id: string; type: string }) => {
      const responses: R[] = await prisma.surveyResponse.findMany({
        where: { surveyId: s.id },
        select: { category: true, score: true },
      })
      const total = responses.length
      const promoters = responses.filter((r) => r.category === "promoter").length
      const detractors = responses.filter((r) => r.category === "detractor").length
      const scored = responses.flatMap((r) => (r.score === null ? [] : [r.score]))
      const nps = s.type === "nps" && total > 0 ? Math.round(((promoters - detractors) / total) * 100) : null
      const avgScore = scored.length > 0 ? Math.round((scored.reduce((sum, score) => sum + score, 0) / scored.length) * 10) / 10 : null
      return { ...s, stats: { total, promoters, detractors, nps, avgScore } }
    }),
  )

  return NextResponse.json({ success: true, data: { surveys: enriched } })
})

const createSchema = z.object({
  name: z.string().min(1).max(200),
  description: z.string().max(2000).optional(),
  type: z.enum(["nps", "csat", "ces", "custom"]).default("nps"),
  thankYouText: z.string().max(500).optional(),
  questions: z.array(z.any()).optional(),
  channels: z.array(z.enum(["email", "sms", "link"])).optional(),
  triggers: z.record(z.string(), z.any()).optional(),
})

export const POST = withRlsAuth("campaigns", "write", async (req, auth) => {
  const orgId = auth.orgId

  const body = await req.json()
  const parsed = createSchema.safeParse(body)
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 })

  // Written once, in the company's language; staff change the words on the survey's own page.
  const locale = await loadOrganizationLocale(orgId)

  const survey = await prisma.survey.create({
    data: {
      organizationId: orgId,
      name: parsed.data.name,
      description: parsed.data.description,
      type: parsed.data.type,
      thankYouText: parsed.data.thankYouText || defaultThanks(locale),
      questions: parsed.data.questions && parsed.data.questions.length ? parsed.data.questions : defaultQuestions(parsed.data.type, locale),
      channels: parsed.data.channels || [],
      triggers: parsed.data.triggers || {},
      publicSlug: "sv_" + randomBytes(6).toString("hex"),
    },
  })
  logAudit(orgId, "create", "survey", survey.id, survey.name)
  return NextResponse.json({ success: true, data: survey }, { status: 201 })
})
