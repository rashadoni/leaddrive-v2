/**
 * The plans a deal offers («Что сейчас с клиентом?») — owner 2026-12-13, mockup «План касаний в сделке», «Давай».
 *
 * Until then a deal of a company without sequences showed a grey button and sent the person to another section.
 * Now the four ready plans (src/lib/sequence-templates.ts) stand on the deal itself, next to the company's own
 * sequences, each with its steps, texts and delays, so the person sees what will happen before starting it.
 *
 * Starting a ready plan makes it the company's sequence — once: `SalesSequence.templateKey` is unique in an
 * organization, so two managers pressing together, and the same plan on the next deal, use one sequence, with
 * the texts the company has edited since. A ready plan starts nothing by itself unless the person asks for it here:
 * `autoStartOnQuote` is off, and so is the enrolment of website leads.
 *
 * A ready plan is written in the language of whoever looks at it — the language of the screen, sent by the page —
 * and is saved in it on the first start. The organization's own language showed Russian texts on an Azerbaijani
 * screen (owner, 2026-12-14: «проблемы с переводом?»).
 */
import { prisma } from "@/lib/prisma"
import { Prisma } from "@prisma/client"
import { canonicalDealStage } from "@/lib/deal-stage-normalization"
import { sequenceTemplates, type SequenceTemplate } from "@/lib/sequence-templates"
import type { Locale } from "@/i18n/routing"

export const PLAN_KEYS = ["after-quote", "website-lead", "cold-contact", "win-back"] as const
export type PlanKey = (typeof PLAN_KEYS)[number]

export type DealPlan = {
  /** The ready plan it is, or null for a sequence the company wrote itself. */
  key: PlanKey | null
  /** The company's sequence; null while the ready plan has not been used yet. */
  sequenceId: string | null
  name: string
  workdaysOnly: boolean
  autoStartOnQuote: boolean
  /** The plan for where the deal is now. */
  fits: boolean
  steps: { type: string; subject: string | null; body: string | null; delayDays: number }[]
}

type SequenceRow = {
  id: string; name: string; isActive: boolean; templateKey: string | null; workdaysOnly: boolean; autoStartOnQuote: boolean
  steps: { type: string; subject: string | null; body: string | null; delayDays: number }[]
}

const SELECT = {
  id: true, name: true, isActive: true, templateKey: true, workdaysOnly: true, autoStartOnQuote: true,
  steps: { where: { isActive: true }, orderBy: { stepOrder: "asc" as const }, select: { type: true, subject: true, body: true, delayDays: true } },
}

const LOCALES: Locale[] = ["az", "ru", "en"]
/** A plan taken from the examples of the «Сценарии продаж» page has no key; it is known by its untouched name. */
const isNamedAs = (key: PlanKey, name: string) =>
  LOCALES.some((locale) => sequenceTemplates(locale).find((template) => template.key === key)?.name === name)

/** The company's sequence for a ready plan: the one started from a deal, else an active one taken from the examples. */
const ownFor = (rows: SequenceRow[], key: PlanKey) =>
  rows.find((row) => row.templateKey === key) ?? rows.find((row) => !row.templateKey && row.isActive && isNamedAs(key, row.name))

/** The ready plan for where the deal is: a quote the client has not answered, else the stage. */
export function fittingPlan(stage: string, quoteWaits: boolean): PlanKey | null {
  if (quoteWaits) return "after-quote"
  const canonical = canonicalDealStage(stage)
  if (canonical === "PROPOSAL" || canonical === "NEGOTIATION") return "after-quote"
  if (canonical === "LEAD" || canonical === "QUALIFIED") return "website-lead"
  return null
}

export async function readDealPlans(input: { orgId: string; dealId: string; stage: string; locale: Locale }): Promise<DealPlan[]> {
  const [rows, waiting] = await Promise.all([
    prisma.salesSequence.findMany({ where: { organizationId: input.orgId }, select: SELECT, orderBy: { createdAt: "asc" } }) as Promise<SequenceRow[]>,
    prisma.quote.findFirst({ where: { organizationId: input.orgId, dealId: input.dealId, status: { in: ["sent", "viewed"] } }, select: { id: true } }),
  ])
  const templates = new Map(sequenceTemplates(input.locale).map((template) => [template.key, template]))
  const taken = new Set<string>()
  const ready = PLAN_KEYS.flatMap((key): DealPlan[] => {
    const own = ownFor(rows, key)
    if (own) {
      taken.add(own.id)
      // The company switched the plan off or emptied it: it is not offered again behind its back.
      return own.isActive && own.steps.length > 0 ? [{ key, sequenceId: own.id, name: own.name, workdaysOnly: own.workdaysOnly, autoStartOnQuote: own.autoStartOnQuote, fits: false, steps: own.steps }] : []
    }
    const template = templates.get(key)!
    return [{
      key, sequenceId: null, name: template.name, workdaysOnly: true, autoStartOnQuote: false, fits: false,
      steps: template.steps.map(({ type, subject, body, delayDays }) => ({ type, subject, body, delayDays })),
    }]
  })
  const fit = fittingPlan(input.stage, !!waiting)
  for (const plan of ready) plan.fits = plan.key === fit
  const own: DealPlan[] = rows
    .filter((row) => row.isActive && row.steps.length > 0 && !taken.has(row.id))
    .map((row) => ({ key: null, sequenceId: row.id, name: row.name, workdaysOnly: row.workdaysOnly, autoStartOnQuote: row.autoStartOnQuote, fits: false, steps: row.steps }))
  return [...ready.filter((plan) => plan.fits), ...ready.filter((plan) => !plan.fits), ...own]
}

/** The company's sequence for a ready plan, made now if this is its first start. Null: the company switched it off. */
export async function takeReadyPlan(input: { orgId: string; userId: string | null; key: PlanKey; locale: Locale }): Promise<string | null> {
  const find = async () => {
    const rows: SequenceRow[] = await prisma.salesSequence.findMany({ where: { organizationId: input.orgId }, select: SELECT, orderBy: { createdAt: "asc" } })
    return ownFor(rows, input.key)
  }
  const own = await find()
  if (own) return own.isActive && own.steps.length > 0 ? own.id : null
  const template: SequenceTemplate = sequenceTemplates(input.locale).find((row) => row.key === input.key)!
  try {
    const made = await prisma.salesSequence.create({
      data: {
        organizationId: input.orgId,
        name: template.name,
        description: template.description,
        templateKey: input.key,
        workdaysOnly: true,
        createdBy: input.userId,
        steps: { create: template.steps.map((step, index) => ({ organizationId: input.orgId, stepOrder: index + 1, type: step.type, delayDays: step.delayDays, subject: step.subject, body: step.body })) },
      },
      select: { id: true },
    })
    return made.id
  } catch (error) {
    // Somebody started the same plan at the same moment: theirs is the company's.
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") return (await find())?.id ?? null
    throw error
  }
}
