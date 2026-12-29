import { prisma } from "@/lib/prisma"
import { checkPermission } from "@/lib/permissions"
import { hasModule } from "@/lib/modules"
import { documentTotals, PRICE_MODES } from "@/lib/erp/document-math"
import { DOCUMENT_LIMITS, DOCUMENT_PAGES, LINE_FORM, STOCK_DIRECTION, WITH_COUNTERPARTY, figuresOf, hasSums, type DocumentInput, type DocumentKind } from "@/lib/erp/documents"
import { readVatCalculation, warehouseStock, writeDocument } from "@/lib/erp/documents-store"
import { ratesOn } from "@/lib/erp/vat-rates-on"
import { ErpRefusal } from "@/lib/erp/legal-entity-store"
import { organizationNow } from "@/lib/erp/organization-clock"
import { mayWriteKind, rightsOf, seesSums } from "@/lib/erp/warehouse-rights"
import { z } from "zod"
import type { McpPerson } from "./person"
import { Refused, day, defineTool, line, lines, pickNamed, text } from "./write-kit"

/**
 * Stock documents, always as a draft: written, numbered, and not posted. No goods move and no entry is made until a
 * person presses «Провести» in the CRM. The opening stock and a stocktaking are filled from tables, not from here.
 */
const KINDS = ["receipt", "sale", "transfer", "surplus", "writeoff", "requisition"] as const satisfies readonly DocumentKind[]
const typeOf = (kind: DocumentKind) => `erp_document_${kind}`
export const STOCK_DRAFTS = KINDS.map((kind) => ({ type: typeOf(kind), page: DOCUMENT_PAGES[kind] }))

const asker = (person: McpPerson) => ({ orgId: person.orgId, role: person.role, erpProfile: person.session.erpProfile })
const mayWrite = (person: McpPerson, kind: DocumentKind) => mayWriteKind(rightsOf(asker(person)), kind)

type Item = { id: string; name: string; sku: string | null; unit: string | null }

/** One item by its id, name or article: nothing is written off that somebody guessed. */
async function itemOf(orgId: string, wanted: string): Promise<Item> {
  const goods = { organizationId: orgId, isActive: true, OR: [{ erpKind: null }, { erpKind: { not: "services" } }] }
  const select = { id: true, name: true, sku: true, unit: true }
  const byId: Item | null = await prisma.product.findFirst({ where: { ...goods, id: wanted }, select })
  if (byId) return byId
  const like = { contains: wanted.replace(/[\\%_]/g, "\\$&"), mode: "insensitive" }
  const same = { equals: wanted.replace(/[\\%_]/g, "\\$&"), mode: "insensitive" }
  const exact: Item[] = await prisma.product.findMany({ where: { AND: [goods, { OR: [{ name: same }, { sku: same }] }] }, select, take: 13 })
  const rows: Item[] = exact.length ? exact : await prisma.product.findMany({ where: { AND: [goods, { OR: [{ name: like }, { sku: like }] }] }, select, orderBy: { name: "asc" }, take: 13 })
  return pickNamed(rows, wanted, (row) => [row.name, row.sku], "item", (row) => `${row.name}${row.sku ? ` (${row.sku})` : ""}`)
}

const refusedAs = (error: unknown): never => {
  if (!(error instanceof ErpRefusal)) throw error
  const { line: at, field, problem } = error.more as { line?: number; field?: string; problem?: string }
  throw new Refused(`The CRM did not accept the document: ${[error.code, at && `line ${at}`, field, problem].filter(Boolean).join(", ")}.`)
}

