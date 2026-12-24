import { NextResponse } from "next/server"
import { prisma, logAudit } from "@/lib/prisma"
import { withRlsAuth } from "@/lib/with-rls"
import { remindSurvey } from "@/lib/surveys/reminders"

/** Writes once more to those who were asked by e-mail and have not answered (src/lib/surveys/reminders.ts). One part of a press. */
export const POST = withRlsAuth("campaigns", "write", async (_req, auth, { params }: { params: Promise<{ id: string }> }) => {
  const { id } = await params
  const survey = await prisma.survey.findFirst({ where: { id, organizationId: auth.orgId }, select: { status: true, name: true } })
  if (!survey) return NextResponse.json({ error: "Not found" }, { status: 404 })
  if (survey.status !== "active") return NextResponse.json({ error: "Survey is not active", code: "SURVEY_NOT_ACTIVE" }, { status: 409 })
  const result = await remindSurvey(auth.orgId, id)
  if ("refusal" in result) return NextResponse.json(result.refusal, { status: 422 })
  if (result.sent > 0) logAudit(auth.orgId, "remind", "survey", id, survey.name)
  return NextResponse.json({ success: true, data: result })
})
