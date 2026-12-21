/** PUT — one answer of the month's questions, or its taking back (`answer: null`). */
import { NextResponse } from "next/server"
import { withRlsAuth } from "@/lib/with-rls"
import { bodyOf, vatRoute } from "@/lib/finance/vat/http"
import { answerSchema } from "@/lib/finance/vat/schemas"
import { saveAnswer } from "@/lib/finance/vat/store"

export const PUT = withRlsAuth("finance", "write", async (req, { orgId, userId }) => vatRoute(orgId, async () => {
  const body = await bodyOf(req, answerSchema)
  if (body instanceof Response) return body
  await saveAnswer(orgId, userId, body)
  return NextResponse.json({ data: { ok: true } })
}))
