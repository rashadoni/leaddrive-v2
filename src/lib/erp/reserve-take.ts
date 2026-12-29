/**
 * What a posting does to the goods kept for customers (ERP card 047f, rules B-624, B-625). A sale takes what was kept for its own customer; any document that
 * takes goods by somebody's will is refused when it would leave less than is kept for the others. Asked inside the posting, when the quantities are written and
 * the totals of the places are locked — so two sales do not pass by one promise.
 */
import { Prisma } from "@prisma/client"
import type { prisma } from "@/lib/prisma"
import { fromUnits, SCALE, toUnits } from "@/lib/erp/document-math"
import { ErpRefusal } from "@/lib/erp/legal-entity-store"
import { ASKED_KINDS, share } from "@/lib/erp/reserve"

type Tx = typeof prisma
export interface TakenLine { legalEntityId: string; itemId: string; warehouseId: string; direction: "in" | "out"; quantity: string; lineNo?: number }
export interface OpenWant { id: string; legalEntityId: string; warehouseId: string; itemId: string; counterpartyId: string; left: string; until: string; /** false — over or let go: named only because the document took from it before. */ open: boolean }
const units = (text: string) => toUnits(text, SCALE.quantity)
const placeKey = (one: Pick<TakenLine, "legalEntityId" | "itemId" | "warehouseId">) => `${one.legalEntityId}|${one.itemId}|${one.warehouseId}`

/**
 * What is promised and not taken yet, the earliest promise first. `without` — the document whose own takes are not counted: it is being posted. `also` —
 * promises it had taken from before, open or not: a sale corrected after the last day keeps what it took.
 */
export async function openWants(db: Tx, orgId: string, today: string, asked: { itemIds?: readonly string[]; legalEntityId?: string; warehouseId?: string; without?: string; also?: readonly string[] } = {}): Promise<OpenWant[]> {
  if (asked.itemIds && !asked.itemIds.length) return []
  return (await db.$queryRaw`
    SELECT r."id", r."legalEntityId", r."warehouseId", l."itemId", r."counterpartyId", to_char(r."untilOn", 'YYYY-MM-DD') AS "until",
           (r."releasedAt" IS NULL AND r."untilOn" >= ${today}::date) AS "open",
           (l."quantity" - COALESCE((SELECT SUM(t."quantity") FROM "erp_reservation_takes" t
              WHERE t."organizationId" = l."organizationId" AND t."reservationId" = l."reservationId" AND t."itemId" = l."itemId" AND t."documentId" <> ${asked.without ?? ""}), 0))::text AS "left"
      FROM "erp_reservations" r JOIN "erp_reservation_lines" l ON l."organizationId" = r."organizationId" AND l."reservationId" = r."id"
     WHERE r."organizationId" = ${orgId} AND ((r."releasedAt" IS NULL AND r."untilOn" >= ${today}::date) ${asked.also?.length ? Prisma.sql`OR r."id" IN (${Prisma.join([...asked.also])})` : Prisma.empty})
       ${asked.itemIds ? Prisma.sql`AND l."itemId" IN (${Prisma.join([...asked.itemIds])})` : Prisma.empty}
       ${asked.legalEntityId ? Prisma.sql`AND r."legalEntityId" = ${asked.legalEntityId}` : Prisma.empty} ${asked.warehouseId ? Prisma.sql`AND r."warehouseId" = ${asked.warehouseId}` : Prisma.empty}
     ORDER BY r."createdAt", r."id", l."lineNo"`) as OpenWant[]
}

/** How much leaves each place by these lines; what comes is not counted. */
function leaving(lines: readonly TakenLine[]): Map<string, { place: TakenLine; units: bigint }> {
  const sums = new Map<string, { place: TakenLine; units: bigint }>()
  for (const line of lines) if (line.direction === "out") sums.set(placeKey(line), { place: line, units: (sums.get(placeKey(line))?.units ?? 0n) + units(line.quantity) })
  return sums
}

