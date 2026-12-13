/** «Kim təsdiqləyir»: who would decide this request if it were sent now — the form shows it before «Göndər». */
import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { withRlsAuth } from "@/lib/with-rls"
import { resolveSteps } from "@/lib/requests/approvers"
import { loadRequestType } from "@/lib/requests/type-store"

export const GET = withRlsAuth("requests", "read", async (req, auth) => {
  const query = new URL(req.url).searchParams
  const type = await loadRequestType(auth.orgId, query.get("type") ?? "")
  if (!type) return NextResponse.json({ error: "This kind of request is not offered", code: "TYPE_NOT_FOUND" }, { status: 404 })
  const amount = Number(query.get("amount"))
  const steps = await resolveSteps(prisma, auth.orgId, auth.userId, type.steps, Number.isFinite(amount) ? amount : null)
  const ids = [...new Set(steps.flatMap((step) => step.approverIds))]
  const people = (await prisma.user.findMany({ where: { organizationId: auth.orgId, id: { in: ids } }, select: { id: true, name: true } })) as Array<{ id: string; name: string }>
  const names = new Map(people.map((p) => [p.id, p.name]))
  return NextResponse.json({ success: true, data: { steps: steps.map((step) => ({ who: step.who, above: step.above, people: step.approverIds.map((id) => ({ id, name: names.get(id) ?? null })) })) } })
})
