import { NextRequest, NextResponse } from "next/server"
import { logAudit } from "@/lib/prisma"
import { requireSuperAdmin } from "@/lib/superadmin-guard"
import { extendTrial, moveTrialToPlan } from "@/lib/trial/owner-trials"

export const dynamic = "force-dynamic"

/**
 * POST /api/v1/admin/trials/[id]  body: { action: "extend" } | { action: "plan", plan }
 *
 * The two buttons on a trial's row in «Управление клиентами» (src/lib/trial/owner-trials.ts):
 * «+7 days» and «move to a plan». The platform administrator's only.
 */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireSuperAdmin(req)
  if (auth instanceof NextResponse) return auth
  const { id } = await params
  const body = (await req.json().catch(() => null)) as { action?: unknown; plan?: unknown } | null
  if (body?.action !== "extend" && body?.action !== "plan") {
    return NextResponse.json({ error: "Unknown action", code: "INVALID" }, { status: 400 })
  }
  const change = body.action === "extend" ? await extendTrial(id) : await moveTrialToPlan(id, body.plan)
  switch (change.kind) {
    case "not_found":
      return NextResponse.json({ error: "Company not found", code: "NOT_FOUND" }, { status: 404 })
    case "not_on_trial":
      return NextResponse.json({ error: "The company is on no trial", code: "NOT_ON_TRIAL" }, { status: 409 })
    case "bad_plan":
      return NextResponse.json({ error: "Unknown plan", code: "BAD_PLAN" }, { status: 400 })
    case "busy":
      return NextResponse.json({ error: "The company is being saved by someone else; try again", code: "BUSY" }, { status: 409 })
    case "extended":
      logAudit(id, "update", "organization", id, "Trial extended by 7 days")
      return NextResponse.json({ success: true, data: { endsAt: change.endsAt } })
    case "moved":
      logAudit(id, "update", "organization", id, `Trial moved to the ${change.plan} plan`)
      return NextResponse.json({ success: true, data: { plan: change.plan } })
  }
}