const createStockDocument = defineTool({
  title: "Draw up a stock document", needs: { permission: "warehouse", section: "warehouse" },
  offered: (person) => hasModule(person.org, "warehouse") && KINDS.some((kind) => mayWrite(person, kind)),
  description: "Draw up a stock document as a draft: receipt (goods came from a supplier), sale (goods go to a customer), transfer (between warehouses), surplus (found), writeoff, requisition (given for use). It is not posted: the stock changes only when the person posts it in the CRM.",
  input: z.strictObject({
    kind: z.enum(KINDS), warehouse: line(200), toWarehouse: line(200).optional(), organization: line(200).optional(), counterpartyId: line(64).optional(),
    date: day.optional(), priceMode: z.enum(PRICE_MODES).optional(), basis: line(DOCUMENT_LIMITS.basis).optional(), comment: line(DOCUMENT_LIMITS.comment).optional(),
    lines: z.array(z.strictObject({ item: line(300), quantity: z.number().positive().max(999_999_999), price: z.number().min(0).max(999_999_999).optional() })).min(1).max(100),
  }),
  properties: {
    kind: { type: "string", enum: [...KINDS] }, warehouse: text("The warehouse's name; for a transfer — where from"), toWarehouse: text("For a transfer only: where to"),
    organization: text("The company's own legal entity; needed only when it has several"),
    counterpartyId: text("For a receipt the supplier, for a sale the customer: id from warehouse/counterparties or list_companies"),
    date: text("Day, YYYY-MM-DD; left out — now"), priceMode: { type: "string", enum: [...PRICE_MODES], description: "VAT on_top of the prices or in_sum; left out — as the company has set" },
    basis: text("Why, for a surplus or a writeoff"), comment: text("Comment"),
    lines: {
      type: "array", minItems: 1, maxItems: 100, description: "Goods. A receipt and a sale need the price of each",
      items: {
        type: "object", additionalProperties: false, required: ["item", "quantity"],
        properties: { item: text("The item's name, article or id"), quantity: { type: "number" }, price: { type: "number", description: "Price of one; only for a receipt, a sale or a surplus" } },
      },
    },
  },
  required: ["kind", "warehouse", "lines"],
  prepare: async (person, input) => {
    const { kind } = input
    const { orgId } = person
    const may = rightsOf(asker(person))
    if (!mayWriteKind(may, kind)) throw new Refused("This person may not write stock documents of this kind.")
    if ((kind === "transfer") !== Boolean(input.toWarehouse)) throw new Refused(kind === "transfer" ? "Ask where the goods go to and pass it as toWarehouse." : "toWarehouse is only for a transfer.")
    const withParty = WITH_COUNTERPARTY.includes(kind)
    if (withParty !== Boolean(input.counterpartyId)) throw new Refused(withParty ? "Ask who the other side is and pass counterpartyId." : "This kind of document has no counterparty.")
    if (input.basis && kind !== "surplus" && kind !== "writeoff") throw new Refused("basis is only for a surplus or a writeoff.")
    const sums = seesSums(may, kind)
    if (input.lines.some((one) => one.price !== undefined) && (!hasSums(kind) || !sums)) {
      throw new Refused(hasSums(kind) ? "Prices are not shown to this person: leave them out, the CRM takes them from the item's card." : "This kind of document has no prices.")
    }
    if (LINE_FORM[kind] === "vat" && sums && input.lines.some((one) => one.price === undefined)) throw new Refused("Ask the person for the price of each item.")

    type Named = { id: string; name: string }
    const [entities, warehouses, items, now] = await Promise.all([
      prisma.erpLegalEntity.findMany({ where: { organizationId: orgId }, select: { id: true, name: true }, orderBy: { name: "asc" } }) as Promise<Named[]>,
      prisma.erpWarehouse.findMany({ where: { organizationId: orgId }, select: { id: true, name: true }, orderBy: { name: "asc" } }) as Promise<Named[]>,
      Promise.all(input.lines.map((one) => itemOf(orgId, one.item))), organizationNow(orgId),
    ])
    const named = (rows: Named[], wanted: string, what: string) => pickNamed(rows, wanted, (row) => [row.name, row.id], what, (row) => row.name)
    if (!entities.length) throw new Refused("The company has no legal entity in «Склад» yet: it is set up in the CRM first.")
    if (!input.organization && entities.length > 1) throw new Refused(`Which organization is it for? There are: ${entities.map((one) => one.name).join("; ")}. Ask the person.`)
    const entity = input.organization ? named(entities, input.organization, "organization") : entities[0]
    const from = named(warehouses, input.warehouse, "warehouse")
    const to = input.toWarehouse ? named(warehouses, input.toWarehouse, "warehouse") : null
    if (to?.id === from.id) throw new Refused("The goods would go to the warehouse they are on.")
    if (input.counterpartyId && !checkPermission(person.role, "companies", "read")) throw new Refused("Companies are not open to this person.")
    const party: Named | null = input.counterpartyId ? await prisma.company.findFirst({ where: { organizationId: orgId, id: input.counterpartyId }, select: { id: true, name: true } }) : null
    if (input.counterpartyId && !party) throw new Refused("RECORD_NOT_FOUND")

    const date = input.date && input.date !== now.slice(0, 10) ? `${input.date}T12:00:00` : undefined
    const at = date ?? now
    const [mode, rates, held] = await Promise.all([
      input.priceMode ?? readVatCalculation(orgId), ratesOn(orgId, items.map((one) => one.id), at.slice(0, 10)),
      STOCK_DIRECTION[kind] === "in" ? null : warehouseStock(orgId, { legalEntityId: entity.id, warehouseId: from.id, at }, false),
    ])
    const figures = input.lines.map((one, index) => {
      if (!sums) return null
      const counted = figuresOf(kind, { quantity: String(one.quantity), price: one.price === undefined ? undefined : String(one.price), vatRate: rates.get(items[index].id) }, mode)
      if ("problem" in counted) throw new Refused(`Line ${index + 1} (${items[index].name}) cannot be counted: ${counted.problem}.`)
      return counted
    })
    const wanted = new Map<string, number>()
    items.forEach((item, index) => wanted.set(item.id, (wanted.get(item.id) ?? 0) + input.lines[index].quantity))
    const short = held ? [...wanted].flatMap(([itemId, quantity]) => {
      const there = held.filter((row) => row.itemId === itemId).reduce((sum, row) => sum + Number(row.quantity), 0)
      return there < quantity ? [`${items.find((item) => item.id === itemId)!.name}: ${there} there, ${quantity} asked`] : []
    }) : []
    const document: DocumentInput = {
      legalEntityId: entity.id, warehouseId: from.id, priceMode: mode, comment: input.comment ?? "", ...(date ? { date } : {}), ...(to ? { toWarehouseId: to.id } : {}),
      ...(party ? { counterpartyId: party.id } : {}), ...(input.basis ? { basis: input.basis } : {}),
      lines: input.lines.map((one, index) => ({ itemId: items[index].id, quantity: String(one.quantity), ...(one.price === undefined ? {} : { price: String(one.price) }) })),
    }
    const counted = figures.filter((one) => one !== null)
    const priced = hasSums(kind) && counted.length > 0 && input.lines.some((one) => one.price !== undefined)
    return {
      shown: lines({
        document: `${kind}, a draft: the stock does not change`, organization: entity.name, [to ? "from" : "warehouse"]: from.name, to: to?.name, [kind === "receipt" ? "supplier" : "customer"]: party?.name,
        date: input.date ?? "now",
        ...Object.fromEntries(items.map((item, index) => [`line ${index + 1}`, `${item.name} × ${input.lines[index].quantity}${item.unit ? ` ${item.unit}` : ""}${input.lines[index].price === undefined ? "" : ` at ${input.lines[index].price}`}`])),
        total: priced ? `${documentTotals(counted).total}${LINE_FORM[kind] === "vat" ? `, VAT ${mode === "on_top" ? "added on top" : "inside the prices"}` : ""}` : undefined,
        prices: hasSums(kind) && !sums ? "from the items' cards" : undefined, why: input.basis, comment: input.comment,
      }),
      warning: short.length ? `Not enough on the warehouse: ${short.join("; ")}. The draft can be written, posting it may be refused.` : undefined,
      payload: { kind, ...document },
      make: async () => {
        const card = await writeDocument(orgId, person.userId, kind, document, undefined, undefined, sums).catch(refusedAs)
        return { type: typeOf(kind), id: card.id, href: `${DOCUMENT_PAGES[kind]}/${card.id}` }
      },
    }
  },
})

export const STOCK_TOOLS = { create_stock_document: createStockDocument }
