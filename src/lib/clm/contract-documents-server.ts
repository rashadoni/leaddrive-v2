/**
 * Reads for the contract documents routes (src/app/api/v1/contracts/[id]/documents):
 * a document with its lines as numbers, and the facts its text names — the
 * contract, both sides, the invoice an act closes. Runs inside the route's
 * tenant scope.
 */
import { unsaidVatRate } from "@/lib/country/profile"
import { prisma } from "@/lib/prisma"
import { companySigner } from "@/lib/company-signer"
import { toNumber, type DocumentFacts, type DocumentKind, type DocumentLine } from "@/lib/clm/contract-documents"
import { DEFAULT_PAYMENT_DAYS, type ProtocolTerms, type StageTrigger } from "@/lib/clm/payment-schedule"

export const DOCUMENT_SELECT = {
  id: true,
  contractId: true,
  kind: true,
  number: true,
  status: true,
  documentDate: true,
  validFrom: true,
  validTo: true,
  invoiceId: true,
  currency: true,
  vatRate: true,
  subtotal: true,
  vatAmount: true,
  totalAmount: true,
  note: true,
  signedAt: true,
  billingDay: true,
  paymentDays: true,
  billedMonth: true,
  // A protocol's section discounts (src/lib/clm/payment-schedule.ts `discountsOf`).
  oneTimeDiscountPct: true,
  monthlyDiscountPct: true,
  // An amendment (src/lib/clm/contract-amendment.ts) and the protocol a signed one made.
  signedBy: true,
  changeKind: true,
  baseDocumentId: true,
  amendmentId: true,
  newEndDate: true,
  clauseText: true,
  baseDocument: { select: { id: true, number: true } },
  amendment: { select: { id: true, number: true } },
  resultProtocol: { select: { id: true, number: true } },
  createdAt: true,
  updatedAt: true,
  invoice: { select: { id: true, invoiceNumber: true } },
} as const

export const LINE_SELECT = { id: true, position: true, productId: true, name: true, unit: true, quantity: true, unitPrice: true, amount: true, section: true, baseLineId: true } as const

/** A protocol's payment schedule (src/lib/clm/payment-schedule.ts). */
export const STAGE_SELECT = {
  id: true,
  position: true,
  percent: true,
  trigger: true,
  eventText: true,
  eventAt: true,
  invoiceId: true,
  invoice: { select: { id: true, invoiceNumber: true, status: true, totalAmount: true, paidAmount: true, currency: true } },
} as const

export interface StageRead {
  id: string
  position: number
  percent: unknown
  trigger: string
  eventText: string | null
  eventAt: Date | null
  invoiceId: string | null
  invoice: { id: string; invoiceNumber: string; status: string; totalAmount: unknown; paidAmount: unknown; currency: string } | null
}

/** The schedule and monthly day as the protocol's text and checks read them. */
export function protocolTerms(doc: { billingDay?: number | null; paymentDays?: number | null; paymentStages?: StageRead[] }): ProtocolTerms {
  return {
    stages: (doc.paymentStages ?? [])
      .slice()
      .sort((a, b) => a.position - b.position)
      .map((s) => ({ percent: toNumber(s.percent) ?? 0, trigger: s.trigger as StageTrigger, eventText: s.eventText })),
    billingDay: doc.billingDay ?? null,
    paymentDays: doc.paymentDays ?? DEFAULT_PAYMENT_DAYS,
  }
}

/** Decimals as numbers: what the screens and the PDF read. */
export function documentRow(row: Record<string, unknown>) {
  return {
    ...row,
    vatRate: toNumber(row.vatRate) ?? 0,
    subtotal: toNumber(row.subtotal) ?? 0,
    vatAmount: toNumber(row.vatAmount) ?? 0,
    totalAmount: toNumber(row.totalAmount) ?? 0,
    oneTimeDiscountPct: toNumber(row.oneTimeDiscountPct),
    monthlyDiscountPct: toNumber(row.monthlyDiscountPct),
  }
}

