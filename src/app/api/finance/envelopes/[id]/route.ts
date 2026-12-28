import { NextResponse } from "next/server"
import { closeEnvelope, envelopeRefused, envelopeSchema, updateEnvelope } from "@/lib/finance/envelopes/actions"
import { loadEnvelopeCard } from "@/lib/finance/envelopes/store"
import { isAdmin, type Role } from "@/lib/permissions"
import { withRlsAuth } from "@/lib/with-rls"

type RouteContext = { params: Promise<{ id: string }> }

export const GET = withRlsAuth<RouteContext>("finance", "read", async (_req, auth, { params }) => {
  const card = await loadEnvelopeCard(auth.orgId, auth.userId || null, (await params).id)
  return card ? NextResponse.json({ data: card }) : NextResponse.json({ error: "NOT_FOUND", code: "NOT_FOUND" }, { status: 404 })
})

export const PUT = withRlsAuth<RouteContext>("finance", "write", async (req, auth, { params }) => {
  const parsed = envelopeSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: "Validation failed", details: parsed.error.flatten().fieldErrors }, { status: 400 })
  try {
    await updateEnvelope({ orgId: auth.orgId, userId: auth.userId || null, admin: isAdmin(auth.role as Role) }, (await params).id, parsed.data)
    return NextResponse.json({ data: { success: true } })
  } catch (error) { return envelopeRefused(error) }
})

/** Closed: its money is free again, its history stays. */
export const DELETE = withRlsAuth<RouteContext>("finance", "delete", async (_req, auth, { params }) => {
  try {
    await closeEnvelope({ orgId: auth.orgId, userId: auth.userId || null, admin: true }, (await params).id)
    return NextResponse.json({ data: { success: true } })
  } catch (error) { return envelopeRefused(error) }
})
