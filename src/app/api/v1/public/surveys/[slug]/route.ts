import { NextRequest, NextResponse } from "next/server"
import { z } from "zod"
import { prisma } from "@/lib/prisma"
import { runWithTenant, runWithRlsBypass } from "@/lib/rls-context"
import { checkRateLimit } from "@/lib/rate-limit"
import { clientIp } from "@/lib/request-ip"
import { surveyLowScoreNotice, surveyResponseNotice } from "@/lib/notifications/crm-notice-text"
import { notifyInLanguage, notifyPeopleInLanguage } from "@/lib/notifications/notify-in-language"
import { reflectSurveyRatingOnTicket } from "@/lib/surveys/reflect-rating"
import { answerOf, openInvitation } from "@/lib/surveys/survey-page"
import { scoreRange, shownQuestions, shownThanks } from "@/lib/surveys/survey-texts"
import { loadCustomerLanguage } from "@/lib/ticketing/customer-locale"

function cors(origin?: string | null) {
  return {
    "Access-Control-Allow-Origin": origin || "*",
    "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
  }
}

export async function OPTIONS(req: NextRequest) {
  return new NextResponse(null, { status: 204, headers: cors(req.headers.get("origin")) })
}

export async function GET(req: NextRequest, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params
  const headers = cors(req.headers.get("origin"))
  // RLS phase 1 — org resolution: publicSlug is a cross-tenant external
  // identifier, so the lookup runs bypass-scoped (resolution only).
  const survey = await runWithRlsBypass(() =>
    prisma.survey.findUnique({
      where: { publicSlug: slug },
      include: { organization: { select: { name: true, branding: true } } },
    })
  )
  if (!survey || survey.status !== "active") {
    return NextResponse.json({ error: "Survey not available" }, { status: 404, headers })
  }

  // What this client answered before — only by their own signed link, never by an address somebody typed.
  const token = new URL(req.url).searchParams.get("i")
  // RLS phase 2 — the invitation and its answer are read tenant-scoped.
  const { locale, priorResponse } = await runWithTenant(survey.organizationId, async () => {
    const invitation = await openInvitation(survey.id, token)
    return {
      locale: (await loadCustomerLanguage({ organizationId: survey.organizationId, contactId: invitation?.contactId })).locale,
      priorResponse: invitation ? await answerOf(invitation.id) : null,
    }
  })

  return NextResponse.json(
    {
      success: true,
      data: {
        id: survey.id,
        name: survey.name,
        description: survey.description,
        type: survey.type,
        questions: shownQuestions(survey.type, survey.questions, locale),
        thankYouText: shownThanks(survey.thankYouText, locale),
        organizationName: survey.organization.name,
        priorResponse,
      },
    },
    { headers },
  )
}

const submitSchema = z.object({
  score: z.number().int().min(0).max(10).optional(),
  answers: z.record(z.string().max(100), z.union([z.string().max(4000), z.number(), z.boolean(), z.null()])).optional(),
  comment: z.string().max(2000).optional(),
  email: z.string().trim().max(320).email().optional().or(z.literal("")),
  // The client's own link: who they are and which ticket is asked about come from the invitation alone.
  invitation: z.string().max(200).optional(),
  // Links sent before 2026-12-23 carry the number and the ticket themselves; they still work.
  phone: z.string().max(50).optional(),
  ticketId: z.string().max(64).optional(),
}).refine((input) => Object.keys(input.answers ?? {}).length <= 100, "Too many answers")

function npsCategory(score: number | undefined): string | null {
  if (score == null) return null
  if (score >= 9) return "promoter"
  if (score >= 7) return "passive"
  return "detractor"
}

function csatCategory(score: number | undefined): string | null {
  if (score == null) return null
  // 1-5 scale: 4-5 satisfied, 3 neutral, 1-2 dissatisfied
  if (score >= 4) return "satisfied"
  if (score === 3) return "neutral"
  return "dissatisfied"
}

function cesCategory(score: number | undefined): string | null {
  if (score == null) return null
  // 1-7 scale: 5-7 easy, 3-4 neutral, 1-2 difficult
  if (score >= 5) return "easy"
  if (score >= 3) return "neutral"
  return "difficult"
}

