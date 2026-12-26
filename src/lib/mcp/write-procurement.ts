import { prisma } from "@/lib/prisma"
import { checkPermission } from "@/lib/permissions"
import { resolveOrgDefaultCurrency } from "@/lib/org-default-currency"
import { canSeeProcurementCosts } from "@/lib/procurement/access"
import { procurementNumber } from "@/lib/procurement/numbering"
import { EDITABLE_STATUSES, MANUAL_TRANSITIONS, type PurchaseOrderStatus } from "@/lib/procurement/order-status"
import { orderLines, orderTotal } from "@/lib/procurement/orders"
import { SUPPLIER_CATEGORY } from "@/lib/procurement/suppliers"
import { z } from "zod"
import type { McpPerson } from "./person"
import { moduleOpen } from "./sections"
import { Refused, assigneeOf, changesOf, day, dayText, defineTool, fold, idOrNumber, line, lines, money, pastDay, pickNamed, recordOf, sendAsPerson, text } from "./write-kit"
import { nameOf } from "./write-records"

/**
 * Purchases: requests, suppliers, and orders to a supplier as drafts. Submitting an order for approval, approving it,
 * sending it to the supplier, receiving the goods and cancelling commit money or stock: they stay buttons of the CRM
 * (owner, 2026-12-26: no operations with money).
 */

const mayAsk = (person: McpPerson) => moduleOpen(person, "procurement") && checkPermission(person.role, "purchase-requests", "write")
const mayBuy = (person: McpPerson) => moduleOpen(person, "procurement") && checkPermission(person.role, "procurement", "write")
const need = (open: boolean) => { if (!open) throw new Refused("Purchases are not open to this person.") }

const WORDS: Record<string, string> = {
  STALE: "It has changed since it was shown. Call again without `confirmation`.",
  IN_PURCHASING: "Purchasing is already working on this request: they change it.",
}
const requestPage = (id: string) => ({ type: "purchase_request", id, href: `/procurement/requests/${id}` })
const orderPage = (id: string) => ({ type: "purchase_order", id, href: `/procurement/orders/${id}` })

const quantity = z.number().positive().max(1e9)
const asked = z.strictObject({ name: line(300), quantity, unit: line(40).optional(), note: line(1000).optional() })
const ASKED = {
  type: "array", minItems: 1, maxItems: 100, description: "What to buy",
  items: { type: "object", additionalProperties: false, required: ["name", "quantity"], properties: { name: text("What"), quantity: { type: "number" }, unit: text("Unit"), note: text("A remark to this line") } },
}
const priced = z.strictObject({ name: line(300), quantity, unit: line(40).optional(), price: z.number().min(0).max(1e12) })
const PRICED = {
  type: "array", minItems: 1, maxItems: 100, description: "What is ordered, with the supplier's price of one",
  items: { type: "object", additionalProperties: false, required: ["name", "quantity", "price"], properties: { name: text("What; as in the request, when there is one"), quantity: { type: "number" }, unit: text("Unit"), price: { type: "number", description: "Price of one" } } },
}
const numbered = (rows: string[]) => Object.fromEntries(rows.map((row, index) => [`line ${index + 1}`, row]))
const askedLine = (one: { name: string; quantity: number; unit?: string | null; note?: string | null }) => `${one.name} × ${one.quantity}${one.unit ? ` ${one.unit}` : ""}${one.note ? ` (${one.note})` : ""}`

// ── Requests ─────────────────────────────────────────────────────────────

type Request = { id: string; seq: number; title: string; status: string; dealId: string | null; neededBy: Date | null; note: string | null; assignedToId: string | null; updatedAt: Date; items: Array<{ id: string; name: string; dealLineItemId: string | null }> }
async function requestOf(orgId: string, wanted: string): Promise<Request> {
  const row: Request | null = await prisma.purchaseRequest.findFirst({
    where: { organizationId: orgId, ...idOrNumber(wanted, "PR") },
    select: { id: true, seq: true, title: true, status: true, dealId: true, neededBy: true, note: true, assignedToId: true, updatedAt: true, items: { select: { id: true, name: true, dealLineItemId: true }, orderBy: { sortOrder: "asc" } } },
  })
  if (!row) throw new Refused("RECORD_NOT_FOUND")
  return row
}

