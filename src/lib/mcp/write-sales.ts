import { prisma } from "@/lib/prisma"
import { roleReadsCatalog } from "@/lib/permissions"
import { resolveOrgDefaultCurrency } from "@/lib/org-default-currency"
import { readPriceTiers, tierFor, type BillingPeriod } from "@/lib/products/offer"
import { createQuoteAnswer } from "@/lib/cpq/create-quote"
import { resolveQuoteLines, rollUpQuoteBlocks, type LineItemInput } from "@/lib/cpq/line-input"
import { vatForCustomer } from "@/lib/cpq/editor"
import { createInvoiceAnswer } from "@/lib/invoices/create-invoice"
import { calculateInvoiceTotals, calculateItemTotal } from "@/lib/invoice-calculations"
import { loadInvoiceSettings } from "@/lib/clm/contract-documents-server"
import { contractWizardAnswer, contractWizardStart } from "@/lib/clm/contract-wizard-server"
import { STARTER_NAMES } from "@/lib/clm/starter-templates"
import { z } from "zod"
import type { McpPerson } from "./person"
import { Refused, answered, day, defineTool, line, lines, money, number, pickNamed, recordOf, text } from "./write-kit"

/**
 * Quotes, invoices and contracts an assistant may draw up — drafts only (owner, 2026-12-23: «делай всё», with sending
 * and signing left to a button in the CRM). They are made by the same functions as the CRM's own forms.
 */

const id = line(64)
const currency = z.string().trim().regex(/^[A-Za-z]{3}$/).transform((value) => value.toUpperCase())
const CUSTOMER = {
  dealId: text("The deal's id, from a list"), companyId: text("The company's id, from a list"), contactId: text("The person's id, from a list — for a private person"),
}
const customerInput = { dealId: id.optional(), companyId: id.optional(), contactId: id.optional() }
const oneCustomer = (input: { dealId?: string; companyId?: string; contactId?: string }) => [input.dealId, input.companyId, input.contactId].filter(Boolean).length === 1
const ONE_CUSTOMER = "Name exactly one of dealId, companyId, contactId"

type Customer = { label: string; dealId?: string; companyId?: string; contactId?: string; currency?: string }

/** Whoever is named must be on this person's own list; a deal brings its company and contact. */
async function customerOf(person: McpPerson, input: { dealId?: string; companyId?: string; contactId?: string }): Promise<Customer> {
  if (input.dealId) {
    const name = await recordOf(person, "deal", input.dealId)
    const deal: { companyId: string | null; contactId: string | null; currency: string } | null =
      await prisma.deal.findFirst({ where: { id: input.dealId, organizationId: person.orgId }, select: { companyId: true, contactId: true, currency: true } })
    return { label: `deal: ${name}`, dealId: input.dealId, companyId: deal?.companyId ?? undefined, contactId: deal?.contactId ?? undefined, currency: deal?.currency }
  }
  if (input.companyId) return { label: `company: ${await recordOf(person, "company", input.companyId)}`, companyId: input.companyId }
  const name = await recordOf(person, "contact", input.contactId!)
  const contact: { companyId: string | null } | null = await prisma.contact.findFirst({ where: { id: input.contactId, organizationId: person.orgId }, select: { companyId: true } })
  return { label: `contact: ${name}`, contactId: input.contactId, companyId: contact?.companyId ?? undefined }
}

// ── Lines ────────────────────────────────────────────────────────────────

const lineInput = z.strictObject({
  product: line(200).optional(), name: line(200).optional(), quantity: z.number().finite().positive().max(1_000_000).optional(),
  unitPrice: z.number().finite().min(0).max(999_999_999).optional(), billing: z.enum(["once", "month", "year"]).optional(), optional: z.boolean().optional(),
}).refine((row) => Boolean(row.product) !== Boolean(row.name), "Each line has either product (from the catalog) or name (written by hand)")
  .refine((row) => Boolean(row.product) || row.unitPrice !== undefined, "A line written by hand needs unitPrice")
type LineInput = z.infer<typeof lineInput>

