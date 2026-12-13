import { NextResponse } from "next/server"
import { z } from "zod"
import { requireMobileCapability } from "@/lib/mtm/mobile-capabilities"
import { readInput } from "@/lib/mtm/planogram/inputs"
import { saveReport } from "@/lib/mtm/planogram/phone"
import { withMobileRls } from "@/lib/with-mobile-rls"

const id = z.string().trim().min(1).max(128)
const ReportBody = z.object({
  visitId: id,
  planogramId: id,
  versionId: id,
  marks: z.record(z.string(), z.unknown()),
  madeAt: z.iso.datetime(),
})

// A visit the server does not know yet is still on its way from the phone (404: try again);
// everything else will not change by waiting, and the phone drops the answer.
const REFUSALS = { DISABLED: 403, VISIT_NOT_FOUND: 404, VISIT_OVER: 409, GONE: 410, MARKS_INVALID: 400 } as const

/** What the agent marked on one shelf of his visit. The office sees it beside his photo. */
export const POST = withMobileRls(async (req, auth) => {
  const forbidden = requireMobileCapability(auth, "FIELD_EXECUTE")
  if (forbidden) return forbidden
  const input = await readInput(req, ReportBody)
  const result = input ? await saveReport(auth.orgId, auth.agentId, { ...input, madeAt: new Date(input.madeAt) }) : { ok: false as const, code: "MARKS_INVALID" as const }
  if (!result.ok) {
    const code = `MTM_PLANOGRAM_REPORT_${result.code}`
    return NextResponse.json({ error: code, code }, { status: REFUSALS[result.code] })
  }
  return NextResponse.json({ success: true, data: { percent: result.percent } })
})
