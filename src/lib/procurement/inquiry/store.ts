/**
 * Asking suppliers for prices — the buyer's side (docs/module-plans/procurement-merge.md, stage 1). One asking is open for a
 * request at a time: a second press adds suppliers to it. A letter goes after the rows are written; what the mailer said stays
 * on the invitation, and a supplier without an e-mail gets the link from a person.
 */
import { randomBytes } from "node:crypto"
import { Prisma } from "@prisma/client"
import { prisma, logAudit } from "@/lib/prisma"
import { sendEmail } from "@/lib/email"
import { formatDate } from "@/lib/format-date"
import { buyerOf, dayEnd, dayOf, publicBase } from "@/lib/procurement/company"
import { SUPPLIER_CATEGORY } from "@/lib/procurement/suppliers"
import { procurementNumber } from "@/lib/procurement/numbering"
import { organizationTimezone } from "@/lib/ticketing/customer-locale"
import { tenderLetter } from "@/lib/procurement/tender/letter"
import { tenderNumber } from "@/lib/procurement/tender/rules"
import { saleOfRequest } from "@/lib/procurement/auction/running"
import { writeAboutAuction } from "@/lib/procurement/auction/store"
import { inquiryLetter } from "./letter"
import { MAX_SUPPLIERS, inquiryLang, inquiryState, inviteState, supplierOfferPath, type InquiryCard, type InquiryLang } from "./rules"

export class InquiryRefusal extends Error {
  constructor(readonly code: string, readonly status: number) { super(code) }
}
export interface AskedSupplier { supplierId: string; email?: string | null; phone?: string | null }

const zoneOf = (settings: unknown) => organizationTimezone(settings) ?? "Asia/Baku"
export const linkOf = (token: string, lang: InquiryLang) => `${publicBase()}${supplierOfferPath(token)}?lang=${lang}`

/** «30 dekabr» is taken to its end, by the clock of the company. */
export function dueMoment(day: string, zone: string, now: Date): Date {
  const start = /^\d{4}-\d{2}-\d{2}$/.test(day) ? dayEnd(day, zone) : null
  if (!start || start.getTime() <= now.getTime()) throw new InquiryRefusal("DUE_PASSED", 400)
  if (start.getTime() > now.getTime() + 366 * 86_400_000) throw new InquiryRefusal("DUE_FAR", 400)
  return start
}
export const dueText = (dueAt: Date, zone: string, lang: InquiryLang) =>
  formatDate(new Date(`${dayOf(dueAt, zone)}T12:00:00Z`), lang, { day: "numeric", month: "long", timeZone: "UTC" })

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

export async function takeSuppliers(orgId: string, asked: readonly AskedSupplier[]) {
  if (asked.length === 0) throw new InquiryRefusal("NO_SUPPLIER", 400)
  if (asked.length > MAX_SUPPLIERS) throw new InquiryRefusal("TOO_MANY_SUPPLIERS", 400)
  const ids = [...new Set(asked.map((one) => one.supplierId))]
  const cards: { id: string; name: string; email: string | null; phone: string | null }[] = await prisma.company.findMany({
    where: { organizationId: orgId, id: { in: ids }, category: SUPPLIER_CATEGORY }, select: { id: true, name: true, email: true, phone: true },
  })
  if (cards.length !== ids.length) throw new InquiryRefusal("NOT_A_SUPPLIER", 400)
  if (await prisma.procurementSupplier.count({ where: { organizationId: orgId, supplierId: { in: ids }, decision: "closed" } })) throw new InquiryRefusal("SUPPLIER_CLOSED", 409)
  return cards.map((card) => {
    const said = asked.find((one) => one.supplierId === card.id)!
    const email = (said.email === undefined ? card.email : said.email)?.trim() || null
    if (email && !EMAIL.test(email)) throw new InquiryRefusal("EMAIL", 400)
    return { supplierId: card.id, name: card.name, email, phone: (said.phone === undefined ? card.phone : said.phone)?.trim() || null }
  })
}

