import { NextResponse } from "next/server"
import { withRlsAuth } from "@/lib/with-rls"
import { readEntitySequences } from "@/lib/sequence-entity-view"

/**
 * GET /api/v1/sequences/for-entity?entityType=lead|contact&entityId=…&tzOffset=…
 *
 * The person's sequences for their card: which sequence, every step with its day, the touch due now.
 * The card closes the touch with the queue's own routes (complete-step, send-email, snooze).
 */
export const GET = withRlsAuth(undefined, undefined, async (req, auth) => {
  const { searchParams } = new URL(req.url)
  const entityType = searchParams.get("entityType")
  const entityId = searchParams.get("entityId")
  if ((entityType !== "lead" && entityType !== "contact") || !entityId) {
    return NextResponse.json({ error: "entityType (lead|contact) and entityId are required" }, { status: 400 })
  }
  const tzOffsetMin = Number.parseInt(searchParams.get("tzOffset") ?? "0", 10) || 0
  const view = await readEntitySequences({ orgId: auth.orgId, entityType, entityId, tzOffsetMin, userId: auth.userId ?? null })
  if (!view) return NextResponse.json({ error: "Not found" }, { status: 404 })
  return NextResponse.json({ success: true, data: view })
})
