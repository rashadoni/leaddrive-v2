/**
 * The database side of an amendment (src/lib/clm/contract-amendment.ts): its text as the signing route and the
 * PDF lay it out, whether it may go for signature, and what a signed one does.
 *
 * A signed amendment does not rewrite the contract's signed text. It acts where the CRM reads money and dates —
 * each of the things it changes, the term first (an amendment may change several at once):
 *   lines — the next price protocol, made from the amendment's lines, in force from its day. The monthly invoice,
 *           the invoice from the contract and the price check read the protocol whose prices hold today
 *           (`activeProtocol`), so they read the new prices from that day. The old protocol stays as signed;
 *   term  — the contract's last day; its renewal reminders are rescheduled after commit;
 *   text  — nothing to apply: the signed amendment is the record.
 * Called inside the transaction that marks the amendment signed — e-sign completion
 * (src/app/api/v1/sign/[token]) and «Подписан на бумаге» (…/documents/[docId]/paper-signature).
 */
import type { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import {
  activeProtocol,
  lineAmount,
  nextNumber,
  toNumber,
  type DocLang,
  type DocumentLayout,
  type DocumentLine,
} from "@/lib/clm/contract-documents"
import {
  CONTRACT_FOR_DOCUMENTS_SELECT,
  LINE_SELECT,
  documentFacts,
  invoiceSettingsOf,
  lineRow,
  protocolTerms,
  type StageRead,
} from "@/lib/clm/contract-documents-server"
import { documentSnapshot } from "@/lib/clm/document-snapshot"
import { discountsOf, discountsToStore, protocolLayout, protocolTotals, type SectionDiscounts } from "@/lib/clm/payment-schedule"
import { moveProtocolsWithContractEnd } from "@/lib/clm/protocol-term"
import {
  amendmentParagraphs,
  amendmentProblem,
  changeKindsOf,
  changeKindValue,
  lineChanges,
  type AmendmentLine,
  type AmendmentProblem,
  type BaseLine,
  type ChangeKind,
} from "@/lib/clm/contract-amendment"

type Db = Prisma.TransactionClient | typeof prisma

type LineRead = Parameters<typeof lineRow>[0] & { id?: string; baseLineId?: string | null }

export interface AmendmentDoc {
  kind: string
  changeKind: string | null
  baseDocumentId: string | null
  validFrom: Date | null
  newEndDate: Date | null
  clauseText: string | null
  vatRate: unknown
  currency: string
  lines: LineRead[]
}

const amendmentLines = (lines: LineRead[]): AmendmentLine[] =>
  lines.map((line) => ({ ...lineRow(line), baseLineId: line.baseLineId ?? null }))

/** The protocol an amendment of lines changes: its number and its lines with their ids. */
export async function amendmentBase(
  db: Db,
  orgId: string,
  baseDocumentId: string | null,
): Promise<{ number: number; lines: BaseLine[]; discounts: SectionDiscounts } | null> {
  if (!baseDocumentId) return null
  const base = await db.contractDocument.findFirst({
    where: { id: baseDocumentId, organizationId: orgId, kind: "price_protocol" },
    select: { number: true, oneTimeDiscountPct: true, monthlyDiscountPct: true, lines: { orderBy: { position: "asc" }, select: LINE_SELECT } },
  })
  if (!base) return null
  return {
    number: base.number,
    lines: base.lines.map((line: LineRead & { id: string }) => ({ ...lineRow(line), id: line.id })),
    discounts: discountsOf(base),
  }
}

/**
 * How a document's text is laid out beside its table: a protocol's sections and payment order, an amendment's
 * paragraphs in place of the table. One function for the signing text, its hash and the PDF, so they never differ.
 */
export async function documentLayoutOf(
  orgId: string,
  doc: AmendmentDoc & {
    billingDay?: number | null
    paymentDays?: number | null
    paymentStages?: StageRead[]
    oneTimeDiscountPct?: unknown
    monthlyDiscountPct?: unknown
  },
  lines: DocumentLine[],
  lang: DocLang,
  db: Db = prisma,
): Promise<DocumentLayout | null> {
  if (doc.kind === "price_protocol") return protocolLayout(lines, Number(doc.vatRate) || 0, protocolTerms(doc), doc.currency, lang, discountsOf(doc))
  if (doc.kind !== "amendment") return null
  const kinds = changeKindsOf(doc.changeKind)
  const base = kinds.includes("lines") ? await amendmentBase(db, orgId, doc.baseDocumentId) : null
  const paragraphs = amendmentParagraphs(
    {
      changeKind: kinds,
      validFrom: doc.validFrom,
      newEndDate: doc.newEndDate,
      clauseText: doc.clauseText,
      baseNumber: base?.number ?? null,
      base: base?.lines ?? [],
      lines: amendmentLines(doc.lines),
      vatRate: toNumber(doc.vatRate) ?? 0,
      currency: doc.currency,
      discounts: base?.discounts,
    },
    lang,
  )
  return { groups: [], terms: [], paragraphs }
}

/** What keeps an amendment from being signed — asked before e-sign and before «Подписан на бумаге». */
export async function amendmentReadiness(db: Db, orgId: string, contractId: string, doc: AmendmentDoc): Promise<AmendmentProblem | null> {
  const kinds = changeKindsOf(doc.changeKind)
  const [base, contract] = await Promise.all([
    kinds.includes("lines") ? amendmentBase(db, orgId, doc.baseDocumentId) : Promise.resolve(null),
    kinds.includes("term")
      ? db.contract.findFirst({ where: { id: contractId, organizationId: orgId }, select: { startDate: true, endDate: true } })
      : Promise.resolve(null),
  ])
  return amendmentProblem({
    changeKind: kinds,
    validFrom: doc.validFrom,
    hasBase: Boolean(base),
    changes: base ? lineChanges(base.lines, amendmentLines(doc.lines)) : [],
    newEndDate: doc.newEndDate,
    contractStart: contract?.startDate ?? null,
    contractEnd: contract?.endDate ?? null,
    clauseText: doc.clauseText,
  })
}

/**
 * The signed protocol a new amendment of lines changes: the newest one that has not run out — also one whose
 * prices start on a later day. An amendment built on the protocol that holds today while a newer one is
 * already signed would, once signed, bring back the prices the newer one replaced.
 */
export async function amendableProtocol(db: Db, orgId: string, contractId: string, at: Date) {
  const protocols = await db.contractDocument.findMany({
    where: { organizationId: orgId, contractId, kind: "price_protocol", status: "signed" },
    select: {
      id: true,
      number: true,
      status: true,
      validFrom: true,
      validTo: true,
      documentDate: true,
      vatRate: true,
      currency: true,
      lines: { orderBy: { position: "asc" }, select: LINE_SELECT },
    },
  })
  // `activeProtocol` with the start day set aside: the same last day, the same «highest number wins».
  const notStartedYet = new Map<string, Date | null>(protocols.map((p: { id: string; validFrom: Date | null }) => [p.id, p.validFrom]))
  const newest = activeProtocol(
    (protocols as Array<(typeof protocols)[number] & { status: string }>).map((p) => ({ ...p, validFrom: null })),
    at,
  )
  return newest?.signed ? { ...newest.protocol, validFrom: notStartedYet.get(newest.protocol.id) ?? null } : null
}

/** A draft or an out-for-signature amendment that changes lines (with anything else), other than `exceptId`. */
export async function openLinesAmendment(db: Db, orgId: string, contractId: string, exceptId?: string): Promise<{ id: string; number: number } | null> {
  return db.contractDocument.findFirst({
    where: {
      organizationId: orgId,
      contractId,
      kind: "amendment",
      changeKind: { contains: "lines" },
      status: { in: ["draft", "in_signing"] },
      ...(exceptId ? { id: { not: exceptId } } : {}),
    },
    select: { id: true, number: true },
  })
}

/** The latest month any protocol of the contract was invoiced for: one monthly invoice per contract and month. */
export async function contractBilledMonth(db: Db, orgId: string, contractId: string): Promise<string | null> {
  const rows: Array<{ billedMonth: string | null }> = await db.contractDocument.findMany({
    where: { organizationId: orgId, contractId, kind: "price_protocol", billedMonth: { not: null } },
    select: { billedMonth: true },
  })
  return rows.reduce<string | null>((max, row) => (row.billedMonth && (!max || row.billedMonth > max) ? row.billedMonth : max), null)
}

export interface AmendmentApplied {
  /** As stored: «lines», «term,text»… */
  changeKind: string
  changeKinds: ChangeKind[]
  /** lines: the protocol the amendment made. */
  protocol?: { id: string; number: number }
  /** term: the contract's new last day — the caller reschedules the renewal reminders after commit. */
  endDate?: Date
}

/**
 * What a signed amendment does, in the transaction that signed it. Not an amendment — null. `signedAt` is the
 * day it was signed: on paper, the day written on it.
 */
export async function applySignedAmendment(
  tx: Prisma.TransactionClient,
  input: { orgId: string; contractId: string; documentId: string; signedAt: Date },
): Promise<AmendmentApplied | null> {
  const { orgId, contractId, documentId, signedAt } = input
  const doc = await tx.contractDocument.findFirst({
    where: { id: documentId, organizationId: orgId, contractId },
    select: {
      id: true,
      kind: true,
      changeKind: true,
      baseDocumentId: true,
      validFrom: true,
      newEndDate: true,
      vatRate: true,
      currency: true,
      createdBy: true,
      lines: { orderBy: { position: "asc" }, select: LINE_SELECT },
    },
  })
  if (!doc || doc.kind !== "amendment") return null
  const changeKinds = changeKindsOf(doc.changeKind)
  const changeKind = changeKindValue(changeKinds)
  const applied: AmendmentApplied = { changeKind, changeKinds }
  if (!changeKinds.includes("lines") && !changeKinds.includes("term")) return applied

  // The contract's documents and dates move one at a time: a protocol numbered at once, a deadline job.
  await tx.$queryRaw`SELECT id FROM "contracts" WHERE id = ${contractId} AND "organizationId" = ${orgId} FOR UPDATE`

  // The term first: the prices that ran until the old last day then run until the new one, and a protocol the same
  // amendment makes from its lines takes the base protocol's moved last day.
  if (changeKinds.includes("term") && doc.newEndDate) {
    const contract = await tx.contract.findFirst({ where: { id: contractId, organizationId: orgId }, select: { status: true, endDate: true } })
    if (contract) {
      const today = new Date(signedAt)
      today.setUTCHours(0, 0, 0, 0)
      // A contract that ran out while the amendment was being signed is in force again until the new day.
      const revived = contract.status === "expired" && doc.newEndDate.getTime() >= today.getTime()
      const moved = await tx.contract.updateMany({
        where: { id: contractId, organizationId: orgId, status: contract.status },
        data: { endDate: doc.newEndDate, ...(revived ? { status: "active" } : {}) },
      })
      // The prices that ran until the old last day run until the new one (protocol-term.ts).
      if (moved.count === 1) await moveProtocolsWithContractEnd(tx, { orgId, contractId, oldEnd: contract.endDate, newEnd: doc.newEndDate })
      applied.endDate = doc.newEndDate
    }
  }
  if (!changeKinds.includes("lines")) return applied

  // lines — the next protocol, from the amendment's day, with the base protocol's monthly day and payment term.
  const existing = await tx.contractDocument.findFirst({
    where: { organizationId: orgId, amendmentId: doc.id },
    select: { id: true, number: true },
  })
  if (existing) return { ...applied, protocol: existing }
  const [base, taken, billedMonth, contract, org] = await Promise.all([
    doc.baseDocumentId
      ? tx.contractDocument.findFirst({
          where: { id: doc.baseDocumentId, organizationId: orgId },
          select: { validTo: true, billingDay: true, paymentDays: true, oneTimeDiscountPct: true, monthlyDiscountPct: true },
        })
      : Promise.resolve(null),
    tx.contractDocument.findMany({ where: { organizationId: orgId, contractId, kind: "price_protocol" }, select: { number: true } }),
    contractBilledMonth(tx, orgId, contractId),
    tx.contract.findFirst({ where: { id: contractId, organizationId: orgId }, select: CONTRACT_FOR_DOCUMENTS_SELECT }),
    tx.organization.findUnique({ where: { id: orgId }, select: { name: true, settings: true } }),
  ])
  const lines = doc.lines.map((line: LineRead) => lineRow(line))
  const vatRate = toNumber(doc.vatRate) ?? 0
  // The new prices keep the base protocol's section discounts: the amendment changed lines, not them.
  const discounts = discountsOf(base)
  const day = new Date(signedAt)
  day.setUTCHours(0, 0, 0, 0)
  const head = {
    kind: "price_protocol",
    number: nextNumber(taken.map((t: { number: number }) => t.number)),
    documentDate: day,
    validFrom: doc.validFrom ?? day,
    validTo: base?.validTo ?? null,
    vatRate,
  }
  // The protocol is born signed: it keeps the facts it names as of now, so later requisites do not reprint it
  // (src/lib/clm/document-snapshot.ts). No contract to read — the copy prints today's facts, as before.
  const signedFacts = contract ? documentSnapshot(documentFacts(head, contract, invoiceSettingsOf(org))) : undefined
  const protocol = await tx.contractDocument.create({
    data: {
      organizationId: orgId,
      contractId,
      ...head,
      status: "signed",
      signedAt,
      ...(signedFacts ? { signedFacts } : {}),
      currency: doc.currency,
      ...protocolTotals(lines, vatRate, discounts),
      ...discountsToStore(lines, discounts),
      billingDay: base?.billingDay ?? null,
      ...(base ? { paymentDays: base.paymentDays } : {}),
      // The month the old protocol already invoiced is not invoiced again at the new price.
      billedMonth,
      amendmentId: doc.id,
      createdBy: doc.createdBy,
      lines: {
        create: lines.map((line: DocumentLine, position: number) => ({
          organizationId: orgId,
          position,
          productId: line.productId,
          name: line.name,
          unit: line.unit,
          quantity: line.quantity,
          unitPrice: line.unitPrice,
          amount: lineAmount(line),
          section: line.section ?? null,
        })),
      },
    },
    select: { id: true, number: true },
  })
  return { ...applied, protocol }
}
