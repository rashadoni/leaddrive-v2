import { shownProductName } from "./shown-product-name"
import { Prisma, type PrismaClient } from "@prisma/client"
import { z } from "zod"

import { encryptForTenantBound } from "../../crypto/tenant-pii-encryption"
import { PHONE_ORDER_CALLER_CANCELLED } from "../../pharmacy-orders/caller-cancelled"
import { runWithTenant } from "../../rls-context"

export const PHONE_ORDERS_TABLE = "pharmacy_phone_orders"
export const PHONE_ORDER_MAX_LINES = 30
/** Company.externalSource of a pharmacy loaded from Zeytun's 1C list (externalId = its 1C GUID). */
export const PHARMACY_COMPANY_SOURCE = "zeytun_1c"

/** A line as the station forwards it from the model's save call. */
export const phoneOrderLineInputSchema = z.strictObject({
  externalId: z.uuid().optional(),
  quantity: z.number().int().min(1).max(100_000),
  unit: z.string().trim().min(1).max(24),
  spoken: z.string().trim().min(1).max(160),
})
export type PhoneOrderLineInput = z.infer<typeof phoneOrderLineInputSchema>

/** The catalog item the call's lookup returns for one product id. */
export type PhoneOrderCatalogItem = {
  externalId: string; itemCode: string; name: string; nameAz: string | null
  /** A list price for one unit, or null when the feed has none for this item. */
  listPrice: { amount: string; per: string } | null
}

export type PhoneOrderCatalog = {
  /** Snapshot store namespace, scope key, version and observation time. */
  source: string; scopeKey: string; version: string; observedAt: string
  find: (externalId: string) => PhoneOrderCatalogItem | null
}

export type PhoneOrderSaveInput = {
  organizationId: string
  providerCallId: string
  callStartedAt: string
  callerPhoneE164: string
  identification: "test_call" | "phone_unique" | "phone_shared" | "named_matched" | "named_on_call" | "unidentified"
  /** The pharmacy: 1C's name (phone_*, named_matched) or the caller's own words (named_on_call). */
  pharmacyName?: string
  /** 1C counterparty GUID and address, when the pharmacy was found in 1C. */
  pharmacyGuid?: string
  pharmacyAddress?: string | null
  catalog: PhoneOrderCatalog
  lines: PhoneOrderLineInput[]
  /** The station's number for this save of the call (1, 2, ...); absent from an older station. */
  seq?: number
  /** The call had ended: the station is delivering a save the CRM did not answer in time. */
  afterCall?: boolean
  /** The agent's last save, after the caller confirmed the whole order on the call. */
  final?: boolean
  /** Written in WhatsApp (whatsapp-orders/agent.ts), with its inbox conversation; set when the order is created. */
  source?: "whatsapp"
  conversationId?: string
  /**
   * The pharmacy's own correction of a call's order, written in WhatsApp after its list reached it (owner
   * 2026-12-13). Only an order that exists is corrected. The pharmacy the call named stays; no later save of
   * the call replaces what the pharmacy wrote; a line whose product has since left the catalog keeps the
   * product and the price the order already had; and the pharmacy's receipt stays — the chat answers with
   * the new list. The managers hear of a changed order again.
   */
  correction?: boolean
}

/** The order holds the pharmacy's own written correction: every save of the call is older than that. */
export const STATION_SEQ_CLOSED = 2_147_483_647

export type PhoneOrderSaveResult =
  | { status: "saved"; orderId: string; number: number; revision: number; created: boolean; changed: boolean
      total: string; currency: "AZN"; priced: number; unpriced: string[]; notFound: string[] }
  | { status: "already_reviewed"; number: number }

export function phoneOrderLabel(number: number) {
  return `TS-${number}`
}

type ResolvedLine = {
  position: number; status: "resolved" | "not_found"; externalId: string | null; itemCode: string | null
  productName: string | null; sourceName: string | null; spokenText: string; quantity: number; unit: string
  unitPrice: Prisma.Decimal | null; lineTotal: Prisma.Decimal | null
}

/** Each line against the catalog snapshot. A product id the snapshot does not
 * know is a line the caller said but nobody resolved — kept with the words,
 * never dropped and never matched by name here. Prices are the snapshot's,
 * never the model's. A B2B pharmacy counts in 1C's units whatever word it
 * uses (orderPrice), so a found product with a price is always priced. */
