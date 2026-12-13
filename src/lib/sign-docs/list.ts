/**
 * The list of «İmzalar» and its four figures: PDFs sent from here, and — for
 * those who can open contracts — the contracts and their documents that are
 * out for signature, so there is one place to see who has not signed.
 *
 * A contract's row only leads to the contract: how it is signed, reminded and
 * recalled stays on its own card with its own rights.
 */
import type { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { mayManageSignDocument, visibleSignDocuments, type SignReader } from "@/lib/sign-docs/access"
import { batchRows, singleDocuments } from "@/lib/sign-docs/batch"
import { documentStatus, LIST_SIGNER_SELECT, rowAction, rowSigners, type EnvelopeFacts, type SignRow } from "@/lib/sign-docs/view"

export const SIGN_TABS = ["waiting", "signed", "closed", "draft"] as const
export type SignTab = (typeof SIGN_TABS)[number]
export const LIST_PAGE = 50
export const LIST_MAX = 300
const EXPIRING_DAYS = 3

const OPEN = ["sent", "in_progress"]

const openEnvelope = (now: Date): Prisma.EsignEnvelopeWhereInput => ({ status: { in: OPEN }, OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] })

function tabWhere(tab: SignTab, now: Date): Prisma.SignDocumentWhereInput {
  const open = openEnvelope(now)
  if (tab === "waiting") return { envelopes: { some: open } }
  if (tab === "signed") return { envelopes: { some: { status: "completed" } } }
  if (tab === "draft") return { envelopes: { none: {} } }
  return { AND: [{ envelopes: { some: {} } }, { envelopes: { none: open } }, { envelopes: { none: { status: "completed" } } }] }
}

function contractTabWhere(tab: SignTab, orgId: string, now: Date): Prisma.EsignEnvelopeWhereInput | null {
  const base = { organizationId: orgId, contractId: { not: null } }
  if (tab === "waiting") return { ...base, ...openEnvelope(now) }
  if (tab === "signed") return { ...base, status: "completed" }
  // Contract envelopes voided by a newer sending or by a paper signature are its own history, not a refusal.
  if (tab === "closed") return { ...base, OR: [{ status: { in: ["declined", "expired"] } }, { status: { in: OPEN }, expiresAt: { lte: now } }] }
  return null
}

const linked = {
  company: { select: { id: true, name: true } },
  contact: { select: { id: true, fullName: true } },
  deal: { select: { id: true, name: true } },
} as const

type Linked = { company?: { id: string; name: string } | null; contact?: { id: string; fullName: string } | null; deal?: { id: string; name: string } | null }
export const linkedName = (row: Linked): string | null => row.company?.name ?? row.contact?.fullName ?? row.deal?.name ?? null

interface DocumentRow extends Linked {
  id: string
  title: string
  createdBy: string | null
  createdAt: Date
  envelopes: Array<EnvelopeFacts & { sentAt: Date | null; completedAt: Date | null }>
}

const DOCUMENT_ROW_SELECT = {
  id: true,
  title: true,
  createdBy: true,
  createdAt: true,
  ...linked,
  envelopes: { orderBy: { createdAt: "desc" as const }, take: 1, select: { status: true, expiresAt: true, sentAt: true, completedAt: true, signers: { orderBy: { order: "asc" as const }, select: LIST_SIGNER_SELECT } } },
} as const

function documentRow(row: DocumentRow, reader: SignReader, now: Date): SignRow {
  const envelope = row.envelopes[0] ?? null
  const status = documentStatus(envelope, now)
  const signers = envelope ? rowSigners(envelope, reader.userId, now) : []
  const manage = mayManageSignDocument(reader, row)
  const at = status === "signed" ? envelope?.completedAt : envelope?.sentAt
  return {
    id: row.id,
    kind: "pdf",
    title: row.title,
    about: linkedName(row),
    href: `/signatures/${row.id}`,
    status,
    signed: signers.filter((s) => s.state === "signed").length,
    total: signers.length,
    at: (at ?? row.createdAt).toISOString(),
    expiresAt: envelope?.expiresAt?.toISOString() ?? null,
    signers,
    action: status === "waiting" ? rowAction(signers, { manage, url: (kind, signerId) => (kind === "sign" ? `/api/v1/signatures/${row.id}/my-link` : `/api/v1/signatures/${row.id}/signers/${signerId}`) }) : null,
  }
}

