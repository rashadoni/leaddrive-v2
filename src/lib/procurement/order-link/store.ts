/**
 * The supplier's page of an order, behind `/supplier/order/<token>`: no account, the token is the right to read this one order —
 * its lines and prices are the supplier's own — and to say «I confirm», «another day», «I cannot», «it is on its way». It names
 * neither the deal nor the customer. The order itself moves by its own rules: a word of the supplier changes its status only when
 * the goods have left them.
 */
import { randomBytes } from "node:crypto"
import { Prisma } from "@prisma/client"
import { prisma, logAudit } from "@/lib/prisma"
import { runWithRlsBypass, runWithTenant } from "@/lib/rls-context"
import { formatDate } from "@/lib/format-date"
import { buyerOf, dayOf, publicBase } from "@/lib/procurement/company"
import { emitPurchaseOrderStatus } from "@/lib/procurement/events"
import { openProcurementFile, removeProcurementFiles, storeProcurementFile, type IncomingFile } from "@/lib/procurement/files"
import { MAX_FILES, TOKEN_SHAPE, inquiryLang } from "@/lib/procurement/inquiry/rules"
import { fileCard } from "@/lib/procurement/inquiry/store"
import { notifyProcurement, purchasersOf } from "@/lib/procurement/notify"
import { procurementNumber } from "@/lib/procurement/numbering"
import { recordOrderEvent } from "@/lib/procurement/orders"
import { organizationLocale, organizationTimezone } from "@/lib/ticketing/customer-locale"
import { orderPageState, readOrderWord, stillOpen, type OrderWordProblem, type SupplierAnswer, type SupplierOrderView } from "./rules"

export const orderLink = (token: string) => `${publicBase()}/supplier/order/${token}`

/** The link of an order: made once, when it is first needed. */
export async function linkOfOrder(orgId: string, orderId: string): Promise<string | null> {
  const token = randomBytes(32).toString("hex")
  await prisma.purchaseOrder.updateMany({ where: { id: orderId, organizationId: orgId, supplierToken: null }, data: { supplierToken: token } })
  const order = await prisma.purchaseOrder.findFirst({ where: { id: orderId, organizationId: orgId }, select: { supplierToken: true } })
  return order?.supplierToken ? orderLink(order.supplierToken) : null
}

const WITH = { items: { orderBy: { sortOrder: "asc" as const } }, supplier: { select: { name: true } } } satisfies Prisma.PurchaseOrderInclude
type Order = Prisma.PurchaseOrderGetPayload<{ include: typeof WITH }>
/** The order behind a link; each function below then works inside its organization. */
async function orderOf(token: string): Promise<Order | null> {
  if (!TOKEN_SHAPE.test(token)) return null
  const order: Order | null = await runWithRlsBypass(() => prisma.purchaseOrder.findUnique({ where: { supplierToken: token }, include: WITH }))
  // An order taken back to a draft is being rewritten: its page waits.
  return order && orderPageState(order.status) ? order : null
}
const FILE = { id: true, originalName: true, fileSize: true } as const
const dayText = (value: Date | null) => value?.toISOString().slice(0, 10) ?? null
const zoneOf = (settings: unknown) => organizationTimezone(settings) ?? "Asia/Baku"

export async function readSupplierOrder(token: string, options: { countOpen: boolean; now?: Date }): Promise<SupplierOrderView | null> {
  const now = options.now ?? new Date()
  const order = await orderOf(token)
  return order && await runWithTenant(order.organizationId, async () => {
    const orgId = order.organizationId
    const [organization, person, files] = await Promise.all([
      prisma.organization.findUniqueOrThrow({ where: { id: orgId }, select: { name: true, settings: true } }),
      order.createdById ? prisma.user.findFirst({ where: { id: order.createdById, organizationId: orgId, isActive: true }, select: { name: true, email: true, phone: true } }) : null,
      prisma.procurementFile.findMany({ where: { organizationId: orgId, orderId: order.id }, orderBy: { createdAt: "asc" }, select: FILE }) as Promise<{ id: string; originalName: string; fileSize: number }[]>,
    ])
    if (options.countOpen && !order.supplierOpenedAt) await prisma.purchaseOrder.updateMany({ where: { id: order.id, organizationId: orgId, supplierOpenedAt: null }, data: { supplierOpenedAt: now } })
    const own = buyerOf(organization)
    return {
      state: orderPageState(order.status)!, number: procurementNumber("order", order.seq), supplier: order.supplier.name, lang: inquiryLang(organizationLocale(organization.settings)),
      buyer: { name: own.name, phone: person?.phone ?? own.phone, email: person?.email ?? own.email, person: person?.name ?? null, address: own.address },
      note: order.note, day: dayText(order.expectedDeliveryAt), today: dayOf(now, zoneOf(organization.settings)), currency: order.currency, total: Number(order.totalAmount),
      items: order.items.map((item: Order["items"][number]) => ({ id: item.id, name: item.name, unit: item.unit, quantity: Number(item.quantity), price: Number(item.unitPrice), total: Number(item.total), received: Number(item.receivedQuantity) })),
      answer: order.supplierAnswer && order.supplierAnsweredAt ? { what: order.supplierAnswer as SupplierAnswer, at: order.supplierAnsweredAt.toISOString(), day: dayText(order.supplierDay), contact: order.supplierContact, note: order.supplierNote } : null,
      shippedAt: order.shippedAt?.toISOString() ?? null, files: files.map(fileCard),
    }
  })
}

export type WordOutcome = { ok: true } | { ok: false; code: OrderWordProblem | "INVALID" | "CLOSED" }