const LINES = (recurring: boolean) => ({
  type: "array", description: "What is offered. Prices are without VAT.",
  items: {
    type: "object", additionalProperties: false,
    properties: {
      product: text("A product's name from the catalog (find_products); its price is taken from there"), name: text("A line written by hand, instead of product"),
      quantity: number("How many; 1 if left out"), unitPrice: number("Price of one, without VAT; needed for a line written by hand"),
      ...(recurring ? { billing: { type: "string", enum: ["once", "month", "year"], description: "How it is paid" }, optional: { type: "boolean", description: "An extra the customer may add; enters no total" } } : {}),
    },
  },
})

type CatalogRow = {
  id: string; name: string; sku: string | null; price: number; currency: string; unit: string | null
  billingPeriod: string | null; priceMode: string; priceTiers: unknown; optionalInQuote: boolean; productType: string
}
const CATALOG = {
  id: true, name: true, sku: true, price: true, currency: true, unit: true, billingPeriod: true, priceMode: true, priceTiers: true, optionalInQuote: true, productType: true,
} as const
const catalogOf = (orgId: string): Promise<CatalogRow[]> =>
  prisma.product.findMany({ where: { organizationId: orgId, isActive: true }, select: CATALOG, orderBy: { name: "asc" }, take: 2000 })

type PricedLine = LineItemInput & { quantity: number; unitPrice: number }

async function pricedLines(person: McpPerson, rows: LineInput[], inMoney: string): Promise<PricedLine[]> {
  const asksCatalog = rows.some((row) => row.product)
  if (asksCatalog && !roleReadsCatalog(person.role)) throw new Refused("The catalog is not open to this person: write the line by hand, with its price.")
  const catalog = asksCatalog ? await catalogOf(person.orgId) : []
  return rows.map((row) => {
    const quantity = row.quantity ?? 1
    if (!row.product) return { productName: row.name!, quantity, unitPrice: row.unitPrice!, billingPeriod: row.billing ?? "once", optional: row.optional ?? false }
    const product = pickNamed(catalog, row.product, (one) => [one.name, one.sku], "products", (one) => one.name)
    const base = {
      productId: product.id, productName: product.name, sku: product.sku, unit: product.unit, quantity,
      billingPeriod: row.billing ?? ((product.billingPeriod as BillingPeriod | null) ?? "once"), optional: row.optional ?? product.optionalInQuote,
    }
    if (row.unitPrice !== undefined) return { ...base, unitPrice: row.unitPrice }
    if (product.priceMode === "on_request") throw new Refused(`«${product.name}» has no price of its own. Ask the person for it and pass unitPrice.`)
    if (product.currency !== inMoney) throw new Refused(`«${product.name}» is priced in ${product.currency}, and this is in ${inMoney}. Ask the person for the price in ${inMoney} and pass unitPrice.`)
    const tiers = product.priceMode === "tiered" ? readPriceTiers(product.priceTiers) : null
    return { ...base, unitPrice: tiers ? tierFor(tiers, quantity).price : product.price, ...(tiers ? { priceTiers: tiers } : {}) }
  })
}

const PERIOD = { once: "", month: " a month", year: " a year" }
const shownLines = (rows: PricedLine[], inMoney: string) => Object.fromEntries(rows.map((row, index) => [
  `line ${index + 1}`, `${row.productName} — ${row.quantity} × ${money(row.unitPrice, inMoney)}${PERIOD[row.billingPeriod ?? "once"]}${row.optional ? " (an extra, in no total)" : ""}`,
]))

/** Read by `find_products` (src/lib/mcp/tools.ts). */
export async function findProducts(person: McpPerson, search: string | undefined) {
  const wanted = search?.trim().toLocaleLowerCase("az")
  const rows = (await catalogOf(person.orgId)).filter((row) => !wanted || [row.name, row.sku ?? ""].some((name) => name.toLocaleLowerCase("az").includes(wanted)))
  return {
    total: rows.length,
    products: rows.slice(0, 50).map((row) => ({
      name: row.name, sku: row.sku, unit: row.unit, paid: row.billingPeriod ?? "once", currency: row.currency,
      price: row.priceMode === "on_request" ? "by agreement" : row.priceMode === "tiered" ? readPriceTiers(row.priceTiers) ?? row.price : row.price,
    })),
  }
}

