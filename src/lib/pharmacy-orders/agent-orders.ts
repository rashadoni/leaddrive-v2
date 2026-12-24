import { Prisma, type PrismaClient } from "@prisma/client"

import { encryptForTenantBound } from "@/lib/crypto/tenant-pii-encryption"
import { getMtmSettings } from "@/lib/mtm-settings"
import {
  anyOrderRule, judgeAgentOrder, orderInsideVisit, orderRulesOf,
  type OrderFieldCheck, type OrderFieldFacts, type OrderRuleMiss, type OrderRules,
} from "@/lib/mtm/agent-order-rules"
import { visitPlaceSummary } from "@/lib/mtm/visit-place-check"
import { dateInputValueInTimezone, isValidTimezone } from "@/lib/timezone"
import { foldWorkplaceSearch } from "@/lib/mtm/workplace-clinics"
import { newAgentOrderNotice } from "@/lib/notifications/agent-order-text"
import { notifyPeopleInLanguage } from "@/lib/notifications/notify-in-language"
import { organizationCatalog, organizationFeed, type CatalogRow } from "@/lib/pharmacy-orders/order-catalog"
import { phoneOrdersEnabled } from "@/lib/pharmacy-orders/orders"
import { prisma } from "@/lib/prisma"
import { PHARMACY_COMPANY_SOURCE, PHONE_ORDERS_TABLE, phoneOrderLabel, resolvePhoneOrderLines } from "@/lib/voice-agent/pharmacy/phone-orders"

/**
 * «Sifariş» in Route Field (owner, 2026-12-14): an agent writes a client's
 * order on his phone, in the shop or without a visit. It lands in «Sifarişlər»
 * beside the orders of the phone line and WhatsApp, and goes the same way: a
 * manager confirms it, 1C writes it.
 *
 * Who may: the agent whose card has «Sifariş» on (`MtmAgent.canTakeOrders`),
 * in an organization that has the orders section.
 *
 * The client is a company: one of 1C's list when the organization has it, any
 * company of the CRM when it does not. A store of the route is not a company —
 * the phone proposes the one the last order from that store was written for.
 */

export const AGENT_ORDER_MAX_LINES = 100
const AGENT_ORDERS_SHOWN = 50
const KNOWN_PRODUCTS = 60
/** A visit the server has not heard of yet is usually still on its way from the phone; a day later the order goes without it. */
const VISIT_AWAITED_MS = 24 * 60 * 60_000

export type AgentOrderClient = { id: string; name: string; address: string | null }
export type AgentOrderInput = {
  /** The phone's own id of the order: sent twice, it is one order. */
  clientOrderId: string
  companyId: string
  visitId: string | null
  takenAt: Date
  lines: Array<{ externalId: string; name: string; quantity: number }>
  /** Where the phone stood when «Göndər» was pressed; null — it did not say (old app, no GPS). */
  point?: { latitude: number; longitude: number; accuracyMeters: number | null } | null
}

export async function agentTakesOrders(orgId: string, agentId: string): Promise<boolean> {
  const agent = await prisma.mtmAgent.findFirst({ where: { id: agentId, organizationId: orgId, status: "ACTIVE", canTakeOrders: true }, select: { id: true } })
  return Boolean(agent) && phoneOrdersEnabled(orgId)
}

/* ─── Clients ──────────────────────────────────────────────────────── */

/** 1C's list when it is loaded: an order for anybody else could not be written there. */
async function orderClientsWhere(orgId: string): Promise<{ register: boolean; where: Prisma.CompanyWhereInput }> {
  const listed = { organizationId: orgId, externalSource: PHARMACY_COMPANY_SOURCE, externalRemovedAt: null, status: { not: "inactive" } }
  if (await prisma.company.findFirst({ where: listed, select: { id: true } })) return { register: true, where: listed }
  return { register: false, where: { organizationId: orgId, status: { not: "inactive" }, category: { in: ["client", "prospect", "partner"] } } }
}

const FOLD_FROM = "İIıƏəÖöÜüŞşÇçĞğ"
const FOLD_TO = "iiieeoouussccgg"
const clientCard = { id: true, name: true, address: true, city: true } as const
const asClient = (company: { id: string; name: string; address: string | null; city: string | null }): AgentOrderClient => ({
  id: company.id, name: company.name,
  address: [company.city, company.address].map((part) => part?.trim()).filter(Boolean).join(", ") || null,
})