const createRequest = defineTool({
  title: "Create a purchase request", needs: { permission: "purchase-requests", section: "procurement" }, offered: mayAsk,
  description: "Ask purchasing to buy something, by hand or for a deal (then its own lines are taken when none are named). A draft unless submit is true; submitted, purchasing is notified.",
  input: z.strictObject({
    title: line(300).optional(), dealId: line(64).optional(), neededBy: day.optional(), note: line(4000).optional(), items: z.array(asked).min(1).max(100).optional(), submit: z.boolean().optional(),
  }).refine((input) => input.items || input.dealId, "Name what to buy, or the deal it is for"),
  properties: {
    title: text("What it is about, in one line"), dealId: text("The deal's id, from a list"), neededBy: text("By what day, YYYY-MM-DD"), note: text("A note for purchasing"),
    items: ASKED, submit: { type: "boolean", description: "true — send it to purchasing at once" },
  },
  required: [],
  prepare: async (person, input, now) => {
    need(mayAsk(person))
    const deal = input.dealId ? await recordOf(person, "deal", input.dealId) : undefined
    type Line = { id: string; name: string; quantity: unknown; product: { unit: string | null } | null }
    const own: Line[] = input.dealId && !input.items
      ? await prisma.dealLineItem.findMany({ where: { organizationId: person.orgId, dealId: input.dealId }, select: { id: true, name: true, quantity: true, product: { select: { unit: true } } }, orderBy: { sortOrder: "asc" } }) : []
    const items = input.items ?? own.map((one) => ({ dealLineItemId: one.id, name: one.name, quantity: Number(one.quantity), ...(one.product?.unit ? { unit: one.product.unit } : {}) }))
    if (!items.length) throw new Refused("The deal has no goods in it. Ask the person what to buy.")
    const title = input.title ?? deal ?? items[0].name
    const body = { title: title.slice(0, 300), items, submit: input.submit === true, ...(input.dealId ? { dealId: input.dealId } : {}), ...(input.neededBy ? { neededBy: input.neededBy } : {}), ...(input.note ? { note: input.note } : {}) }
    return {
      shown: lines({ request: body.title, state: body.submit ? "sent to purchasing" : "a draft: purchasing is not told", deal, ...numbered(items.map(askedLine)), "needed by": input.neededBy, note: input.note }),
      warning: pastDay(input.neededBy, now),
      payload: body,
      make: async () => {
        const { data } = await sendAsPerson(person, "POST", "/api/v1/procurement/requests", async () => (await import("@/app/api/v1/procurement/requests/route")).POST, { body, words: WORDS }) as { data: { id: string } }
        return requestPage(data.id)
      },
    }
  },
})

