/**
 * Where issued things live (rules: src/lib/mtm/employee-property.ts). A row is one thing with one person: issued on a day,
 * returned on a day. Returned here or ticked in the handover list of their leaving — it is the same thing, and both say so.
 *
 * Who: an administrator or HR; HR do not write on their own card. Called inside the tenant's context: FORCE RLS.
 */
import { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { ATTENDANCE_TRACKED_CARD_WHERE } from "@/lib/mtm/attendance-tracking"
import { AttendanceRequestError } from "@/lib/mtm/attendance-request-contract"
import type { AttendanceReviewer } from "@/lib/mtm/attendance-request-decision"
import { attendanceEmployeeManager } from "@/lib/mtm/attendance-employee-store"
import { currentDateKey } from "@/lib/mtm/mobile-week"
import { EmployeeDocumentProblemError } from "@/lib/mtm/employee-documents-errors"
import { EMPLOYEE_DOCUMENT_DEFAULT_DAYS } from "@/lib/mtm/employee-documents"
import { isOwnEmployeeCard, readSigningSide, sendPreparedPaper, type SendEmployeeDocumentDeps } from "@/lib/mtm/employee-documents-store"
import { companyFacts } from "@/lib/mtm/leave-orders"
import { markHandover } from "@/lib/mtm/employment-exit-handover"
import { drawPropertyAct } from "@/lib/mtm/exit-paper-pdf"
import { paperPlaces } from "@/lib/mtm/position-paper-pdf"
import { isPropertyDay, propertyActText, PROPERTY_AT_ONCE_MAX, PROPERTY_PER_PERSON_MAX, readPropertyInput, type PropertyActText, type PropertyInput } from "@/lib/mtm/employee-property"

type Tx = Prisma.TransactionClient
const AUDIT_KIND = "mtm_attendance_property"
const BOOK_MAX = 2000
const refuse = (code: string, status = 409): never => { throw new AttendanceRequestError(code, status) }
const invalid = (what: string, status = 400) => new EmployeeDocumentProblemError("MTM_ATTENDANCE_PROPERTY_INVALID", what, status)
const dayOf = (value: Date) => value.toISOString().slice(0, 10)
const dateOf = (day: string) => new Date(`${day}T00:00:00.000Z`)
const audit = (tx: Tx, actor: AttendanceReviewer, agentId: string, action: string, id: string, newData: Prisma.InputJsonValue) =>
  tx.mtmAuditLog.create({ data: { organizationId: actor.organizationId, actorUserId: actor.userId, agentId, entity: "mtm_employee_property", entityId: id, action, metadataKind: AUDIT_KIND, newData } })

const SELECT = { id: true, agentId: true, name: true, number: true, note: true, issuedOn: true, issuedBy: true, returnedOn: true, returnedBy: true, createdAt: true } satisfies Prisma.MtmEmployeePropertySelect
type Row = Prisma.MtmEmployeePropertyGetPayload<{ select: typeof SELECT }>
export interface PropertyRow { id: string; name: string; number: string | null; note: string | null; issuedOn: string; issuedBy: string | null; returnedOn: string | null; returnedBy: string | null }
async function toRows(tx: Tx, organizationId: string, rows: readonly Row[]): Promise<PropertyRow[]> {
  const ids = [...new Set(rows.flatMap((row) => [row.issuedBy, row.returnedBy]).filter((one): one is string => Boolean(one)))]
  const users = ids.length ? await tx.user.findMany({ where: { organizationId, id: { in: ids } }, select: { id: true, name: true } }) : [], names = new Map(users.map((user) => [user.id, user.name ?? ""]))
  return rows.map((row) => ({ id: row.id, name: row.name, number: row.number, note: row.note, issuedOn: dayOf(row.issuedOn), issuedBy: names.get(row.issuedBy) || null, returnedOn: row.returnedOn ? dayOf(row.returnedOn) : null, returnedBy: row.returnedBy ? names.get(row.returnedBy) || null : null }))
}
const ORDER = [{ issuedOn: "desc" as const }, { createdAt: "desc" as const }, { id: "desc" as const }]

type Card = { id: string; userId: string | null; name: string; phone: string | null; email: string | null; position: string | null; department: { name: string } | null; team: { name: string } | null }
async function propertyCard(tx: Tx, organizationId: string, agentId: string): Promise<Card> {
  const card = await tx.mtmAgent.findFirst({ where: { organizationId, id: agentId, ...ATTENDANCE_TRACKED_CARD_WHERE }, select: { id: true, userId: true, name: true, phone: true, email: true, position: true, department: { select: { name: true } }, team: { select: { name: true } } } }) as Card | null
  return card ?? refuse("MTM_ATTENDANCE_EMPLOYEE_NOT_FOUND", 404)
}
const unitOf = (card: Pick<Card, "department" | "team">) => [card.department?.name, card.team?.name].filter(Boolean).join(", ")

export interface PropertyPage {
  today: string
  held: PropertyRow[]
  returned: PropertyRow[]
  editable: boolean
  reachable: boolean
  companySigners: Array<{ id: string; name: string }>
  /** The act as it would read now, for the sheet on the screen; null while nothing is held. */
  act: PropertyActText | null
  /** What other people were given: the names this company uses. */
  usedNames: string[]
}
export async function readEmployeeProperty(actor: AttendanceReviewer, agentId: string, now = new Date()): Promise<PropertyPage> {
  const organizationId = actor.organizationId
  return prisma.$transaction(async (tx: Tx) => {
    const access = await attendanceEmployeeManager(tx, actor), today = currentDateKey(now, access.timezone), card = await propertyCard(tx, organizationId, agentId)
    const rows = await toRows(tx, organizationId, await tx.mtmEmployeeProperty.findMany({ where: { organizationId, agentId }, orderBy: ORDER, take: 200, select: SELECT }))
    const users = await tx.user.findMany({ where: { organizationId, isActive: true, anonymizedAt: null, platformSupport: false, role: { in: ["admin", "manager"] } }, orderBy: { name: "asc" }, take: 100, select: { id: true, name: true, email: true } })
    const used = await tx.mtmEmployeeProperty.groupBy({ by: ["name"], where: { organizationId }, _count: { name: true }, orderBy: { _count: { name: "desc" } }, take: 30 })
    const held = rows.filter((row) => !row.returnedOn)
    return {
      today, held, returned: rows.filter((row) => row.returnedOn), editable: !isOwnEmployeeCard(access, card, actor), reachable: Boolean(card.phone?.trim() || card.email?.trim()),
      companySigners: users.filter((user) => user.email).map((user) => ({ id: user.id, name: user.name ?? user.email ?? "" })),
      act: held.length ? propertyActText({ company: await companyFacts(tx, organizationId), employee: card.name, position: card.position, unit: unitOf(card), day: today, items: [...held].reverse() }) : null,
      usedNames: used.map((one) => one.name),
    }
  })
}

export interface PropertyBookRow extends PropertyRow { employee: { id: string; name: string; position: string | null; left: boolean } }
export interface PropertyBook { held: PropertyBookRow[]; returned: PropertyBookRow[]; people: Array<{ id: string; name: string; position: string | null }>; more: boolean }
/** Everything the company has given out: who has what. Somebody who left with a thing not returned stands here too. */
export async function readPropertyBook(actor: AttendanceReviewer): Promise<PropertyBook> {
  const organizationId = actor.organizationId
  return prisma.$transaction(async (tx: Tx) => {
    await attendanceEmployeeManager(tx, actor)
    const rows = await tx.mtmEmployeeProperty.findMany({ where: { organizationId }, orderBy: ORDER, take: BOOK_MAX + 1, select: { ...SELECT, agent: { select: { name: true, position: true, status: true } } } })
    const people = await tx.mtmAgent.findMany({ where: { organizationId, status: "ACTIVE", ...ATTENDANCE_TRACKED_CARD_WHERE }, orderBy: [{ name: "asc" }, { id: "asc" }], take: 5000, select: { id: true, name: true, position: true } })
    const shown = rows.slice(0, BOOK_MAX), plain = await toRows(tx, organizationId, shown)
    const book = plain.map((row, index): PropertyBookRow => ({ ...row, employee: { id: shown[index].agentId, name: shown[index].agent.name, position: shown[index].agent.position?.trim() || null, left: shown[index].agent.status !== "ACTIVE" } }))
    return { held: book.filter((row) => !row.returnedOn), returned: book.filter((row) => row.returnedOn), people: people.map((one) => ({ ...one, position: one.position?.trim() || null })), more: rows.length > BOOK_MAX }
  })
}

/** Give things out, several at once: all of them are written or none. */
export async function issueProperty(actor: AttendanceReviewer, agentId: string, raw: unknown, now = new Date()): Promise<{ issued: number }> {
  const organizationId = actor.organizationId, lines = (raw as { items?: unknown } | null)?.items
  if (!Array.isArray(lines) || !lines.length) throw invalid("name:required")
  if (lines.length > PROPERTY_AT_ONCE_MAX) throw invalid("name:many")
  try {
    return await prisma.$transaction(async (tx: Tx) => {
      const access = await attendanceEmployeeManager(tx, actor), today = currentDateKey(now, access.timezone), card = await propertyCard(tx, organizationId, agentId)
      if (isOwnEmployeeCard(access, card, actor)) refuse("MTM_ATTENDANCE_DOCUMENTS_OWN", 403)
      const items = lines.map((line: unknown, index: number): PropertyInput => {
        const read = readPropertyInput(line, today)
        if (!read.ok) throw new EmployeeDocumentProblemError("MTM_ATTENDANCE_PROPERTY_INVALID", read.problem, 400, { index })
        return read.input
      })
      await tx.$queryRaw`SELECT id FROM mtm_agents WHERE "organizationId" = ${organizationId} AND id = ${agentId} FOR UPDATE`
      if (await tx.mtmEmployeeProperty.count({ where: { organizationId, agentId, returnedOn: null } }) + items.length > PROPERTY_PER_PERSON_MAX) throw invalid("name:many", 409)
      for (const [index, item] of items.entries()) {
        // A numbered thing somebody else still has: named, so HR know whom to ask.
        const holder = item.number ? await tx.mtmEmployeeProperty.findFirst({ where: { organizationId, returnedOn: null, number: { equals: item.number, mode: "insensitive" } }, select: { agent: { select: { name: true } } } }) : null
        if (holder) throw new EmployeeDocumentProblemError("MTM_ATTENDANCE_PROPERTY_INVALID", "number:taken", 409, { index, holder: holder.agent.name })
        const row = await tx.mtmEmployeeProperty.create({ data: { organizationId, agentId, name: item.name, number: item.number, note: item.note, issuedOn: dateOf(item.issuedOn), issuedBy: actor.userId }, select: { id: true } })
        await audit(tx, actor, agentId, "MTM_ATTENDANCE_PROPERTY_ISSUED", row.id, { name: item.name, number: item.number, issuedOn: item.issuedOn })
        await markHandover(tx, organizationId, agentId, { propertyId: row.id, text: [item.name, item.number ? `№ ${item.number}` : null].filter(Boolean).join(", "), add: true })
      }
      return { issued: items.length }
    }, { timeout: 15_000 })
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") throw invalid("number:taken", 409)
    throw error
  }
}

/** `return` — it came back on a day; `keep` — a return pressed by mistake is taken back; `remove` — it was never given: a line written by mistake. */
export async function changeProperty(actor: AttendanceReviewer, agentId: string, id: string, raw: unknown, now = new Date()): Promise<{ id: string }> {
  const organizationId = actor.organizationId, { action, returnedOn } = (raw ?? {}) as { action?: unknown; returnedOn?: unknown }
  try {
    return await prisma.$transaction(async (tx: Tx) => {
      const access = await attendanceEmployeeManager(tx, actor), today = currentDateKey(now, access.timezone), card = await propertyCard(tx, organizationId, agentId)
      if (isOwnEmployeeCard(access, card, actor)) refuse("MTM_ATTENDANCE_DOCUMENTS_OWN", 403)
      // The person first, as everywhere: their leaving, written or changed this moment, waits (employment-exits-store.ts).
      await tx.$queryRaw`SELECT id FROM mtm_agents WHERE "organizationId" = ${organizationId} AND id = ${agentId} FOR UPDATE`
      await tx.$queryRaw`SELECT id FROM mtm_employee_property WHERE "organizationId" = ${organizationId} AND id = ${id} FOR UPDATE`
      const row = await tx.mtmEmployeeProperty.findFirst({ where: { organizationId, agentId, id }, select: SELECT }) as Row | null
      if (!row) return refuse("MTM_ATTENDANCE_PROPERTY_NOT_FOUND", 404)
      if (action === "return") {
        const day = returnedOn === undefined ? today : returnedOn
        if (!isPropertyDay(day)) throw invalid("returnedOn:date")
        if (day > today) throw invalid("returnedOn:range")
        if (day < dayOf(row.issuedOn)) throw invalid("returnedOn:order")
        if (row.returnedOn) return { id }
        await tx.mtmEmployeeProperty.update({ where: { id }, data: { returnedOn: dateOf(day), returnedBy: actor.userId } })
        await audit(tx, actor, agentId, "MTM_ATTENDANCE_PROPERTY_RETURNED", id, { name: row.name, number: row.number, returnedOn: day })
        const me = await tx.user.findFirst({ where: { organizationId, id: actor.userId }, select: { name: true, email: true } })
        await markHandover(tx, organizationId, agentId, { propertyId: id, done: { on: day, by: me?.name ?? me?.email ?? "" } })
      } else if (action === "keep") {
        if (!row.returnedOn) return { id }
        await tx.mtmEmployeeProperty.update({ where: { id }, data: { returnedOn: null, returnedBy: null } })
        await audit(tx, actor, agentId, "MTM_ATTENDANCE_PROPERTY_KEPT", id, { name: row.name, number: row.number })
        await markHandover(tx, organizationId, agentId, { propertyId: id, done: null })
      } else if (action === "remove") {
        if (row.returnedOn) refuse("MTM_ATTENDANCE_PROPERTY_RETURNED")
        await tx.mtmEmployeeProperty.delete({ where: { id } })
        await audit(tx, actor, agentId, "MTM_ATTENDANCE_PROPERTY_REMOVED", id, { name: row.name, number: row.number, issuedOn: dayOf(row.issuedOn) })
        await markHandover(tx, organizationId, agentId, { propertyId: id, remove: true })
      } else throw invalid("name:required")
      return { id }
    }, { timeout: 15_000 })
  } catch (error) {
    // The number is with somebody else by now.
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") throw invalid("number:taken", 409)
    throw error
  }
}

async function actOf(actor: AttendanceReviewer, agentId: string, now: Date): Promise<{ text: PropertyActText; day: string }> {
  const page = await readEmployeeProperty(actor, agentId, now)
  return page.act ? { text: page.act, day: page.today } : refuse("MTM_ATTENDANCE_PROPERTY_EMPTY")
}
const TITLE = { az: "Təhvil-təslim aktı", ru: "Акт приёма-передачи", en: "Act of issued property" } as const
/** The act to look at or print: what the person has now. */
export async function openPropertyAct(actor: AttendanceReviewer, agentId: string, now = new Date()): Promise<{ bytes: Buffer; fileName: string }> {
  return { bytes: drawPropertyAct((await actOf(actor, agentId, now)).text).bytes, fileName: `${TITLE.az}.pdf` }
}
/** The act for both to sign by the link: what the person has now, frozen as sent. */
export async function sendPropertyAct(actor: AttendanceReviewer, agentId: string, raw: unknown, deps: SendEmployeeDocumentDeps) {
  const now = deps.now ?? new Date(), signer = (raw as { companySignerId?: unknown } | null)?.companySignerId
  const { text, day } = await actOf(actor, agentId, now)
  const side = await readSigningSide(actor, agentId, typeof signer === "string" && signer ? signer : null), drawn = drawPropertyAct(text), title = TITLE[side.locale as "az"] ?? TITLE.az
  return sendPreparedPaper(actor, side, {
    bytes: drawn.bytes, places: paperPlaces([drawn.signLine], { company: side.withCompany ? 1 : null, employee: side.withCompany ? 2 : 1 }), title, fileName: `${title}.pdf`, source: "template", message: null, expiresInDays: EMPLOYEE_DOCUMENT_DEFAULT_DAYS,
    journal: { templateKey: "property", items: text.items.length }, link: async () => ({ templateKey: "property", fields: { issuedOn: day, items: text.items } as unknown as Prisma.InputJsonValue }),
  }, { ...deps, now })
}

/** What is still with somebody, for the handover list of their leaving; oldest first. */
export async function heldProperty(tx: Tx, organizationId: string, agentId: string): Promise<Array<{ id: string; name: string; number: string | null }>> {
  return tx.mtmEmployeeProperty.findMany({ where: { organizationId, agentId, returnedOn: null }, orderBy: [{ issuedOn: "asc" }, { createdAt: "asc" }, { id: "asc" }], select: { id: true, name: true, number: true } })
}