export async function listSignatures(
  reader: SignReader,
  input: { tab: SignTab; q: string; limit: number; contracts: boolean; now: Date },
): Promise<{ rows: SignRow[]; more: boolean; counts: Record<SignTab, number> }> {
  const { now } = input
  const q = input.q.trim().slice(0, 100)
  const named = { contains: q, mode: "insensitive" as const }
  const visible: Prisma.SignDocumentWhereInput = { AND: [visibleSignDocuments(reader), singleDocuments(reader)] }
  const documentSearch: Prisma.SignDocumentWhereInput = q
    ? { OR: [{ title: named }, { fileName: named }, { company: { name: named } }, { contact: { fullName: named } }, { deal: { name: named } }, { envelopes: { some: { signers: { some: { fullName: named } } } } }] }
    : {}
  const contractSearch: Prisma.EsignEnvelopeWhereInput = q
    ? { OR: [{ subject: named }, { contract: { title: named } }, { contract: { contractNumber: named } }, { contract: { company: { name: named } } }, { signers: { some: { fullName: named } } }] }
    : {}
  const limit = Math.min(LIST_MAX, Math.max(1, input.limit))
  const contractWhere = input.contracts ? contractTabWhere(input.tab, reader.orgId, now) : null

  const tabOf = (row: SignRow): SignTab => (row.status === "waiting" || row.status === "signed" ? row.status : "closed")
  const [batches, found, documents, envelopes, ...counted] = await Promise.all([
    batchRows(reader, {}, now),
    q ? batchRows(reader, documentSearch, now) : Promise.resolve(null),
    prisma.signDocument.findMany({
      where: { AND: [visible, tabWhere(input.tab, now), documentSearch] },
      orderBy: { createdAt: "desc" },
      take: limit + 1,
      select: DOCUMENT_ROW_SELECT,
    }) as Promise<DocumentRow[]>,
    contractWhere
      ? (prisma.esignEnvelope.findMany({
          where: { AND: [contractWhere, contractSearch] },
          orderBy: { createdAt: "desc" },
          take: limit + 1,
          select: {
            id: true, subject: true, status: true, expiresAt: true, sentAt: true, completedAt: true, createdAt: true, documentId: true,
            contract: { select: { id: true, title: true, contractNumber: true, company: { select: { name: true } } } },
            signers: { orderBy: { order: "asc" }, select: LIST_SIGNER_SELECT },
          },
        }) as Promise<Array<EnvelopeFacts & { id: string; subject: string; sentAt: Date | null; completedAt: Date | null; createdAt: Date; documentId: string | null; contract: { id: string; title: string; contractNumber: string; company: { name: string } | null } }>>)
      : Promise.resolve([]),
    ...SIGN_TABS.flatMap((tab) => {
      const contract = input.contracts ? contractTabWhere(tab, reader.orgId, now) : null
      return [prisma.signDocument.count({ where: { AND: [visible, tabWhere(tab, now)] } }) as Promise<number>, contract ? (prisma.esignEnvelope.count({ where: contract }) as Promise<number>) : Promise.resolve(0)]
    }),
  ])

  const rows: SignRow[] = documents.map((row) => documentRow(row, reader, now))
  for (const envelope of envelopes) {
    const status = documentStatus(envelope, now)
    const signers = rowSigners(envelope, null, now)
    rows.push({
      id: envelope.id,
      kind: "contract",
      title: envelope.documentId ? envelope.subject : `${envelope.contract.contractNumber} · ${envelope.contract.title}`,
      about: envelope.contract.company?.name ?? null,
      href: `/contracts/${envelope.contract.id}`,
      status,
      signed: signers.filter((s) => s.state === "signed").length,
      total: signers.length,
      at: ((status === "signed" ? envelope.completedAt : envelope.sentAt) ?? envelope.createdAt).toISOString(),
      expiresAt: envelope.expiresAt?.toISOString() ?? null,
      signers,
      action: null,
    })
  }
  rows.push(...(found ?? batches).filter((row) => tabOf(row) === input.tab))
  // What waits for this very reader stands first; the rest — the newest first.
  const mine = (row: SignRow) => (row.action?.kind === "sign" ? 0 : 1)
  rows.sort((a, b) => mine(a) - mine(b) || b.at.localeCompare(a.at))
  const counts = Object.fromEntries(SIGN_TABS.map((tab, i) => [tab, (counted[i * 2] as number) + (counted[i * 2 + 1] as number) + batches.filter((row) => tabOf(row) === tab).length])) as Record<SignTab, number>
  return { rows: rows.slice(0, limit), more: rows.length > limit, counts }
}