/** Writes the asking (or finds the open one) and the invitations of suppliers who have none yet; then the letters. */
export async function askSuppliers(input: { orgId: string; userId: string; requestId: string; suppliers: AskedSupplier[]; dueDay?: string | null; message?: string | null; lang?: unknown; now?: Date; /** A tender or an auction: `make` is called with the new asking, inside its transaction. */ own?: { kind: "sealed" | "auction"; dueAt?: Date; make: (tx: Prisma.TransactionClient, inquiryId: string, dueAt: Date) => Promise<void> } }): Promise<{ inquiryId: string; invited: number; emailed: number }> {
  const now = input.now ?? new Date()
  const { orgId, userId } = input
  const organization = await prisma.organization.findUniqueOrThrow({ where: { id: orgId }, select: { settings: true } })
  const suppliers = await takeSuppliers(orgId, input.suppliers)
  const made = await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
    const locked = await tx.$queryRaw<{ status: string }[]>`SELECT "status" FROM "purchase_requests" WHERE "id" = ${input.requestId} AND "organizationId" = ${orgId} FOR UPDATE`
    if (!locked[0]) throw new InquiryRefusal("NOT_FOUND", 404)
    if (["draft", "closed", "cancelled"].includes(locked[0].status)) throw new InquiryRefusal("REQUEST_NOT_OPEN", 409)
    let inquiry = await tx.supplierInquiry.findFirst({ where: { organizationId: orgId, requestId: input.requestId, status: "open" }, select: { id: true, dueAt: true } })
    if (inquiry && inquiry.dueAt <= now) {
      await tx.supplierInquiry.update({ where: { id: inquiry.id }, data: { status: "closed", closedAt: now } })
      inquiry = null
    }
    if (inquiry && input.own) throw new InquiryRefusal("ANOTHER_OPEN", 409)
    const sale = input.own || inquiry ? null : await saleOfRequest(tx, orgId, input.requestId, now)
    if (sale) throw new InquiryRefusal(sale, 409)
    if (!inquiry) {
      if (!input.dueDay && !input.own?.dueAt) throw new InquiryRefusal("DUE_NEEDED", 400)
      inquiry = await tx.supplierInquiry.create({
        data: { organizationId: orgId, requestId: input.requestId, kind: input.own?.kind ?? "open", dueAt: input.own?.dueAt ?? dueMoment(input.dueDay!, zoneOf(organization.settings), now), message: input.message?.trim() || null, lang: inquiryLang(input.lang), createdById: userId, createdAt: now },
        select: { id: true, dueAt: true },
      })
      await input.own?.make(tx, inquiry.id, inquiry.dueAt)
    }
    const have = new Set((await tx.supplierInquiryInvite.findMany({ where: { inquiryId: inquiry.id }, select: { supplierId: true } })).map((one) => one.supplierId))
    const fresh = suppliers.filter((one) => !have.has(one.supplierId))
    if (fresh.length === 0) throw new InquiryRefusal("ALREADY_ASKED", 409)
    if (have.size + fresh.length > MAX_SUPPLIERS) throw new InquiryRefusal("TOO_MANY_SUPPLIERS", 400)
    const ids: string[] = []
    for (const one of fresh) {
      ids.push((await tx.supplierInquiryInvite.create({ data: { organizationId: orgId, inquiryId: inquiry.id, supplierId: one.supplierId, token: randomBytes(32).toString("hex"), email: one.email, phone: one.phone, createdAt: now }, select: { id: true } })).id)
    }
    await tx.supplierInquiry.update({ where: { id: inquiry.id }, data: { allAnsweredAt: null } })
    await tx.purchaseRequest.updateMany({ where: { id: input.requestId, organizationId: orgId, status: "submitted" }, data: { status: "in_progress", assignedToId: userId } })
    return { inquiryId: inquiry.id, ids }
  })
  logAudit(orgId, "create", "supplier_inquiry", made.inquiryId, input.requestId, { newValue: { suppliers: suppliers.map((one) => one.name) }, userId })
  let emailed = 0
  for (const id of made.ids) if (await writeToSupplier(orgId, id, { actorId: userId, now })) emailed += 1
  return { inquiryId: made.inquiryId, invited: made.ids.length, emailed }
}