export function lineRow(row: { productId: string | null; name: string; unit: string | null; quantity: unknown; unitPrice: unknown; section?: string | null }): DocumentLine {
  return {
    productId: row.productId,
    name: row.name,
    unit: row.unit,
    quantity: toNumber(row.quantity),
    unitPrice: toNumber(row.unitPrice) ?? 0,
    section: row.section === "one_time" || row.section === "monthly" ? row.section : null,
  }
}

/** The contract as its documents read it — one select for the routes and for a transaction (contract-amendment-server.ts). */
export const CONTRACT_FOR_DOCUMENTS_SELECT = {
  id: true,
  contractNumber: true,
  title: true,
  status: true,
  currency: true,
  valueAmount: true,
  dealId: true,
  companyId: true,
  startDate: true,
  endDate: true,
  signedAt: true,
  createdAt: true,
  side: true,
  company: { select: { name: true, director: true } },
  // a contract with a private person (owner 2026-12-02) names them, and they sign for themselves
  contact: { select: { fullName: true } },
} as const

export async function loadContractForDocuments(orgId: string, contractId: string) {
  return prisma.contract.findFirst({ where: { id: contractId, organizationId: orgId }, select: CONTRACT_FOR_DOCUMENTS_SELECT })
}

/** What of the contract a document's text names. */
export interface FactsContract {
  contractNumber: string
  title: string
  signedAt: Date | null
  createdAt: Date
  company: { name: string; director: string | null } | null
  contact: { fullName: string } | null
  /** `buy` — we pay by it. */
  side?: string
}

export interface InvoiceSettingsRead {
  ourName: string
  ourDirector: string | null
  ourDirectorTitle: string | null
  defaultVatRate: number
}

/** Our side as «Settings → Invoices» names it, and the VAT rate new documents start with. */
export function invoiceSettingsOf(org: { name: string; settings: unknown } | null): InvoiceSettingsRead {
  const settings = (org?.settings ?? {}) as Record<string, unknown>
  const inv = (settings.invoice ?? {}) as Record<string, unknown>
  const text = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null)
  const rate = typeof inv.defaultTaxRate === "number" && inv.defaultTaxRate >= 0 && inv.defaultTaxRate <= 1 ? inv.defaultTaxRate : unsaidVatRate(settings)
  // who signs — the settings page's signer, else the director an older save named (src/lib/company-signer.ts)
  const signer = companySigner(inv)
  return { ourName: text(inv.companyName) ?? org?.name ?? "", ourDirector: signer.name, ourDirectorTitle: signer.title, defaultVatRate: rate }
}

export async function loadInvoiceSettings(orgId: string): Promise<InvoiceSettingsRead> {
  const org = await prisma.organization.findUnique({ where: { id: orgId }, select: { name: true, settings: true } })
  return invoiceSettingsOf(org)
}

/**
 * The facts a document's text names, as they are today. A document out for signing or signed prints the ones it
 * was frozen with instead (`factsToPrint`, src/lib/clm/document-snapshot.ts).
 */
export function documentFacts(
  doc: { kind: string; number: number; documentDate: Date; validFrom: Date | null; validTo: Date | null; vatRate: unknown; invoice?: { invoiceNumber: string } | null },
  contract: FactsContract,
  settings: { ourName: string; ourDirector: string | null },
): DocumentFacts {
  return {
    kind: doc.kind as DocumentKind,
    number: doc.number,
    documentDate: doc.documentDate,
    validFrom: doc.validFrom,
    validTo: doc.validTo,
    contractNumber: contract.contractNumber,
    contractDate: contract.signedAt ?? contract.createdAt,
    contractTitle: contract.title,
    our: { name: settings.ourName, director: settings.ourDirector },
    counterparty: contract.company
      ? { name: contract.company.name, director: contract.company.director ?? null }
      : contract.contact
        ? { name: contract.contact.fullName, director: contract.contact.fullName }
        : { name: "—", director: null },
    invoiceNumber: doc.invoice?.invoiceNumber ?? null,
    vatRate: toNumber(doc.vatRate) ?? 0,
    ...(contract.side === "buy" && !toNumber(doc.vatRate) ? { taxesInside: true } : {}),
  }
}