/** Nothing typed — the clients this agent wrote orders for last, then the list from its beginning. */
export async function searchOrderClients(orgId: string, agentId: string, text: string, limit = 30): Promise<AgentOrderClient[]> {
  const { register, where } = await orderClientsWhere(orgId)
  const words = foldWorkplaceSearch(text.slice(0, 100)).split(" ").filter(Boolean).slice(0, 6)
  if (!words.length) {
    const recent = await prisma.pharmacyPhoneOrder.findMany({
      where: { organizationId: orgId, agentId, company: { is: where } }, orderBy: { createdAt: "desc" }, take: AGENT_ORDERS_SHOWN,
      select: { company: { select: clientCard } },
    })
    const seen = new Map(recent.flatMap((order) => (order.company ? [[order.company.id, order.company] as const] : [])))
    const rest = await prisma.company.findMany({ where: { ...where, id: { notIn: [...seen.keys()] } }, orderBy: [{ name: "asc" }, { id: "asc" }], take: limit, select: clientCard })
    return [...seen.values(), ...rest].slice(0, limit).map(asClient)
  }
  // «yasamal 92» finds «92 Yasamal», «xetai» finds «Xətai»: every word somewhere in the name, the city or the address.
  const folded = (column: Prisma.Sql) => Prisma.sql`lower(translate(coalesce(${column}, ''), ${FOLD_FROM}, ${FOLD_TO}))`
  const haystack = Prisma.sql`(${folded(Prisma.sql`"name"`)} || ' ' || ${folded(Prisma.sql`"city"`)} || ' ' || ${folded(Prisma.sql`"address"`)})`
  const like = (word: string) => word.replace(/[\\%_]/gu, (sign) => `\\${sign}`)
  const scope = register
    ? Prisma.sql`"externalSource" = ${PHARMACY_COMPANY_SOURCE} AND "externalRemovedAt" IS NULL`
    : Prisma.sql`"category" IN ('client', 'prospect', 'partner')`
  const found = (await prisma.$queryRaw(Prisma.sql`
    SELECT "id", "name", "address", "city" FROM "companies"
    WHERE "organizationId" = ${orgId} AND "status" <> 'inactive' AND ${scope}
      AND ${Prisma.join(words.map((word) => Prisma.sql`${haystack} LIKE ${`%${like(word)}%`}`), " AND ")}
    ORDER BY (${folded(Prisma.sql`"name"`)} LIKE ${`${like(words[0])}%`}) DESC, "name" ASC, "id" ASC
    LIMIT ${limit}`)) as Parameters<typeof asClient>[0][]
  return found.map(asClient)
}

/* ─── The phone's page ─────────────────────────────────────────────── */

const phoneStatus = (order: { status: string; erpState: string | null }) =>
  order.status === "rejected" ? "rejected" as const : order.status !== "confirmed" ? "review" as const
    : order.erpState === "created" ? "written" as const : "confirmed" as const

const ORDER_SELECT = {
  id: true, number: true, providerCallId: true, status: true, erpState: true, rejectReason: true, totalAmount: true, currency: true,
  pharmacyName: true, visitId: true, callStartedAt: true, company: { select: { name: true } },
  lines: { orderBy: { position: "asc" }, select: { status: true, productName: true, spokenText: true, quantity: true, unit: true, unitPrice: true, lineTotal: true } },
} satisfies Prisma.PharmacyPhoneOrderSelect
type OrderRow = Prisma.PharmacyPhoneOrderGetPayload<{ select: typeof ORDER_SELECT }>

function phoneOrder(order: OrderRow) {
  return {
    id: order.id, clientOrderId: order.providerCallId.slice(PREFIX.length), label: phoneOrderLabel(order.number), status: phoneStatus(order),
    rejectReason: order.status === "rejected" ? order.rejectReason : null, client: order.company?.name ?? order.pharmacyName ?? "",
    visitId: order.visitId, total: order.totalAmount.toFixed(2), currency: order.currency, takenAt: order.callStartedAt.toISOString(),
    lines: order.lines.map((line) => ({ name: line.productName ?? line.spokenText, found: line.status === "resolved", quantity: line.quantity, unit: line.unit,
      price: line.unitPrice?.toFixed(2) ?? null, total: line.lineTotal?.toFixed(2) ?? null })),
  }
}

/**
 * Everything the phone keeps for a place with no coverage: the agent's own
 * orders, whom the last order from each store was written for, and the products
 * he writes most lately — at today's price.
 */
