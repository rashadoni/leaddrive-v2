/**
 * What an accepted quote makes: its contract draft with the price protocol (Əlavə №1) — one rule for
 * both ways a quote is accepted, the manager's «Клиент согласился» in the CRM and the customer's own
 * «Согласен» on the quote's page (`/q/<token>`, src/lib/cpq/client-link.ts, owner 2026-12-06).
 *
 * Runs INSIDE the caller's transaction, the same one that flips the quote to `accepted`: a contract that
 * fails to be written rolls the acceptance back. `Contract.spawnedFromQuoteId @unique` is the physical
 * guarantee of one contract per quote — the second of two acceptances violates it and rolls back.
 *
 * Moved here from `src/app/api/v1/quotes/[id]/route.ts` as it was (see the history there for why each
 * step is what it is): counterparty from the quote's own company or person (src/lib/cpq/quote-customer.ts),
 * else the deal's company, else the one company named as the quote names its customer; the number the contract wizard would offer; the title from what was sold and to
 * whom; the term's last day; the protocol in the contract's two sections with the trial's first month
 * recorded as invoiced.
 */
import type { Prisma } from "@prisma/client"
import { buildSpawnedContractData, spawnedContractTitle } from "@/lib/cpq/spawn-contract"
import { quoteToProtocol, type AcceptedQuoteLine } from "@/lib/cpq/quote-to-protocol"
import { suggestContractNumber } from "@/lib/clm/contract-number"
import { freeContractNumber } from "@/lib/clm/contract-safety"
import { documentTotals, lineAmount } from "@/lib/clm/contract-documents"
import { recordMadeContract } from "@/lib/clm/contract-request-row"
import { organizationLocale } from "@/lib/ticketing/customer-locale"

type NumIn = number | string | { toString(): string } | null | undefined

export interface AcceptedQuoteInput {
  orgId: string
  quote: {
    id: string
    quoteNumber: string
    currency: string
    dealId: string | null
    /** Who the quote is for when no deal stands behind it. */
    companyId?: string | null
    contactId?: string | null
    customerName: string | null
  }
  lines: readonly AcceptedQuoteLine[]
  terms: {
    discountAmount?: NumIn
    discountPct?: NumIn
    monthlyDiscountPct?: NumIn
    yearlyDiscountPct?: NumIn
    vatPct?: NumIn
    termMonths?: number | null
    trialDays?: number | null
  }
  /** The quote's total as just persisted (`rollUpQuoteBlocks`). */
  rolledTotalAmount: string
  /** Who of ours pressed the button; null — the customer accepted on the quote's page. */
  userId: string | null
  now?: Date
}

/** A stored line as the protocol reads it. */
export function acceptedLineOf(line: {
  productId: string | null
  productName: string
  unit: string | null
  quantity: unknown
  billingPeriod: string
  optional: boolean
  priceOnRequest: boolean
  lineTotal: unknown
}): AcceptedQuoteLine {
  return {
    productId: line.productId,
    productName: line.productName,
    unit: line.unit,
    quantity: String(line.quantity),
    billingPeriod: line.billingPeriod,
    optional: line.optional,
    priceOnRequest: line.priceOnRequest,
    lineTotal: String(line.lineTotal),
  }
}

export async function spawnContractFromQuote(tx: Prisma.TransactionClient, input: AcceptedQuoteInput): Promise<{ id: string; contractNumber: string }> {
  const { orgId, quote } = input
  const now = input.now ?? new Date()
  // Org-guarded deal lookup — a stale dealId must never read another organization's company.
  const deal = quote.dealId
    ? await tx.deal.findFirst({
        where: { id: quote.dealId, organizationId: orgId },
        select: { companyId: true, company: { select: { name: true } } },
      })
    : null
  // The quote's own company and person, org-guarded like the deal: a stale id reads nobody else's card.
  const ownCompany = quote.companyId
    ? await tx.company.findFirst({ where: { id: quote.companyId, organizationId: orgId }, select: { id: true, name: true } })
    : null
  const ownPerson = quote.contactId
    ? await tx.contact.findFirst({ where: { id: quote.contactId, organizationId: orgId }, select: { id: true, fullName: true } })
    : null
  // Who the quote is for, as it names them: the typed name first (it is what the PDF prints), else its
  // own company, else its own person, else the deal's company. A quote that names nobody by a card
  // still gets its counterparty when the typed name is exactly one company of this organization.
  const customerName = quote.customerName?.trim() || ownCompany?.name || ownPerson?.fullName?.trim() || deal?.company?.name || null
  let companyId = ownCompany?.id ?? deal?.companyId ?? null
  // A private person — a person with no company behind them — is the counterparty themself, as in a
  // contract made with a person in the contract's own form (Contract.contactId, companyId empty).
  const personId = !companyId && ownPerson ? ownPerson.id : null
  if (!companyId && !personId && customerName) {
    const namesakes = await tx.company.findMany({
      where: { organizationId: orgId, name: { equals: customerName, mode: "insensitive" } },
      select: { id: true },
      take: 2,
    })
    if (namesakes.length === 1) companyId = namesakes[0].id
  }
  const organization = await tx.organization.findUnique({ where: { id: orgId }, select: { settings: true } })
  const contractData = buildSpawnedContractData({
    locale: organizationLocale(organization?.settings),
    organizationId: orgId,
    quote: { id: quote.id, quoteNumber: quote.quoteNumber, currency: quote.currency, dealId: quote.dealId },
    rolledTotalAmount: input.rolledTotalAmount,
    dealCompanyId: companyId,
    createdByUserId: input.userId,
  })
  // What the customer accepted, as the contract's own price protocol — Əlavə №1 in its two sections — so
  // the monthly invoice comes by itself once both are signed; and the contract's last day from the term.
  const protocol = quoteToProtocol({ lines: input.lines, ...input.terms }, now)
  const offered = await suggestContractNumber(tx, orgId, protocol.validFrom)
  const created = await tx.contract.create({
    data: {
      ...contractData,
      title: spawnedContractTitle(protocol.lines.map((line) => line.name), customerName) ?? contractData.title,
      ...(personId ? { contactId: personId } : {}),
      contractNumber: await freeContractNumber(tx, orgId, offered),
      startDate: protocol.validFrom,
      ...(protocol.endDate ? { endDate: protocol.endDate } : {}),
    },
    select: { id: true, contractNumber: true, title: true },
  })
  // «Müqavilələr» shows where the contract came from, as it does for every module that asks for one.
  await recordMadeContract(tx, orgId, { source: "quote", sourceId: quote.id, sourceKey: `quote:${quote.id}`, sourceNumber: quote.quoteNumber, side: "sell", title: created.title, companyId, partyName: customerName, amount: Number(input.rolledTotalAmount) || null, currency: quote.currency, contractId: created.id, requestedById: input.userId })
  if (protocol.lines.length > 0) {
    await tx.contractDocument.create({
      data: {
        organizationId: orgId,
        contractId: created.id,
        kind: "price_protocol",
        number: 1,
        status: "draft",
        documentDate: protocol.validFrom,
        validFrom: protocol.validFrom,
        validTo: protocol.endDate,
        currency: quote.currency,
        vatRate: protocol.vatRate,
        ...documentTotals(protocol.lines, protocol.vatRate),
        billingDay: protocol.billingDay,
        billedMonth: protocol.billedMonth,
        createdBy: input.userId,
        lines: {
          create: protocol.lines.map((line, position) => ({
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
    })
  }
  return created
}