export async function settleReservations(tx: Tx, orgId: string, documentId: string, before: readonly TakenLine[], after: readonly TakenLine[], wanted: readonly TakenLine[], now: string): Promise<void> {
  const was = leaving(before), takes = leaving(after)
  if (!was.size && !takes.size) return
  const [head] = (await tx.$queryRaw`SELECT "kind", "counterpartyId" FROM "erp_documents" WHERE "organizationId" = ${orgId} AND "id" = ${documentId}`) as { kind: string; counterpartyId: string | null }[]
  if (!head || !ASKED_KINDS.includes(head.kind)) return
  const customer = head.kind === "sale" ? head.counterpartyId : null
  const taken: { reservationId: string }[] = customer || was.size ? await tx.erpReservationTake.findMany({ where: { organizationId: orgId, documentId }, select: { reservationId: true } }) : []
  if (taken.length) await tx.erpReservationTake.deleteMany({ where: { organizationId: orgId, documentId } })
  if (!takes.size) return
  const also = [...new Set(taken.map((one) => one.reservationId))]
  const places = [...takes.values()]
  const wants = await openWants(tx, orgId, now.slice(0, 10), { itemIds: [...new Set(places.map((one) => one.place.itemId))], without: documentId, also })
  if (!wants.length) return
  const byPlace = new Map<string, OpenWant[]>()
  for (const want of wants) if (units(want.left) > 0n) byPlace.set(placeKey(want), [...(byPlace.get(placeKey(want)) ?? []), want])

  // The customer's own promise is taken first: what the sale named before, then the one that ends sooner.
  const rows: { organizationId: string; documentId: string; reservationId: string; itemId: string; quantity: string }[] = []
  if (customer) for (const [key, { place, units: goes }] of takes) {
    let left = goes
    const own = (byPlace.get(key) ?? []).filter((want) => want.counterpartyId === customer)
      .sort((a, b) => Number(also.includes(b.id)) - Number(also.includes(a.id)) || (a.until < b.until ? -1 : a.until > b.until ? 1 : 0))
    for (const want of own) {
      const part = units(want.left) < left ? units(want.left) : left
      if (part <= 0n) continue
      rows.push({ organizationId: orgId, documentId, reservationId: want.id, itemId: place.itemId, quantity: fromUnits(part, SCALE.quantity) })
      left -= part
    }
  }
  if (rows.length) await tx.erpReservationTake.createMany({ data: rows })

  const grown = [...takes].filter(([key, { units: goes }]) => byPlace.has(key) && goes > (was.get(key)?.units ?? 0n))
  if (!grown.length) return
  const [settings] = (await tx.$queryRaw`SELECT "allowNegativeStock" AS "allowed" FROM "erp_posting_settings" WHERE "organizationId" = ${orgId}`) as { allowed: boolean }[]
  // Where goods may leave before they have come, the quantities say nothing about what is there.
  if (settings?.allowed) return
  const totals = (await tx.$queryRaw`
    SELECT "legalEntityId", "itemId", "warehouseId", "quantity"::text AS "quantity" FROM "wh_balances"
     WHERE "organizationId" = ${orgId} AND ("legalEntityId", "itemId", "warehouseId") IN (${Prisma.join(grown.map(([, { place }]) => Prisma.sql`(${place.legalEntityId}, ${place.itemId}, ${place.warehouseId})`))})`) as (Pick<TakenLine, "legalEntityId" | "itemId" | "warehouseId"> & { quantity: string })[]
  const stockOf = new Map(totals.map((one) => [placeKey(one), units(one.quantity)]))
  for (const [key, { place, units: goes }] of grown) {
    const left = stockOf.get(key) ?? 0n, there = left + goes
    const open = byPlace.get(key)!.filter((want) => want.open), kept = share(there, open.map((want) => ({ id: want.id, units: units(want.left) })))
    const others = open.filter((want) => want.counterpartyId !== customer && kept.get(want.id)! > 0n)
    const held = others.reduce((sum, want) => sum + kept.get(want.id)!, 0n)
    if (left < held) await refuse(tx, orgId, { place, asked: goes, stock: there, free: there > held ? there - held : 0n, others: others.map((want) => ({ id: want.id, counterpartyId: want.counterpartyId, until: want.until, quantity: fromUnits(kept.get(want.id)!, SCALE.quantity) })), line: wanted.find((line) => line.direction === "out" && placeKey(line) === key)?.lineNo })
  }
}

interface Refused { place: TakenLine; asked: bigint; stock: bigint; free: bigint; line?: number; others: { id: string; counterpartyId: string; until: string; quantity: string }[] }
/** Named by the customer: «6 из них отложены для …» (rule B-624). */
async function refuse(tx: Tx, orgId: string, { place, asked, stock, free, line, others }: Refused): Promise<never> {
  const [item, warehouse, customers, authors] = await Promise.all([
    tx.product.findFirst({ where: { organizationId: orgId, id: place.itemId }, select: { name: true, unit: true } }) as Promise<{ name: string; unit: string | null } | null>,
    tx.erpWarehouse.findFirst({ where: { organizationId: orgId, id: place.warehouseId }, select: { name: true } }) as Promise<{ name: string } | null>,
    tx.company.findMany({ where: { organizationId: orgId, id: { in: others.map((one) => one.counterpartyId) } }, select: { id: true, name: true } }) as Promise<{ id: string; name: string }[]>,
    tx.$queryRaw`SELECT r."id", COALESCE(u."name", '') AS "name" FROM "erp_reservations" r LEFT JOIN "users" u ON u."id" = r."authorId" AND u."organizationId" = r."organizationId" WHERE r."organizationId" = ${orgId} AND r."id" IN (${Prisma.join(others.map((one) => one.id))})` as Promise<{ id: string; name: string }[]>,
  ])
  throw new ErpRefusal("KEPT_FOR_OTHERS", 409, {
    itemId: place.itemId, item: item?.name ?? "", unit: item?.unit ?? "", warehouse: warehouse?.name ?? "", asked: fromUnits(asked, SCALE.quantity), stock: fromUnits(stock, SCALE.quantity), free: fromUnits(free, SCALE.quantity), ...(line ? { line } : {}),
    kept: others.map((one) => ({ id: one.id, quantity: one.quantity, until: one.until, counterparty: customers.find((company) => company.id === one.counterpartyId)?.name ?? "", author: authors.find((author) => author.id === one.id)?.name ?? "" })),
  })
}
