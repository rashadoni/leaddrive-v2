/**
 * One PDF of a contract's whole set (owner 2026-12-20, «сделай» on «общий PDF пакета документов»): the contract, its
 * documents — Əlavə №1 with the prices, the amendments, the acts — and, for whoever sees invoices, its invoices, one
 * after another in one file to send or print. Each part is the very file its own button gives
 * (src/lib/clm/contract-pdf-files.ts, src/lib/invoice-pdf.ts): signed — the signed copy with its sheet, not signed —
 * as it stands now.
 *
 * What goes in: the documents that are not cancelled, oldest first; the invoices that count (not cancelled or
 * refunded — src/lib/clm/contract-money.ts), by their date. Runs inside the caller's tenant scope.
 */
import { prisma } from "@/lib/prisma"
import { buildContractPdfFile, buildDocumentPdfFile, type PdfFile } from "@/lib/clm/contract-pdf-files"
import { NON_COUNTING_INVOICE_STATUSES } from "@/lib/clm/contract-money"
import { generateInvoicePdf } from "@/lib/invoice-pdf"
import { invoiceSettingsWithStamp } from "@/lib/company-marks"
import { mergePdfs } from "@/lib/sign-docs/pdf-file"

/** Far beyond a contract's set; a file of more would be too heavy to open. */
export const PACK_MAX_PARTS = 60

export interface PackPdfOptions {
  lang?: string | null
  tz?: string | null
  /** The reader sees invoices: the right to read them and «Финансы» on for them. */
  withInvoices: boolean
}

export type PackPdf = { ok: true; bytes: Uint8Array; filename: string; parts: PackPart[] } | { ok: false; status: number; error: string; code?: string }
export interface PackPart {
  kind: "contract" | "price_protocol" | "acceptance_act" | "amendment" | "invoice"
  id: string
  signed: boolean
}

/** The signed copy when there is one, the file as it stands otherwise. */
async function signedOrPresent(build: (signed: boolean) => Promise<PdfFile>, isSigned: boolean): Promise<{ file: PdfFile; signed: boolean }> {
  if (isSigned) {
    const signed = await build(true)
    if (signed.ok) return { file: signed, signed: true }
  }
  return { file: await build(false), signed: false }
}

export async function buildContractPackPdf(orgId: string, contractId: string, opts: PackPdfOptions): Promise<PackPdf> {
  const contract = await prisma.contract.findFirst({
    where: { id: contractId, organizationId: orgId },
    select: { id: true, contractNumber: true, signedAt: true },
  })
  if (!contract) return { ok: false, status: 404, error: "Not found" }
  const [documents, invoices] = await Promise.all([
    prisma.contractDocument.findMany({
      where: { contractId, organizationId: orgId, status: { not: "cancelled" } },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      select: { id: true, kind: true, status: true },
    }),
    opts.withInvoices
      ? prisma.invoice.findMany({
          where: { contractId, organizationId: orgId, status: { notIn: [...NON_COUNTING_INVOICE_STATUSES] } },
          orderBy: [{ issueDate: "asc" }, { createdAt: "asc" }],
          include: { items: { orderBy: { sortOrder: "asc" } }, company: true },
        })
      : Promise.resolve([]),
  ])
  if (1 + documents.length + invoices.length > PACK_MAX_PARTS) {
    return { ok: false, status: 413, error: `More than ${PACK_MAX_PARTS} documents`, code: "TOO_MANY_DOCUMENTS" }
  }

  const files: Buffer[] = []
  const parts: PackPart[] = []
  const contractFile = await signedOrPresent((signed) => buildContractPdfFile(orgId, contractId, { lang: opts.lang, tz: opts.tz, signed }), Boolean(contract.signedAt))
  if (!contractFile.file.ok) return contractFile.file
  files.push(Buffer.from(contractFile.file.bytes))
  parts.push({ kind: "contract", id: contract.id, signed: contractFile.signed })

  for (const document of documents) {
    const one = await signedOrPresent(
      (signed) => buildDocumentPdfFile(orgId, contractId, document.id, { lang: opts.lang, tz: opts.tz, signed }),
      document.status === "signed",
    )
    // a document that cannot be printed (its text too long, a kind the printer does not know) is left out, not the whole set
    if (!one.file.ok) continue
    files.push(Buffer.from(one.file.bytes))
    parts.push({ kind: document.kind as PackPart["kind"], id: document.id, signed: one.signed })
  }

  if (invoices.length > 0) {
    const organization = await prisma.organization.findUnique({ where: { id: orgId }, select: { name: true, settings: true } })
    const settings = ((organization?.settings ?? {}) as Record<string, unknown>).invoice as Record<string, unknown> | undefined
    // the stamp as a sent invoice carries it: the set is what the client gets
    const withStamp = await invoiceSettingsWithStamp(orgId, settings ?? {})
    for (const invoice of invoices) {
      files.push(Buffer.from(generateInvoicePdf({ invoice: invoice as unknown as Parameters<typeof generateInvoicePdf>[0]["invoice"], orgName: organization?.name ?? "", settings: withStamp })))
      parts.push({ kind: "invoice", id: invoice.id, signed: false })
    }
  }

  const bytes = new Uint8Array(await mergePdfs(files))
  const base = `${contract.contractNumber}-documents`.replace(/[^\w.\-]/g, "_").slice(0, 80)
  return { ok: true, bytes, filename: `${base}.pdf`, parts }
}