// ── Quote ────────────────────────────────────────────────────────────────

const createQuote = defineTool({
  title: "Draw up a quote", needs: { permission: "offers", section: "sales" },
  description: "Draw up a quote (commercial offer) as a draft, for a deal, a company or a person. It is not sent: the person sends it from the CRM.",
  input: z.strictObject({
    ...customerInput, lines: z.array(lineInput).min(1).max(50), currency: currency.optional(), validUntil: day.optional(),
    vatPct: z.number().min(0).max(100).optional(), termMonths: z.number().int().min(1).max(120).optional(), notes: line(5000).optional(),
  }).refine(oneCustomer, ONE_CUSTOMER),
  properties: {
    ...CUSTOMER, lines: LINES(true), currency: text("Three letters; left out — the deal's or the company's own"), validUntil: text("The last day the offer holds, YYYY-MM-DD"),
    vatPct: number("VAT on top, percent; left out — as the CRM does: 18 for a company, none for a private person"), termMonths: number("For how many months, when something is paid monthly"),
    notes: text("A note the customer will read in the quote"),
  },
  required: ["lines"],
  prepare: async (person, input, now) => {
    const customer = await customerOf(person, input)
    const inMoney = input.currency ?? customer.currency ?? await resolveOrgDefaultCurrency(person.orgId)
    const rows = await pricedLines(person, input.lines, inMoney)
    const kind = input.dealId ? "deal" : input.companyId ? "company" : "person"
    const vatPct = input.vatPct ?? Number(vatForCustomer({ kind, companyId: customer.companyId ?? null }) || 0)
    const payload = {
      ...(input.dealId ? { dealId: input.dealId } : input.companyId ? { companyId: input.companyId } : { contactId: input.contactId }),
      currency: inMoney, vatPct, termMonths: input.termMonths ?? null, notes: input.notes ?? null,
      validUntil: input.validUntil ? `${input.validUntil}T00:00:00.000Z` : null, lineItems: rows,
    }
    const { totalAmount, blocks } = rollUpQuoteBlocks(resolveQuoteLines(rows), payload)
    return {
      shown: lines({
        "quote for": customer.label, ...shownLines(rows, inMoney), VAT: vatPct ? `${vatPct}% on top` : "none",
        total: `${money(Number(totalAmount), inMoney)}${blocks.hasRecurring ? ` over ${blocks.countedMonths} months` : ""}${vatPct ? ", VAT included" : ""}`,
        "valid until": input.validUntil, note: input.notes, state: "a draft, not sent",
      }),
      warning: input.validUntil && input.validUntil < now.toISOString().slice(0, 10) ? "The last day is already past." : undefined,
      payload,
      make: async (actor) => {
        const { quote } = await answered(await createQuoteAnswer(payload, { orgId: person.orgId, userId: person.userId, role: actor.role })) as { quote: { id: string } }
        return { type: "quote", id: quote.id, href: `/quotes/${quote.id}` }
      },
    }
  },
})

// ── Invoice ──────────────────────────────────────────────────────────────

