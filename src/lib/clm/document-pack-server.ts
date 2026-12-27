/**
 * «Создать документы» — the reads and the one write (rules: src/lib/clm/document-pack.ts).
 *
 * The pack is made in ONE transaction under the contract's row lock, as «Выставить счёт» and a document's number
 * are: the price protocol, then the invoice on the same lines, then the act from that invoice. A second press that
 * waited on the lock finds the first one's documents and makes nothing (409 `DOCUMENTS_EXIST`). Runs inside the
 * route's tenant scope.
 *
 * The invoice is not pushed to an ERP here, as a payment share's invoice is not: it is a draft made before the
 * contract may be signed, and it reaches nobody until a person sends it.
 */
import { planForNewInvoice } from "@/lib/invoices/reminder-default"
import crypto from "crypto"
import { Prisma } from "@prisma/client"
import { prisma, logAudit } from "@/lib/prisma"
import { generateInvoiceNumber } from "@/lib/invoice-number"
import { calculateDueDate, calculateInvoiceTotals, calculateItemTotal } from "@/lib/invoice-calculations"
import { documentTotals, lineAmount, linesFromDeal, nextNumber, toNumber, type DocumentLine } from "@/lib/clm/contract-documents"
import { DOCUMENT_SELECT, documentRow, loadInvoiceSettings } from "@/lib/clm/contract-documents-server"
import { paymentTermsOf } from "@/lib/clm/contract-billing"
import { NON_COUNTING_INVOICE_STATUSES } from "@/lib/clm/contract-money"
import { contractPartsOf, type ContractPartsView } from "@/lib/clm/contract-parts-server"
import {
  PACK_PAYMENT_DAYS,
  defaultActDate,
  isoDay,
  packDocumentLines,
  packStatusRefusal,
  netPriceForGross,
  packValueLineName,
  type PackChoice,
  type PackLine,
} from "@/lib/clm/document-pack"

const CONTRACT_SELECT = {
  id: true,
  title: true,
  contractNumber: true,
  status: true,
  currency: true,
  valueAmount: true,
  endDate: true,
  dealId: true,
  companyId: true,
  contactId: true,
  startDate: true,
  createdAt: true,
  company: { select: { name: true } },
  contact: { select: { fullName: true } },
} as const

/** What the contract already has of the pack: a protocol that is not cancelled, an invoice that counts. */
async function existing(db: Prisma.TransactionClient | typeof prisma, orgId: string, contractId: string) {
  const [protocols, invoices] = await Promise.all([
    db.contractDocument.count({ where: { organizationId: orgId, contractId, kind: "price_protocol", status: { not: "cancelled" } } }),
    db.invoice.count({ where: { organizationId: orgId, contractId, status: { notIn: [...NON_COUNTING_INVOICE_STATUSES] } } }),
  ])
  return { protocol: protocols > 0, invoice: invoices > 0 }
}

export interface PackDefaults {
  /** `amount`: the contract's amount, VAT included — the dialog holds the invoice against it. */
  contract: { id: string; contractNumber: string; title: string; status: string; currency: string; amount: number | null }
  /** A closed contract gets no pack; the screen does not offer it. */
  refusal: "CONTRACT_CLOSED" | null
  /** What the contract already has: the pack makes only what it does not. */
  exists: { protocol: boolean; invoice: boolean }
  /** The lines to start from: the deal's products, else one line for the contract's value. */
  lines: PackLine[]
  /** The deal's lines again — «Взять из сделки» puts them back; null without a deal or its products. */
  dealLines: PackLine[] | null
  vatRate: number
  paymentDays: number
  /** `YYYY-MM-DD`: the day the act would carry. */
  actDate: string
  today: string
  /**
   * The contract is in two parts — its Əlavə №1 is in sections (src/lib/clm/contract-parts-server.ts): the pack makes
   * only the advance's invoice, and the dialog says what comes after. Null — the usual pack.
   */
  parts: ContractPartsView | null
}

const asPackLine = (line: DocumentLine): PackLine => ({ productId: line.productId, name: line.name, unit: line.unit, quantity: line.quantity ?? 1, unitPrice: line.unitPrice })

