/**
 * «Связанные документы» (rule D-1.1, ERP card 016): the tree a document belongs to — what it was made from, up to the
 * first document or the CRM invoice, and everything made from each of them.
 */
import { prisma } from "@/lib/prisma"
import { ErpRefusal } from "@/lib/erp/legal-entity-store"
import { decimalToFixed } from "@/lib/prisma-decimal"
import { BOOK_CURRENCY } from "@/lib/erp/sale-invoice"
import { readInvoiceGlance } from "@/lib/erp/sale-invoice-store"
import { OPERATION_KIND, VAT_WRITEOFF_KIND, type BookKind, type DocumentKind, type DocumentState } from "@/lib/erp/documents"

export interface LinkedDocument {
  /** "invoice" — the CRM invoice. */
  kind: BookKind | "invoice"
  id: string
  number: string
  /** The moment of a document; the day of an invoice. */
  date: string
  state: DocumentState | null
  /** null — the person sees no sums of this kind. */
  total: string | null
  currency: string
  /** How deep it stands under the first document: 0 — the first. */
  depth: number
  /** The document the tree was opened from. */
  current: boolean
}

interface Row { id: string; kind: string; number: string; date: Date; state: string; basedOnId: string | null; invoiceId: string | null }
const FIELDS = { id: true, kind: true, number: true, date: true, state: true, basedOnId: true, invoiceId: true } as const
/** A chain of documents longer than this is cut: nothing makes one. */
const MOST = 200

export async function linkedDocuments(orgId: string, kind: DocumentKind, id: string, options: { invoices: boolean; sees?: (kind: BookKind) => boolean }): Promise<LinkedDocument[]> {
  const opened: Row | null = await prisma.erpDocument.findFirst({ where: { organizationId: orgId, kind, id }, select: FIELDS })
  if (!opened) throw new ErpRefusal("DOCUMENT_NOT_FOUND", 404)
  const sees = options.sees ?? (() => true)

  // Up: what the document was made from, to the first one. The invoice — of the document itself, or of the first.
  let first = opened
  const above = new Set([opened.id])
  while (first.basedOnId && !above.has(first.basedOnId) && above.size < MOST) {
    const next: Row | null = await prisma.erpDocument.findFirst({ where: { organizationId: orgId, id: first.basedOnId }, select: FIELDS })
    if (!next) break
    above.add(next.id)
    first = next
  }
  const invoiceId = opened.invoiceId ?? first.invoiceId
  const invoice = invoiceId && options.invoices ? await readInvoiceGlance(orgId, invoiceId) : null

  // Down: the sales of the invoice, the first document, and what each of them made, level by level.
  const order = [{ date: "asc" as const }, { number: "asc" as const }]
  const ofInvoice: Row[] = invoice ? await prisma.erpDocument.findMany({ where: { organizationId: orgId, invoiceId: invoice.id, basedOnId: null }, select: FIELDS, orderBy: order }) : []
  const roots = ofInvoice.some((row) => row.id === first.id) ? ofInvoice : [...ofInvoice, first]
  const known = new Map(roots.map((row) => [row.id, row]))
  const madeFrom = new Map<string, Row[]>()
  for (let level = roots; level.length && known.size < MOST;) {
    const below: Row[] = await prisma.erpDocument.findMany({ where: { organizationId: orgId, basedOnId: { in: level.map((row) => row.id) } }, select: FIELDS, orderBy: order })
    level = below.filter((row) => !known.has(row.id))
    for (const row of level) {
      known.set(row.id, row)
      madeFrom.set(row.basedOnId as string, [...(madeFrom.get(row.basedOnId as string) ?? []), row])
    }
  }

  const sums: { documentId: string; _sum: { total: unknown } }[] = await prisma.erpDocumentLine.groupBy({
    by: ["documentId"], where: { organizationId: orgId, documentId: { in: [...known.keys()] } }, _sum: { total: true },
  })
  const totals = new Map(sums.map((one) => [one.documentId, decimalToFixed(one._sum.total ?? 0, 2)]))
  // «Списание НДС» has no goods: what it says is the VAT of its rows (card 040a).
  const off = [...known.values()].filter((row) => row.kind === VAT_WRITEOFF_KIND).map((row) => row.id)
  const written: { documentId: string; _sum: { vat: unknown } }[] = off.length ? await prisma.erpVatWriteoffLine.groupBy({ by: ["documentId"], where: { organizationId: orgId, documentId: { in: off } }, _sum: { vat: true } }) : []
  for (const one of written) totals.set(one.documentId, decimalToFixed(one._sum.vat ?? 0, 2))
  // Read as a tree: each document right under the one it was made from.
  const tree = (row: Row, depth: number): LinkedDocument[] => [{
    kind: row.kind as BookKind, id: row.id, number: row.number, date: row.date.toISOString().slice(0, 19), state: row.state as DocumentState,
    // The storno of a document has no goods of its own to add up: it is said by its name (rule D-4.4).
    total: row.kind !== OPERATION_KIND && sees(row.kind as BookKind) ? totals.get(row.id) ?? "0.00" : null, currency: BOOK_CURRENCY, depth, current: row.id === id,
  }, ...(madeFrom.get(row.id) ?? []).flatMap((one) => tree(one, depth + 1))]
  return [
    ...(invoice ? [{ kind: "invoice" as const, id: invoice.id, number: invoice.number, date: invoice.date, state: null, total: invoice.total, currency: invoice.currency, depth: 0, current: false }] : []),
    ...roots.flatMap((row) => tree(row, ofInvoice.includes(row) ? 1 : 0)),
  ]
}