export async function agentOrdersPage(orgId: string, agentId: string) {
  if (!(await agentTakesOrders(orgId, agentId))) return { enabled: false as const, from1c: false, orders: [], storeClients: {}, products: [] }
  const [orders, stores, taken, feed, rules] = await Promise.all([
    prisma.pharmacyPhoneOrder.findMany({ where: { organizationId: orgId, agentId }, orderBy: [{ callStartedAt: "desc" }, { number: "desc" }], take: AGENT_ORDERS_SHOWN, select: ORDER_SELECT }) as Promise<OrderRow[]>,
    prisma.pharmacyPhoneOrder.findMany({
      where: { organizationId: orgId, mtmCustomerId: { not: null }, status: { not: "rejected" }, company: { is: (await orderClientsWhere(orgId)).where } },
      orderBy: [{ mtmCustomerId: "asc" }, { createdAt: "desc" }], distinct: ["mtmCustomerId"], select: { mtmCustomerId: true, company: { select: clientCard } },
    }),
    prisma.pharmacyPhoneOrderLine.groupBy({ by: ["externalId"], where: { organizationId: orgId, externalId: { not: null }, order: { is: { source: "agent" } },
      createdAt: { gte: new Date(Date.now() - 120 * 24 * 60 * 60_000) } }, _count: { _all: true }, orderBy: { _count: { externalId: "desc" } }, take: KNOWN_PRODUCTS }),
    organizationFeed(orgId),
    agentOrderRules(orgId),
  ])
  const ids = taken.flatMap((row) => (row.externalId ? [row.externalId] : []))
  // A catalog that cannot be read costs the list of familiar products, not the page.
  const known = ids.length ? await organizationCatalog(orgId).then((catalog) => catalog.find(ids)).catch(() => new Map<string, CatalogRow>()) : new Map<string, CatalogRow>()
  return {
    enabled: true as const, from1c: Boolean(feed),
    // «Sifariş qaydaları»: an app from before them reads past the key; the server refuses what «Məcburi» refuses either way.
    rules,
    orders: orders.map(phoneOrder),
    storeClients: Object.fromEntries(stores.flatMap((row) => (row.mtmCustomerId && row.company ? [[row.mtmCustomerId, asClient(row.company)] as const] : []))),
    products: ids.flatMap((id) => { const row = known.get(id); return row ? [phoneProduct(row)] : [] }),
  }
}

const phoneProduct = (row: CatalogRow) => ({ id: row.externalId, name: row.name, price: row.price ? new Prisma.Decimal(row.price.amount).toFixed(2) : null,
  per: row.price?.per ?? null, stock: row.stock })

export async function searchOrderProducts(orgId: string, text: string) {
  const catalog = await organizationCatalog(orgId)
  return { currency: catalog.currency, products: (await catalog.search(text, { typed: true, limit: 20 })).map(phoneProduct) }
}

/* ─── Writing an order ─────────────────────────────────────────────── */

const PREFIX = "agent:"
export type AgentOrderResult =
  | { ok: true; created: boolean; order: ReturnType<typeof phoneOrder> }
  | { ok: false; code: "DISABLED" | "CLIENT_GONE" | "VISIT_NOT_FOUND" | OrderRuleMiss }

/** One product asked twice is one line. */
function merged(lines: AgentOrderInput["lines"]) {
  const byId = new Map<string, AgentOrderInput["lines"][number]>()
  for (const line of lines) {
    const held = byId.get(line.externalId)
    byId.set(line.externalId, held ? { ...held, quantity: Math.min(100_000, held.quantity + line.quantity) } : line)
  }
  return [...byId.values()]
}

/**
 * The order as the phone sent it. Prices are the catalog's of this moment,
 * never the phone's; a product that has left the catalog since stays as a line
 * with its name, for the manager to settle — the order is never lost over it.
 */