/** Documents waiting for this very person's signature — the number beside «İmzalar» in the menu. */
export async function countMyTurn(orgId: string, userId: string, now: Date): Promise<number> {
  return prisma.esignSigner.count({
    where: { organizationId: orgId, userId, role: "signer", status: { in: ["sent", "viewed"] }, envelope: { ...openEnvelope(now), signDocumentId: { not: null } } },
  })
}

export interface SignTiles {
  mine: { count: number; first: string | null }
  others: { count: number; oldestDays: number | null }
  signed: { count: number; averageHours: number | null }
  expiring: { count: number; next: string | null }
}

export async function signatureTiles(reader: SignReader, input: { contracts: boolean; now: Date; monthStart: Date }): Promise<SignTiles> {
  const { now } = input
  const scope = (envelope: Prisma.EsignEnvelopeWhereInput): Prisma.EsignEnvelopeWhereInput => ({
    organizationId: reader.orgId,
    AND: [envelope, { OR: [{ signDocument: visibleSignDocuments(reader) }, ...(input.contracts ? [{ contractId: { not: null } }] : [])] }],
  })
  const open = openEnvelope(now)
  const soon = new Date(now.getTime() + EXPIRING_DAYS * 86_400_000)
  const myTurn: Prisma.EsignSignerWhereInput = { userId: reader.userId ?? "", role: "signer", status: { in: ["sent", "viewed"] } }
  const notMine = scope({ ...open, NOT: { signDocumentId: { not: null }, signers: { some: myTurn } } })
  const [mineCount, first, othersCount, oldest, signed, expiringCount, nextExpiring] = await Promise.all([
    reader.userId ? countMyTurn(reader.orgId, reader.userId, now) : Promise.resolve(0),
    reader.userId
      ? prisma.esignEnvelope.findFirst({ where: { organizationId: reader.orgId, signDocumentId: { not: null }, ...open, signers: { some: myTurn } }, orderBy: { sentAt: "asc" }, select: { subject: true } })
      : Promise.resolve(null),
    prisma.esignEnvelope.count({ where: notMine }),
    prisma.esignEnvelope.findFirst({ where: notMine, orderBy: { sentAt: "asc" }, select: { sentAt: true } }),
    prisma.esignEnvelope.findMany({ where: scope({ status: "completed", completedAt: { gte: input.monthStart } }), select: { sentAt: true, completedAt: true }, take: 5000 }) as Promise<Array<{ sentAt: Date | null; completedAt: Date | null }>>,
    prisma.esignEnvelope.count({ where: scope({ status: { in: OPEN }, expiresAt: { gt: now, lte: soon } }) }),
    prisma.esignEnvelope.findFirst({ where: scope({ status: { in: OPEN }, expiresAt: { gt: now, lte: soon } }), orderBy: { expiresAt: "asc" }, select: { expiresAt: true } }),
  ])
  const took = signed.filter((e) => e.sentAt && e.completedAt).map((e) => (e.completedAt!.getTime() - e.sentAt!.getTime()) / 3_600_000)
  return {
    mine: { count: mineCount, first: first?.subject ?? null },
    others: { count: othersCount, oldestDays: oldest?.sentAt ? Math.floor((now.getTime() - oldest.sentAt.getTime()) / 86_400_000) : null },
    signed: { count: signed.length, averageHours: took.length > 0 ? Math.round((took.reduce((a, b) => a + b, 0) / took.length) * 10) / 10 : null },
    expiring: { count: expiringCount, next: nextExpiring?.expiresAt?.toISOString() ?? null },
  }
}

/** The documents of one card — a company's, a person's or a deal's — that this reader sees. */
export async function cardSignatures(reader: SignReader, card: { companyId?: string | null; contactId?: string | null; dealId?: string | null }, now: Date): Promise<SignRow[]> {
  const where: Prisma.SignDocumentWhereInput = card.companyId ? { companyId: card.companyId } : card.contactId ? { contactId: card.contactId } : { dealId: card.dealId ?? "" }
  const [rows, batches] = await Promise.all([
    prisma.signDocument.findMany({
      where: { AND: [visibleSignDocuments(reader), singleDocuments(reader), where] },
      orderBy: { createdAt: "desc" },
      take: 100,
      select: DOCUMENT_ROW_SELECT,
    }) as Promise<DocumentRow[]>,
    batchRows(reader, where, now),
  ])
  return [...rows.map((row) => documentRow(row, reader, now)), ...batches].sort((a, b) => b.at.localeCompare(a.at))
}
