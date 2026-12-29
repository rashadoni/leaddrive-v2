/**
 * The deals, the quotes and the invoices of the CRM goods are kept for (ERP card 047f, rule B-622): the one file of «Склад» that reads them — their goods, their
 * names in a list, and whether the person asking may open them at all.
 */
import { prisma } from "@/lib/prisma"
import { fromUnits, SCALE, toUnits } from "@/lib/erp/document-math"
import type { ReserveSource } from "@/lib/erp/reserve"
import { invoicesOpen } from "@/lib/erp/sale-invoice-store"
import { rightsOf } from "@/lib/erp/warehouse-rights"
import { readerHasModule } from "@/lib/org-module-check"
import { checkPermission, type Role } from "@/lib/permissions"
import { orgRoleAccess } from "@/lib/role-access-server"
import { applyRecordFilter } from "@/lib/sharing-rules"

const units = (value: unknown) => toUnits(String(value ?? "0"), SCALE.quantity)
const text = (value: bigint) => fromUnits(value, SCALE.quantity)

export interface Asked { kind: ReserveSource; id: string; label: string; counterpartyId: string | null; counterparty: string; paid: boolean; items: { itemId: string; quantity: string; price: string | null }[] }
interface SourceLine { productId: string | null; quantity: unknown; unitPrice?: unknown; discountPct?: unknown }

/** The goods of a source; services and lines written by hand are not kept on a shelf. A quote's «по желанию» is not promised yet. */
export async function readAsked(orgId: string, kind: ReserveSource, id: string): Promise<Asked | null> {
  const company = { select: { name: true } }
  let head: { label: string; companyId: string | null; company: { name: string } | null; currency: string | null; paid: boolean; lines: SourceLine[] } | null = null
  if (kind === "deal") {
    const row = await prisma.deal.findFirst({ where: { organizationId: orgId, id }, select: { name: true, companyId: true, company, currency: true, lineItems: { orderBy: { sortOrder: "asc" }, select: { productId: true, quantity: true, unitPrice: true, discountPct: true } } } })
    if (row) head = { label: row.name, companyId: row.companyId, company: row.company, currency: row.currency, paid: false, lines: row.lineItems }
  } else if (kind === "quote") {
    const row = await prisma.quote.findFirst({ where: { organizationId: orgId, id }, select: { quoteNumber: true, companyId: true, company, currency: true, discountPct: true, deal: { select: { companyId: true, company } }, lineItems: { where: { optional: false }, orderBy: { sortOrder: "asc" }, select: { productId: true, quantity: true, unitPrice: true, lineDiscountPct: true } } } })
    if (row) head = { label: row.quoteNumber, companyId: row.companyId ?? row.deal?.companyId ?? null, company: row.company ?? row.deal?.company ?? null, currency: row.currency, paid: false, lines: row.lineItems.map((line: SourceLine & { lineDiscountPct?: unknown }) => ({ ...line, discountPct: 100 - (100 - Number(line.lineDiscountPct ?? 0)) * (1 - Number(row.discountPct ?? 0) / 100) })) }
  } else {
    const row = await prisma.invoice.findFirst({ where: { organizationId: orgId, id }, select: { invoiceNumber: true, companyId: true, company, currency: true, status: true, items: { orderBy: { sortOrder: "asc" }, select: { productId: true, quantity: true } } } })
    if (row) head = { label: row.invoiceNumber, companyId: row.companyId, company: row.company, currency: row.currency, paid: row.status === "paid", lines: row.items }
  }
  if (!head) return null
  const goods = new Map(((await prisma.product.findMany({
    where: { organizationId: orgId, id: { in: head.lines.flatMap((line) => line.productId ?? []) }, OR: [{ erpKind: null }, { erpKind: { not: "services" } }] }, select: { id: true },
  })) as { id: string }[]).map((one) => [one.id, true]))
  const sums = new Map<string, { quantity: bigint; price: string | null }>()
  for (const line of head.lines) {
    const quantity = Number(line.quantity)
    if (!line.productId || !goods.has(line.productId) || !(quantity > 0)) continue
    const price = head.currency === "AZN" && line.unitPrice != null ? (Number(line.unitPrice) * (1 - Number(line.discountPct ?? 0) / 100)).toFixed(SCALE.price) : null
    const own = sums.get(line.productId)
    sums.set(line.productId, { quantity: (own?.quantity ?? 0n) + units(quantity.toFixed(3)), price: own?.price ?? price })
  }
  return { kind, id, label: head.label, counterpartyId: head.companyId, counterparty: head.company?.name ?? "", paid: head.paid, items: [...sums].filter(([, one]) => one.quantity > 0n).map(([itemId, one]) => ({ itemId, quantity: text(one.quantity), price: one.price })) }
}

/** How a list calls them, by `<kind>|<id>`; an invoice says whether it is paid. */
export async function sourceNames(orgId: string, ids: Record<ReserveSource, string[]>): Promise<Map<string, { label: string; paid: boolean }>> {
  const [deals, quotes, invoices]: [{ id: string; name: string }[], { id: string; quoteNumber: string }[], { id: string; invoiceNumber: string; status: string }[]] = await Promise.all([
    ids.deal.length ? prisma.deal.findMany({ where: { organizationId: orgId, id: { in: ids.deal } }, select: { id: true, name: true } }) : [],
    ids.quote.length ? prisma.quote.findMany({ where: { organizationId: orgId, id: { in: ids.quote } }, select: { id: true, quoteNumber: true } }) : [],
    ids.invoice.length ? prisma.invoice.findMany({ where: { organizationId: orgId, id: { in: ids.invoice } }, select: { id: true, invoiceNumber: true, status: true } }) : [],
  ])
  return new Map([
    ...deals.map((one) => [`deal|${one.id}`, { label: one.name, paid: false }] as const), ...quotes.map((one) => [`quote|${one.id}`, { label: one.quoteNumber, paid: false }] as const),
    ...invoices.map((one) => [`invoice|${one.id}`, { label: one.invoiceNumber, paid: one.status === "paid" }] as const),
  ])
}

// Who may open them

interface Asker { orgId: string; userId: string; role: string; hiddenModules?: string[]; erpProfile?: string | null }

/** Whether this person may open the deal, the quote or the invoice goods are kept for: the warehouse does not show what its own section would not. */
export async function sourceOpen(auth: Asker, kind: ReserveSource, id: string): Promise<boolean> {
  if (kind === "invoice") return invoicesOpen(auth)
  const scope = kind === "deal" ? "deals" : "offers"
  if (!checkPermission(auth.role as Role, scope, "read", orgRoleAccess(auth.orgId)) || !(await readerHasModule(auth, "sales"))) return false
  if (kind === "quote") return true
  return Boolean(await prisma.deal.findFirst({ where: await applyRecordFilter(auth.orgId, auth.userId, auth.role, "deal", { organizationId: auth.orgId, id }), select: { id: true } }))
}
/** The names a list may say: a customer and goods — to whoever reads the warehouse, a deal, a quote and an invoice — to whoever reads them. */
export async function sourcesNamed(auth: Asker): Promise<Record<ReserveSource, boolean>> {
  const sales = await readerHasModule(auth, "sales"), access = orgRoleAccess(auth.orgId)
  return {
    deal: sales && checkPermission(auth.role as Role, "deals", "read", access), quote: sales && checkPermission(auth.role as Role, "offers", "read", access), invoice: await invoicesOpen(auth),
  }
}
export const mayKeep = (auth: Asker): boolean => rightsOf(auth).sell
