import { randomUUID } from "node:crypto"
import { NextResponse } from "next/server"
import { z } from "zod"
import { prisma } from "@/lib/prisma"
import { withRlsAuth } from "@/lib/with-rls"
import { emailSenderStatus } from "@/lib/email-sender"
import { previewSurvey, sendSurvey, surveyAudience } from "@/lib/surveys/send-survey"

const schema = z.object({
  channel: z.enum(["email", "sms"]).default("email"),
  emails: z.array(z.string().trim().max(320).email()).max(1000).optional(),
  phones: z.array(z.string().trim().min(6).max(60)).max(1000).optional(),
  contactIds: z.array(z.string().max(64)).max(1000).optional(),
  segmentId: z.string().max(64).optional(),
  allActiveContacts: z.boolean().optional(),
  // One press of «send»: its parts carry the same id and never write to the same person twice.
  batchId: z.string().uuid().optional(),
  // Says who would be asked and sends nothing.
  preview: z.boolean().optional(),
})

export const POST = withRlsAuth("campaigns", "write", async (req, auth, { params }: { params: Promise<{ id: string }> }) => {
  const orgId = auth.orgId
  const { id } = await params
  const parsed = schema.safeParse(await req.json().catch(() => ({})))
  if (!parsed.success) {
    const field = String(parsed.error.issues[0].path[0] ?? "")
    return NextResponse.json({ error: parsed.error.issues[0].message, code: field === "emails" ? "EMAIL_INVALID" : field === "phones" ? "PHONE_INVALID" : "INVALID" }, { status: 400 })
  }

  const survey = await prisma.survey.findFirst({ where: { id, organizationId: orgId }, select: { status: true } })
  if (!survey) return NextResponse.json({ error: "Not found" }, { status: 404 })
  if (survey.status !== "active") return NextResponse.json({ error: "Survey is not active", code: "SURVEY_NOT_ACTIVE" }, { status: 409 })

  const { batchId, preview, ...audienceInput } = parsed.data
  const audience = await surveyAudience(orgId, audienceInput)
  if ("refusal" in audience) return NextResponse.json(audience.refusal, { status: 422 })

  if (preview) {
    const sender = audienceInput.channel === "email" ? await emailSenderStatus(orgId) : null
    return NextResponse.json({
      success: true,
      data: { ...(await previewSurvey(id, audience)), mailReady: sender ? sender.ready : true, from: sender?.ready ? { name: sender.fromName, email: sender.fromEmail } : null },
    })
  }
  if (audience.typed.length + audience.listed.length === 0) {
    return NextResponse.json({ error: "Nobody to ask", code: "NOBODY", refused: audience.refused }, { status: 400 })
  }

  const result = await sendSurvey({ orgId, surveyId: id, channel: audienceInput.channel, audience, batchId: batchId ?? randomUUID() })
  if ("refusal" in result) return NextResponse.json(result.refusal, { status: 422 })
  return NextResponse.json({ success: true, data: result })
})
