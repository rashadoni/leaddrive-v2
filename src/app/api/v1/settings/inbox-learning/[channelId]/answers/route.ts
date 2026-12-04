import { NextResponse } from "next/server"
import { z } from "zod"
import { isAdmin } from "@/lib/constants"
import { logAudit } from "@/lib/prisma"
import { withRlsSessionAuth } from "@/lib/with-rls"
import { readJsonRequestWithinLimit } from "@/lib/request-body-limit"
import { APPROVED_ANSWER_MAX_CHARS } from "@/lib/inbox/learning/model"
import { saveApprovedAnswer } from "@/lib/inbox/learning/service"

type Ctx = { params: Promise<{ channelId: string }> }

const schema = z.object({
  question: z.string().trim().min(1).max(1000),
  answer: z.string().trim().min(1).max(APPROVED_ANSWER_MAX_CHARS),
}).strict()

/**
 * «Исправить ответ» under «Как ИИ ответил бы сейчас»: the reply the company wants for this question.
 * From then on the channel's AI gives it nearly word for word (lib/inbox/learning/compose
 * `composeApprovedAnswers`). Who may try the AI may correct it: the administrator.
 */
export const POST = withRlsSessionAuth<Ctx>(async (req, auth, { params }) => {
  if (!isAdmin(auth.role)) return NextResponse.json({ error: "Forbidden" }, { status: 403 })
  const { channelId } = await params
  const body = await readJsonRequestWithinLimit(req, 16 * 1024)
  if (!body.ok) return NextResponse.json({ error: "Invalid request" }, { status: body.reason === "too_large" ? 413 : 400 })
  const parsed = schema.safeParse(body.value)
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 })
  const result = await saveApprovedAnswer({
    organizationId: auth.orgId,
    channelConfigId: channelId,
    userId: auth.userId ?? null,
    question: parsed.data.question,
    answer: parsed.data.answer,
  })
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status })
  await logAudit(auth.orgId, "inbox_learning_answer_saved", "inboxLearnedItem", result.item.id, result.item.title, {
    userId: auth.userId, newValue: { channelConfigId: channelId },
  }).catch(() => {})
  return NextResponse.json({ data: { item: result.item } }, { status: 201 })
})
