/**
 * The facts a protocol, act or amendment named when its text was frozen (owner 2026-12-07, «5. изменяй»).
 *
 * The signed text itself is frozen — `ContractDocument.signedBody` and its hash — but the PDF of a signed
 * document was printed from today's data: our name and director from «Наши реквизиты», the counterparty's card,
 * the contract's number, title and date, the act's invoice. Change any of them after signing and the signed copy
 * named other parties than the ones who signed. So the facts are kept beside the text, written in the same update
 * that freezes it (sending for signature, «Подписан на бумаге», the protocol a signed amendment makes), and a
 * document out for signing or signed prints them.
 *
 * Stored as `ContractDocument.signedFacts` (JSON, dates as ISO strings, with a version). Anything that does not
 * read back exactly is ignored and the document prints today's facts — as every document signed before this did.
 *
 * Pure: no database.
 */
import { DOCUMENT_KINDS, type DocumentFacts, type DocumentKind } from "@/lib/clm/contract-documents"

/** The shape's version: a later change of `DocumentFacts` writes 2 and still reads 1. */
export const DOCUMENT_SNAPSHOT_VERSION = 1

/** Only a document whose text is frozen reads its snapshot; a draft prints today's facts. */
const FROZEN_STATUSES = new Set(["in_signing", "signed"])

// A type, not an interface: Prisma's JSON input takes it only with an index signature, which an interface lacks.
export type DocumentSnapshotV1 = {
  v: 1
  kind: DocumentKind
  number: number
  documentDate: string
  validFrom: string | null
  validTo: string | null
  contractNumber: string
  contractDate: string
  contractTitle: string
  our: { name: string; director: string | null }
  counterparty: { name: string; director: string | null }
  invoiceNumber: string | null
  vatRate: number
  taxesInside?: true
}

const iso = (date: Date) => date.toISOString()

/** The facts as a JSON value for `signedFacts`. */
export function documentSnapshot(facts: DocumentFacts): DocumentSnapshotV1 {
  return {
    v: DOCUMENT_SNAPSHOT_VERSION,
    kind: facts.kind,
    number: facts.number,
    documentDate: iso(facts.documentDate),
    validFrom: facts.validFrom ? iso(facts.validFrom) : null,
    validTo: facts.validTo ? iso(facts.validTo) : null,
    contractNumber: facts.contractNumber,
    contractDate: iso(facts.contractDate),
    contractTitle: facts.contractTitle,
    our: { name: facts.our.name, director: facts.our.director },
    counterparty: { name: facts.counterparty.name, director: facts.counterparty.director },
    invoiceNumber: facts.invoiceNumber,
    vatRate: facts.vatRate,
    ...(facts.taxesInside ? { taxesInside: true as const } : {}),
  }
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v)
const isText = (v: unknown): v is string => typeof v === "string"
const isTextOrNull = (v: unknown): v is string | null => v === null || typeof v === "string"

/** An ISO timestamp as `documentSnapshot` writes it; anything else is not a date of ours. */
function readDate(v: unknown): Date | undefined {
  if (!isText(v) || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/.test(v)) return undefined
  const date = new Date(v)
  return Number.isNaN(date.getTime()) ? undefined : date
}
function readOptionalDate(v: unknown): Date | null | undefined {
  return v === null ? null : readDate(v)
}

function readSide(v: unknown): { name: string; director: string | null } | undefined {
  if (!isRecord(v) || !isText(v.name) || !isTextOrNull(v.director)) return undefined
  return { name: v.name, director: v.director }
}

/**
 * The facts back from `signedFacts`, or null when it is missing or not exactly what `documentSnapshot` writes —
 * the caller then prints today's facts.
 */
export function readDocumentSnapshot(value: unknown): DocumentFacts | null {
  if (!isRecord(value) || value.v !== DOCUMENT_SNAPSHOT_VERSION) return null
  if (!isText(value.kind) || !(DOCUMENT_KINDS as readonly string[]).includes(value.kind)) return null
  if (typeof value.number !== "number" || !Number.isInteger(value.number)) return null
  if (typeof value.vatRate !== "number" || !Number.isFinite(value.vatRate)) return null
  if (!isText(value.contractNumber) || !isText(value.contractTitle) || !isTextOrNull(value.invoiceNumber)) return null
  const documentDate = readDate(value.documentDate)
  const contractDate = readDate(value.contractDate)
  const validFrom = readOptionalDate(value.validFrom)
  const validTo = readOptionalDate(value.validTo)
  if (!documentDate || !contractDate || validFrom === undefined || validTo === undefined) return null
  const our = readSide(value.our)
  const counterparty = readSide(value.counterparty)
  if (!our || !counterparty) return null
  return {
    kind: value.kind as DocumentKind,
    number: value.number,
    documentDate,
    validFrom,
    validTo,
    contractNumber: value.contractNumber,
    contractDate,
    contractTitle: value.contractTitle,
    our,
    counterparty,
    invoiceNumber: value.invoiceNumber,
    vatRate: value.vatRate,
    ...(value.taxesInside === true ? { taxesInside: true } : {}),
  }
}

/**
 * The facts to print for a document: its snapshot while its text is frozen (out for signing or signed) and the
 * snapshot reads back; today's facts for a draft, a cancelled document, and one frozen before snapshots existed.
 */
export function factsToPrint(doc: { status: string; signedFacts?: unknown }, live: DocumentFacts): DocumentFacts {
  if (!FROZEN_STATUSES.has(doc.status)) return live
  return readDocumentSnapshot(doc.signedFacts) ?? live
}
