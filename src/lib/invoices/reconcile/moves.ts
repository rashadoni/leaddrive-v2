/**
 * The invoices and payments an act of reconciliation is made of, read from the database, each customer and currency apart.
 * What a customer paid ahead is theirs as well: an advance the Bank keeps stands in the act beside the payments. Runs
 * inside the tenant scope of the route.
 */
import type { Prisma } from "@prisma/client"
import { foldText } from "@/lib/finance/money/money"
import { codeOf, OPEN_INVOICE_STATUSES } from "@/lib/finance/open-items"
import type { Move } from "@/lib/invoices/reconcile/rules"
import { sheetLanguage, type SheetLanguage } from "@/lib/invoices/sheet-words"
import { prisma } from "@/lib/prisma"
import { decimalToNumber } from "@/lib/prisma-decimal"

/** An invoice the customer has: a draft has not reached them, a cancelled one is no debt. */
const COUNTED = [...OPEN_INVOICE_STATUSES, "paid"]
const INVOICES_MAX = 40_000

export interface Customer {
  key: string; name: string; companyId: string | null; contactId: string | null
  email: string | null; voen: string | null; currency: string; language: SheetLanguage
  moves: Move[]
}

const dayOf = (date: Date) => date.toISOString().slice(0, 10)
const cents = (value: number) => Math.round(value * 100) / 100
const SELECT = {
  id: true, invoiceNumber: true, status: true, currency: true, totalAmount: true, balanceDue: true, issueDate: true, paidAt: true, recipientName: true, recipientEmail: true, voen: true, documentLanguage: true,
  company: { select: { id: true, name: true, email: true, voen: true } }, contact: { select: { id: true, fullName: true, email: true } },
  payments: { select: { id: true, amount: true, paymentDate: true } },
} satisfies Prisma.InvoiceSelect
type Stored = Prisma.InvoiceGetPayload<{ select: typeof SELECT }>

/** One customer of the list («c:…», «p:…», «n:…») as a condition on their invoices. */
function onlyOf(key: string): Prisma.InvoiceWhereInput {
  const id = key.slice(2)
  if (key.startsWith("c:")) return { companyId: id }
  if (key.startsWith("p:")) return { companyId: null, contactId: id }
  return { companyId: null, contactId: null, recipientName: id }
}

export interface Scope { own: string; language: unknown; /** The last day that counts. */ to: string; only?: string }

export async function customersOf(orgId: string, { own, language, to, only }: Scope): Promise<{ customers: Customer[]; truncated: boolean }> {
  const end = new Date(Date.parse(`${to}T00:00:00.000Z`) + 86_400_000)
  const [invoices, advances] = await Promise.all([
    prisma.invoice.findMany({
      where: { organizationId: orgId, status: { in: COUNTED }, OR: [{ issueDate: { lt: end } }, { payments: { some: { paymentDate: { lt: end } } } }], ...(only ? { AND: [onlyOf(only)] } : {}) },
      select: SELECT, orderBy: { issueDate: "desc" }, take: INVOICES_MAX + 1,
    }) as Promise<Stored[]>,
    prisma.bankLinePart.findMany({
      where: { organizationId: orgId, category: "advance", line: { direction: "in", bookedAt: { lt: end } } },
      select: { id: true, amount: true, registryEntry: { select: { counterpartyId: true, counterpartyName: true } }, line: { select: { bookedAt: true, currency: true } } }, take: 5_000,
    }) as unknown as Promise<{ id: string; amount: unknown; registryEntry: { counterpartyId: string | null; counterpartyName: string } | null; line: { bookedAt: Date; currency: string } }[]>,
  ])

  const found = new Map<string, Customer>()
  const customer = (key: string, currency: string, make: () => Omit<Customer, "key" | "currency" | "moves">): Customer => {
    const id = `${key}|${currency}`
    const known = found.get(id)
    if (known) return known
    const made = { key, currency, ...make(), moves: [] }
    found.set(id, made)
    return made
  }
  // The newest invoice comes first: the address and the language it went with are the customer's.
  for (const invoice of invoices.slice(0, INVOICES_MAX)) {
    const { company, contact } = invoice
    const typed = invoice.recipientName?.trim() ?? ""
    if (!company && !contact && !typed) continue
    const one = customer(company ? `c:${company.id}` : contact ? `p:${contact.id}` : `n:${typed}`, codeOf(invoice, own), () => ({
      name: company?.name ?? contact?.fullName ?? typed, companyId: company?.id ?? null, contactId: contact?.id ?? null,
      email: null, voen: company?.voen || invoice.voen || null, language: sheetLanguage(invoice.documentLanguage ?? language),
    }))
    one.email ??= invoice.recipientEmail?.trim() || contact?.email?.trim() || company?.email?.trim() || null
    const total = decimalToNumber(invoice.totalAmount)
    const issued = dayOf(invoice.issueDate)
    if (issued <= to && total > 0) one.moves.push({ id: invoice.id, day: issued, kind: "invoice", number: invoice.invoiceNumber, amount: cents(total) })
    let recorded = 0
    for (const payment of invoice.payments) {
      const amount = decimalToNumber(payment.amount)
      recorded += amount
      const day = dayOf(payment.paymentDate)
      if (day <= to && amount > 0) one.moves.push({ id: payment.id, day, kind: "payment", number: invoice.invoiceNumber, amount: cents(amount) })
    }
    // Marked «paid» by hand, before a payment had to be written: the money came, only its day is not known.
    const settled = invoice.status === "paid" ? total : total - decimalToNumber(invoice.balanceDue)
    const day = dayOf(invoice.paidAt ?? invoice.issueDate)
    if (settled - recorded >= 0.01 && day <= to) one.moves.push({ id: `undated:${invoice.id}`, day, kind: "payment", number: invoice.invoiceNumber, amount: cents(settled - recorded) })
  }

  const byName = new Map([...found.values()].map((one) => [`${foldText(one.name).trim()}|${one.currency}`, one]))
  for (const { id, amount, registryEntry: entry, line } of advances) {
    if (!entry) continue
    const currency = codeOf(line, own), name = entry.counterpartyName.trim()
    const key = entry.counterpartyId ? `c:${entry.counterpartyId}` : null
    // Whose it is by the company's card; without one — by the name as it is written.
    const one = (key ? found.get(`${key}|${currency}`) : byName.get(`${foldText(name).trim()}|${currency}`))
      ?? (only && only !== (key ?? `n:${name}`) ? null : customer(key ?? `n:${name}`, currency, () => ({ name, companyId: entry.counterpartyId, contactId: null, email: null, voen: null, language: sheetLanguage(language) })))
    one?.moves.push({ id, day: dayOf(line.bookedAt), kind: "advance", number: null, amount: cents(decimalToNumber(amount as never)) })
  }
  return { customers: [...found.values()], truncated: invoices.length > INVOICES_MAX }
}
