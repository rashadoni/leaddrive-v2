import { NextResponse } from "next/server"
import { withRls } from "@/lib/with-rls"
import { readCompanyTrial, trialContact } from "@/lib/trial/company-trial"

export const dynamic = "force-dynamic"

/**
 * GET /api/v1/trial — the company's own trial: which day it is, when it ends, what the company
 * has put in so far, and the plan it asked for. `trial: null` for a company that is on no trial.
 * Open after the trial ends too (src/lib/trial/trial-gate.ts): the «trial is over» screen reads it.
 */
export const GET = withRls(async (_req, { orgId, session }) => {
  const [trial, contact] = await Promise.all([readCompanyTrial(orgId), trialContact()])
  // Asking for a plan and taking the data out are the administrator's.
  const mayAsk = session?.role === "admin" || session?.role === "superadmin"
  return NextResponse.json({ success: true, data: { trial, mayAsk, contact } }, { headers: { "Cache-Control": "no-store" } })
})