const createInvoice = defineTool({
  title: "Draw up an invoice", needs: { permission: "invoices", section: "finance" },
  description: "Draw up an invoice as a draft, for a deal, a company or a person. It is not sent: the person sends it from the CRM.",
  input: z.strictObject({
    ...customerInput, title: line(200), lines: z.array(lineInput).min(1).max(50), currency: currency.optional(), dueDate: day.optional(), withVat: z.boolean().optional(), notes: line(5000).optional(),
  }).refine(oneCustomer, ONE_CUSTOMER).refine((input) => input.lines.every((row) => !row.billing && !row.optional), "An invoice has no monthly or optional lines"),
  properties: {
    ...CUSTOMER, title: text("What the invoice is for, one line"), lines: LINES(false), currency: text("Three letters; left out — the deal's or the company's own"),
    dueDate: text("Pay by, YYYY-MM-DD; left out — in 30 days"), withVat: { type: "boolean", description: "VAT on top, at the company's rate; left out — yes when the company has a rate" }, notes: text("A note on the invoice"),
  },
  required: ["title", "lines"],
  prepare: async (person, input, now) => {
    const customer = await customerOf(person, input)
    const inMoney = input.currency ?? customer.currency ?? await resolveOrgDefaultCurrency(person.orgId)
    const rows = await pricedLines(person, input.lines, inMoney)
    const rate = (await loadInvoiceSettings(person.orgId)).defaultVatRate
    const includeVat = rate > 0 && (input.withVat ?? true)
    if (input.withVat && rate === 0) throw new Refused("The company's VAT rate is 0: it is set in Settings → Invoices.")
    const items = rows.map((row, sortOrder) => ({ productId: row.productId ?? null, name: row.productName, quantity: row.quantity, unitPrice: row.unitPrice, discount: 0, sortOrder }))
    const totals = calculateInvoiceTotals(items, "percentage", 0, rate, includeVat)
    if (items.some((item) => calculateItemTotal(item) < 0) || totals.totalAmount <= 0) throw new Refused("The invoice comes to nothing: check the prices.")
    const to: { name: string; voen: string | null; email: string | null; address: string | null } | null = customer.companyId
      ? await prisma.company.findFirst({ where: { id: customer.companyId, organizationId: person.orgId }, select: { name: true, voen: true, email: true, address: true } }) : null
    const contact: { fullName: string; email: string | null } | null = !to && customer.contactId
      ? await prisma.contact.findFirst({ where: { id: customer.contactId, organizationId: person.orgId }, select: { fullName: true, email: true } }) : null
    const payload = {
      title: input.title, status: "draft", currency: inMoney, companyId: customer.companyId ?? null, contactId: customer.contactId ?? null, dealId: customer.dealId ?? null,
      taxRate: rate, includeVat, dueDate: input.dueDate ?? null, notes: input.notes ?? null, items,
      recipientName: to?.name ?? contact?.fullName ?? null, recipientEmail: to?.email ?? contact?.email ?? null, billingAddress: to?.address ?? null, voen: to?.voen ?? null,
    }
    return {
      shown: lines({
        "invoice for": customer.label, title: input.title, ...shownLines(rows, inMoney), VAT: includeVat ? `${money(totals.taxAmount, inMoney)} (${Math.round(rate * 10000) / 100}%)` : "none",
        total: money(totals.totalAmount, inMoney), "pay by": input.dueDate ?? "30 days from today", note: input.notes, state: "a draft, not sent",
      }),
      warning: input.dueDate && input.dueDate < now.toISOString().slice(0, 10) ? "The day to pay by is already past." : undefined,
      payload,
      make: async () => {
        const { data } = await answered(await createInvoiceAnswer(payload, person.orgId)) as { data: { id: string } }
        return { type: "invoice", id: data.id, href: `/invoices/${data.id}` }
      },
    }
  },
})

// ── Contract ─────────────────────────────────────────────────────────────

type WizardStart = {
  ourBanks: Array<{ id: string }>
  templates: Array<{ id: string; name: string }>
  starters: Array<{ key: string; name: string }>
  company: { name: string; voen: string | null; address: string | null; director: string | null; email: string | null; bank?: Record<string, string | null> } | null
}
type WizardPreview = {
  missing: string[]; asked: Array<{ name: string; label?: string; description?: string }>
  company: { fields: string[] } | null
  terms: { number: string; date: string; endDate: string | null; amount: number | null; currency: string }
}

const CONTRACT_WORDS = {
  COMPANY_WRITE_DENIED: "The company card lacks something this contract would write into it, and this person may not change companies.",
  CONTRACT_NUMBER_TAKEN: "Another contract has just taken this number. Call again without `confirmation` for a new preview.",
}

