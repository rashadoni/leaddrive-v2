/** PUT — from which month the company keeps its VAT here, and what customers owed before it. */
import { NextResponse } from "next/server"
import { withRlsAuth } from "@/lib/with-rls"
import { bodyOf, vatRoute } from "@/lib/finance/vat/http"
import { profileSchema } from "@/lib/finance/vat/schemas"
import { saveProfile } from "@/lib/finance/vat/store"

export const PUT = withRlsAuth("finance", "write", async (req, { orgId, userId }) => vatRoute(orgId, async () => {
  const body = await bodyOf(req, profileSchema)
  if (body instanceof Response) return body
  await saveProfile(orgId, userId, body)
  return NextResponse.json({ data: { ok: true } })
}))