/** One letter to one supplier; `false` — there is no address or the mailer refused. */
export async function writeToSupplier(orgId: string, inviteId: string, of: { actorId?: string | null; reminder?: boolean; now?: Date }): Promise<boolean> {
  const now = of.now ?? new Date()
  const invite = await prisma.supplierInquiryInvite.findFirst({ where: { id: inviteId, organizationId: orgId }, include: { inquiry: true } })
  if (!invite?.email) return false
  if (invite.inquiry.kind === "auction") {
    const auction = await prisma.procurementAuction.findUniqueOrThrow({ where: { inquiryId: invite.inquiryId } })
    const done = await writeAboutAuction(auction, invite, of.reminder ? "remind" : "invite", { message: of.reminder ? null : invite.inquiry.message, actorId: of.actorId })
    await prisma.supplierInquiryInvite.update({ where: { id: inviteId }, data: done ? { emailedAt: invite.emailedAt ?? now, emailFailedAt: null } : { emailFailedAt: now } })
    return done
  }
  const [request, organization, person] = await Promise.all([
    prisma.purchaseRequest.findUniqueOrThrow({ where: { id: invite.inquiry.requestId }, select: { seq: true, _count: { select: { items: true } } } }),
    prisma.organization.findUniqueOrThrow({ where: { id: orgId }, select: { name: true, settings: true } }),
    invite.inquiry.createdById ? prisma.user.findFirst({ where: { id: invite.inquiry.createdById, organizationId: orgId }, select: { name: true } }) : null,
  ])
  const lang = inquiryLang(invite.inquiry.lang)
  const tender = invite.inquiry.kind === "sealed" ? await prisma.procurementTender.findUnique({ where: { inquiryId: invite.inquiryId }, select: { seq: true, title: true } }) : null
  const letter = tender ? tenderLetter(of.reminder ? "remind" : "invite", { lang, buyer: buyerOf(organization).name, number: tenderNumber(tender.seq), title: tender.title, due: dueText(invite.inquiry.dueAt, zoneOf(organization.settings), lang), link: linkOf(invite.token, lang), person: person?.name ?? null, message: of.reminder ? null : invite.inquiry.message }) : inquiryLetter({
    lang, buyer: buyerOf(organization).name, number: procurementNumber("request", request.seq), due: dueText(invite.inquiry.dueAt, zoneOf(organization.settings), lang),
    count: request._count.items, link: linkOf(invite.token, lang), message: of.reminder ? null : invite.inquiry.message, person: person?.name ?? null, reminder: of.reminder,
  })
  const sent = await sendEmail({ to: invite.email, ...letter, organizationId: orgId, sentBy: of.actorId ?? undefined, transactional: true })
    .then((result: { success?: boolean }) => result.success === true, () => false)
  await prisma.supplierInquiryInvite.update({ where: { id: inviteId }, data: sent ? { emailedAt: invite.emailedAt ?? now, emailFailedAt: null } : { emailFailedAt: now } })
  return sent
}

/** «Xatırlat» by a person: not more often than once in three hours, to somebody who has not answered. */
export async function remindSupplier(orgId: string, userId: string, inviteId: string, email: string | null | undefined, now = new Date()): Promise<boolean> {
  const invite = await prisma.supplierInquiryInvite.findFirst({ where: { id: inviteId, organizationId: orgId }, include: { inquiry: { select: { status: true, dueAt: true } } } })
  if (!invite) throw new InquiryRefusal("NOT_FOUND", 404)
  if (inquiryState(invite.inquiry, now) !== "open") throw new InquiryRefusal("INQUIRY_ENDED", 409)
  if (invite.answeredAt || invite.declinedAt) throw new InquiryRefusal("ANSWERED", 409)
  const address = email === undefined ? invite.email : email?.trim() || null
  if (!address) throw new InquiryRefusal("NO_EMAIL", 400)
  if (!EMAIL.test(address)) throw new InquiryRefusal("EMAIL", 400)
  const first = !invite.emailedAt || address !== invite.email
  if (!first && invite.remindedAt && now.getTime() - invite.remindedAt.getTime() < 3 * 3_600_000) throw new InquiryRefusal("TOO_SOON", 409)
  // Taken before the letter: two presses are one letter.
  const taken = await prisma.supplierInquiryInvite.updateMany({
    where: { id: inviteId, organizationId: orgId, remindedAt: invite.remindedAt, answeredAt: null, declinedAt: null }, data: { email: address, remindedAt: now },
  })
  if (taken.count !== 1) throw new InquiryRefusal("TOO_SOON", 409)
  return writeToSupplier(orgId, inviteId, { actorId: userId, reminder: !first, now })
}

