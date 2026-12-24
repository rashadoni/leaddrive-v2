import { NextResponse } from "next/server"
import { withRlsAuth } from "@/lib/with-rls"
import { withInboxSessionWrite } from "@/lib/inbox/route-auth"
import { mayEditMaterials } from "@/lib/inbox/materials/access"
import { createMaterial, materialsWithUse } from "@/lib/inbox/materials/store"

/**
 * «Materiallar» — files and links for customers (src/lib/inbox/materials).
 *
 * GET  — everybody who reads the inbox: a reply, a rule and the page itself choose from here. `mayEdit` says
 *        whether this person may change the library, by the same rule POST asks.
 * POST — a new material. The bytes are already uploaded (/api/v1/inbox/upload/parts); the body names their address.
 */
export const GET = withRlsAuth("inbox", "read", async (_req, auth) => {
  return NextResponse.json({ data: { materials: await materialsWithUse(auth.orgId), mayEdit: mayEditMaterials(auth) } })
})

export const POST = withInboxSessionWrite(async (req, auth) => {
  if (!mayEditMaterials(auth)) return NextResponse.json({ error: "Forbidden" }, { status: 403 })
  const outcome = await createMaterial(auth.orgId, auth.userId, await req.json().catch(() => null))
  if (!outcome.ok) return NextResponse.json({ error: "Invalid material", code: "INVALID", ...outcome.error }, { status: 400 })
  return NextResponse.json({ data: outcome.material }, { status: 201 })
})
