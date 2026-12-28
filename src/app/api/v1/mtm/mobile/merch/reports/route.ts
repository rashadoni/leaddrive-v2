import { NextResponse } from "next/server"
import { ReportBody } from "@/lib/mtm/merch/inputs"
import { saveMerchReport } from "@/lib/mtm/merch/phone"
import { requireMobileCapability } from "@/lib/mtm/mobile-capabilities"
import { readInput } from "@/lib/mtm/planogram/inputs"
import { withMobileRls } from "@/lib/with-mobile-rls"

// A visit the server does not know yet is still on its way from the phone (404: try again);
// everything else will not change by waiting, and the phone drops the answer.
const REFUSALS = { DISABLED: 403, VISIT_NOT_FOUND: 404, VISIT_OVER: 409, INVALID: 400 } as const

/** One part of «Merçendayzinq» as the agent left it: the stock, the stands or the vinyls of his visit. */
export const POST = withMobileRls(async (req, auth) => {
  const forbidden = requireMobileCapability(auth, "FIELD_EXECUTE")
  if (forbidden) return forbidden
  const input = await readInput(req, ReportBody)
  const result = input ? await saveMerchReport(auth.orgId, auth.agentId, { ...input, madeAt: new Date(input.madeAt) }) : { ok: false as const, code: "INVALID" as const }
  if (!result.ok) return NextResponse.json({ error: `MTM_MERCH_REPORT_${result.code}`, code: `MTM_MERCH_REPORT_${result.code}` }, { status: REFUSALS[result.code] })
  return NextResponse.json({ success: true, data: { saved: result.saved } })
})