const updateRequest = defineTool({
  title: "Change a purchase request", needs: { permission: "purchase-requests", section: "procurement" }, offered: mayAsk,
  description: "Change a purchase request: title, day, note, its lines while it is a draft; send it to purchasing (submitted); for purchasing — take it into work (in_progress) or give it to a colleague. Closing and cancelling are done in the CRM.",
  input: z.strictObject({
    id: line(64), title: line(300).optional(), neededBy: day.optional(), note: line(4000).optional(), items: z.array(asked).min(1).max(100).optional(),
    status: z.enum(["submitted", "in_progress"]).optional(), assignee: line(200).optional(),
  }).refine((input) => Object.keys(input).length > 1, "Name at least one thing to change"),
  properties: {
    id: text("Its id or number, PR-0001"), title: text("What it is about"), neededBy: text("By what day, YYYY-MM-DD"), note: text("Replaces the old note"),
    items: { ...ASKED, description: "All the lines anew, only in a draft" }, status: { type: "string", enum: ["submitted", "in_progress"] }, assignee: text("Who buys it: a colleague's name or e-mail"),
  },
  required: ["id"],
  prepare: async (person, input, now) => {
    need(mayAsk(person))
    const row = await requestOf(person.orgId, input.id)
    const buyer = checkPermission(person.role, "procurement", "write")
    if (!buyer && (input.status === "in_progress" || input.assignee)) throw new Refused("Only purchasing takes a request into work or gives it to somebody.")
    if (!buyer && !["draft", "submitted"].includes(row.status)) throw new Refused(WORDS.IN_PURCHASING)
    if (["closed", "cancelled"].includes(row.status)) throw new Refused(`This request is ${row.status}: it is not changed any more.`)
    if (input.items && row.status !== "draft") throw new Refused("Its lines change only while it is a draft.")
    const from = { submitted: "draft", in_progress: "submitted" } as const
    if (input.status && input.status !== row.status && from[input.status] !== row.status) throw new Refused(`A request that is ${row.status} cannot become ${input.status}.`)
    const [to, was] = await Promise.all([input.assignee ? assigneeOf(person, input.assignee, "procurement") : null, nameOf(person.orgId, row.assignedToId)])
    const changed = {
      title: [row.title, input.title], "needed by": [dayText(row.neededBy), input.neededBy], note: [row.note, input.note], state: [row.status, input.status],
      "who buys": to?.id === row.assignedToId ? [null, undefined] : [was, to?.name],
    } satisfies Parameters<typeof changesOf>[0]
    // An untouched line keeps its tie to the deal; the names say which it is.
    const items = input.items?.map((one) => ({ ...one, dealLineItemId: row.items.find((old) => fold(old.name) === fold(one.name))?.dealLineItemId ?? null }))
    const body = {
      ...(input.title ? { title: input.title } : {}), ...(input.neededBy ? { neededBy: input.neededBy } : {}), ...(input.note ? { note: input.note } : {}),
      ...(items ? { items } : {}), ...(input.status && input.status !== row.status ? { status: input.status } : {}), ...(to ? { assignedToId: to.id } : {}),
    }
    return {
      shown: { request: `${procurementNumber("request", row.seq)} ${row.title}`, ...(items ? { ...(Object.values(changed).some(([a, b]) => b !== undefined && a !== b) ? changesOf(changed) : {}), "all lines": "replaced by these", ...numbered(items.map(askedLine)) } : changesOf(changed)) },
      warning: body.status === "submitted" ? "Purchasing will be notified." : pastDay(input.neededBy, now),
      version: row.updatedAt.toISOString(),
      payload: { request: row.id, ...body },
      make: async () => {
        await sendAsPerson(person, "PATCH", `/api/v1/procurement/requests/${row.id}`, async () => (await import("@/app/api/v1/procurement/requests/[id]/route")).PATCH, { params: { id: row.id }, body, words: WORDS })
        return requestPage(row.id)
      },
    }
  },
})

// ── Suppliers ────────────────────────────────────────────────────────────

type Named = { id: string; name: string }
async function supplierOf(orgId: string, wanted: string): Promise<Named> {
  const where = { organizationId: orgId, category: SUPPLIER_CATEGORY }
  const byId: Named | null = await prisma.company.findFirst({ where: { ...where, id: wanted }, select: { id: true, name: true } })
  if (byId) return byId
  const name = wanted.replace(/[\\%_]/g, "\\$&")
  const exact: Named[] = await prisma.company.findMany({ where: { ...where, name: { equals: name, mode: "insensitive" } }, select: { id: true, name: true }, take: 13 })
  const rows: Named[] = exact.length ? exact : await prisma.company.findMany({ where: { ...where, name: { contains: name, mode: "insensitive" } }, select: { id: true, name: true }, orderBy: { name: "asc" }, take: 13 })
  return pickNamed(rows, wanted, (row) => [row.name, row.id], "supplier", (row) => row.name)
}

