import { NextResponse } from "next/server"
import { requireMobileCapability } from "@/lib/mtm/mobile-capabilities"
import { phonePlanograms } from "@/lib/mtm/planogram/phone"
import { withMobileRls } from "@/lib/with-mobile-rls"

/** The shelves of every store in this agent's app; empty while the section is off. */
export const GET = withMobileRls(async (_req, auth) => {
  const forbidden = requireMobileCapability(auth, "FIELD_EXECUTE")
  if (forbidden) return forbidden
  return NextResponse.json({ success: true, data: { planograms: await phonePlanograms(auth.orgId, auth.agentId) } })
})
