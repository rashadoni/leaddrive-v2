import { NextResponse } from "next/server"
import { createEnvelope, envelopeRefused, envelopeSchema } from "@/lib/finance/envelopes/actions"
import { loadEnvelopeBoard } from "@/lib/finance/envelopes/store"
import { isAdmin, type Role } from "@/lib/permissions"
import { withRlsAuth } from "@/lib/with-rls"

/** GET — «Ayrılmış pul»: how much is free, the envelopes, what the CRM asks and what moved. */
export const GET = withRlsAuth("finance", "read", async (_req, auth) => NextResponse.json({ data: await loadEnvelopeBoard(auth.orgId, auth.userId || null) }))

/** POST — a new envelope and how it fills. */
export const POST = withRlsAuth("finance", "write", async (req, auth) => {
  const parsed = envelopeSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: "Validation failed", details: parsed.error.flatten().fieldErrors }, { status: 400 })
  try {
    return NextResponse.json({ data: await createEnvelope({ orgId: auth.orgId, userId: auth.userId || null, admin: isAdmin(auth.role as Role) }, parsed.data) }, { status: 201 })
  } catch (error) { return envelopeRefused(error) }
})
