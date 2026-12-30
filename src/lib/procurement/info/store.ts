/** Information requests — the company's side. The suppliers are taken by the rules of an asking of prices; no request to buy is needed yet. */
import { randomBytes } from "node:crypto"
import { Prisma } from "@prisma/client"
import { logAudit, prisma } from "@/lib/prisma"
import { sendEmail } from "@/lib/email"
import { buyerOf, publicBase } from "@/lib/procurement/company"
import { InquiryRefusal, dueMoment, dueText, fileCard, takeSuppliers, type AskedSupplier } from "@/lib/procurement/inquiry/store"
import { inquiryLang, inviteState, type InquiryLang } from "@/lib/procurement/inquiry/rules"
import { procurementNumber } from "@/lib/procurement/numbering"
import { readAskedQuestions, type Answers, type AskedQuestion } from "@/lib/procurement/questions"
import { organizationTimezone } from "@/lib/ticketing/customer-locale"
import { infoLetter } from "./letter"
import { infoNumber, infoState, supplierInfoPath, type InfoCard, type InfoRow } from "./rules"

type Tx = Prisma.TransactionClient
type Info = Prisma.ProcurementInfoRequestGetPayload<object>
type Invite = Prisma.ProcurementInfoInviteGetPayload<object>
export const zoneOf = (settings: unknown) => organizationTimezone(settings) ?? "Asia/Baku"
export const infoLink = (token: string, lang: InquiryLang) => `${publicBase()}${supplierInfoPath(token)}?lang=${lang}`
const invited = (orgId: string, infoId: string, suppliers: { supplierId: string; email: string | null; phone: string | null }[], now: Date) => suppliers.map((one) => ({ organizationId: orgId, infoId, supplierId: one.supplierId, token: randomBytes(32).toString("hex"), email: one.email, phone: one.phone, createdAt: now }))