export async function packDefaults(orgId: string, contractId: string, now: Date = new Date()): Promise<PackDefaults | null> {
  const contract = await prisma.contract.findFirst({ where: { id: contractId, organizationId: orgId }, select: CONTRACT_SELECT })
  if (!contract) return null
  const [has, settings, dealItems, parts] = await Promise.all([
    existing(prisma, orgId, contractId),
    loadInvoiceSettings(orgId),
    contract.dealId
      ? prisma.dealLineItem.findMany({
          where: { organizationId: orgId, dealId: contract.dealId },
          orderBy: { sortOrder: "asc" },
          select: { productId: true, name: true, quantity: true, unitPrice: true, discountPct: true, product: { select: { unit: true } } },
        })
      : Promise.resolve([]),
    contractPartsOf(orgId, contract),
  ])
  const dealLines = dealItems.length > 0 ? linesFromDeal(dealItems).map(asPackLine) : null
  const value = toNumber(contract.valueAmount)
  // The contract's amount includes VAT; the line's price does not (netPriceForGross).
  const valueLine: PackLine = {
    productId: null,
    name: packValueLineName(contract.title, contract.contractNumber, [contract.company?.name, contract.contact?.fullName]),
    unit: null,
    quantity: 1,
    unitPrice: value && value > 0 ? netPriceForGross(value, settings.defaultVatRate) : 0,
  }
  return {
    contract: { id: contract.id, contractNumber: contract.contractNumber, title: contract.title, status: contract.status, currency: contract.currency, amount: value && value > 0 ? value : null },
    refusal: packStatusRefusal(contract.status),
    exists: has,
    lines: dealLines ?? [valueLine],
    dealLines,
    vatRate: settings.defaultVatRate,
    paymentDays: PACK_PAYMENT_DAYS,
    actDate: isoDay(defaultActDate(now)),
    today: isoDay(now),
    parts,
  }
}

export type PackRefusal = "NOT_FOUND" | "CONTRACT_CLOSED" | "DOCUMENTS_EXIST" | "USE_ADVANCE"

export interface PackMade {
  protocol: ReturnType<typeof documentRow> | null
  invoice: { id: string; invoiceNumber: string; totalAmount: number; currency: string; dueDate: string | null } | null
  act: ReturnType<typeof documentRow> | null
}

/**
 * Makes the chosen documents. The caller has checked who may (contracts:write; for an invoice and an act also
 * invoices:write and the Finance module) and that the choice and the lines pass `packProblem`.
 */
