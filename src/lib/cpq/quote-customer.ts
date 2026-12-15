/**
 * Who a quote is for (owner 2026-12-07: «кп может быть и конкретному человеку и компании так как может
 * запросить физ лицо»).
 *
 * Until that day the customer field of a quote searched deals only. A person who had just written in
 * (a lead, a card in «Контакты», no deal yet) could not be chosen, the send panel had nobody's number to
 * offer, and the accepted quote made a contract with no counterparty. Now a quote names ONE of:
 *
 *  - a deal — as before; the customer is the deal's company and the deal's contact;
 *  - a company (`Quote.companyId`);
 *  - a person (`Quote.contactId`). A person of a company carries that company too — the quote is for
 *    the company and addressed to the person; a person with no company is a private customer, and the
 *    contract an accepted quote makes is a contract with that person.
 *
 * One at a time: naming a deal drops the company and the person, naming a company or a person drops the
 * deal (the table holds the same rule as `quotes_one_customer_check`). The typed «name for the PDF»
 * (`customerName`) stays what it was — an override of the printed name, whoever is chosen.
 *
 * Everything that names the customer — the card, the PDF, the customer's page, the send panel, the
 * contract — reads it through this file, so a quote cannot be «for the company» on one screen and «for
 * nobody» on the next.
 */
import type { Prisma } from "@prisma/client"

export type QuoteCustomerKind = "deal" | "company" | "person"

/** What the readers load to name the customer. */
export const QUOTE_CUSTOMER_INCLUDE = {
  company: { select: { id: true, name: true } },
  contact: { select: { id: true, fullName: true } },
} satisfies Prisma.QuoteInclude

export interface QuoteCustomerNames {
  customerName?: string | null
  company?: { name?: string | null } | null
  contact?: { fullName?: string | null } | null
  deal?: { name?: string | null; company?: { name?: string | null } | null } | null
}

const said = (value: string | null | undefined): string | null => value?.trim() || null

/** The buyer in one line: the typed name, else the company, else the person, else the deal's company. */
export function quoteBuyerName(quote: QuoteCustomerNames): string | null {
  return said(quote.customerName) ?? said(quote.company?.name) ?? said(quote.contact?.fullName) ?? said(quote.deal?.company?.name)
}

/** The person a company's quote is addressed to. A private person is the buyer, not an addressee. */
export function quoteAddressee(quote: QuoteCustomerNames): string | null {
  return said(quote.company?.name) ? said(quote.contact?.fullName) : null
}

/** Which of the three the quote names, for the card's field. */
export function quoteCustomerKind(quote: { dealId?: string | null; companyId?: string | null; contactId?: string | null }): QuoteCustomerKind | null {
  if (quote.dealId) return "deal"
  if (quote.contactId) return "person"
  if (quote.companyId) return "company"
  return null
}

// ── What a save names ────────────────────────────────────────────────────────────────────────────────

export interface QuoteCustomerLinks {
  dealId: string | null
  companyId: string | null
  contactId: string | null
}

/** `undefined` — the request does not speak of it; `null` — «nobody». */
export interface QuoteCustomerInput {
  dealId?: string | null
  companyId?: string | null
  contactId?: string | null
}

export type QuoteCustomerRefusal =
  | { code: "CUSTOMER_AMBIGUOUS"; status: 400; error: string }
  | { code: "DEAL_NOT_FOUND" | "COMPANY_NOT_FOUND" | "CONTACT_NOT_FOUND"; status: 404; error: string }
  | { code: "CUSTOMER_READ_DENIED"; status: 403; error: string }

export type QuoteCustomerDecision =
  | { ok: true; links: QuoteCustomerLinks; changed: boolean }
  | ({ ok: false } & QuoteCustomerRefusal)

type CustomerDb = Pick<Prisma.TransactionClient, "deal" | "company" | "contact">

/**
 * What the quote's three links become. A request that repeats what the quote already holds changes
 * nothing and checks nothing — a person who has since moved to another company does not make an old
 * quote unsaveable. Whoever is NAMED anew must be this organization's, and visible to the role that
 * names them: an id is not a way to read a card the role cannot open.
 */
