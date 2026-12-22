import { NextResponse } from "next/server"
import { withRlsAuth } from "@/lib/with-rls"
import { prisma } from "@/lib/prisma"
import { askForPlan } from "@/lib/trial/company-trial"

export const dynamic = "force-dynamic"

/**
 * POST /api/v1/trial/plan-request  body: { plan: "starter" | "professional" | "enterprise" }
 *
 * A trial company's administrator asks for a plan. Nothing is charged: LeadDrive's person answers.
 * The trial gets at least three days from the asking, once (src/lib/trial/company-trial.ts).
 *
 * A plan is the company's own setting, so the route answers to `settings` write — and to the
 * administrator alone on top of it: a person an administrator ticked a section of Settings for does
 * not choose the plan.
 */
export const POST = withRlsAuth("settings", "write", async (req, auth) => {
  if (!auth.userId || (auth.role !== "admin" && auth.role !== "superadmin")) {
    return NextResponse.json({ error: "Only the administrator asks for a plan", code: "ADMIN_ONLY" }, { status: 403 })
  }
  const body = (await req.json().catch(() => null)) as { plan?: unknown } | null
  const person: { name: string | null; email: string; phone: string | null } | null = await prisma.user.findFirst({
    where: { id: auth.userId, organizationId: auth.orgId },
    select: { name: true, email: true, phone: true },
  })
  if (!person) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  const outcome = await askForPlan({
    organizationId: auth.orgId,
    plan: body?.plan,
    person: { name: person.name || person.email, email: person.email, phone: person.phone },
  })
  if (outcome.kind === "bad_plan") return NextResponse.json({ error: "Unknown plan", code: "BAD_PLAN" }, { status: 400 })
  if (outcome.kind === "not_on_trial") return NextResponse.json({ error: "The company is on no trial", code: "NOT_ON_TRIAL" }, { status: 409 })
  return NextResponse.json({ success: true, data: { plan: outcome.plan, endsAt: outcome.endsAt, extended: outcome.extended } })
})
