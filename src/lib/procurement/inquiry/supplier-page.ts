/**
 * The supplier's own page of an asking, behind `/supplier/offer/<token>`: no account, the token is the right to read this one
 * asking and to answer it. Reads by token run under the bypass (the organization is not known yet) and name the token; everything
 * else runs in the organization's own context. An answer is a `SupplierQuote`, so it stands in the comparison at once.
 */
import type { BidProblem } from "@/lib/procurement/auction/rules"
import { auctionForSupplier, bidInAuction } from "@/lib/procurement/auction/supplier"
import { Prisma } from "@prisma/client"
import { prisma, logAudit } from "@/lib/prisma"
import { runWithRlsBypass, runWithTenant } from "@/lib/rls-context"
import { buyerOf, dayOf } from "@/lib/procurement/company"
import { procurementNumber } from "@/lib/procurement/numbering"
import { notifyProcurement } from "@/lib/procurement/notify"
import { openProcurementFile, removeProcurementFiles, storeProcurementFile, type IncomingFile } from "@/lib/procurement/files"
import { organizationTimezone } from "@/lib/ticketing/customer-locale"
import { askInTender, isOpenedTender, sealAnswer, takeBack, tenderForSupplier } from "@/lib/procurement/tender/supplier"
import { readAnswers, type AskedQuestion } from "@/lib/procurement/questions"
import { fileCard } from "./store"
import { MAX_FILES, TOKEN_SHAPE, inquiryLang, inquiryState, readOffer, type OfferProblem, type SupplierOfferView } from "./rules"

const WITH = { inquiry: true } satisfies Prisma.SupplierInquiryInviteInclude
export type Invite = Prisma.SupplierInquiryInviteGetPayload<{ include: typeof WITH }>

async function inviteOf(token: string): Promise<Invite | null> {
  if (!TOKEN_SHAPE.test(token)) return null
  return runWithRlsBypass(() => prisma.supplierInquiryInvite.findUnique({ where: { token }, include: WITH }))
}
const FILE = { id: true, originalName: true, fileSize: true } as const
const dayText = (value: Date | null) => value?.toISOString().slice(0, 10) ?? null

export async function readSupplierOffer(token: string, options: { countOpen: boolean; now?: Date }): Promise<SupplierOfferView | null> {
  const now = options.now ?? new Date()
  const invite = await inviteOf(token)
  return invite && await runWithTenant(invite.organizationId, async () => {
    const { organizationId: orgId, inquiry } = invite
    const [request, organization, supplier, person, files, ownFiles, quote] = await Promise.all([
      prisma.purchaseRequest.findUniqueOrThrow({ where: { id: inquiry.requestId }, select: { seq: true, neededBy: true, items: { orderBy: { sortOrder: "asc" } } } }),
      prisma.organization.findUniqueOrThrow({ where: { id: orgId }, select: { name: true, settings: true } }),
      prisma.company.findFirst({ where: { id: invite.supplierId, organizationId: orgId }, select: { name: true } }),
      inquiry.createdById ? prisma.user.findFirst({ where: { id: inquiry.createdById, organizationId: orgId, isActive: true }, select: { name: true, email: true, phone: true } }) : null,
      prisma.procurementFile.findMany({ where: { organizationId: orgId, requestId: inquiry.requestId }, orderBy: { createdAt: "asc" }, select: FILE }) as Promise<{ id: string; originalName: string; fileSize: number }[]>,
      prisma.procurementFile.findMany({ where: { organizationId: orgId, inviteId: invite.id }, orderBy: { createdAt: "asc" }, select: FILE }) as Promise<{ id: string; originalName: string; fileSize: number }[]>,
      prisma.supplierQuote.findUnique({ where: { inviteId: invite.id }, include: { items: true, _count: { select: { orders: true } } } }),
    ])
    if (options.countOpen && !invite.openedAt) await prisma.supplierInquiryInvite.updateMany({ where: { id: invite.id, openedAt: null }, data: { openedAt: now } })
    const own = buyerOf(organization), tender = await tenderForSupplier(invite, now), auction = await auctionForSupplier(invite, now)
    // What lies in an envelope is shown to nobody who merely holds the link; after the opening the supplier reads their own again.
    const shown = tender?.offer ?? null
    return {
      ...(tender ? { tender: tender.view } : {}), ...(auction ? { auction } : {}),
      state: inquiryState(inquiry, now), number: procurementNumber("request", request.seq),
      buyer: { name: own.name, phone: person?.phone ?? own.phone, email: person?.email ?? own.email, person: person?.name ?? null },
      supplier: supplier?.name ?? "", lang: inquiryLang(inquiry.lang), message: inquiry.message, dueAt: inquiry.dueAt.toISOString(), neededBy: dayText(request.neededBy),
      today: dayOf(now, organizationTimezone(organization.settings) ?? "Asia/Baku"), currency: quote?.currency ?? "AZN",
      items: request.items.map((item: { id: string; name: string; quantity: Prisma.Decimal; unit: string | null; note: string | null }) => ({ id: item.id, name: item.name, quantity: Number(item.quantity), unit: item.unit, note: item.note })),
      files: files.map(fileCard), ownFiles: ownFiles.map(fileCard),
      answer: shown && invite.answeredAt ? { ...shown, at: invite.answeredAt.toISOString() } : quote && invite.answeredAt ? {
        contactName: invite.contactName, currency: quote.currency, leadTimeDays: quote.leadTimeDays, validUntil: dayText(quote.validUntil), terms: quote.terms, note: quote.note, at: invite.answeredAt.toISOString(),
        items: quote.items.map((line: { requestItemId: string; quantity: Prisma.Decimal; unitPrice: Prisma.Decimal; note: string | null }) => ({ requestItemId: line.requestItemId, quantity: Number(line.quantity), unitPrice: Number(line.unitPrice), note: line.note })),
      } : null,
      declined: invite.declinedAt ? { at: invite.declinedAt.toISOString(), reason: invite.declineReason } : null,
      ordered: (quote?._count.orders ?? 0) > 0,
    }
  })
}