export async function changeInquiry(orgId: string, userId: string, id: string, change: { dueDay?: string; status?: "closed" | "cancelled" }, now = new Date()): Promise<void> {
  const [inquiry, organization] = await Promise.all([
    prisma.supplierInquiry.findFirst({ where: { id, organizationId: orgId } }),
    prisma.organization.findUniqueOrThrow({ where: { id: orgId }, select: { settings: true } }),
  ])
  if (!inquiry) throw new InquiryRefusal("NOT_FOUND", 404)
  if (inquiry.kind !== "open") throw new InquiryRefusal("NOT_FOUND", 404)
  if (change.dueDay) {
    // An asking that ran out opens again with a new day, unless another one is open by now.
    if (inquiry.status === "cancelled") throw new InquiryRefusal("INQUIRY_ENDED", 409)
    const dueAt = dueMoment(change.dueDay, zoneOf(organization.settings), now)
    try {
      await prisma.supplierInquiry.update({ where: { id }, data: { dueAt, status: "open", closedAt: null } })
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") throw new InquiryRefusal("ANOTHER_OPEN", 409)
      throw error
    }
  } else if (change.status) {
    const done = await prisma.supplierInquiry.updateMany({ where: { id, organizationId: orgId, status: "open" }, data: { status: change.status, closedAt: now } })
    if (done.count !== 1) throw new InquiryRefusal("INQUIRY_ENDED", 409)
  }
  logAudit(orgId, "update", "supplier_inquiry", id, inquiry.requestId, { oldValue: { dueAt: inquiry.dueAt, status: inquiry.status }, newValue: change, userId })
}

const FILE = { id: true, originalName: true, fileSize: true } as const
export const fileCard = (file: { id: string; originalName: string; fileSize: number }) => ({ id: file.id, name: file.originalName, size: file.fileSize })
const iso = (value: Date | null) => value?.toISOString() ?? null

/** Every asking of a request, newest first, with the files it was sent with. */
export async function readInquiries(orgId: string, requestId: string, may: { send: boolean }, now = new Date()): Promise<{ inquiries: InquiryCard[]; files: ReturnType<typeof fileCard>[] } | null> {
  const request = await prisma.purchaseRequest.findFirst({ where: { id: requestId, organizationId: orgId }, select: { id: true } })
  if (!request) return null
  const inquiries: Prisma.SupplierInquiryGetPayload<{ include: { invites: true } }>[] = await prisma.supplierInquiry.findMany({
    where: { organizationId: orgId, requestId, kind: "open" }, orderBy: { createdAt: "desc" }, include: { invites: { orderBy: { createdAt: "asc" } } },
  })
  const invites = inquiries.flatMap((one) => one.invites)
  const [suppliers, people, files, own] = await Promise.all([
    prisma.company.findMany({ where: { organizationId: orgId, id: { in: invites.map((one) => one.supplierId) } }, select: { id: true, name: true } }) as Promise<{ id: string; name: string }[]>,
    prisma.user.findMany({ where: { organizationId: orgId, id: { in: inquiries.flatMap((one) => one.createdById ?? []) } }, select: { id: true, name: true } }) as Promise<{ id: string; name: string | null }[]>,
    prisma.procurementFile.findMany({ where: { organizationId: orgId, requestId }, orderBy: { createdAt: "asc" }, select: FILE }) as Promise<{ id: string; originalName: string; fileSize: number }[]>,
    prisma.procurementFile.findMany({ where: { organizationId: orgId, inviteId: { in: invites.map((one) => one.id) } }, orderBy: { createdAt: "asc" }, select: { ...FILE, inviteId: true } }) as Promise<{ id: string; originalName: string; fileSize: number; inviteId: string | null }[]>,
  ])
  return {
    files: files.map(fileCard),
    inquiries: inquiries.map((one) => {
      const lang = inquiryLang(one.lang)
      return {
        id: one.id, state: inquiryState(one, now), dueAt: one.dueAt.toISOString(), message: one.message, lang, createdAt: one.createdAt.toISOString(),
        createdBy: people.find((person) => person.id === one.createdById)?.name ?? null,
        invites: one.invites.map((invite) => ({
          id: invite.id, supplier: { id: invite.supplierId, name: suppliers.find((card) => card.id === invite.supplierId)?.name ?? "—" }, state: inviteState(invite),
          email: invite.email, phone: invite.phone, link: may.send ? linkOf(invite.token, lang) : null,
          openedAt: iso(invite.openedAt), answeredAt: iso(invite.answeredAt), declinedAt: iso(invite.declinedAt), declineReason: invite.declineReason, contactName: invite.contactName, remindedAt: iso(invite.remindedAt),
          files: own.filter((file) => file.inviteId === invite.id).map(fileCard),
        })),
      }
    }),
  }
}