export async function answerOrder(token: string, body: unknown, now = new Date()): Promise<WordOutcome> {
  const seen = await orderOf(token)
  const outcome = seen && await runWithTenant(seen.organizationId, async (): Promise<WordOutcome> => {
    const orgId = seen.organizationId, orderId = seen.id
    const organization = await prisma.organization.findUniqueOrThrow({ where: { id: orgId }, select: { settings: true } })
    const read = readOrderWord(body, dayOf(now, zoneOf(organization.settings)))
    if (!read.ok) return read
    const { word } = read
    const done = await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
      await tx.$queryRaw`SELECT "id" FROM "purchase_orders" WHERE "id" = ${orderId} AND "organizationId" = ${orgId} FOR UPDATE`
      const order = await tx.purchaseOrder.findUniqueOrThrow({ where: { id: orderId } })
      if (!stillOpen(order.status)) return null
      const shipped = word.action === "ship", what = shipped ? null : ({ confirm: "confirmed", other_day: "other_day", refuse: "refused" } as const)[word.action as "confirm" | "other_day" | "refuse"]
      // Goods on their way are goods confirmed; what partly arrived stays «partly received».
      const to = shipped && ["approved", "sent", "in_production"].includes(order.status) ? "in_transit" : order.status
      await tx.purchaseOrder.update({
        where: { id: orderId },
        data: {
          status: to, supplierOpenedAt: order.supplierOpenedAt ?? now, ...(word.contact ? { supplierContact: word.contact } : {}),
          ...(what ? { supplierAnswer: what, supplierAnsweredAt: now, supplierDay: word.day ? new Date(`${word.day}T00:00:00Z`) : null, supplierNote: word.note }
            : { shippedAt: order.shippedAt ?? now, ...(order.supplierAnswer === "refused" || !order.supplierAnswer ? { supplierAnswer: "confirmed", supplierAnsweredAt: now, supplierDay: null, supplierNote: word.note } : {}) }),
        },
      })
      await recordOrderEvent(tx, { orgId, orderId, type: `supplier_${what ?? "shipped"}`, fromStatus: order.status, toStatus: to, data: { by: "supplier", contact: word.contact, note: word.note, ...(word.day ? { to: word.day } : {}) } })
      return { from: order.status as string, to: to as string, what: what ?? ("shipped" as const) }
    })
    if (!done) return { ok: false, code: "CLOSED" }
    const number = procurementNumber("order", seen.seq), supplier = seen.supplier.name
    logAudit(orgId, "update", "purchase_order", orderId, number, { newValue: { supplier: done.what, day: word.day, note: word.note } })
    const request = seen.requestId ? await prisma.purchaseRequest.findFirst({ where: { id: seen.requestId, organizationId: orgId }, select: { assignedToId: true } }) : null
    const named = [seen.createdById, request?.assignedToId].filter(Boolean)
    await notifyProcurement({
      orgId, recipients: named.length ? named : await purchasersOf(orgId), entityType: "purchase_order", entityId: orderId,
      event: done.what === "other_day" ? { kind: "supplier.other_day", number, supplier, date: formatDate(new Date(`${word.day}T12:00:00Z`), "az", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "UTC" }) }
        : { kind: `supplier.${done.what as "confirmed" | "refused" | "shipped"}`, number, supplier, note: word.note },
    })
    if (done.from !== done.to) await emitPurchaseOrderStatus(orgId, orderId, done.from, done.to)
    return { ok: true }
  })
  return outcome ?? { ok: false, code: "INVALID" }
}

export async function attachToOrder(token: string, file: IncomingFile): Promise<{ ok: true; file: ReturnType<typeof fileCard> } | { ok: false; code: "INVALID" | "CLOSED" | "TOO_MANY" }> {
  const order = await orderOf(token)
  const outcome = order && await runWithTenant(order.organizationId, async () => {
    const orgId = order.organizationId
    // An invoice often comes after the goods.
    if (order.status === "cancelled") return { ok: false as const, code: "CLOSED" as const }
    const fileName = await storeProcurementFile(orgId, file)
    const row = await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
      await tx.$queryRaw`SELECT "id" FROM "purchase_orders" WHERE "id" = ${order.id} FOR UPDATE`
      if (await tx.procurementFile.count({ where: { organizationId: orgId, orderId: order.id } }) >= MAX_FILES) return null
      const made = await tx.procurementFile.create({ data: { organizationId: orgId, orderId: order.id, fileName, originalName: file.name, fileSize: file.bytes.length, mimeType: file.mimeType }, select: FILE })
      await recordOrderEvent(tx, { orgId, orderId: order.id, type: "supplier_file", data: { by: "supplier", name: file.name } })
      return made
    }).catch(async (error: unknown) => { await removeProcurementFiles(orgId, [fileName]); throw error })
    if (!row) { await removeProcurementFiles(orgId, [fileName]); return { ok: false as const, code: "TOO_MANY" as const } }
    return { ok: true as const, file: fileCard(row) }
  })
  return outcome ?? { ok: false, code: "INVALID" }
}
export async function fileOfOrder(token: string, fileId: string): Promise<{ row: { originalName: string; mimeType: string }; bytes: Buffer } | null> {
  const order = await orderOf(token)
  return order && await runWithTenant(order.organizationId, async () => {
    const row = await prisma.procurementFile.findFirst({ where: { id: fileId, organizationId: order.organizationId, orderId: order.id }, select: { fileName: true, originalName: true, mimeType: true } })
    return row && { row, bytes: await openProcurementFile(order.organizationId, row.fileName) }
  })
}
