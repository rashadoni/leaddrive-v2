/**
 * A closed month opened again (ERP card 047; rules D-6.8–D-6.12): the date of the ban moves back to the day before the month, with the reason, and its closing is
 * cancelled — in one transaction. The documents stay as they are; what is changed after makes this month and the later ones «Необходимо повторить» by itself.
 */
import { logAudit, prisma } from "@/lib/prisma"
import { pins, type BanChoice } from "@/lib/erp/change-ban"
import { readBanMoves, readBans, type BanMove } from "@/lib/erp/change-ban-store"
import { lockBans, moveBan, pinMonths } from "@/lib/erp/change-ban-write"
import { inTransaction } from "@/lib/erp/document-writes"
import { ErpRefusal } from "@/lib/erp/legal-entity-store"
import { MONTH_OPERATIONS } from "@/lib/erp/month-close"
import { cancelIn, closedFrom, holdClosing, type Closer } from "@/lib/erp/month-close-store"
import { lastDayOf, monthBy } from "@/lib/erp/vat-offset"

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- Prisma's transaction client, as the other ERP stores take it
type Tx = any
const isoDay = (day: Date) => day.toISOString().slice(0, 10)
/** The dates that hold everyone, whoever opens among them: those of particular people and «everyone but the chief» stay (rule D-6.2). */
const holdsAll = (month: string) => ({ scope: "all", until: { gte: new Date(`${lastDayOf(month)}T00:00:00Z`) } })

export interface MonthOpening {
  month: string
  /** The last day nothing is changed up to; null — the month is not banned for whoever opens it. */
  until: string | null; choice: BanChoice | null
  /** What is closed anew: this month and the closed ones after it. */
  again: string[]
  /** The return of the month, when it is marked as sent (rule D-6.12). */
  filing: { filedOn: string; amount: string } | null
  /** Who opened months before, and why (rule D-6.10). */
  opened: BanMove[]
}

export async function readMonthOpening(orgId: string, entity: { id: string }, month: string): Promise<MonthOpening> {
  const [bans, again, moves, filed] = await Promise.all([
    readBans(orgId, entity.id), closedFrom(orgId, entity.id, month), readBanMoves(orgId, entity.id),
    prisma.erpVatFiling.findFirst({ where: { organizationId: orgId, legalEntityId: entity.id, month: new Date(`${month}-01T00:00:00Z`) }, select: { filedOn: true, amount: true } }) as Promise<{ filedOn: Date; amount: { toFixed(digits: number): string } } | null>,
  ])
  const held = bans.filter((one) => one.scope === "all" && one.until >= lastDayOf(month))
  return {
    month, until: held.map((one) => one.until).sort().at(-1) ?? null, choice: held.some(pins) ? "nobody" : held.length ? "books" : null, again,
    filing: filed && { filedOn: isoDay(filed.filedOn), amount: filed.amount.toFixed(2) },
    opened: moves.filter((one) => one.scope === "all" && one.before !== null && (one.after === null || one.after < one.before)).slice(0, 5),
  }
}

export async function openMonth(orgId: string, by: Closer, asked: { legalEntityId: string; month: string; reason: string }): Promise<void> {
  const entity: { name: string } | null = await prisma.erpLegalEntity.findFirst({ where: { organizationId: orgId, id: asked.legalEntityId }, select: { name: true } })
  if (!entity) throw new ErpRefusal("LEGAL_ENTITY_NOT_FOUND", 404, { field: "legalEntityId" })
  const until = lastDayOf(monthBy(asked.month, -1))
  const { moved, cancelled } = await inTransaction(async (tx: Tx) => {
    await holdClosing(tx, orgId, by, asked.legalEntityId)
    await lockBans(tx, orgId, asked.legalEntityId)
    const held: { section: string; scope: string; userId: string; until: Date }[] = await tx.erpChangeBan.findMany({ where: { organizationId: orgId, legalEntityId: asked.legalEntityId, ...holdsAll(asked.month) }, select: { section: true, scope: true, userId: true, until: true } })
    for (const one of held) await moveBan(tx, by, { organizationId: orgId, legalEntityId: asked.legalEntityId, section: one.section, scope: one.scope, userId: one.userId }, "", isoDay(one.until), until, asked.reason)
    if (held.length) await pinMonths(tx, orgId, asked.legalEntityId)
    return { moved: held.map((one) => ({ section: one.section, from: isoDay(one.until) })), cancelled: await cancelIn(tx, orgId, by, { ...asked, operations: MONTH_OPERATIONS.filter((one) => one !== "repost") }) }
  })
  if (moved.length || cancelled.length) await logAudit(orgId, "update", "erp_month_close", asked.legalEntityId, entity.name, { oldValue: { bans: moved }, newValue: { month: asked.month, opened: true, until, cancelled, reason: asked.reason }, userId: by.id })
}