const createContract = defineTool({
  title: "Draw up a contract", needs: { permission: "contracts", section: "contracts" },
  description: "Draw up a contract with a company as a draft, from one of the company's templates. Without the right template or answers it says what is there and what is still needed. It is not sent for signing: that is done in the CRM. A contract with a private person, or paid both at once and monthly, is made in the CRM.",
  input: z.strictObject({
    template: line(200), companyId: id, dealId: id.optional(), date: day.optional(), endDate: day.optional(), amount: z.number().finite().min(0).max(999_999_999_999).optional(),
    currency: currency.optional(), answers: z.record(z.string().max(100), z.union([z.string().max(5000), z.number(), z.boolean()])).optional(), title: line(255).optional(),
  }),
  properties: {
    template: text("The template's name; an unknown one is answered with the list"), companyId: text("The company's id, from a list"), dealId: text("The deal it belongs to, if any"),
    date: text("The contract's day, YYYY-MM-DD; today if left out"), endDate: text("The last day, YYYY-MM-DD; without it the contract has no end"),
    amount: number("The whole amount, VAT included"), currency: text("Three letters; left out — the deal's or the company's own"),
    answers: { type: "object", description: "Answers to the template's own questions, by the names the tool asked for", additionalProperties: { type: ["string", "number", "boolean"] } }, title: text("Its title; made up if left out"),
  },
  required: ["template", "companyId"],
  prepare: async (person, input, now) => {
    const caller = { orgId: person.orgId, userId: person.userId, role: person.role }
    const company = await recordOf(person, "company", input.companyId)
    const deal = input.dealId ? await recordOf(person, "deal", input.dealId) : undefined
    const start = (await answered(await contractWizardStart({ url: `https://crm.invalid/?company=${encodeURIComponent(input.companyId)}&lang=az` }, caller))).data as WizardStart
    if (!start.company) throw new Refused("RECORD_NOT_FOUND")
    const offered = [
      ...start.templates.map((one) => ({ templateId: one.id, starter: null as string | null, name: one.name, names: [one.name] })),
      ...start.starters.map((one) => ({ templateId: null as string | null, starter: one.key, name: one.name, names: [one.name, ...(STARTER_NAMES.find(({ key }) => key === one.key)?.names ?? [])] })),
    ]
    const template = pickNamed(offered, input.template, (one) => one.names, "contract templates", (one) => one.name)
    const { name, voen, address, director, email, bank } = start.company
    const request = (number: string | null) => ({
      templateId: template.templateId, starter: template.starter, companyId: input.companyId, dealId: input.dealId ?? null, lang: "az", ourBank: start.ourBanks[0]?.id ?? null, title: input.title,
      counterparty: { kind: "company", name, voen, address, director, email, bank: bank ?? undefined, saveBank: false },
      terms: { number, date: input.date ?? now.toISOString().slice(0, 10), endDate: input.endDate ?? null, amount: input.amount ?? null, currency: input.currency ?? null },
      typed: input.answers ?? {},
    })
    const seen = (await answered(await contractWizardAnswer({ ...request(null), preview: true }, caller, null))).data as WizardPreview
    if (seen.missing.length > 0) {
      const asked = new Map(seen.asked.map((one) => [one.name, one.description || one.label]))
      throw new Refused(`The template still needs: ${seen.missing.map((field) => asked.get(field) ? `${field} (${asked.get(field)})` : field).join("; ")}. Ask the person. The day, the end and the amount have their own fields; the rest goes into answers, by these names.`)
    }
    const { terms } = seen
    const payload = request(terms.number)
    return {
      shown: lines({
        "contract with": company, template: template.name, number: terms.number, date: terms.date, until: terms.endDate ?? "no end date",
        amount: terms.amount === null ? "not named" : money(terms.amount, terms.currency), deal, ...Object.fromEntries(Object.entries(input.answers ?? {}).map(([field, value]) => [field, String(value)])),
        "added to the company card": seen.company?.fields.join(", "), state: "a draft, not sent for signing",
      }),
      warning: "The text is made from the template. The person reads it in the CRM before anybody signs it.",
      payload,
      make: async (actor) => {
        const { data } = await answered(await contractWizardAnswer({ ...payload, preview: false }, { ...caller, role: actor.role }, null), CONTRACT_WORDS) as { data: { contract: { id: string } } }
        return { type: "contract", id: data.contract.id, href: `/contracts/${data.contract.id}` }
      },
    }
  },
})

export const SALES_TOOLS = { create_quote: createQuote, create_invoice: createInvoice, create_contract: createContract }
