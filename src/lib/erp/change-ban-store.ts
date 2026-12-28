/** «Даты запрета изменения» as they are set (ERP card 046): what holds, for whom, who moved it and why. They are written by change-ban-write. */
import { prisma } from "@/lib/prisma"
import { readAccessPeople } from "@/lib/erp/access-store"
import { bannedUntil, pinnedUntil, type Ban, type BanScope, type BanSection } from "@/lib/erp/change-ban"
import { organizationClock } from "@/lib/erp/organization-clock"

const isoDay = (day: Date | null) => day && day.toISOString().slice(0, 10)

export interface BanRow extends Ban { userName: string; setById: string; setByName: string; setAt: string }
export interface BanMove { id: string; section: BanSection; scope: BanScope; userName: string; before: string | null; after: string | null; reason: string; authorName: string; at: string }
interface Kept { section: BanSection; scope: BanScope; userId: string; until: Date; setById: string; setByName: string; setAt: Date }

export async function readBans(orgId: string, legalEntityId: string): Promise<BanRow[]> {
  const [clock, rows]: [(at: Date) => string, Kept[]] = await Promise.all([organizationClock(orgId), prisma.erpChangeBan.findMany({ where: { organizationId: orgId, legalEntityId }, orderBy: [{ section: "asc" }, { scope: "asc" }, { setAt: "asc" }] })])
  const people = rows.some((row) => row.userId) ? new Map(((await prisma.user.findMany({ where: { organizationId: orgId, id: { in: rows.map((row) => row.userId) } }, select: { id: true, name: true, email: true } })) as { id: string; name: string | null; email: string }[]).map((one) => [one.id, one.name || one.email])) : new Map<string, string>()
  return rows.map((row) => ({ section: row.section, scope: row.scope, userId: row.userId, until: isoDay(row.until)!, userName: people.get(row.userId) ?? "", setById: row.setById, setByName: row.setByName, setAt: clock(row.setAt) }))
}
export async function readBanMoves(orgId: string, legalEntityId: string, take = 50): Promise<BanMove[]> {
  const [clock, rows] = await Promise.all([organizationClock(orgId), prisma.erpChangeBanLog.findMany({ where: { organizationId: orgId, legalEntityId }, orderBy: { at: "desc" }, take })])
  return (rows as { id: string; section: BanSection; scope: BanScope; userName: string; before: Date | null; after: Date | null; reason: string; authorName: string; at: Date }[])
    .map(({ id, section, scope, userName, before, after, reason, authorName, at }) => ({ id, section, scope, userName, before: isoDay(before), after: isoDay(after), reason, authorName, at: clock(at) }))
}
/** Whom a date can be set for: whoever works in the two sections. */
export async function readBanPeople(orgId: string): Promise<{ id: string; name: string }[]> {
  return (await readAccessPeople(orgId)).filter((one) => one.profile || one.readsByRole).map(({ id, name }) => ({ id, name }))
}
/** Up to which day the figures of an organization do not change any more (rule D-7.10); null — nothing is pinned. */
/** Up to which day a document is closed for this person, when its own day is among them; null — it can be changed. */
export async function closedFor(orgId: string, document: { legalEntityId: string; kind: string; date: string }, who: { userId: string; closes: boolean }): Promise<string | null> {
  const until = bannedUntil(await readBans(orgId, document.legalEntityId), document.kind, who)
  return until !== null && document.date.slice(0, 10) <= until ? until : null
}
export const readPinnedUntil = async (orgId: string, legalEntityId: string) => pinnedUntil(await readBans(orgId, legalEntityId))