export interface NewInfo { title: string; about?: string | null; questions: unknown; suppliers: AskedSupplier[]; dueDay: string; lang?: unknown; requestId?: string | null }
export async function createInfo(orgId: string, userId: string, input: NewInfo, now = new Date()): Promise<{ id: string; invited: number; emailed: number }> {
  const questions = readAskedQuestions(input.questions)
  if (!questions?.length) throw new InquiryRefusal("QUESTIONS", 400)
  const organization = await prisma.organization.findUniqueOrThrow({ where: { id: orgId }, select: { settings: true } }), dueAt = dueMoment(input.dueDay, zoneOf(organization.settings), now), suppliers = await takeSuppliers(orgId, input.suppliers)
  if (input.requestId && !(await prisma.purchaseRequest.count({ where: { id: input.requestId, organizationId: orgId } }))) throw new InquiryRefusal("NOT_FOUND", 404)
  const info = await prisma.$transaction(async (tx: Tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`procurement-info:${orgId}`})::bigint)`
    const seq = ((await tx.procurementInfoRequest.aggregate({ where: { organizationId: orgId }, _max: { seq: true } }))._max.seq ?? 0) + 1
    const made = await tx.procurementInfoRequest.create({ data: { organizationId: orgId, seq, title: input.title.trim(), about: input.about?.trim() || null, questions: questions as unknown as Prisma.InputJsonValue, requestId: input.requestId || null, lang: inquiryLang(input.lang), dueAt, createdById: userId, createdAt: now } })
    await tx.procurementInfoInvite.createMany({ data: invited(orgId, made.id, suppliers, now) })
    return made
  })
  logAudit(orgId, "create", "procurement_info", info.id, info.title, { newValue: { number: infoNumber(info.seq), suppliers: suppliers.map((one) => one.name), questions: questions.length }, userId })
  return { id: info.id, invited: suppliers.length, emailed: await writeToAll(orgId, info.id, userId, now) }
}
async function writeToAll(orgId: string, infoId: string, userId: string, now: Date): Promise<number> {
  const fresh: { id: string }[] = await prisma.procurementInfoInvite.findMany({ where: { organizationId: orgId, infoId, email: { not: null }, emailedAt: null, emailFailedAt: null }, select: { id: true } })
  let sent = 0
  for (const one of fresh) if (await writeAboutInfo(orgId, one.id, { actorId: userId, now })) sent += 1
  return sent
}

/** `false` — there is no address or the mailer refused. */
export async function writeAboutInfo(orgId: string, inviteId: string, of: { actorId?: string | null; reminder?: boolean; now?: Date }): Promise<boolean> {
  const invite = await prisma.procurementInfoInvite.findFirst({ where: { id: inviteId, organizationId: orgId }, include: { info: true } })
  if (!invite?.email) return false
  const { info } = invite, now = of.now ?? new Date(), lang = inquiryLang(info.lang)
  const [organization, person] = await Promise.all([prisma.organization.findUniqueOrThrow({ where: { id: orgId }, select: { name: true, settings: true } }), info.createdById ? prisma.user.findFirst({ where: { id: info.createdById, organizationId: orgId }, select: { name: true } }) : null])
  const letter = infoLetter({ lang, buyer: buyerOf(organization).name, number: infoNumber(info.seq), title: info.title, due: dueText(info.dueAt, zoneOf(organization.settings), lang), count: (info.questions as unknown as AskedQuestion[]).length, link: infoLink(invite.token, lang), person: person?.name ?? null, about: info.about, reminder: of.reminder })
  const sent = await sendEmail({ to: invite.email, ...letter, organizationId: orgId, sentBy: of.actorId ?? undefined, transactional: true }).then((result: { success?: boolean }) => result.success === true, () => false)
  await prisma.procurementInfoInvite.update({ where: { id: inviteId }, data: sent ? { emailedAt: invite.emailedAt ?? now, emailFailedAt: null } : { emailFailedAt: now } })
  return sent
}

export type InfoAct = { act: "extend"; dueDay: string } | { act: "close" } | { act: "add"; suppliers: AskedSupplier[] } | { act: "fits"; inviteId: string; fits: boolean | null } | { act: "remind"; inviteId: string; email?: string | null }
export async function changeInfo(orgId: string, userId: string, id: string, act: InfoAct, now = new Date()): Promise<{ emailed?: number }> {
  if (act.act === "fits") {
    if (!(await prisma.procurementInfoInvite.updateMany({ where: { id: act.inviteId, infoId: id, organizationId: orgId }, data: { fits: act.fits } })).count) throw new InquiryRefusal("NOT_FOUND", 404)
    return {}
  }
  if (act.act === "remind") {
    const invite: (Invite & { info: Info }) | null = await prisma.procurementInfoInvite.findFirst({ where: { id: act.inviteId, infoId: id, organizationId: orgId }, include: { info: true } })
    if (!invite) throw new InquiryRefusal("NOT_FOUND", 404)
    if (infoState(invite.info, now) !== "open") throw new InquiryRefusal("INQUIRY_ENDED", 409)
    if (invite.answeredAt || invite.declinedAt) throw new InquiryRefusal("ANSWERED", 409)
    const address = act.email === undefined ? invite.email : act.email?.trim() || null
    if (!address) throw new InquiryRefusal("NO_EMAIL", 400)
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) throw new InquiryRefusal("EMAIL", 400)
    const first = !invite.emailedAt || address !== invite.email, last = invite.remindedAt ?? invite.emailedAt
    if (!first && last && now.getTime() - last.getTime() < 3 * 3_600_000) throw new InquiryRefusal("TOO_SOON", 409)
    await prisma.procurementInfoInvite.update({ where: { id: invite.id }, data: { email: address, ...(first ? {} : { remindedAt: now }) } })
    if (!(await writeAboutInfo(orgId, invite.id, { actorId: userId, reminder: !first, now }))) throw new InquiryRefusal("EMAIL_FAILED", 502)
    return {}
  }
  const suppliers = act.act === "add" ? await takeSuppliers(orgId, act.suppliers) : []
  const settings = (await prisma.organization.findUniqueOrThrow({ where: { id: orgId }, select: { settings: true } })).settings
  await prisma.$transaction(async (tx: Tx) => {
    await tx.$queryRaw`SELECT "id" FROM "procurement_info_requests" WHERE "id" = ${id} AND "organizationId" = ${orgId} FOR UPDATE`
    const info: (Info & { invites: { supplierId: string }[] }) | null = await tx.procurementInfoRequest.findFirst({ where: { id, organizationId: orgId }, include: { invites: { select: { supplierId: true } } } })
    if (!info) throw new InquiryRefusal("NOT_FOUND", 404)
    if (act.act === "extend") {
      // One that is over may be opened again: nothing was decided by it.
      const dueAt = dueMoment(act.dueDay, zoneOf(settings), now)
      if (dueAt.getTime() <= info.dueAt.getTime()) throw new InquiryRefusal("DUE_EARLIER", 400)
      await tx.procurementInfoRequest.update({ where: { id }, data: { dueAt, status: "open", closedAt: null } })
      return
    }
    if (infoState(info, now) !== "open") throw new InquiryRefusal("INQUIRY_ENDED", 409)
    if (act.act === "close") { await tx.procurementInfoRequest.update({ where: { id }, data: { status: "closed", closedAt: now } }); return }
    const fresh = suppliers.filter((one) => !info.invites.some((have) => have.supplierId === one.supplierId))
    if (!fresh.length) throw new InquiryRefusal("ALREADY_ASKED", 409)
    if (info.invites.length + fresh.length > 30) throw new InquiryRefusal("TOO_MANY_SUPPLIERS", 400)
    await tx.procurementInfoInvite.createMany({ data: invited(orgId, id, fresh, now) })
    await tx.procurementInfoRequest.update({ where: { id }, data: { allAnsweredAt: null } })
  })
  logAudit(orgId, "update", "procurement_info", id, act.act, { newValue: act, userId })
  return act.act === "add" ? { emailed: await writeToAll(orgId, id, userId, now) } : {}
}

export async function listInfo(orgId: string, now = new Date()): Promise<InfoRow[]> {
  const rows: (Info & { invites: { answeredAt: Date | null; fits: boolean | null }[] })[] = await prisma.procurementInfoRequest.findMany({ where: { organizationId: orgId }, orderBy: { seq: "desc" }, take: 200, include: { invites: { select: { answeredAt: true, fits: true } } } })
  return rows.map((one) => ({ id: one.id, number: infoNumber(one.seq), title: one.title, state: infoState(one, now), dueAt: one.dueAt.toISOString(), asked: one.invites.length, answered: one.invites.filter((invite) => invite.answeredAt).length, fits: one.invites.filter((invite) => invite.fits).length, questions: (one.questions as unknown as AskedQuestion[]).length }))
}
export async function readInfo(orgId: string, id: string, who: { write: boolean }, now = new Date()): Promise<InfoCard | null> {
  const info: (Info & { invites: Invite[] }) | null = await prisma.procurementInfoRequest.findFirst({ where: { id, organizationId: orgId }, include: { invites: { orderBy: { createdAt: "asc" } } } })
  if (!info) return null
  const [cards, files, request, person] = await Promise.all([
    prisma.company.findMany({ where: { organizationId: orgId, id: { in: info.invites.map((one) => one.supplierId) } }, select: { id: true, name: true } }) as Promise<{ id: string; name: string }[]>,
    prisma.procurementFile.findMany({ where: { organizationId: orgId, infoInviteId: { in: info.invites.map((one) => one.id) } }, orderBy: { createdAt: "asc" }, select: { id: true, originalName: true, fileSize: true, infoInviteId: true } }) as Promise<{ id: string; originalName: string; fileSize: number; infoInviteId: string }[]>,
    info.requestId ? prisma.purchaseRequest.findFirst({ where: { id: info.requestId, organizationId: orgId }, select: { id: true, seq: true, title: true } }) : null,
    info.createdById ? prisma.user.findFirst({ where: { id: info.createdById, organizationId: orgId }, select: { name: true, email: true } }) : null,
  ])
  const state = infoState(info, now), lang = inquiryLang(info.lang), iso = (value: Date | null) => value?.toISOString() ?? null
  return {
    id, number: infoNumber(info.seq), title: info.title, about: info.about, state, dueAt: info.dueAt.toISOString(), createdAt: info.createdAt.toISOString(), createdBy: person ? person.name || person.email : null, questions: info.questions as unknown as AskedQuestion[],
    request: request && { id: request.id, number: procurementNumber("request", request.seq), title: request.title },
    invites: info.invites.map((one) => ({ id: one.id, supplier: { id: one.supplierId, name: cards.find((card) => card.id === one.supplierId)?.name ?? "—" }, state: inviteState(one), email: one.email, phone: one.phone, declineReason: one.declineReason, remindedAt: iso(one.remindedAt), openedAt: iso(one.openedAt), answeredAt: iso(one.answeredAt), declinedAt: iso(one.declinedAt), contactName: one.contactName,
      link: who.write && state === "open" && !one.answeredAt ? infoLink(one.token, lang) : null, files: files.filter((file) => file.infoInviteId === one.id).map(fileCard), answers: (one.answers as Answers | null) ?? null, fits: one.fits })),
  }
}
