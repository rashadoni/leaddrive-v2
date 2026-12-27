import { NextRequest, NextResponse } from "next/server"
import { refuseDemoRequest } from "@/lib/access-gate/close-demo"
import { demoRejectSchema } from "@/lib/demo-center/validation"
import { requireSuperAdmin } from "@/lib/superadmin-guard"

/** «Rədd et» in Demo Center. The owner's page (`/allow/<token>`) refuses by the same path. */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const actor = await requireSuperAdmin(request)
  if (actor instanceof NextResponse) return actor
  const parsed = demoRejectSchema.safeParse(await request.json().catch(() => ({})))
  if (!parsed.success) return NextResponse.json({ success: false, error: parsed.error.issues[0]?.message }, { status: 400 })

  const { id } = await params
  const result = await refuseDemoRequest({ id, actor: actor.userId, reason: parsed.data.reason })
  if (!result) return NextResponse.json({ success: false, error: "Request was not found or is already rejected" }, { status: 409 })
  return NextResponse.json({ success: true, status: "REJECTED" })
}