export type AnswerOutcome = { ok: true } | { ok: false; code: OfferProblem | "INVALID" | "ENDED" | "ORDERED" | "STAFF" | "TEXT" | "TOO_MANY" | "NOT_STARTED" | BidProblem; itemId?: string }

/** Told once per asking, when the last of the invited has answered. */
async function tellBuyers(invite: Invite, kind: "offer.received" | "offer.changed" | "offer.declined", supplier: string, now: Date): Promise<void> {
  const orgId = invite.organizationId
  const request = await prisma.purchaseRequest.findUniqueOrThrow({ where: { id: invite.inquiry.requestId }, select: { seq: true, assignedToId: true } })
  const target = { orgId, recipients: [invite.inquiry.createdById, request.assignedToId], entityType: "purchase_request" as const, entityId: invite.inquiry.requestId }
  const number = procurementNumber("request", request.seq)
  await notifyProcurement({ ...target, event: { kind, number, supplier } })
  const waiting = await prisma.supplierInquiryInvite.count({ where: { inquiryId: invite.inquiryId, answeredAt: null, declinedAt: null } })
  if (waiting > 0) return
  const all = await prisma.supplierInquiryInvite.count({ where: { inquiryId: invite.inquiryId } })
  if (all < 2) return
  const claimed = await prisma.supplierInquiry.updateMany({ where: { id: invite.inquiryId, organizationId: orgId, status: "open", allAnsweredAt: null }, data: { allAnsweredAt: now } })
  if (claimed.count === 1) {
    const answered = await prisma.supplierInquiryInvite.count({ where: { inquiryId: invite.inquiryId, answeredAt: { not: null } } })
    await notifyProcurement({ ...target, event: { kind: "offer.all", number, answered, asked: all } })
  }
}

/** A bid of an auction. Nobody of the company bids in a supplier's place. */
export async function bidAtLink(token: string, body: { items?: unknown; total?: unknown; contactName?: unknown }, staff: boolean, now = new Date()): Promise<AnswerOutcome> {
  const invite = await inviteOf(token)
  const outcome = invite && await runWithTenant(invite.organizationId, async () => (staff ? { ok: false, code: "STAFF" } as const : bidInAuction(invite, body, now)))
  return outcome ?? { ok: false, code: "INVALID" }
}