const createSupplier = defineTool({
  title: "Add a supplier", needs: { permission: "procurement", section: "procurement" }, offered: mayBuy,
  description: "Add a company the purchases are made from. Look first whether it is already among the suppliers.",
  input: z.strictObject({
    name: line(200), voen: z.string().trim().regex(/^\d{10}$/, "VÖEN is ten digits").optional(), director: line(200).optional(), phone: line(60).optional(), email: z.string().trim().email().max(200).optional(),
    website: line(300).optional(), address: line(500).optional(), city: line(120).optional(), description: line(2000).optional(),
  }),
  properties: {
    name: text("The company's name"), voen: text("Its tax number, ten digits"), director: text("Director"), phone: text("Phone"), email: text("E-mail"),
    website: text("Website"), address: text("Address"), city: text("City"), description: text("What it supplies"),
  },
  required: ["name"],
  prepare: async (person, input) => {
    need(mayBuy(person))
    const same: Named | null = await prisma.company.findFirst({
      where: { organizationId: person.orgId, category: SUPPLIER_CATEGORY, OR: [{ name: { equals: input.name.replace(/[\\%_]/g, "\\$&"), mode: "insensitive" } }, ...(input.voen ? [{ voen: input.voen }] : [])] }, select: { id: true, name: true },
    })
    return {
      shown: lines({ supplier: input.name, ...input, name: undefined }),
      warning: same ? `There is already such a supplier: ${same.name}. Ask whether a second one is really wanted.` : undefined,
      payload: { ...input },
      make: async () => {
        const { data } = await sendAsPerson(person, "POST", "/api/v1/procurement/suppliers", async () => (await import("@/app/api/v1/procurement/suppliers/route")).POST, { body: input }) as { data: { id: string } }
        return { type: "supplier", id: data.id, href: "/procurement/suppliers" }
      },
    }
  },
})

// ── Orders ───────────────────────────────────────────────────────────────

/** The line of the request an ordered line answers, by its name: so the request knows what has been ordered. */
const tied = (request: Request | null, items: Array<z.infer<typeof priced>>) => items.map(({ price, ...one }) => {
  const same = request?.items.filter((asked) => fold(asked.name) === fold(one.name)) ?? []
  return { ...one, unitPrice: price, ...(same.length === 1 ? { requestItemId: same[0].id, ...(same[0].dealLineItemId ? { dealLineItemId: same[0].dealLineItemId } : {}) } : {}) }
})
const orderedLine = (one: { name: string; quantity: number; unit?: string | null; unitPrice: number }) => `${one.name} × ${one.quantity}${one.unit ? ` ${one.unit}` : ""} at ${one.unitPrice}`

