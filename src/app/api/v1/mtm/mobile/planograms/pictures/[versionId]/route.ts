import { NextResponse } from "next/server"
import { requireMobileCapability } from "@/lib/mtm/mobile-capabilities"
import { phonePicture } from "@/lib/mtm/planogram/phone"
import { withMobileRls } from "@/lib/with-mobile-rls"

type RouteContext = { params: Promise<{ versionId: string }> }

export const GET = withMobileRls<RouteContext>(async (_req, auth, { params }) => {
  const forbidden = requireMobileCapability(auth, "FIELD_EXECUTE")
  if (forbidden) return forbidden
  const picture = await phonePicture(auth.orgId, (await params).versionId)
  if (!picture) return NextResponse.json({ error: "MTM_PLANOGRAM_NOT_FOUND", code: "MTM_PLANOGRAM_NOT_FOUND" }, { status: 404 })
  return new Response(new Uint8Array(picture), {
    headers: { "Content-Type": "image/jpeg", "Cache-Control": "private, max-age=31536000, immutable", "X-Content-Type-Options": "nosniff" },
  })
})
