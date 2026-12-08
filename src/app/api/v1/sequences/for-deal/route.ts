import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { withRlsAuth } from "@/lib/with-rls"
import { readEntitySequences } from "@/lib/sequence-entity-view"

/**
 * GET /api/v1/sequences/for-deal?dealId=…&tzOffset=…
 *
 * The deal page's «Сценарий продаж» block: the sequences of the deal's contact (a sequence started
 * from the deal is an enrollment of that contact, `dealId` set), and who would get the touches if one
 * is started here — the deal's owner. A deal without a contact cannot start one.
 */
export const GET = withRlsAuth("deals", "read", async (req, auth) => {
  const { searchParams } = new URL(req.url)
  const dealId = searchParams.get("dealId")
  if (!dealId) return NextResponse.json({ error: "dealId is required" }, { status: 400 })
  const deal = await prisma.deal.findFirst({
    where: { id: dealId, organizationId: auth.orgId },
    select: { id: true, contactId: true, assignedTo: true },
  })
  if (!deal) return NextResponse.json({ error: "Not found" }, { status: 404 })
  const owner = deal.assignedTo
    ? await prisma.user.findFirst({ where: { id: deal.assignedTo, organizationId: auth.orgId }, select: { id: true, name: true } })
    : null
  // What starts here by itself: «X» on stage «Y» / when a quote is sent — the stage by its shown name.
  const auto: { name: string; autoStartStage: string | null; autoStartOnQuote: boolean }[] = await prisma.salesSequence.findMany({
    where: { organizationId: auth.orgId, isActive: true, OR: [{ autoStartStage: { not: null } }, { autoStartOnQuote: true }] },
    select: { name: true, autoStartStage: true, autoStartOnQuote: true },
    orderBy: { createdAt: "asc" },
    take: 20,
  })
  const stageNames = [...new Set(auto.map((a) => a.autoStartStage).filter((v): v is string => !!v))]
  const stages: { name: string; displayName: string }[] = stageNames.length
    ? await prisma.pipelineStage.findMany({ where: { organizationId: auth.orgId, name: { in: stageNames } }, select: { name: true, displayName: true } })
    : []
  const shown = new Map(stages.map((st) => [st.name, st.displayName]))
  const autoStarts = auto.map((a) => ({
    name: a.name,
    // The stage's code, so the page names a default stage in the viewer's language as the deal's track does,
    // and the name the organization wrote for it, for its own stages.
    stage: a.autoStartStage,
    stageName: a.autoStartStage ? shown.get(a.autoStartStage) ?? null : null,
    quote: a.autoStartOnQuote,
  }))
  if (!deal.contactId) {
    return NextResponse.json({ success: true, data: { contact: null, owner, sequences: [], autoStarts } })
  }
  const tzOffsetMin = Number.parseInt(searchParams.get("tzOffset") ?? "0", 10) || 0
  const view = await readEntitySequences({ orgId: auth.orgId, entityType: "contact", entityId: deal.contactId, tzOffsetMin })
  return NextResponse.json({
    success: true,
    data: {
      contact: view ? { id: view.entity.id, name: view.entity.name, email: view.entity.email, phone: view.entity.phone, company: view.entity.company } : null,
      owner,
      sequences: view?.sequences ?? [],
      autoStarts,
    },
  })
})