const createOrder = defineTool({
  title: "Draw up a purchase order", needs: { permission: "procurement", section: "procurement" }, offered: mayBuy,
  description: "Draw up an order to a supplier as a draft: from the supplier's quote on a purchase request (quoteId, see procurement/requests/[id]), or by naming the supplier and the goods. Nothing is sent, paid or approved: that is done in the CRM.",
  input: z.strictObject({
    quoteId: line(64).optional(), supplier: line(200).optional(), request: line(64).optional(), dealId: line(64).optional(), currency: z.string().trim().regex(/^[A-Za-z]{3}$/).transform((value) => value.toUpperCase()).optional(),
    expected: day.optional(), note: line(4000).optional(), items: z.array(priced).min(1).max(100).optional(),
  }).refine((input) => input.quoteId ? !(input.supplier || input.request || input.dealId || input.currency || input.items) : input.supplier && input.items, "Name quoteId alone, or supplier and items"),
  properties: {
    quoteId: text("The supplier's quote to order by; the supplier and the goods are taken from it"), supplier: text("The supplier's name or id"), request: text("The purchase request it answers: id or number, PR-0001"),
    dealId: text("The deal it is for, when there is no request"), currency: text("Three letters; left out — the company's own"), expected: text("Expected delivery, YYYY-MM-DD"), note: text("Note"), items: PRICED,
  },
  required: [],
  prepare: async (person, input, now) => {
    need(mayBuy(person))
    const { orgId } = person
    const make = (body: Record<string, unknown>) => async () => {
      const { data } = await sendAsPerson(person, "POST", "/api/v1/procurement/orders", async () => (await import("@/app/api/v1/procurement/orders/route")).POST, { body, words: { ...WORDS, REQUEST_NOT_OPEN: "The purchase request is closed." } }) as { data: { id: string } }
      return orderPage(data.id)
    }
    const common = { ...(input.expected ? { expectedDeliveryAt: input.expected } : {}), ...(input.note ? { note: input.note } : {}) }
    const DRAFT = "a draft: nothing is sent to the supplier"
    if (input.quoteId) {
      type Quote = { id: string; currency: string; updatedAt: Date; supplier: Named; request: { seq: number; status: string }; items: Array<{ quantity: unknown; unitPrice: unknown; requestItem: { name: string; unit: string | null } }> }
      const quote: Quote | null = await prisma.supplierQuote.findFirst({
        where: { id: input.quoteId, organizationId: orgId },
        select: { id: true, currency: true, updatedAt: true, supplier: { select: { id: true, name: true } }, request: { select: { seq: true, status: true } }, items: { select: { quantity: true, unitPrice: true, requestItem: { select: { name: true, unit: true } } } } },
      })
      if (!quote) throw new Refused("RECORD_NOT_FOUND")
      if (["closed", "cancelled"].includes(quote.request.status)) throw new Refused("The purchase request is closed.")
      const costs = canSeeProcurementCosts(person.role)
      const goods = quote.items.map((one) => ({ name: one.requestItem.name, unit: one.requestItem.unit, quantity: Number(one.quantity), unitPrice: Number(one.unitPrice) }))
      const body = { quoteId: quote.id, ...common }
      return {
        shown: lines({
          order: DRAFT, supplier: quote.supplier.name, request: procurementNumber("request", quote.request.seq), ...numbered(goods.map((one) => costs ? orderedLine(one) : askedLine(one))),
          total: costs ? money(Number(orderTotal(orderLines(orgId, goods))), quote.currency) : undefined, expected: input.expected, note: input.note,
        }),
        warning: "This quote becomes the chosen one, and the request becomes ordered.",
        version: quote.updatedAt.toISOString(), payload: body, make: make(body),
      }
    }
    const [supplier, request, currency] = await Promise.all([supplierOf(orgId, input.supplier!), input.request ? requestOf(orgId, input.request) : null, input.currency ?? resolveOrgDefaultCurrency(orgId)])
    if (request && ["closed", "cancelled"].includes(request.status)) throw new Refused("The purchase request is closed.")
    const deal = input.dealId ? await recordOf(person, "deal", input.dealId) : undefined
    if (deal && request?.dealId && request.dealId !== input.dealId) throw new Refused("The request is for another deal.")
    const items = tied(request, input.items!)
    const body = { supplierId: supplier.id, currency, items, ...(request ? { requestId: request.id } : {}), ...(input.dealId ? { dealId: input.dealId } : {}), ...common }
    return {
      shown: lines({
        order: DRAFT, supplier: supplier.name, request: request && `${procurementNumber("request", request.seq)} ${request.title}`, deal, ...numbered(items.map(orderedLine)),
        total: money(Number(orderTotal(orderLines(orgId, items))), currency), expected: input.expected, note: input.note,
      }),
      warning: [request && ["submitted", "in_progress"].includes(request.status) ? "The purchase request becomes ordered." : undefined, pastDay(input.expected, now)].filter(Boolean).join(" ") || undefined,
      payload: body, make: make(body),
    }
  },
})

