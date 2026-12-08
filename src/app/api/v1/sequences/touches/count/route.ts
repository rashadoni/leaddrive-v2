import { NextResponse } from "next/server"
import { withRlsAuth } from "@/lib/with-rls"
import { countDueTouches } from "@/lib/sequence-entity-view"

/**
 * GET /api/v1/sequences/touches/count?tzOffset=… — the number beside «Сценарии продаж» in the menu:
 * the signed-in person's touches due today, and how many of them are late (the number turns red).
 */
export const GET = withRlsAuth(undefined, undefined, async (req, auth) => {
  if (!auth.userId) return NextResponse.json({ success: true, data: { due: 0, overdue: 0 } })
  const tzOffsetMin = Number.parseInt(new URL(req.url).searchParams.get("tzOffset") ?? "0", 10) || 0
  const counts = await countDueTouches({ orgId: auth.orgId, ownerId: auth.userId, tzOffsetMin })
  return NextResponse.json({ success: true, data: counts })
})