export async function resolveQuoteCustomer(
  db: CustomerDb,
  input: {
    organizationId: string
    existing: QuoteCustomerLinks
    named: QuoteCustomerInput
    may: { companies: boolean; contacts: boolean }
  },
): Promise<QuoteCustomerDecision> {
  const { organizationId, existing, named, may } = input
  const next: QuoteCustomerLinks = {
    dealId: named.dealId !== undefined ? named.dealId : existing.dealId,
    companyId: named.companyId !== undefined ? named.companyId : existing.companyId,
    contactId: named.contactId !== undefined ? named.contactId : existing.contactId,
  }
  if (next.dealId === existing.dealId && next.companyId === existing.companyId && next.contactId === existing.contactId) {
    return { ok: true, links: existing, changed: false }
  }

  const newDeal = named.dealId && named.dealId !== existing.dealId ? named.dealId : null
  const newContact = named.contactId && named.contactId !== existing.contactId ? named.contactId : null
  const newCompany = named.companyId && named.companyId !== existing.companyId ? named.companyId : null

  if (named.dealId && (named.companyId || named.contactId)) {
    return { ok: false, code: "CUSTOMER_AMBIGUOUS", status: 400, error: "A quote is for a deal, or for a company or a person — not both" }
  }

  if (newDeal) {
    const deal = await db.deal.findFirst({ where: { id: newDeal, organizationId }, select: { id: true } })
    if (!deal) return { ok: false, code: "DEAL_NOT_FOUND", status: 404, error: "Deal not found in this tenant" }
    return { ok: true, links: { dealId: deal.id, companyId: null, contactId: null }, changed: true }
  }

  if (newContact) {
    if (!may.contacts) return { ok: false, code: "CUSTOMER_READ_DENIED", status: 403, error: "Forbidden" }
    const contact = await db.contact.findFirst({ where: { id: newContact, organizationId }, select: { id: true, companyId: true } })
    if (!contact) return { ok: false, code: "CONTACT_NOT_FOUND", status: 404, error: "Contact not found in this tenant" }
    // The person's company is read from the person's own card, whatever the request says beside it.
    return { ok: true, links: { dealId: null, companyId: contact.companyId ?? null, contactId: contact.id }, changed: true }
  }

  if (newCompany) {
    if (!may.companies) return { ok: false, code: "CUSTOMER_READ_DENIED", status: 403, error: "Forbidden" }
    const company = await db.company.findFirst({ where: { id: newCompany, organizationId }, select: { id: true } })
    if (!company) return { ok: false, code: "COMPANY_NOT_FOUND", status: 404, error: "Company not found in this tenant" }
    // A company named alone: whoever was on the quote before is not this company's addressee.
    return { ok: true, links: { dealId: null, companyId: company.id, contactId: null }, changed: true }
  }

  // Nobody new — something was taken off.
  return { ok: true, links: next, changed: true }
}

// ── Who to write to, and who the contract is with ────────────────────────────────────────────────────

/**
 * The person the send panel offers: the quote's own person, else the deal's contact, else the company's
 * contact when the company has exactly one — with several, nobody is guessed and the sender types.
 */
export async function quoteRecipientContactId(
  db: Pick<Prisma.TransactionClient, "contact">,
  input: { organizationId: string; contactId: string | null; companyId: string | null; deal?: { contactId: string | null; companyId?: string | null } | null },
): Promise<string | null> {
  const direct = input.contactId ?? input.deal?.contactId ?? null
  if (direct) return direct
  const companyId = input.companyId ?? input.deal?.companyId ?? null
  if (!companyId) return null
  const people = await db.contact.findMany({
    where: { organizationId: input.organizationId, companyId, isActive: true },
    select: { id: true },
    orderBy: { createdAt: "asc" },
    take: 2,
  })
  return people.length === 1 ? people[0].id : null
}

// ── What the card's «Customer» field holds ───────────────────────────────────────────────────────────

/** One row of the field's list, and the field's own value. */
export interface QuoteCustomerChoice {
  kind: QuoteCustomerKind
  id: string
  /** What the field shows: the company, the person, or — for a deal — its company (else its name). */
  label: string
  /** Beside it: a person's company, a deal's name. */
  detail: string | null
  /** The company itself, a person's own company, or a deal's: what the VAT of a new quote is decided by. */
  companyId: string | null
}

/** The field's value on a loaded quote. */
export function quoteCustomerChoiceOf(quote: {
  deal?: { id: string; name: string; company?: { name: string } | null } | null
  company?: { id: string; name: string } | null
  contact?: { id: string; fullName: string } | null
}): QuoteCustomerChoice | null {
  if (quote.deal) return { kind: "deal", id: quote.deal.id, label: quote.deal.company?.name ?? quote.deal.name, detail: quote.deal.name, companyId: null }
  if (quote.contact) return { kind: "person", id: quote.contact.id, label: quote.contact.fullName, detail: quote.company?.name ?? null, companyId: quote.company?.id ?? null }
  if (quote.company) return { kind: "company", id: quote.company.id, label: quote.company.name, detail: null, companyId: quote.company.id }
  return null
}

/** What a save sends for the field's value — always all three, so «nobody» is said too. */
export function quoteCustomerLinksOf(choice: QuoteCustomerChoice | null): QuoteCustomerLinks {
  if (!choice) return { dealId: null, companyId: null, contactId: null }
  if (choice.kind === "deal") return { dealId: choice.id, companyId: null, contactId: null }
  if (choice.kind === "person") return { dealId: null, companyId: choice.companyId, contactId: choice.id }
  return { dealId: null, companyId: choice.id, contactId: null }
}

/** The list the field's search answers with (`GET /api/v1/quotes/customers`); `null` — the group is not drawn. */
export interface QuoteCustomerSearch {
  companies: Array<{ id: string; name: string }> | null
  people: Array<{ id: string; fullName: string; company: { id: string; name: string } | null }> | null
  deals: Array<{ id: string; name: string; company: { id?: string; name: string } | null }> | null
}

/** The search's answer as the field's rows, group by group. */
export function quoteCustomerRows(found: QuoteCustomerSearch): Array<{ kind: QuoteCustomerKind; rows: QuoteCustomerChoice[] }> {
  return [
    { kind: "company" as const, rows: (found.companies ?? []).map((company) => ({ kind: "company" as const, id: company.id, label: company.name, detail: null, companyId: company.id })) },
    { kind: "person" as const, rows: (found.people ?? []).map((person) => ({ kind: "person" as const, id: person.id, label: person.fullName, detail: person.company?.name ?? null, companyId: person.company?.id ?? null })) },
    { kind: "deal" as const, rows: (found.deals ?? []).map((deal) => ({ kind: "deal" as const, id: deal.id, label: deal.company?.name ?? deal.name, detail: deal.name, companyId: deal.company?.id ?? null })) },
  ].filter((group) => group.rows.length > 0)
}