export async function makeDocumentPack(
  orgId: string,
  input: { contractId: string; userId: string | null; choice: PackChoice; lines: PackLine[]; actDate?: Date | null },
  now: Date = new Date(),
): Promise<{ ok: true; made: PackMade } | { ok: false; code: PackRefusal; exists?: { protocol: boolean; invoice: boolean } }> {
  const contract = await prisma.contract.findFirst({ where: { id: input.contractId, organizationId: orgId }, select: CONTRACT_SELECT })
  if (!contract) return { ok: false, code: "NOT_FOUND" }
  const settings = await loadInvoiceSettings(orgId)
  // A line keeps its product only when it is a product of this organization, as the document's own PUT does
  // (…/documents/[docId]): the id comes from the request, and a foreign one was written into the protocol and the
  // invoice — the invoice item's link reads the other organization's product by id.
  const asked = packDocumentLines(input.lines)
  const productIds = [...new Set(asked.map((line) => line.productId).filter((id): id is string => Boolean(id)))]
  const ownProducts = productIds.length
    ? new Set(
        (await prisma.product.findMany({ where: { organizationId: orgId, id: { in: productIds } }, select: { id: true } })).map(
          (product: { id: string }) => product.id,
        ),
      )
    : new Set<string>()
  const lines = asked.map((line) => ({ ...line, productId: line.productId && ownProducts.has(line.productId) ? line.productId : null }))
  const vatRate = settings.defaultVatRate
  const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()))
  const actDate = input.actDate ?? defaultActDate(now)
  const { choice } = input

  const result = await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
    await tx.$queryRaw`SELECT id FROM "contracts" WHERE id = ${contract.id} AND "organizationId" = ${orgId} FOR UPDATE`
    // Read again under the lock: the status may have moved, and a second press finds the first one's documents.
    const fresh: { status: string } | null = await tx.contract.findFirst({ where: { id: contract.id, organizationId: orgId }, select: { status: true } })
    if (!fresh) return { refused: "NOT_FOUND" as const }
    if (packStatusRefusal(fresh.status)) return { refused: "CONTRACT_CLOSED" as const }
    const has = await existing(tx, orgId, contract.id)
    if ((choice.protocol && has.protocol) || (choice.invoice && has.invoice)) return { refused: "DOCUMENTS_EXIST" as const, exists: has }
    // A contract in two parts is invoiced by its Əlavə №1's own order — the advance, the monthly invoices, the rest of
    // the one-time part: one invoice of every line would mix them (owner 2026-12-08).
    if (choice.invoice && (await contractPartsOf(orgId, contract, tx))) return { refused: "USE_ADVANCE" as const }

    const numberOf = async (kind: "price_protocol" | "acceptance_act") =>
      nextNumber(
        (await tx.contractDocument.findMany({ where: { organizationId: orgId, contractId: contract.id, kind }, select: { number: true } })).map(
          (row: { number: number }) => row.number,
        ),
      )
    const documentLines = (documentLinesIn: DocumentLine[]) =>
      documentLinesIn.map((line, position) => ({
        organizationId: orgId,
        position,
        productId: line.productId,
        name: line.name,
        unit: line.unit,
        quantity: line.quantity,
        unitPrice: line.unitPrice,
        amount: lineAmount(line),
      }))

    let protocol: Record<string, unknown> | null = null
    if (choice.protocol) {
      protocol = await tx.contractDocument.create({
        data: {
          organizationId: orgId,
          contractId: contract.id,
          kind: "price_protocol",
          number: await numberOf("price_protocol"),
          status: "draft",
          documentDate: today,
          validFrom: today,
          validTo: contract.endDate,
          currency: contract.currency,
          vatRate,
          ...documentTotals(lines, vatRate),
          createdBy: input.userId,
          lines: { create: documentLines(lines) },
        },
        select: DOCUMENT_SELECT,
      })
    }

    let invoice: { id: string; invoiceNumber: string; totalAmount: unknown; currency: string; dueDate: Date | null } | null = null
    if (choice.invoice) {
      const items = lines.map((line, index) => {
        const quantity = line.quantity ?? 1
        return {
          productId: line.productId ?? undefined,
          name: line.name,
          description: line.unit ?? undefined,
          quantity,
          unitPrice: new Prisma.Decimal(line.unitPrice),
          discount: 0,
          taxRate: null,
          total: new Prisma.Decimal(calculateItemTotal({ quantity, unitPrice: line.unitPrice, discount: 0 })),
          sortOrder: index,
        }
      })
      const totals = calculateInvoiceTotals(
        lines.map((line) => ({ quantity: line.quantity ?? 1, unitPrice: line.unitPrice, discount: 0 })),
        "percentage",
        0,
        vatRate,
        vatRate > 0,
      )
      const due = paymentTermsOf(PACK_PAYMENT_DAYS)
      const issueDate = new Date(now)
      invoice = await tx.invoice.create({
        data: {
          reminderPlan: await planForNewInvoice(orgId),
          organizationId: orgId,
          invoiceNumber: await generateInvoiceNumber(orgId, tx),
          title: contract.title,
          status: "draft",
          contractId: contract.id,
          companyId: contract.companyId ?? undefined,
          dealId: contract.dealId ?? undefined,
          contactId: contract.contactId ?? undefined,
          currency: contract.currency,
          subtotal: new Prisma.Decimal(totals.subtotal),
          discountType: "percentage",
          discountValue: new Prisma.Decimal(0),
          discountAmount: new Prisma.Decimal(0),
          taxRate: vatRate,
          includeVat: vatRate > 0,
          taxAmount: new Prisma.Decimal(totals.taxAmount),
          totalAmount: new Prisma.Decimal(totals.totalAmount),
          paidAmount: new Prisma.Decimal(0),
          balanceDue: new Prisma.Decimal(totals.totalAmount),
          ...due,
          issueDate,
          dueDate: calculateDueDate(issueDate, due.paymentTerms, due.paymentTermsDays),
          contractNumber: contract.contractNumber,
          viewToken: crypto.randomUUID(),
          items: { create: items },
        },
        select: { id: true, invoiceNumber: true, totalAmount: true, currency: true, dueDate: true },
      })
    }

    let act: Record<string, unknown> | null = null
    if (choice.act && invoice) {
      // The act confirms the invoice: the same lines and prices, its VAT (src/lib/clm/contract-documents.ts `linesFromInvoice`).
      act = await tx.contractDocument.create({
        data: {
          organizationId: orgId,
          contractId: contract.id,
          kind: "acceptance_act",
          number: await numberOf("acceptance_act"),
          status: "draft",
          documentDate: actDate,
          invoiceId: invoice.id,
          currency: contract.currency,
          vatRate,
          ...documentTotals(lines, vatRate),
          createdBy: input.userId,
          lines: { create: documentLines(lines) },
        },
        select: DOCUMENT_SELECT,
      })
    }
    return { protocol, invoice, act }
  })

  if ("refused" in result) {
    return { ok: false, code: result.refused, ...("exists" in result ? { exists: result.exists } : {}) }
  }
  const made: PackMade = {
    protocol: result.protocol ? documentRow(result.protocol) : null,
    invoice: result.invoice
      ? {
          id: result.invoice.id,
          invoiceNumber: result.invoice.invoiceNumber,
          totalAmount: toNumber(result.invoice.totalAmount) ?? 0,
          currency: result.invoice.currency,
          dueDate: result.invoice.dueDate ? result.invoice.dueDate.toISOString() : null,
        }
      : null,
    act: result.act ? documentRow(result.act) : null,
  }
  logAudit(orgId, "create", "contract", contract.id, `document pack ${contract.contractNumber}`, {
    newValue: {
      pack: true,
      protocol: (made.protocol as { id?: string } | null)?.id ?? null,
      invoice: made.invoice?.id ?? null,
      act: (made.act as { id?: string } | null)?.id ?? null,
      lines: lines.length,
    },
    ...(input.userId ? { userId: input.userId } : {}),
  })
  return { ok: true, made }
}
