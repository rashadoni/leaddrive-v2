/** The supplier's page of an information request, behind `/supplier/info/<token>`: the token is the right to read these questions and to answer them. */
import { Prisma } from "@prisma/client"
import { logAudit, prisma } from "@/lib/prisma"
import { runWithRlsBypass, runWithTenant } from "@/lib/rls-context"
import { buyerOf, dayOf } from "@/lib/procurement/company"
import { openProcurementFile, removeProcurementFiles, storeProcurementFile, type IncomingFile } from "@/lib/procurement/files"
import { fileCard } from "@/lib/procurement/inquiry/store"
import { MAX_FILES, TOKEN_SHAPE, inquiryLang } from "@/lib/procurement/inquiry/rules"
import { notifyProcurement } from "@/lib/procurement/notify"
import { readAnswers, type Answers, type AskedQuestion } from "@/lib/procurement/questions"
import { infoNumber, infoState, type SupplierInfoView } from "./rules"
import { zoneOf } from "./store"

type Tx = Prisma.TransactionClient
type Invite = Prisma.ProcurementInfoInviteGetPayload<{ include: { info: true } }>
const FILE = { id: true, originalName: true, fileSize: true } as const
/** The organization is not known until the token is read; everything after runs in its own context. */
const inviteOf = async (token: string): Promise<Invite | null> => TOKEN_SHAPE.test(token) ? runWithRlsBypass(() => prisma.procurementInfoInvite.findUnique({ where: { token }, include: { info: true } })) : null
async function behind<T>(token: string, run: (invite: Invite) => Promise<T>): Promise<T | null> {
  const invite = await inviteOf(token)
  return invite && await runWithTenant(invite.organizationId, () => run(invite))
}

export const readSupplierInfo = (token: string, options: { countOpen: boolean; now?: Date }): Promise<SupplierInfoView | null> => behind(token, async (invite) => {
  const { organizationId: orgId, info } = invite, now = options.now ?? new Date()
  const [organization, supplier, person, files] = await Promise.all([
    prisma.organization.findUniqueOrThrow({ where: { id: orgId }, select: { name: true, settings: true } }), prisma.company.findFirst({ where: { id: invite.supplierId, organizationId: orgId }, select: { name: true } }),
    info.createdById ? prisma.user.findFirst({ where: { id: info.createdById, organizationId: orgId, isActive: true }, select: { name: true, email: true, phone: true } }) : null,
    prisma.procurementFile.findMany({ where: { organizationId: orgId, infoInviteId: invite.id }, orderBy: { createdAt: "asc" }, select: FILE }) as Promise<{ id: string; originalName: string; fileSize: number }[]>,
  ])
  if (options.countOpen && !invite.openedAt) await prisma.procurementInfoInvite.updateMany({ where: { id: invite.id, openedAt: null }, data: { openedAt: now } })
  const own = buyerOf(organization)
  return {
    state: infoState(info, now), number: infoNumber(info.seq), title: info.title, about: info.about, lang: inquiryLang(info.lang), dueAt: info.dueAt.toISOString(), today: dayOf(now, zoneOf(organization.settings)),
    buyer: { name: own.name, phone: person?.phone ?? own.phone, email: person?.email ?? own.email, person: person?.name ?? null }, supplier: supplier?.name ?? "", questions: info.questions as unknown as AskedQuestion[],
    answer: invite.answeredAt ? { answers: invite.answers as Answers, contactName: invite.contactName, at: invite.answeredAt.toISOString() } : null, declined: invite.declinedAt ? { at: invite.declinedAt.toISOString() } : null, ownFiles: files.map(fileCard),
  }
})