export function resolvePhoneOrderLines(catalog: PhoneOrderCatalog, lines: PhoneOrderLineInput[]): ResolvedLine[] {
  return lines.map((line, index) => {
    const item = line.externalId ? catalog.find(line.externalId) : null
    const unit = line.unit.trim().toLowerCase()
    if (!item) {
      return { position: index + 1, status: "not_found", externalId: null, itemCode: null, productName: null, sourceName: null,
        spokenText: line.spoken, quantity: line.quantity, unit, unitPrice: null, lineTotal: null }
    }
    const price = item.listPrice ? new Prisma.Decimal(item.listPrice.amount) : null
    return { position: index + 1, status: "resolved", externalId: item.externalId, itemCode: item.itemCode,
      productName: shownProductName(item), sourceName: item.name, spokenText: line.spoken, quantity: line.quantity, unit,
      unitPrice: price, lineTotal: price ? price.mul(line.quantity).toDecimalPlaces(2) : null }
  })
}

/**
 * A correction names the lines it keeps by their products. One whose product has left the catalog since the
 * call (sold out an hour later) is still the product the order holds: it keeps that name and that price,
 * with the quantity the pharmacy now wants, instead of turning into words for a manager to find again.
 */
function keepKnownProducts(resolved: ResolvedLine[], asked: PhoneOrderLineInput[],
  held: Array<{ status: string; externalId: string | null; itemCode: string | null; productName: string | null; sourceName: string | null
    unitPrice: Prisma.Decimal | null }>): ResolvedLine[] {
  return resolved.map((line, index) => {
    const wanted = asked[index].externalId?.toLowerCase()
    if (line.status !== "not_found" || !wanted) return line
    const known = held.find(row => row.status === "resolved" && row.externalId?.toLowerCase() === wanted)
    if (!known) return line
    return { ...line, status: "resolved", externalId: known.externalId, itemCode: known.itemCode, productName: known.productName,
      sourceName: known.sourceName, unitPrice: known.unitPrice, lineTotal: known.unitPrice ? known.unitPrice.mul(line.quantity).toDecimalPlaces(2) : null }
  })
}

function sameLines(before: Array<Omit<ResolvedLine, "unitPrice" | "lineTotal"> & { unitPrice: Prisma.Decimal | null }>, after: ResolvedLine[]) {
  const key = (l: { position: number; externalId: string | null; spokenText: string; quantity: number; unit: string; unitPrice: Prisma.Decimal | null }) =>
    JSON.stringify([l.position, l.externalId, l.spokenText, l.quantity, l.unit, l.unitPrice?.toFixed(4) ?? null])
  return before.length === after.length && before.every((line, i) => key(line) === key(after[i]))
}

/**
 * Save the list a call dictated into the organization's phone orders. One
 * order per call: a repeated save from the same call replaces the lines while
 * the order still waits for review, and is refused once a manager confirmed
 * or rejected it — the call can no longer change what a person decided on.
 *
 * The station resends a save the CRM did not answer, also after the call
 * (owner, 2026-10-28). A save older than the one the order holds (seq) leaves
 * it as it is; a save after the call is refused once a manager changed the
 * order, and one that changes the list clears the end-of-call messages, so
 * the managers and the pharmacy get the list as it now is.
 */