export async function answerInquiry(token: string, body: unknown, now = new Date(), staff = false): Promise<AnswerOutcome> {
  const invite = await inviteOf(token)
  const outcome = invite && await runWithTenant(invite.organizationId, async (): Promise<AnswerOutcome> => {
    const orgId = invite.organizationId
    // Nobody of the company puts an envelope into a tender in a supplier's place.
    if (invite.inquiry.kind === "sealed" && staff) return { ok: false, code: "STAFF" }
    const [request, organization, supplier] = await Promise.all([
      prisma.purchaseRequest.findUniqueOrThrow({ where: { id: invite.inquiry.requestId }, select: { items: { select: { id: true, quantity: true } } } }),
      prisma.organization.findUniqueOrThrow({ where: { id: orgId }, select: { settings: true } }),
      prisma.company.findFirst({ where: { id: invite.supplierId, organizationId: orgId }, select: { name: true } }),
    ])
    const read = readOffer(body, request.items.map((item: { id: string; quantity: Prisma.Decimal }) => ({ id: item.id, quantity: Number(item.quantity) })), dayOf(now, organizationTimezone(organization.settings) ?? "Asia/Baku"))
    if (!read.ok) return read
    const { offer } = read
    if (invite.inquiry.kind === "auction") return { ok: false, code: "INVALID" }
    if (invite.inquiry.kind === "sealed") {
      const { questions } = await prisma.procurementTender.findUniqueOrThrow({ where: { inquiryId: invite.inquiryId }, select: { questions: true } })
      const said = readAnswers(questions as unknown as AskedQuestion[], (body as { answers?: unknown } | null)?.answers)
      return said.ok ? sealAnswer(invite, { ...offer, answers: said.answers }, now) : { ok: false, code: "ANSWER", itemId: said.questionId }
    }
    const result = await prisma.$transaction(async (tx: Prisma.TransactionClient): Promise<AnswerOutcome & { changed?: boolean }> => {
      // The end of the asking and the answer meet at the row of the asking: an answer is either in time or refused.
      const rows = await tx.$queryRaw<{ status: string; dueAt: Date }[]>`SELECT "status", "dueAt" FROM "supplier_inquiries" WHERE "id" = ${invite.inquiryId} FOR UPDATE`
      if (!rows[0] || inquiryState(rows[0], now) !== "open") return { ok: false, code: "ENDED" }
      const before = await tx.supplierQuote.findUnique({ where: { inviteId: invite.id }, select: { id: true, _count: { select: { orders: true } } } })
      if (before && before._count.orders > 0) return { ok: false, code: "ORDERED" }
      const data = {
        currency: offer.currency, leadTimeDays: offer.leadTimeDays, validUntil: offer.validUntil ? new Date(`${offer.validUntil}T00:00:00Z`) : null, terms: offer.terms, note: offer.note, status: "received",
        items: { create: offer.items.map((item) => ({ organizationId: orgId, requestItemId: item.requestItemId, quantity: new Prisma.Decimal(item.quantity), unitPrice: new Prisma.Decimal(item.unitPrice), note: item.note })) },
      }
      if (before) {
        await tx.supplierQuoteItem.deleteMany({ where: { quoteId: before.id, organizationId: orgId } })
        await tx.supplierQuote.update({ where: { id: before.id }, data })
      } else {
        await tx.supplierQuote.create({ data: { ...data, organizationId: orgId, requestId: invite.inquiry.requestId, supplierId: invite.supplierId, inviteId: invite.id } })
      }
      await tx.supplierInquiryInvite.update({ where: { id: invite.id }, data: { answeredAt: now, openedAt: invite.openedAt ?? now, declinedAt: null, declineReason: null, contactName: offer.contactName } })
      return { ok: true, changed: Boolean(before) }
    })
    if (!result.ok) return result
    const name = supplier?.name ?? "—"
    logAudit(orgId, result.changed ? "update" : "create", "supplier_quote", invite.id, name, { newValue: { by: "supplier", contact: offer.contactName, lines: offer.items.length } })
    await tellBuyers(invite, result.changed ? "offer.changed" : "offer.received", name, now)
    return { ok: true }
  })
  return outcome ?? { ok: false, code: "INVALID" }
}