function computeCategory(type: string, score: number | undefined): string | null {
  switch (type) {
    case "nps": return npsCategory(score)
    case "csat": return csatCategory(score)
    case "ces": return cesCategory(score)
    default: return null
  }
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params
  const headers = cors(req.headers.get("origin"))
  // clientIp() rather than the raw XFF element: nginx appends to
  // x-forwarded-for, so a caller-supplied [0] would hand every request its own
  // `survey-submit:` bucket and the 10-per-10-minutes ceiling would never bind.
  const ipAddress = clientIp(req)

  // Uses the shared sliding-window helper (bounded LRU, cleaned every 60s).
  if (!checkRateLimit(`survey-submit:${ipAddress}`, { maxRequests: 10, windowMs: 10 * 60 * 1000 })) {
    return NextResponse.json({ error: "Too many submissions, please try again later", code: "TOO_MANY_REQUESTS" }, { status: 429, headers })
  }

  const body = await req.json().catch(() => null)
  const parsed = submitSchema.safeParse(body)
  if (!parsed.success) return NextResponse.json({ error: "Invalid input", code: "INVALID" }, { status: 400, headers })

  // RLS phase 1 — org resolution: publicSlug lookup runs bypass-scoped.
  const survey = await runWithRlsBypass(() =>
    prisma.survey.findUnique({ where: { publicSlug: slug } })
  )
  if (!survey || survey.status !== "active") {
    return NextResponse.json({ error: "Survey not available", code: "NOT_AVAILABLE" }, { status: 404, headers })
  }
  const { min, max } = scoreRange(survey.type)
  if (parsed.data.score !== undefined && (parsed.data.score < min || parsed.data.score > max)) {
    return NextResponse.json({ error: "Invalid input", code: "INVALID" }, { status: 400, headers })
  }

  // RLS phase 2 — all remaining submission work runs tenant-scoped (the
  // sentiment + detractor-alert IIFEs and createNotification start inside
  // this scope and inherit the tenant context).
  return await runWithTenant(survey.organizationId, async () => {
  const category = computeCategory(survey.type, parsed.data.score)

  const invitation = await openInvitation(survey.id, parsed.data.invitation)
  if (parsed.data.invitation && !invitation) {
    return NextResponse.json({ error: "Survey not available", code: "LINK_INVALID" }, { status: 404, headers })
  }
  const ticketId = invitation ? invitation.ticketId : parsed.data.ticketId || null

  // One invitation — one answer: opening the same link again, from whichever channel, revises it. Without an
  // invitation the same address within 30 days revises its own open answer, never one given by a personal link.
  let existing: { id: string } | null = null
  if (invitation) {
    existing = await prisma.surveyResponse.findUnique({ where: { invitationId: invitation.id }, select: { id: true } })
  } else if (parsed.data.email || parsed.data.phone) {
    existing = await prisma.surveyResponse.findFirst({
      where: {
        surveyId: survey.id,
        invitationId: null,
        completedAt: { gt: new Date(Date.now() - 30 * 86400 * 1000) },
        OR: [...(parsed.data.email ? [{ email: parsed.data.email }] : []), ...(parsed.data.phone ? [{ phone: parsed.data.phone }] : [])],
      },
      orderBy: { completedAt: "desc" },
      select: { id: true },
    })
  }

  if (existing) {
    const updated = await prisma.surveyResponse.update({
      where: { id: existing.id },
      data: {
        score: parsed.data.score,
        category,
        answers: parsed.data.answers || {},
        comment: parsed.data.comment,
        completedAt: new Date(),
        commentSentiment: null, // will be re-classified below
      },
    })
    if (parsed.data.comment && parsed.data.comment.trim().length >= 3) {
      ;(async () => {
        try {
          const { classifySentiment } = await import("@/lib/sentiment")
          const s = await classifySentiment(survey.organizationId, parsed.data.comment as string)
          await prisma.surveyResponse.update({ where: { id: updated.id }, data: { commentSentiment: s } })
        } catch {}
      })()
    }
    // A REVISED rating must also reach the ticket (same fix as the create path) — else editing the
    // score via the link updates survey_responses but leaves ticket.satisfactionRating stale.
    if (ticketId && typeof parsed.data.score === "number") {
      await reflectSurveyRatingOnTicket({
        orgId: survey.organizationId,
        ticketId,
        score: parsed.data.score,
        surveyType: survey.type,
        comment: parsed.data.comment,
      })
    }
    return NextResponse.json({ success: true, data: { id: updated.id, edited: true } }, { headers })
  }

  let response: { id: string }
  try {
    response = await prisma.surveyResponse.create({
      data: {
        organizationId: survey.organizationId,
        surveyId: survey.id,
        score: parsed.data.score,
        category,
        answers: parsed.data.answers || {},
        comment: parsed.data.comment,
        email: invitation ? invitation.email : parsed.data.email || null,
        phone: invitation ? invitation.phone : parsed.data.phone || null,
        contactId: invitation?.contactId ?? null,
        invitationId: invitation?.id ?? null,
        ticketId,
        channel: invitation?.channel ?? "link",
        ipAddress,
      },
      select: { id: true },
    })
  } catch (error) {
    // The same link pressed twice at once: the first press has written the answer.
    if ((error as { code?: string })?.code === "P2002") return NextResponse.json({ success: true, data: { edited: true } }, { headers })
    throw error
  }

  // Reflect the rating onto the ticket so the agent's CSAT widget shows it (the survey link
  // carries ?t=ticketId). See reflectSurveyRatingOnTicket (org-scoped, best-effort).
  if (ticketId && typeof parsed.data.score === "number") {
    await reflectSurveyRatingOnTicket({
      orgId: survey.organizationId,
      ticketId,
      score: parsed.data.score,
      surveyType: survey.type,
      comment: parsed.data.comment,
    })
  }

  // Classify free-text comment in the background — don't block the user's
  // submit-response round-trip. Skips when no comment.
  if (parsed.data.comment && parsed.data.comment.trim().length >= 3) {
    ;(async () => {
      try {
        const { classifySentiment } = await import("@/lib/sentiment")
        const s = await classifySentiment(survey.organizationId, parsed.data.comment as string)
        await prisma.surveyResponse.update({ where: { id: response.id }, data: { commentSentiment: s } })
      } catch (e) {
        console.error("[surveys] comment sentiment failed:", e)
      }
    })()
  }

  // A low score must not go unnoticed: whoever answers for clients gets it in their own language, in the bell
  // and by e-mail. Never on the visitor's round-trip.
  if (category === "detractor") {
    ;(async () => {
      const people: Array<{ id: string }> = await prisma.user.findMany({
        where: { organizationId: survey.organizationId, isActive: true, role: { in: ["admin", "manager", "support", "superadmin"] }, platformSupport: false },
        select: { id: true },
      })
      const client = invitation?.contactId
        ? await prisma.contact.findFirst({ where: { id: invitation.contactId, organizationId: survey.organizationId }, select: { fullName: true } })
        : null
      await notifyPeopleInLanguage({
        organizationId: survey.organizationId,
        userIds: people.map((person) => person.id),
        type: "warning",
        text: surveyLowScoreNotice({ name: survey.name, score: parsed.data.score ?? 0, client: client?.fullName || invitation?.email || parsed.data.email || null, comment: parsed.data.comment?.trim() || null }),
        entityType: "survey",
        entityId: survey.id,
        kind: "survey.low_score",
        email: true,
      })
    })().catch((error) => console.error("[surveys] the low score was not told:", error))
  }

  await prisma.survey.update({
    where: { id: survey.id },
    data: { totalResponses: { increment: 1 } },
  })

  // Phase 2c notification — org-wide in-app only.
  // Public respondents have no internal userId; the survey has no single owner field
  // to target, so we emit org-wide (userId="") with no push.
  // Best-effort: .catch() so it never blocks the visitor's submit round-trip.
  notifyInLanguage({
    organizationId: survey.organizationId,
    type: "info",
    text: surveyResponseNotice({ name: survey.name }),
    entityType: "survey",
    entityId: survey.id,
    kind: "survey.response",
  }).catch(() => {})

  return NextResponse.json(
    { success: true, data: { id: response.id, thankYouText: survey.thankYouText } },
    { headers },
  )
  }) // end runWithTenant (tenant-scoped handler body)
}
