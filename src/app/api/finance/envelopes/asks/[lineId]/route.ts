import { NextResponse } from "next/server"
import { z } from "zod"
import { answerAsk, envelopeRefused } from "@/lib/finance/envelopes/actions"
import { isAdmin, type Role } from "@/lib/permissions"
import { withRlsAuth } from "@/lib/with-rls"

type RouteContext = { params: Promise<{ lineId: string }> }

/** `take` — out of the envelope; `keep` — let it lie, and do not ask again; `again` — the second was pressed by mistake. */
export const POST = withRlsAuth<RouteContext>("finance", "write", async (req, auth, { params }) => {
  const parsed = z.object({ answer: z.enum(["take", "keep", "again"]) }).strict().safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: "Validation failed" }, { status: 400 })
  try {
    return NextResponse.json({ data: await answerAsk({ orgId: auth.orgId, userId: auth.userId || null, admin: isAdmin(auth.role as Role) }, (await params).lineId, parsed.data.answer) })
  } catch (error) { return envelopeRefused(error) }
})