export type InfoOutcome = { ok: true } | { ok: false; code: "INVALID" | "ENDED" | "ANSWER"; questionId?: string }
const none = { ok: false, code: "INVALID" } as const
/** The end of the time and an answer meet at the row of the request: it is in time or refused. */
async function inTime(tx: Tx, invite: Invite, now: Date): Promise<boolean> {
  const rows = await tx.$queryRaw<{ status: string; dueAt: Date }[]>`SELECT "status", "dueAt" FROM "procurement_info_requests" WHERE "id" = ${invite.infoId} FOR UPDATE`
  return Boolean(rows[0]) && infoState(rows[0], now) === "open"
}
export async function answerInfo(token: string, body: { answers?: unknown; contactName?: unknown } | null, now = new Date()): Promise<InfoOutcome> {
  const invite = await inviteOf(token)
  return invite ? runWithTenant(invite.organizationId, async (): Promise<InfoOutcome> => {
    const read = readAnswers(invite.info.questions as unknown as AskedQuestion[], body?.answers)
    if (!read.ok) return { ok: false, code: "ANSWER", questionId: read.questionId }
    // Every question may be optional; an answer without a word is still not one.
    if (!Object.keys(read.answers).length) return { ok: false, code: "ANSWER", questionId: (invite.info.questions as unknown as AskedQuestion[])[0].id }
    const contactName = typeof body?.contactName === "string" ? body.contactName.trim().slice(0, 120) || null : null
    const done = await prisma.$transaction(async (tx: Tx) => {
      if (!(await inTime(tx, invite, now))) return null
      await tx.procurementInfoInvite.update({ where: { id: invite.id }, data: { answers: read.answers, contactName, answeredAt: now, openedAt: invite.openedAt ?? now, declinedAt: null, declineReason: null } })
      const waits = await tx.procurementInfoInvite.count({ where: { infoId: invite.infoId, answeredAt: null, declinedAt: null } })
      return { first: !invite.answeredAt, waits }
    })
    if (!done) return { ok: false, code: "ENDED" }
    const supplier = (await prisma.company.findFirst({ where: { id: invite.supplierId, organizationId: invite.organizationId }, select: { name: true } }))?.name ?? "—"
    logAudit(invite.organizationId, "update", "procurement_info", invite.infoId, supplier, { newValue: { by: "supplier", contact: contactName } })
    if (done.first) await notifyProcurement({ orgId: invite.organizationId, recipients: [invite.info.createdById], entityType: "procurement_info", entityId: invite.infoId, event: { kind: "info.answered", number: infoNumber(invite.info.seq), supplier, waits: done.waits } })
    return { ok: true }
  }) : none
}
export async function declineInfo(token: string, reason: unknown, now = new Date()): Promise<InfoOutcome> {
  const invite = await inviteOf(token)
  return invite ? runWithTenant(invite.organizationId, async (): Promise<InfoOutcome> => {
    const text = typeof reason === "string" ? reason.trim().slice(0, 500) || null : null
    const done = await prisma.$transaction(async (tx: Tx) => {
      if (!(await inTime(tx, invite, now))) return false
      await tx.procurementInfoInvite.update({ where: { id: invite.id }, data: { answers: Prisma.DbNull, answeredAt: null, declinedAt: now, declineReason: text, openedAt: invite.openedAt ?? now } })
      return true
    })
    return done ? { ok: true } : { ok: false, code: "ENDED" }
  }) : none
}

export type InfoFileOutcome = { ok: true; file: ReturnType<typeof fileCard> } | { ok: false; code: "INVALID" | "ENDED" | "TOO_MANY" }
export async function attachToInfo(token: string, file: IncomingFile, now = new Date()): Promise<InfoFileOutcome> {
  const invite = await inviteOf(token)
  return invite ? runWithTenant(invite.organizationId, async (): Promise<InfoFileOutcome> => {
    const orgId = invite.organizationId
    if (infoState(invite.info, now) !== "open") return { ok: false, code: "ENDED" }
    const fileName = await storeProcurementFile(orgId, file)
    const row = await prisma.$transaction(async (tx: Tx) => {
      await tx.$queryRaw`SELECT "id" FROM "procurement_info_invites" WHERE "id" = ${invite.id} FOR UPDATE`
      if (await tx.procurementFile.count({ where: { infoInviteId: invite.id } }) >= MAX_FILES) return null
      return tx.procurementFile.create({ data: { organizationId: orgId, infoInviteId: invite.id, fileName, originalName: file.name, fileSize: file.bytes.length, mimeType: file.mimeType }, select: FILE })
    }).catch(async (error: unknown) => { await removeProcurementFiles(orgId, [fileName]); throw error })
    if (!row) { await removeProcurementFiles(orgId, [fileName]); return { ok: false, code: "TOO_MANY" } }
    return { ok: true, file: fileCard(row) }
  }) : none
}
export const detachFromInfo = async (token: string, fileId: string, now = new Date()): Promise<boolean> => (await behind(token, async (invite) => {
  const row = infoState(invite.info, now) === "open" ? await prisma.procurementFile.findFirst({ where: { id: fileId, infoInviteId: invite.id, organizationId: invite.organizationId }, select: { id: true, fileName: true } }) : null
  if (!row) return false
  await prisma.procurementFile.delete({ where: { id: row.id } })
  await removeProcurementFiles(invite.organizationId, [row.fileName])
  return true
})) ?? false
/** Only the supplier's own file: nothing of another supplier. */
export const fileOfInfo = (token: string, fileId: string) => behind(token, async (invite) => {
  const row = await prisma.procurementFile.findFirst({ where: { id: fileId, infoInviteId: invite.id, organizationId: invite.organizationId }, select: { fileName: true, originalName: true, mimeType: true } })
  return row && { row, bytes: await openProcurementFile(invite.organizationId, row.fileName) }
})