export async function saveAgentOrder(orgId: string, agentId: string, input: AgentOrderInput, now = new Date()): Promise<AgentOrderResult> {
  const providerCallId = `${PREFIX}${input.clientOrderId.toLowerCase()}`
  const find = (db: Pick<PrismaClient, "pharmacyPhoneOrder"> | Prisma.TransactionClient) =>
    db.pharmacyPhoneOrder.findFirst({ where: { organizationId: orgId, providerCallId, agentId }, select: ORDER_SELECT }) as Promise<OrderRow | null>
  const before = await find(prisma)
  if (before) return { ok: true, created: false, order: phoneOrder(before) }
  if (!(await agentTakesOrders(orgId, agentId))) return { ok: false, code: "DISABLED" }

  const [company, visit, settings] = await Promise.all([
    prisma.company.findFirst({ where: { ...(await orderClientsWhere(orgId)).where, id: input.companyId }, select: { ...clientCard, externalSource: true, externalId: true, managerId: true } }),
    input.visitId ? prisma.mtmVisit.findFirst({ where: { id: input.visitId, organizationId: orgId, agentId, deletedAt: null }, select: VISIT_FOR_RULES }) as Promise<VisitForRules | null> : null,
    getMtmSettings(orgId),
  ])
  if (!company) return { ok: false, code: "CLIENT_GONE" }
  if (input.visitId && !visit && now.getTime() - input.takenAt.getTime() < VISIT_AWAITED_MS) return { ok: false, code: "VISIT_NOT_FOUND" }
  // A phone whose clock runs ahead does not take orders tomorrow.
  const takenAt = input.takenAt > now ? now : input.takenAt
  const rules = orderRulesOf(settings as unknown as Record<string, unknown>)
  let fieldCheck: OrderFieldCheck | null = null
  if (anyOrderRule(rules)) {
    const facts = await orderFieldFacts(orgId, agentId, visit, { takenAt, point: input.point ?? null }, settings)
    const verdict = judgeAgentOrder(rules, facts)
    if (verdict.refusal) return { ok: false, code: verdict.refusal }
    fieldCheck = { ...facts, rules, missed: verdict.missed }
  }

  const catalog = await organizationCatalog(orgId)
  const asked = merged(input.lines)
  const rows = await catalog.find(asked.map((line) => line.externalId))
  const lines = resolvePhoneOrderLines({
    source: catalog.source, scopeKey: catalog.scopeKey, version: catalog.version, observedAt: catalog.observedAt,
    find: (externalId) => {
      const row = rows.get(externalId)
      return row ? { externalId: row.externalId, itemCode: row.itemCode, name: row.sourceName, nameAz: row.name, listPrice: row.price } : null
    },
  }, asked.map((line) => ({ externalId: line.externalId, quantity: line.quantity, unit: rows.get(line.externalId)?.price?.per ?? "qutu",
    // «—»: nobody's words to learn a product's spoken name from (confirmedPhoneOrderLines).
    spoken: rows.has(line.externalId) ? "—" : line.name.trim().slice(0, 160) || "—" })))
  const total = lines.reduce((sum, line) => (line.lineTotal ? sum.add(line.lineTotal) : sum), new Prisma.Decimal(0)).toDecimalPlaces(2)
  const from1c = company.externalSource === PHARMACY_COMPANY_SOURCE

  const saved = await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
    // The same lock and numbering as a call's order (savePhoneOrderFromCall).
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`pharmacy_phone_orders:${orgId}`}, 0))`
    const twin = await find(tx)
    if (twin) return { created: false, order: twin }
    const last = await tx.pharmacyPhoneOrder.aggregate({ where: { organizationId: orgId }, _max: { number: true } })
    const order = await tx.pharmacyPhoneOrder.create({
      data: {
        organizationId: orgId, number: (last._max.number ?? 1000) + 1, providerCallId, source: "agent", callStartedAt: takenAt, finishedOnCallAt: takenAt,
        agentId, visitId: visit?.id ?? null, mtmCustomerId: visit?.customerId ?? null,
        ...(input.point ? { agentLatitude: input.point.latitude, agentLongitude: input.point.longitude, agentAccuracyMeters: input.point.accuracyMeters } : {}),
        ...(fieldCheck ? { fieldCheck: fieldCheck as unknown as Prisma.InputJsonValue } : {}),
        // Nobody called: there is no number to ring back or to write to.
        callerPhone: encryptForTenantBound(orgId, PHONE_ORDERS_TABLE, "callerPhone", "-"),
        pharmacyIdentification: "agent_selected", companyId: company.id, pharmacyName: company.name, pharmacyAddress: asClient(company).address,
        pharmacyGuid: from1c ? company.externalId : null,
        catalogSource: catalog.source, catalogScopeKey: catalog.scopeKey, catalogVersion: catalog.version, catalogObservedAt: new Date(catalog.observedAt),
        currency: catalog.currency, totalAmount: total, stationRevision: 1,
        lines: { create: lines.map((line) => ({ ...line, organizationId: orgId })) },
      },
      select: ORDER_SELECT,
    }) as OrderRow
    return { created: true, order }
  }, { isolationLevel: "ReadCommitted", maxWait: 2000, timeout: 5000 })

  if (saved.created) {
    await tellReviewers(orgId, agentId, company.managerId, saved.order).catch((error: unknown) =>
      console.warn("[agent-orders] reviewers not told", error instanceof Error ? error.name : typeof error))
  }
  return { ok: true, created: saved.created, order: phoneOrder(saved.order) }
}

/* ─── «Sifariş qaydaları» ──────────────────────────────────────────── */

const VISIT_FOR_RULES = {
  id: true, customerId: true, routeId: true, routePointId: true, status: true, checkInAt: true, checkOutAt: true,
  checkInLat: true, checkInLng: true, checkOutLat: true, checkOutLng: true,
  checkInCustomerLat: true, checkInCustomerLng: true, checkInGeofenceRadius: true,
  customer: { select: { latitude: true, longitude: true, geofenceRadius: true } },
  _count: { select: { photos: true } },
} satisfies Prisma.MtmVisitSelect
type VisitForRules = Prisma.MtmVisitGetPayload<{ select: typeof VISIT_FOR_RULES }>

/** Routes an agent works from: everything but a draft nobody published and a cancelled day. */
const WORKED_ROUTE = { notIn: ["DRAFT", "CANCELLED"] as Array<"DRAFT" | "CANCELLED"> }

/**
 * What the rules are judged on, as it was when the order was written: where the
 * agent stood (the visit's check-in, and the phone's own fix when it sent one —
 * both measured as every page measures a visit), whether the visit's client
 * is on his route of that day, and how many photos the visit has.
 */
async function orderFieldFacts(
  orgId: string, agentId: string, visit: VisitForRules | null,
  order: { takenAt: Date; point: AgentOrderInput["point"] },
  settings: { geofenceRadius: number; timezone: string },
): Promise<OrderFieldFacts> {
  if (!visit || !orderInsideVisit(order.takenAt, visit)) {
    return { place: "no_visit", distanceMeters: null, radiusMeters: null, onRoute: visit ? false : null, photos: visit?._count.photos ?? 0 }
  }
  const checkIn = visitPlaceSummary({ ...visit, status: "CHECKED_IN" }, settings.geofenceRadius).checkIn
  // The phone's fix at «Göndər», against the same pin and zone the check-in was measured on.
  const sent = order.point
    ? visitPlaceSummary({ ...visit, status: "CHECKED_IN", checkInLat: order.point.latitude, checkInLng: order.point.longitude }, settings.geofenceRadius).checkIn
    : null
  const worst = [checkIn, sent].find((check) => check?.state === "outside") ?? checkIn
  const place = worst.state === "at_point" ? "at_client" as const : worst.state === "outside" ? "outside" as const : "unknown" as const

  const timezone = isValidTimezone(settings.timezone) ? settings.timezone : "Asia/Baku"
  const day = new Date(`${dateInputValueInTimezone(order.takenAt, timezone)}T00:00:00.000Z`)
  const onRoute = Boolean(await prisma.mtmRoutePoint.findFirst({
    where: {
      organizationId: orgId, customerId: visit.customerId, deletedAt: null,
      route: { is: { organizationId: orgId, agentId, date: day, deletedAt: null, status: WORKED_ROUTE } },
    },
    select: { id: true },
  }))
  return { place, distanceMeters: worst.distanceMeters, radiusMeters: worst.radiusMeters, onRoute, photos: visit._count.photos }
}

/** The rules as the phone needs them before it sends: what to remind of, and what it must not send without. */
export async function agentOrderRules(orgId: string): Promise<OrderRules> {
  return orderRulesOf(await getMtmSettings(orgId) as unknown as Record<string, unknown>)
}

/** The client's manager and the agent's own; nobody of the two has a CRM login — the administrators. */
async function tellReviewers(orgId: string, agentId: string, clientManagerId: string | null, order: OrderRow) {
  const agent = await prisma.mtmAgent.findFirst({ where: { id: agentId, organizationId: orgId }, select: { name: true, userId: true, manager: { select: { userId: true } } } })
  const named = [clientManagerId, agent?.manager?.userId].filter((id): id is string => Boolean(id) && id !== agent?.userId)
  const people: Array<{ id: string }> = named.length ? await prisma.user.findMany({ where: { organizationId: orgId, isActive: true, id: { in: named } }, select: { id: true } }) : []
  const told = people.length ? people : await prisma.user.findMany({ where: { organizationId: orgId, isActive: true, role: "admin" }, select: { id: true } })
  await notifyPeopleInLanguage({
    organizationId: orgId, userIds: told.map((user: { id: string }) => user.id), type: "info", entityType: "phone_order", entityId: order.id, kind: "phone_order.from_agent",
    text: newAgentOrderNotice({ label: phoneOrderLabel(order.number), agent: agent?.name ?? "", client: order.company?.name ?? order.pharmacyName ?? "",
      total: `${order.totalAmount.toFixed(2)} ${order.currency}` }),
  })
}