const updateOrder = defineTool({
  title: "Change a purchase order", needs: { permission: "procurement", section: "procurement" }, offered: mayBuy,
  description: "Change a draft order to a supplier (supplier, goods, note), its expected delivery day, or mark one already sent as in production or on its way. Submitting for approval, approving, sending, receiving and cancelling are done in the CRM.",
  input: z.strictObject({
    id: line(64), supplier: line(200).optional(), items: z.array(priced).min(1).max(100).optional(), note: line(4000).optional(), expected: day.optional(), reason: line(500).optional(),
    status: z.enum(["in_production", "in_transit"]).optional(),
  }).refine((input) => input.status ? !(input.supplier || input.items || input.note || input.expected || input.reason) : input.supplier || input.items || input.note || input.expected, "Name what to change; a new status goes alone"),
  properties: {
    id: text("Its id or number, PO-0001"), supplier: text("Another supplier's name or id; only in a draft"), items: { ...PRICED, description: "All the goods anew, only in a draft" }, note: text("Replaces the old note; only in a draft"),
    expected: text("Expected delivery, YYYY-MM-DD"), reason: text("Why the day moved; needed once the order is sent"), status: { type: "string", enum: ["in_production", "in_transit"] },
  },
  required: ["id"],
  prepare: async (person, input, now) => {
    need(mayBuy(person))
    const { orgId } = person
    type Order = { id: string; seq: number; status: string; currency: string; note: string | null; expectedDeliveryAt: Date | null; updatedAt: Date; requestId: string | null; supplier: Named }
    const row: Order | null = await prisma.purchaseOrder.findFirst({
      where: { organizationId: orgId, ...idOrNumber(input.id, "PO") },
      select: { id: true, seq: true, status: true, currency: true, note: true, expectedDeliveryAt: true, updatedAt: true, requestId: true, supplier: { select: { id: true, name: true } } },
    })
    if (!row) throw new Refused("RECORD_NOT_FOUND")
    const status = row.status as PurchaseOrderStatus
    const order = `${procurementNumber("order", row.seq)} ${row.supplier.name}`
    const version = row.updatedAt.toISOString()
    if (input.status) {
      const body = { action: input.status }
      if (!MANUAL_TRANSITIONS[input.status].includes(status)) throw new Refused(`An order that is ${status} cannot become ${input.status}.`)
      return {
        shown: { order, ...changesOf({ state: [status, input.status] }) }, version, payload: { order: row.id, ...body },
        warning: "The deal's owner and whoever asked for the goods will be notified.",
        make: async () => {
          await sendAsPerson(person, "POST", `/api/v1/procurement/orders/${row.id}/actions`, async () => (await import("@/app/api/v1/procurement/orders/[id]/actions/route")).POST, { params: { id: row.id }, body, words: WORDS })
          return orderPage(row.id)
        },
      }
    }
    if ((input.supplier || input.items || input.note) && !EDITABLE_STATUSES.includes(status)) throw new Refused("Only a draft or a rejected order is changed; for a sent one only the delivery day.")
    if (input.expected && ["received", "cancelled"].includes(status)) throw new Refused("This order is closed.")
    const sent = !EDITABLE_STATUSES.includes(status) && status !== "pending_approval" && status !== "approved"
    if (input.expected && sent && !input.reason) throw new Refused("The order is already sent. Ask the person why the day moved and pass it as reason.")
    const [supplier, request] = await Promise.all([input.supplier ? supplierOf(orgId, input.supplier) : null, input.items && row.requestId ? requestOf(orgId, row.requestId) : null])
    const items = input.items ? tied(request, input.items) : undefined
    const changed = { supplier: [row.supplier.name, supplier?.name], note: [row.note, input.note], expected: [dayText(row.expectedDeliveryAt), input.expected] } satisfies Parameters<typeof changesOf>[0]
    const differs = Object.values(changed).some(([was, becomes]) => becomes !== undefined && was !== becomes)
    const body = {
      ...(supplier ? { supplierId: supplier.id } : {}), ...(items ? { items } : {}), ...(input.note ? { note: input.note } : {}),
      ...(input.expected ? { expectedDeliveryAt: input.expected, ...(input.reason ? { deliveryNote: input.reason } : {}) } : {}),
    }
    return {
      shown: lines({
        order, ...(differs || !items ? changesOf(changed) : {}), ...(items ? { "all goods": "replaced by these", ...numbered(items.map(orderedLine)), total: money(Number(orderTotal(orderLines(orgId, items))), row.currency) } : {}), reason: input.expected ? input.reason : undefined,
      }),
      warning: [status === "rejected" && (supplier || items || input.note) ? "The rejected order becomes a draft again." : undefined, input.expected && sent ? "The deal's owner and whoever asked for the goods will be notified." : undefined, pastDay(input.expected, now)].filter(Boolean).join(" ") || undefined,
      version, payload: { order: row.id, ...body },
      make: async () => {
        await sendAsPerson(person, "PATCH", `/api/v1/procurement/orders/${row.id}`, async () => (await import("@/app/api/v1/procurement/orders/[id]/route")).PATCH, { params: { id: row.id }, body, words: WORDS })
        return orderPage(row.id)
      },
    }
  },
})

export const PROCUREMENT_TOOLS = {
  create_purchase_request: createRequest, update_purchase_request: updateRequest, create_supplier: createSupplier, create_purchase_order: createOrder, update_purchase_order: updateOrder,
}
