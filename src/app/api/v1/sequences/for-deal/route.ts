import { NextResponse } from "next/server"
import { z } from "zod"
import { prisma } from "@/lib/prisma"
import { defaultLocale, locales, type Locale } from "@/i18n/routing"
import { withRlsAuth } from "@/lib/with-rls"
import { readEntitySequences } from "@/lib/sequence-entity-view"
import { startSequenceForDeal } from "@/lib/sequence-deal-start"
import { PLAN_KEYS, readDealPlans, takeReadyPlan } from "@/lib/sequence-deal-plans"

const screenLanguage = (value: string | null | undefined): Locale => (locales.includes(value as Locale) ? (value as Locale) : defaultLocale)

/**
 * GET /api/v1/sequences/for-deal?dealId=…&tzOffset=…
 *
 * The deal page's «Сценарий продаж» block: the sequences of the deal's contact (a sequence started
 * from the deal is an enrollment of that contact, `dealId` set), and who would get the touches if one
 * is started here — the deal's owner. A deal without a contact cannot start one. `plans` is what the deal offers
 * to start: the ready plans and the company's own sequences (src/lib/sequence-deal-plans.ts).
 */
export const GET = withRlsAuth("deals", "read", async (req, auth) => {
  const { searchParams } = new URL(req.url)
  const dealId = searchParams.get("dealId")
  if (!dealId) return NextResponse.json({ error: "dealId is required" }, { status: 400 })
  const deal = await prisma.deal.findFirst({
    where: { id: dealId, organizationId: auth.orgId },
    select: { id: true, contactId: true, assignedTo: true, stage: true },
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
    return NextResponse.json({ success: true, data: { contact: null, owner, sequences: [], autoStarts, plans: [] } })
  }
  const tzOffsetMin = Number.parseInt(searchParams.get("tzOffset") ?? "0", 10) || 0
  const [view, plans] = await Promise.all([
    readEntitySequences({ orgId: auth.orgId, entityType: "contact", entityId: deal.contactId, tzOffsetMin, userId: auth.userId ?? null }),
    readDealPlans({ orgId: auth.orgId, dealId: deal.id, stage: deal.stage, locale: screenLanguage(searchParams.get("locale")) }),
  ])
  return NextResponse.json({
    success: true,
    data: {
      contact: view ? { id: view.entity.id, name: view.entity.name, email: view.entity.email, phone: view.entity.phone, company: view.entity.company } : null,
      owner,
      sequences: view?.sequences ?? [],
      autoStarts,
      plans,
      timeZone: view?.timeZone,
    },
  })
})

const startSchema = z.object({
  dealId: z.string().min(1),
  /** A ready plan, or a sequence of the company. */
  planKey: z.enum(PLAN_KEYS).optional(),
  sequenceId: z.string().min(1).optional(),
  /** «Начинать сам, когда отправлено КП» — for every deal of the company; absent: left as it is. */
  autoStartOnQuote: z.boolean().optional(),
  /** The language of the screen: a ready plan is saved in the words the person has just read. */
  locale: z.string().optional(),
}).refine((body) => !!body.planKey !== !!body.sequenceId, { message: "Name either a ready plan or a sequence" })

/**
 * POST /api/v1/sequences/for-deal — «Начать план» on the deal page: a ready plan becomes the company's sequence on
 * its first start, then the deal's contact goes into it in the queue of the deal's owner.
 */
export const POST = withRlsAuth(undefined, undefined, async (req, auth) => {
  const parsed = startSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: "Validation error", details: parsed.error.flatten() }, { status: 400 })
  const { dealId, planKey, autoStartOnQuote } = parsed.data
  const refuse = (status: number, code: string, extra: Record<string, unknown> = {}) => NextResponse.json({ error: code, code, ...extra }, { status })

  // The deal is checked first: a refused start must not leave a sequence behind.
  const deal = await prisma.deal.findFirst({ where: { id: dealId, organizationId: auth.orgId }, select: { contactId: true } })
  if (!deal) return refuse(404, "DEAL_NOT_FOUND")
  if (!deal.contactId) return refuse(422, "DEAL_HAS_NO_CONTACT")
  const sequenceId = planKey ? await takeReadyPlan({ orgId: auth.orgId, userId: auth.userId ?? null, key: planKey, locale: screenLanguage(parsed.data.locale) }) : parsed.data.sequenceId!
  if (!sequenceId) return refuse(409, "PLAN_SWITCHED_OFF")

  const started = await startSequenceForDeal({ orgId: auth.orgId, userId: auth.userId ?? null, dealId, sequenceId })
  if (started.outcome === "already_enrolled") return refuse(409, "ALREADY_IN_PLAN")
  if (started.outcome === "blocked_other_sequence") {
    const other = started.enrollment as { sequence?: { name?: string } } | undefined
    return refuse(409, "IN_ANOTHER_SEQUENCE", { name: other?.sequence?.name ?? null })
  }
  if (started.outcome !== "created" && started.outcome !== "reenrolled") return refuse(404, "SEQUENCE_NOT_FOUND")
  if (autoStartOnQuote !== undefined) {
    await prisma.salesSequence.updateMany({ where: { id: sequenceId, organizationId: auth.orgId }, data: { autoStartOnQuote } })
  }
  return NextResponse.json({ success: true }, { status: 201 })
})