export async function savePhoneOrderFromCall(db: PrismaClient, input: PhoneOrderSaveInput): Promise<PhoneOrderSaveResult> {
  if (input.lines.length < 1 || input.lines.length > PHONE_ORDER_MAX_LINES) throw new Error("invalid_order_lines")
  const orgId = input.organizationId
  return runWithTenant(orgId, () => db.$transaction(async tx => {
    // Serializes numbering and the per-call upsert for this organization.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`pharmacy_phone_orders:${orgId}`}, 0))`
    const existing = await tx.pharmacyPhoneOrder.findUnique({
      where: { organizationId_providerCallId: { organizationId: orgId, providerCallId: input.providerCallId } },
      include: { lines: { orderBy: { position: "asc" } } },
    })
    if (input.correction && !existing) throw new Error("no_order_to_correct")
    const lines = input.correction ? keepKnownProducts(resolvePhoneOrderLines(input.catalog, input.lines), input.lines, existing!.lines)
      : resolvePhoneOrderLines(input.catalog, input.lines)
    const total = lines.reduce((sum, line) => line.lineTotal ? sum.add(line.lineTotal) : sum, new Prisma.Decimal(0)).toDecimalPlaces(2)
    const lineRows = lines.map(line => ({ ...line, organizationId: orgId }))
    // The pharmacy's card, when 1C's list is loaded into companies.
    const company = input.pharmacyGuid ? await tx.company.findFirst({
      where: { organizationId: orgId, externalSource: PHARMACY_COMPANY_SOURCE, externalId: input.pharmacyGuid }, select: { id: true },
    }) : null
    const summary = {
      total: total.toFixed(2), currency: "AZN" as const,
      priced: lines.filter(line => line.lineTotal).length,
      unpriced: lines.filter(line => line.status === "resolved" && !line.lineTotal).map(line => line.spokenText),
      notFound: lines.filter(line => line.status === "not_found").map(line => line.spokenText),
    }
    const seq = input.seq ?? null
    // Once finished, an order stays finished: a later save only changes its lines.
    const finished = input.final ? { finishedOnCallAt: new Date() } : {}
    if (existing) {
      if (existing.status !== "pending_review") return { status: "already_reviewed" as const, number: existing.number }
      // A manager pressed «Подтвердить» and 1C has, may have, or refused these
      // lines: a late save of the call must not change them under 1C.
      if (existing.erpState !== null) return { status: "already_reviewed" as const, number: existing.number }
      if (input.afterCall && existing.revision !== existing.stationRevision) return { status: "already_reviewed" as const, number: existing.number }
      if (seq !== null && existing.stationSeq !== null && seq <= existing.stationSeq) {
        // The final save may arrive behind a later one (the station's spool).
        if (input.final && !existing.finishedOnCallAt) await tx.pharmacyPhoneOrder.update({ where: { id: existing.id }, data: finished })
        const held = existing.lines
        return { status: "saved" as const, orderId: existing.id, number: existing.number, revision: existing.revision,
          created: false, changed: false, total: existing.totalAmount.toFixed(2), currency: "AZN" as const,
          priced: held.filter(line => line.lineTotal).length,
          unpriced: held.filter(line => line.status === "resolved" && !line.lineTotal).map(line => line.spokenText),
          notFound: held.filter(line => line.status === "not_found").map(line => line.spokenText) }
      }
      if (sameLines(existing.lines.map(line => ({ ...line, status: line.status as ResolvedLine["status"] })), lines)) {
        if (seq !== null || input.final) {
          await tx.pharmacyPhoneOrder.update({ where: { id: existing.id },
            data: { ...(seq !== null ? { stationSeq: seq } : {}), ...(existing.finishedOnCallAt ? {} : finished) } })
        }
        return { status: "saved" as const, orderId: existing.id, number: existing.number, revision: existing.revision,
          created: false, changed: false, ...summary }
      }
      // Claimed at the revision read above: a manager's change since then
      // (possible once the call is over) wins over the call's list.
      const bumped = await tx.pharmacyPhoneOrder.updateMany({
        where: { id: existing.id, organizationId: orgId, revision: existing.revision, status: "pending_review", erpState: null },
        data: { ...(input.pharmacyName && !input.correction ? { pharmacyName: input.pharmacyName, pharmacyIdentification: input.identification,
            pharmacyGuid: input.pharmacyGuid ?? null, pharmacyAddress: input.pharmacyAddress ?? null, companyId: company?.id ?? null } : {}),
          totalAmount: total, revision: { increment: 1 }, catalogSource: input.catalog.source, catalogScopeKey: input.catalog.scopeKey,
          catalogVersion: input.catalog.version, catalogObservedAt: new Date(input.catalog.observedAt),
          stationSeq: input.correction ? STATION_SEQ_CLOSED : seq, stationRevision: existing.revision + 1, ...(existing.finishedOnCallAt ? {} : finished),
          ...(input.afterCall ? { managerNotice: Prisma.DbNull, ...(input.correction ? {} : { pharmacyReceipt: Prisma.DbNull }) } : {}) },
      })
      if (bumped.count !== 1) return { status: "already_reviewed" as const, number: existing.number }
      await tx.pharmacyPhoneOrderLine.deleteMany({ where: { orderId: existing.id, organizationId: orgId } })
      await tx.pharmacyPhoneOrderLine.createMany({ data: lineRows.map(line => ({ ...line, orderId: existing.id })) })
      return { status: "saved" as const, orderId: existing.id, number: existing.number, revision: existing.revision + 1,
        created: false, changed: true, ...summary }
    }
    const last = await tx.pharmacyPhoneOrder.aggregate({ where: { organizationId: orgId }, _max: { number: true } })
    const created = await tx.pharmacyPhoneOrder.create({
      data: {
        organizationId: orgId, number: (last._max.number ?? 1000) + 1, providerCallId: input.providerCallId,
        callStartedAt: new Date(input.callStartedAt),
        callerPhone: encryptForTenantBound(orgId, PHONE_ORDERS_TABLE, "callerPhone", input.callerPhoneE164),
        pharmacyIdentification: input.identification, pharmacyName: input.pharmacyName ?? null,
        pharmacyGuid: input.pharmacyGuid ?? null, pharmacyAddress: input.pharmacyAddress ?? null, companyId: company?.id ?? null,
        catalogSource: input.catalog.source, catalogScopeKey: input.catalog.scopeKey, catalogVersion: input.catalog.version,
        catalogObservedAt: new Date(input.catalog.observedAt), totalAmount: total,
        stationSeq: seq, stationRevision: 1, ...finished,
        ...(input.source ? { source: input.source, conversationId: input.conversationId ?? null } : {}),
        lines: { create: lineRows },
      },
    })
    return { status: "saved" as const, orderId: created.id, number: created.number, revision: created.revision,
      created: true, changed: true, ...summary }
  }, { isolationLevel: "ReadCommitted", maxWait: 2000, timeout: 5000 }))
}

