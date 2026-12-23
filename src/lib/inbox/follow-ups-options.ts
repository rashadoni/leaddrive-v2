/**
 * «Susan müştərilər» — what the rule's screen offers besides the rule itself: the channels the organization
 * has connected, the templates its WhatsApp numbers may send by themselves, and the people a task can go to.
 *
 * Templates belong to ONE number each: Meta approves them per number. The rule names a template, so a number
 * that has no such approved template sends nothing — the screen says how many numbers have it.
 */
import { prisma } from "@/lib/prisma"
import { FOLLOW_UP_CHANNELS, type FollowUpChannel, type FollowUpRule } from "@/lib/inbox/follow-ups"
import { templateGoesByItself, type StoredTemplate } from "@/lib/inbox/follow-ups-template"
import { inboxPeople } from "@/lib/inbox/inbox-people"

/** TikTok conversations come through the Chatwoot bridge or TikTok's own messaging; both are «tiktok» here. */
const CHANNEL_OF_PAGE: Record<string, FollowUpChannel> = {
  whatsapp: "whatsapp", instagram: "instagram", facebook: "facebook", telegram: "telegram", tiktok: "tiktok", chatwoot: "tiktok",
}

export type FollowUpTemplate = StoredTemplate & { channelConfigId: string }

export type FollowUpOptions = {
  connected: FollowUpChannel[]
  /** The organization's WhatsApp numbers, oldest first. */
  numbers: Array<{ id: string; name: string }>
  /** Approved, and such that the CRM can fill them by itself: one row per number and language. */
  templates: FollowUpTemplate[]
  /** Names Meta has not answered about yet. */
  pending: string[]
  /** Approved templates that cannot go by themselves: a picture, several gaps. */
  otherTemplates: number
  people: Array<{ id: string; name: string }>
}

export async function followUpOptions(organizationId: string): Promise<FollowUpOptions> {
  const [pages, people]: [Array<{ id: string; channelType: string; configName: string | null; displayName: string | null; phoneNumber: string | null }>, Awaited<ReturnType<typeof inboxPeople>>] =
    await Promise.all([
      prisma.channelConfig.findMany({
        where: { organizationId, isActive: true },
        select: { id: true, channelType: true, configName: true, displayName: true, phoneNumber: true },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      }),
      inboxPeople(organizationId),
    ])
  const found = new Set(pages.map((page) => CHANNEL_OF_PAGE[page.channelType]).filter(Boolean))
  const numbers = pages.filter((page) => page.channelType === "whatsapp")
  const stored: Array<FollowUpTemplate & { status: string }> = numbers.length === 0 ? [] : await prisma.whatsAppTemplate.findMany({
    where: { organizationId, channelConfigId: { in: numbers.map((number) => number.id) }, status: { in: ["APPROVED", "PENDING"] } },
    select: {
      channelConfigId: true, name: true, language: true, category: true, status: true,
      bodyText: true, headerType: true, headerText: true, footerText: true, variables: true, buttons: true,
    },
    orderBy: [{ name: "asc" }, { language: "asc" }],
    take: 500,
  })
  const approved = stored.filter((template) => template.status === "APPROVED")
  const usable = approved.filter(templateGoesByItself)
  const usableNames = new Set(usable.map((template) => template.name))
  const names = (rows: FollowUpTemplate[]) => [...new Set(rows.map((template) => template.name))]
  return {
    connected: FOLLOW_UP_CHANNELS.filter((channel) => found.has(channel)),
    numbers: numbers.map((number) => ({ id: number.id, name: number.displayName?.trim() || number.configName?.trim() || number.phoneNumber?.trim() || "WhatsApp" })),
    templates: usable,
    pending: names(stored.filter((template) => template.status === "PENDING" && !usableNames.has(template.name))),
    otherTemplates: names(approved).filter((name) => !usableNames.has(name)).length,
    people: people.map(({ id, name }) => ({ id, name })),
  }
}

/**
 * What the rule names and the organization does not have: a template none of its numbers may send, or a
 * person who no longer opens the inbox. Only what is new in this save is asked: a rule whose template Meta
 * has since withdrawn must still be possible to change and to switch off.
 */
export function unknownInRule(rule: FollowUpRule, current: FollowUpRule, options: FollowUpOptions):
  | { field: "steps"; problem: "template_unknown"; step: number }
  | { field: "taskPeople"; problem: "person_unknown" }
  | null {
  const known = new Set(options.templates.map((template) => template.name))
  const before = new Set(current.steps.map((step) => step.late?.template).filter(Boolean))
  const step = rule.steps.findIndex(({ late }) => !!late?.template && !known.has(late.template) && !before.has(late.template))
  if (step !== -1) return { field: "steps", problem: "template_unknown", step: step + 1 }
  const working = new Set(options.people.map((person) => person.id))
  const had = new Set(current.taskPeople)
  if (rule.taskPeople.some((id) => !working.has(id) && !had.has(id))) return { field: "taskPeople", problem: "person_unknown" }
  return null
}
