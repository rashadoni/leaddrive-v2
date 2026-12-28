import { NextResponse } from "next/server"
import { z } from "zod"
import { envelopeRefused, moveEnvelope } from "@/lib/finance/envelopes/actions"
import { isAdmin, type Role } from "@/lib/permissions"
import { withRlsAuth } from "@/lib/with-rls"

type RouteContext = { params: Promise<{ id: string }> }
const body = z.object({ direction: z.enum(["in", "out"]), amount: z.number(), requestKey: z.string().uuid() }).strict()

/** «Ayır» and «Götür»: what the CRM remembers moves, the money in the bank does not. */
export const POST = withRlsAuth<RouteContext>("finance", "write", async (req, auth, { params }) => {
  const parsed = body.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: "AMOUNT_INVALID", code: "AMOUNT_INVALID" }, { status: 400 })
  try {
    return NextResponse.json({ data: await moveEnvelope({ orgId: auth.orgId, userId: auth.userId || null, admin: isAdmin(auth.role as Role) }, (await params).id, parsed.data) })
  } catch (error) { return envelopeRefused(error) }
})
