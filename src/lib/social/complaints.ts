/**
 * «Narazı yazı çıxanda kimə deyək» (owner 2026-12-25): the people chosen hear of a new unhappy post about their brands —
 * within ten minutes of its being found, or once in the morning. Off until somebody who runs the section switches it on.
 *
 * What is told is what «Tapıntılar» shows as unhappy and waiting, by the same model: not noise, not the brand's own post,
 * not what a colleague has already decided. A finding is claimed before anything is sent, so it is told of once whatever
 * the schedule does; several found together are one notice.
 */
import { notifyPeopleInLanguage } from "@/lib/notifications/notify-in-language"
import { socialComplaintNotice } from "@/lib/notifications/crm-notice-text"
import { orgFieldsHaveModule } from "@/lib/org-module-check"
import { prisma } from "@/lib/prisma"
import { organizationTimezone } from "@/lib/ticketing/customer-locale"
import { loadFindingFacts, readBrands } from "./findings/store"
import { recipients, socialReaders } from "./people"
import { noticeIsDue, readComplaintNotice } from "./settings/model"

/** Its tone may be judged hours after it was found; two days later it is no longer news. */
const NEWS_HOURS = 48
const PLACE_NAMES: Record<string, string> = { instagram: "Instagram", facebook: "Facebook", tiktok: "TikTok", youtube: "YouTube", twitter: "X", telegram: "Telegram", vkontakte: "VK" }

export interface ComplaintRun { told: number; failed: number }

export async function runComplaintNotices(now: Date): Promise<ComplaintRun> {
  const run: ComplaintRun = { told: 0, failed: 0 }
  const organizations: Array<{ id: string; settings: unknown; plan: string | null; addons: unknown; features: unknown; modules: unknown }> = await prisma.organization.findMany({
    where: { isActive: true, settings: { path: ["socialComplaintNotice", "enabled"], equals: true } },
    select: { id: true, settings: true, plan: true, addons: true, features: true, modules: true },
  })
  for (const organization of organizations) {
    const notice = readComplaintNotice(organization.settings)
    if (!noticeIsDue(notice, now, organizationTimezone(organization.settings) ?? "Asia/Baku") || !orgFieldsHaveModule(organization, "social")) continue
    try { run.told += await tell(organization.id, notice, now) } catch (error) {
      run.failed += 1
      console.error("[social-complaints] not told", error instanceof Error ? error.name : typeof error)
    }
  }
  return run
}

async function tell(organizationId: string, notice: ReturnType<typeof readComplaintNotice>, now: Date): Promise<number> {
  const since = new Date(Math.max(Date.parse(notice.since!), now.getTime() - NEWS_HOURS * 3_600_000))
  const waiting: Array<{ id: string }> = await prisma.socialMention.findMany({
    where: { organizationId, sentiment: { equals: "negative", mode: "insensitive" }, status: "new", complaintToldAt: null, createdAt: { gt: since } },
    select: { id: true },
  })
  if (!waiting.length) return 0
  const people = recipients(notice.people, await socialReaders(organizationId))
  if (!people.length) return 0
  const untold = new Set(waiting.map((one) => one.id))
  const facts = (await loadFindingFacts(organizationId, now)).facts.filter((fact) => fact.shelf === "new" && fact.tone === "bad" && untold.has(fact.id))
  if (!facts.length) return 0
  const claimed: Array<{ id: string }> = await prisma.$queryRaw`
    UPDATE "social_mentions" SET "complaintToldAt" = ${now}
     WHERE "organizationId" = ${organizationId} AND "id" = ANY(${facts.map((fact) => fact.id)}) AND "complaintToldAt" IS NULL
    RETURNING "id"`
  const mine = facts.filter((fact) => claimed.some((one) => one.id === fact.id))
  if (!mine.length) return 0
  const nameOf = new Map((await readBrands(organizationId)).map((brand) => [brand.id, brand.name]))
  await notifyPeopleInLanguage({
    organizationId,
    userIds: people.map((person) => person.id),
    type: "warning",
    text: socialComplaintNotice({
      count: mine.length,
      brands: [...new Set(mine.flatMap((fact) => fact.brands.map((id) => nameOf.get(id)).filter((name): name is string => Boolean(name))))],
      places: [...new Set(mine.map((fact) => PLACE_NAMES[fact.place] ?? fact.place))],
      author: mine.length === 1 ? mine[0].author.trim() || null : null,
    }),
    entityType: "social_finding",
    entityId: mine[0].id,
    kind: "social.complaint",
    push: true,
    email: notice.mail,
  })
  return mine.length
}
