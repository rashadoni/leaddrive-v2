/**
 * «Hərəyə öz nüsxəsi»: one file sent to many people — an instruction, a policy — each signing a copy of their own
 * (docs/module-plans/sign-approvals.md).
 *
 * A copy is an ordinary document with one signer, so everything after the sending — the code, the reminders, the
 * finished PDF, a corrected number — is the ordinary one's. What is here is the sending itself (all or none, in one
 * transaction) and reading the copies back as one line. The draft becomes the first copy; its id names the sending.
 */
import type { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { isSignAdmin, mayManageSignDocument, visibleSignDocuments, type SignReader } from "@/lib/sign-docs/access"
import { createSignEnvelopeIn, SignDocumentConflict, type InvitedNext, type SendInput } from "@/lib/sign-docs/envelope"
import type { SignDraft } from "@/lib/sign-docs/places"
import { documentStatus, LIST_SIGNER_SELECT, rowSigners, type EnvelopeFacts, type SignDocumentStatus, type SignRow } from "@/lib/sign-docs/view"

export interface SentCopy {
  document: { id: string; title: string }
  invited: InvitedNext
}

export async function sendToEach(input: Omit<SendInput, "copies"> & { draft: SignDraft }): Promise<SentCopy[]> {
  const { orgId, documentId, draft, signers, now, ...rest } = input
  return prisma.$transaction(
    async (tx: Prisma.TransactionClient) => {
      await tx.$queryRaw`SELECT id FROM "sign_documents" WHERE id = ${documentId} AND "organizationId" = ${orgId} FOR UPDATE`
      const original = await tx.signDocument.findFirst({
        where: { id: documentId, organizationId: orgId },
        select: { title: true, fileName: true, fileKey: true, fileSize: true, fileHash: true, pages: true, places: true, createdBy: true, updatedAt: true, batchId: true, envelopes: { take: 1, select: { id: true } } },
      })
      if (!original || original.updatedAt.getTime() !== input.updatedAt.getTime()) throw new SignDocumentConflict("CHANGED")
      // a document once sent has its own trail: it is not multiplied
      if (original.batchId || original.envelopes.length > 0) throw new SignDocumentConflict("ALREADY_SENT")
      const { envelopes: _none, updatedAt: _seen, batchId: _unset, ...file } = original
      const sent: SentCopy[] = []
      for (const [index, signer] of signers.entries()) {
        const own = { draft: { ...draft, each: false, copies: [], signers: [draft.signers[index]] } as unknown as Prisma.InputJsonValue, batchId: documentId }
        const copy = index === 0
          ? await tx.signDocument.update({ where: { id: documentId }, data: own, select: { id: true, updatedAt: true } })
          : await tx.signDocument.create({ data: { ...file, pages: file.pages as Prisma.InputJsonValue, places: file.places as Prisma.InputJsonValue, organizationId: orgId, ...own }, select: { id: true, updatedAt: true } })
        const { invited } = await createSignEnvelopeIn(tx, { ...rest, orgId, now, documentId: copy.id, updatedAt: copy.updatedAt, signers: [signer], copies: [] })
        sent.push({ document: { id: copy.id, title: original.title }, invited })
      }
      return sent
    },
    { timeout: 60_000, maxWait: 10_000 },
  )
}

/** `work` for each, a few at a time: a hundred people are not a hundred requests at once. */
export async function inTurns<T, R>(items: readonly T[], work: (item: T) => Promise<R>, width = 6): Promise<R[]> {
  const out: R[] = new Array(items.length)
  let next = 0
  await Promise.all(Array.from({ length: Math.min(width, items.length) }, async () => {
    while (next < items.length) {
      const index = next++
      out[index] = await work(items[index])
    }
  }))
  return out
}

/** The copies this reader follows as one sending — their own, or any for an administrator. A signer sees only their own copy, as a document. */
export const managedBatches = (reader: SignReader): Prisma.SignDocumentWhereInput => ({
  organizationId: reader.orgId,
  batchId: { not: null },
  ...(isSignAdmin(reader.role) ? {} : { createdBy: reader.userId ?? "" }),
})

/** Documents shown on their own: everything that is not a copy of a sending this reader follows. */
export const singleDocuments = (reader: SignReader): Prisma.SignDocumentWhereInput =>
  isSignAdmin(reader.role) ? { batchId: null } : { OR: [{ batchId: null }, { NOT: { createdBy: reader.userId ?? "" } }] }

interface CopyRow {
  id: string
  title: string
  createdBy: string | null
  createdAt: Date
  batchId: string | null
  envelopes: Array<EnvelopeFacts & { sentAt: Date | null; completedAt: Date | null }>
}

const COPY_SELECT = {
  id: true, title: true, createdBy: true, createdAt: true, batchId: true,
  envelopes: { orderBy: { createdAt: "desc" as const }, take: 1, select: { status: true, expiresAt: true, sentAt: true, completedAt: true, signers: { orderBy: { order: "asc" as const }, select: LIST_SIGNER_SELECT } } },
} as const

/** Waits while anybody's link is open; signed when everybody signed; otherwise ended without all of them. */
function batchStatus(statuses: readonly SignDocumentStatus[]): SignDocumentStatus {
  if (statuses.includes("waiting")) return "waiting"
  if (statuses.every((status) => status === "signed")) return "signed"
  return statuses.find((status) => status !== "signed") ?? "signed"
}

const BATCHES_MAX = 200

/** One line per sending that `where` touches. Counted over all its copies, whatever was searched for. */
export async function batchRows(reader: SignReader, where: Prisma.SignDocumentWhereInput, now: Date): Promise<SignRow[]> {
  const touched = (await prisma.signDocument.findMany({ where: { AND: [managedBatches(reader), where] }, distinct: ["batchId"], orderBy: { createdAt: "desc" }, take: BATCHES_MAX, select: { batchId: true } })) as Array<{ batchId: string }>
  if (touched.length === 0) return []
  const copies = (await prisma.signDocument.findMany({ where: { AND: [managedBatches(reader), { batchId: { in: touched.map((row) => row.batchId) } }] }, orderBy: { createdAt: "asc" }, select: COPY_SELECT })) as CopyRow[]
  return touched.map(({ batchId }) => {
    const own = copies.filter((copy) => copy.batchId === batchId)
    const statuses = own.map((copy) => documentStatus(copy.envelopes[0], now))
    const status = batchStatus(statuses)
    const signed = statuses.filter((one) => one === "signed").length
    const mine = own.find((copy) => copy.envelopes[0] && rowSigners(copy.envelopes[0], reader.userId, now).some((signer) => signer.state === "turn"))
    const last = own.map((copy) => copy.envelopes[0]?.completedAt ?? copy.envelopes[0]?.sentAt ?? copy.createdAt).sort((a, b) => b.getTime() - a.getTime())[0]
    const href = `/signatures/batch/${batchId}`
    return {
      id: batchId, kind: "batch" as const, title: own[0].title, about: null, href, status, signed, total: own.length,
      at: (status === "signed" ? last : (own[0].envelopes[0]?.sentAt ?? own[0].createdAt)).toISOString(),
      expiresAt: own.map((copy) => copy.envelopes[0]?.expiresAt).find(Boolean)?.toISOString() ?? null,
      signers: [],
      action: mine
        ? { kind: "sign" as const, signerId: mine.id, url: `/api/v1/signatures/${mine.id}/my-link` }
        : status === "waiting" ? { kind: "remind" as const, signerId: batchId, url: `/api/v1/signatures/batch/${batchId}/remind` } : null,
    }
  })
}

/** One sending with each of its people, for who may follow it. */
export async function loadBatch(reader: SignReader, batchId: string, now: Date) {
  const copies = (await prisma.signDocument.findMany({ where: { AND: [visibleSignDocuments(reader), managedBatches(reader), { batchId }] }, orderBy: { createdAt: "asc" }, select: COPY_SELECT })) as CopyRow[]
  if (copies.length === 0 || !mayManageSignDocument(reader, copies[0])) return null
  const people = copies.map((copy) => {
    const envelope = copy.envelopes[0]
    const [signer] = envelope ? rowSigners(envelope, reader.userId, now) : []
    return { documentId: copy.id, status: documentStatus(envelope, now), signerId: signer?.id ?? null, fullName: signer?.fullName ?? "—", state: signer?.state ?? ("expired" as const), at: signer?.at ?? null }
  })
  const statuses = people.map((person) => person.status)
  return {
    id: batchId, title: copies[0].title, status: batchStatus(statuses), signed: statuses.filter((one) => one === "signed").length, total: copies.length,
    sentAt: copies[0].envelopes[0]?.sentAt ?? null, expiresAt: copies.map((copy) => copy.envelopes[0]?.expiresAt).find(Boolean) ?? null, people,
  }
}
