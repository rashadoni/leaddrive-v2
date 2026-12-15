import { NextRequest, NextResponse } from "next/server"
import { requireSuperAdmin } from "@/lib/superadmin-guard"
import { makeSetupLink } from "@/lib/platform-admin/devices"
import { platformOrigin } from "@/lib/platform-admin/route"

/** POST — from the old administration: the link that starts the first device, good for 15 minutes. */
export async function POST(req: NextRequest) {
  const auth = await requireSuperAdmin(req)
  if (auth instanceof NextResponse) return auth
  const url = await makeSetupLink(auth.userId, platformOrigin(req))
  if (!url) return NextResponse.json({ code: "ALREADY_SET_UP" }, { status: 409 })
  return NextResponse.json({ url }, { headers: { "Cache-Control": "no-store" } })
}
