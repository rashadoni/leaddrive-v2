/** POST — «I sent this declaration on e-Taxes» (or its correction); PUT — taking the mark back. Nothing goes to the portal. */
import { NextResponse } from "next/server"
import { withRlsAuth } from "@/lib/with-rls"
import { bodyOf, vatRoute } from "@/lib/finance/vat/http"
import { sentSchema, takeBackSchema } from "@/lib/finance/vat/schemas"
import { markSent, takeBackSent } from "@/lib/finance/vat/store"

export const POST = withRlsAuth("finance", "write", async (req, { orgId, userId }) => vatRoute(orgId, async () => {
  const body = await bodyOf(req, sentSchema)
  if (body instanceof Response) return body
  await markSent(orgId, userId, body)
  return NextResponse.json({ data: { ok: true } })
}))

export const PUT = withRlsAuth("finance", "write", async (req, { orgId, userId }) => vatRoute(orgId, async () => {
  const body = await bodyOf(req, takeBackSchema)
  if (body instanceof Response) return body
  await takeBackSent(orgId, userId, body)
  return NextResponse.json({ data: { ok: true } })
}))
