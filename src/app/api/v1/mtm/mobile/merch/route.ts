import { NextResponse } from "next/server"
import { phoneMerch } from "@/lib/mtm/merch/phone"
import { requireMobileCapability } from "@/lib/mtm/mobile-capabilities"
import { withMobileRls } from "@/lib/with-mobile-rls"

/** «Merçendayzinq» for every pharmacy in this agent's app; `enabled: false` while the section is off. */
export const GET = withMobileRls(async (_req, auth) => {
  const forbidden = requireMobileCapability(auth, "FIELD_EXECUTE")
  if (forbidden) return forbidden
  return NextResponse.json({ success: true, data: await phoneMerch(auth.orgId, auth.agentId) })
})
