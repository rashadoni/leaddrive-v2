import { NextResponse } from "next/server"
import { z } from "zod"
import { envelopeRefused, switchRule } from "@/lib/finance/envelopes/actions"
import { isAdmin, type Role } from "@/lib/permissions"
import { withRlsAuth } from "@/lib/with-rls"

type RouteContext = { params: Promise<{ id: string }> }

/** The switch «Özü dolur». */
export const POST = withRlsAuth<RouteContext>("finance", "write", async (req, auth, { params }) => {
  const parsed = z.object({ ruleId: z.string().min(1).max(100), active: z.boolean() }).strict().safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: "NOT_FOUND", code: "NOT_FOUND" }, { status: 400 })
  try {
    await switchRule({ orgId: auth.orgId, userId: auth.userId || null, admin: isAdmin(auth.role as Role) }, (await params).id, parsed.data.ruleId, parsed.data.active)
    return NextResponse.json({ data: { success: true } })
  } catch (error) { return envelopeRefused(error) }
})