/** «İştirak etmirəm». A quote given before is taken back with it, unless it was ordered. */
export async function declineInquiry(token: string, reason: unknown, now = new Date()): Promise<AnswerOutcome> {
  const invite = await inviteOf(token)
  const outcome = invite && await runWithTenant(invite.organizationId, async (): Promise<AnswerOutcome> => {
    const orgId = invite.organizationId
    const text = typeof reason === "string" ? reason.trim().slice(0, 500) || null : null
    const result = await prisma.$transaction(async (tx: Prisma.TransactionClient): Promise<AnswerOutcome> => {
      const rows = await tx.$queryRaw<{ status: string; dueAt: Date }[]>`SELECT "status", "dueAt" FROM "supplier_inquiries" WHERE "id" = ${invite.inquiryId} FOR UPDATE`
      if (!rows[0] || inquiryState(rows[0], now) !== "open") return { ok: false, code: "ENDED" }
      // A bid stands: whoever has named a price does not leave the auction.
      if (invite.inquiry.kind === "auction" && await tx.procurementAuctionBid.count({ where: { organizationId: orgId, inviteId: invite.id } })) return { ok: false, code: "ORDERED" }
      const quote = await tx.supplierQuote.findUnique({ where: { inviteId: invite.id }, select: { id: true, _count: { select: { orders: true } } } })
      if (quote && quote._count.orders > 0) return { ok: false, code: "ORDERED" }
      if (quote) await tx.supplierQuote.delete({ where: { id: quote.id } })
      if (invite.inquiry.kind === "sealed") await takeBack(tx, invite, now)
      await tx.supplierInquiryInvite.update({ where: { id: invite.id }, data: { declinedAt: now, declineReason: text, answeredAt: null, openedAt: invite.openedAt ?? now } })
      return { ok: true }
    })
    if (!result.ok || invite.declinedAt) return result
    const supplier = await prisma.company.findFirst({ where: { id: invite.supplierId, organizationId: orgId }, select: { name: true } })
    logAudit(orgId, "update", "supplier_inquiry", invite.inquiryId, supplier?.name ?? "—", { newValue: { declined: true, reason: text } })
    await tellBuyers(invite, "offer.declined", supplier?.name ?? "—", now)
    return { ok: true }
  })
  return outcome ?? { ok: false, code: "INVALID" }
}

export type FileOutcome = { ok: true; file: ReturnType<typeof fileCard> } | { ok: false; code: "INVALID" | "ENDED" | "TOO_MANY" }
export async function attachToOffer(token: string, file: IncomingFile, now = new Date()): Promise<FileOutcome> {
  const invite = await inviteOf(token)
  const outcome = invite && await runWithTenant(invite.organizationId, async (): Promise<FileOutcome> => {
    const orgId = invite.organizationId
    if (inquiryState(invite.inquiry, now) !== "open") return { ok: false, code: "ENDED" }
    const fileName = await storeProcurementFile(orgId, file)
    const row = await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
      await tx.$queryRaw`SELECT "id" FROM "supplier_inquiry_invites" WHERE "id" = ${invite.id} FOR UPDATE`
      if (await tx.procurementFile.count({ where: { inviteId: invite.id } }) >= MAX_FILES) return null
      return tx.procurementFile.create({ data: { organizationId: orgId, inviteId: invite.id, fileName, originalName: file.name, fileSize: file.bytes.length, mimeType: file.mimeType }, select: FILE })
    }).catch(async (error: unknown) => { await removeProcurementFiles(orgId, [fileName]); throw error })
    if (!row) { await removeProcurementFiles(orgId, [fileName]); return { ok: false, code: "TOO_MANY" } }
    return { ok: true, file: fileCard(row) }
  })
  return outcome ?? { ok: false, code: "INVALID" }
}
export async function detachFromOffer(token: string, fileId: string, now = new Date()): Promise<boolean> {
  const invite = await inviteOf(token)
  return (invite && await runWithTenant(invite.organizationId, async () => {
    if (inquiryState(invite.inquiry, now) !== "open") return false
    const row = await prisma.procurementFile.findFirst({ where: { id: fileId, inviteId: invite.id, organizationId: invite.organizationId }, select: { id: true, fileName: true } })
    if (!row) return false
    await prisma.procurementFile.delete({ where: { id: row.id } })
    await removeProcurementFiles(invite.organizationId, [row.fileName])
    return true
  })) ?? false
}
/** A drawing of the buyer or the supplier's own file; nothing of another supplier. */
export async function fileOfOffer(token: string, fileId: string): Promise<{ row: { originalName: string; mimeType: string }; bytes: Buffer } | null> {
  const invite = await inviteOf(token)
  return invite && await runWithTenant(invite.organizationId, async () => {
    const row = await prisma.procurementFile.findFirst({
      where: { id: fileId, organizationId: invite.organizationId, OR: [{ requestId: invite.inquiry.requestId }, ...(invite.inquiry.kind === "open" || await isOpenedTender(invite) ? [{ inviteId: invite.id }] : [])] }, select: { fileName: true, originalName: true, mimeType: true },
    })
    return row && { row, bytes: await openProcurementFile(invite.organizationId, row.fileName) }
  })
}

/** A question of a tender: everybody will read it with the answer, nobody — whose it is. */
export async function askInquiry(token: string, text: unknown, now = new Date()): Promise<AnswerOutcome> {
  const invite = await inviteOf(token)
  return (invite && await runWithTenant(invite.organizationId, () => askInTender(invite, text, now))) ?? { ok: false, code: "INVALID" }
}