export { PHONE_ORDER_CALLER_CANCELLED }

/**
 * The pharmacy cancels the call's whole order while still on the line
 * (owner's call 2026-10-31: asked to cancel, the agent said goodbye and the
 * order went to the managers). The order becomes rejected with
 * PHONE_ORDER_CALLER_CANCELLED and no person, so the end of the call sends
 * no WhatsApp about it and any later save of the call is refused. Only an
 * order still waiting for review and not yet sent to 1C; a call without an
 * order has nothing to cancel.
 */
export async function cancelPhoneOrderFromCall(db: PrismaClient, input: { organizationId: string; providerCallId: string; seq?: number })
  : Promise<{ status: "cancelled"; number: number | null } | { status: "already_reviewed"; number: number }> {
  const orgId = input.organizationId
  return runWithTenant(orgId, () => db.$transaction(async tx => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`pharmacy_phone_orders:${orgId}`}, 0))`
    const existing = await tx.pharmacyPhoneOrder.findUnique({
      where: { organizationId_providerCallId: { organizationId: orgId, providerCallId: input.providerCallId } },
      select: { id: true, number: true, status: true, erpState: true, rejectReason: true },
    })
    if (!existing) return { status: "cancelled" as const, number: null }
    if (existing.status === "rejected" && existing.rejectReason === PHONE_ORDER_CALLER_CANCELLED) {
      return { status: "cancelled" as const, number: existing.number }
    }
    if (existing.status !== "pending_review" || existing.erpState !== null) return { status: "already_reviewed" as const, number: existing.number }
    const done = await tx.pharmacyPhoneOrder.updateMany({
      where: { id: existing.id, organizationId: orgId, status: "pending_review", erpState: null },
      data: { status: "rejected", rejectedAt: new Date(), rejectedById: null, rejectReason: PHONE_ORDER_CALLER_CANCELLED,
        revision: { increment: 1 }, ...(input.seq !== undefined ? { stationSeq: input.seq } : {}) },
    })
    return done.count === 1 ? { status: "cancelled" as const, number: existing.number } : { status: "already_reviewed" as const, number: existing.number }
  }, { isolationLevel: "ReadCommitted", maxWait: 2000, timeout: 5000 }))
}

/**
 * What the managers let through: for every line of a confirmed order taken on
 * this catalog, the caller's words and the 1C product it ended as (after any
 * correction of theirs). The line learns names from it (zeytun-learned-names.ts).
 * Newest first; lines a manager added himself carry "—" for the words.
 */
export async function confirmedPhoneOrderLines(db: PrismaClient,
  input: { organizationId: string; catalogScopeKey: string; since: Date; limit: number }) {
  const orgId = input.organizationId
  const rows = await runWithTenant(orgId, async () => await db.pharmacyPhoneOrderLine.findMany({
    where: { organizationId: orgId, status: "resolved", externalId: { not: null },
      order: { organizationId: orgId, status: "confirmed", catalogScopeKey: input.catalogScopeKey, confirmedAt: { gte: input.since } } },
    select: { spokenText: true, externalId: true }, orderBy: [{ createdAt: "desc" }, { id: "asc" }], take: input.limit,
  }))
  return rows.map(row => ({ spoken: row.spokenText, externalId: row.externalId! }))
}

/**
 * Every product the line wrote on this catalog, newest first, whatever became
 * of the order: what pharmacies ask for, as hints for the recognizer.
 */
export async function orderedPhoneOrderProducts(db: PrismaClient,
  input: { organizationId: string; catalogScopeKey: string; since: Date; limit: number }) {
  const orgId = input.organizationId
  const rows = await runWithTenant(orgId, async () => await db.pharmacyPhoneOrderLine.findMany({
    where: { organizationId: orgId, status: "resolved", externalId: { not: null },
      order: { organizationId: orgId, catalogScopeKey: input.catalogScopeKey, createdAt: { gte: input.since } } },
    select: { externalId: true }, orderBy: [{ createdAt: "desc" }, { id: "asc" }], take: input.limit,
  }))
  return rows.map(row => row.externalId!)
}
