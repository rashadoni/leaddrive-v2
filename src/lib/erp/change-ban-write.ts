/** «Даты запрета изменения» as they are written (ERP card 046): the date moved with its reason, the entries of the closed months pinned in the same transaction. */
import { logAudit } from "@/lib/prisma"
import { movesBack, pins, type BanInput } from "@/lib/erp/change-ban"
import { readBanPeople } from "@/lib/erp/change-ban-store"
import { inTransaction } from "@/lib/erp/document-writes"
import { ErpRefusal } from "@/lib/erp/legal-entity-store"
import { whyNotDone, type Closer } from "@/lib/erp/month-close-store"
import { lastDayOf } from "@/lib/erp/vat-offset"

const isoDay = (day: Date | null) => day && day.toISOString().slice(0, 10)
const asDate = (day: string | null) => day && new Date(`${day}T00:00:00Z`)

/**
 * A date is set, moved or taken away. The general date of the books is not taken while its month, or any before it, is not «Выполнено» (rule D-6.5a); with it the
 * entries are pinned as they stand. Whoever is writing a document is waited for, and whoever comes after meets the new date.
 */
export async function writeBan(orgId: string, by: Closer, entity: { id: string; name: string }, asked: BanInput): Promise<void> {
  const key = { organizationId: orgId, legalEntityId: entity.id, section: asked.section, scope: asked.scope, userId: asked.userId }
  const userName = asked.userId ? (await readBanPeople(orgId)).find((one) => one.id === asked.userId)?.name : ""
  if (userName === undefined) throw new ErpRefusal("USER_NOT_FOUND", 404)
  if (asked.until && pins(asked) && asked.until !== lastDayOf(asked.until.slice(0, 7))) throw new ErpRefusal("BAN_LAST_DAY", 400, { field: "until" })
  const moved = await inTransaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`erp_change_ban:${orgId}:${entity.id}`}))`
    const had: { until: Date } | null = await tx.erpChangeBan.findFirst({ where: key, select: { until: true } })
    const before = isoDay(had?.until ?? null)
    if (before === asked.until) return null
    if (movesBack(before, asked.until) && !asked.reason) throw new ErpRefusal("REASON_REQUIRED", 400, { field: "reason" })
    if (asked.until && pins(asked) && !movesBack(before, asked.until)) {
      // Nobody writes a document now: what the months are is read once and for all.
      const why = await whyNotDone(orgId, entity, asked.until.slice(0, 7))
      if (why) throw new ErpRefusal("MONTH_NOT_DONE", 409, { ...why, field: "until" })
    }
    const until = asDate(asked.until)
    if (until === null) await tx.erpChangeBan.deleteMany({ where: key })
    else await tx.erpChangeBan.upsert({ where: { organizationId_legalEntityId_section_scope_userId: key }, create: { ...key, until, setById: by.id, setByName: by.name }, update: { until, setById: by.id, setByName: by.name, setAt: new Date() } })
    await tx.erpChangeBanLog.create({ data: { ...key, userName, before: asDate(before), after: until, reason: asked.reason, authorId: by.id, authorName: by.name } })
    if (pins(asked)) await tx.$queryRaw`SELECT acc_pin_months(${orgId}, ${entity.id}) AS "made"`
    return { before }
  })
  if (moved) await logAudit(orgId, "update", "erp_change_ban", entity.id, entity.name, { oldValue: { until: moved.before }, newValue: { section: asked.section, scope: asked.scope, userId: asked.userId, until: asked.until, reason: asked.reason }, userId: by.id })
}
