/** The database side of `directory-cards.ts`: the cards of warehouses and companies, and the accountant's panel. Nothing is written. */
import { WORKING_VALUATION } from "@/lib/erp/accounting-settings"
import { readCostFrom } from "@/lib/erp/cost-store"
import { owedToSuppliers } from "@/lib/erp/debts-store"
import { cancelledAfter } from "@/lib/erp/eqaime-receipt-store"
import { countNotReflected } from "@/lib/erp/reflection-store"
import { prisma } from "@/lib/prisma"
import { hiddenFields } from "@/lib/erp/counterparties-store"
import { fromUnits, SCALE, toUnits } from "@/lib/erp/document-math"
import { OPENING_BALANCE_KIND } from "@/lib/erp/documents"
import { organizationNow } from "@/lib/erp/organization-clock"
import type { AccountingSummary, PartnerCard, PartnerCards, PartnerView, PlaceCards } from "@/lib/erp/directory-cards"
import { countLateEqaime } from "@/lib/erp/eqaime-store"
import { firstMonthOf } from "@/lib/erp/vat-month-store"
import { readWarehouses } from "@/lib/erp/warehouses-store"
import { foldForSearch } from "@/lib/products/picker-groups"

const money = (value: unknown) => fromUnits(toUnits(String(value ?? 0), SCALE.money), SCALE.money)
const PARTNER_PAGE = 40
const NAMES = 3

/** Every warehouse with who is in charge, what lies in it and how long ago it was counted. */
export async function readPlaceCards(orgId: string, userId: string): Promise<Omit<PlaceCards, "mayWrite">> {
  const { warehouses, mainId } = await readWarehouses(orgId, userId)
  const [today, held, folders, counts, responsibles] = await Promise.all([
    organizationNow(orgId).then((now) => now.slice(0, 10)),
    prisma.$queryRaw`
      SELECT s."warehouseId", COALESCE(p."folderId", '') AS "folderId", COUNT(*)::int AS "items", COUNT(*) FILTER (WHERE s."sum" < 0)::int AS "negative"
        FROM (SELECT "warehouseId", "itemId", SUM("quantity") AS "sum" FROM "wh_balances" WHERE "organizationId" = ${orgId} GROUP BY "warehouseId", "itemId") s
        LEFT JOIN "products" p ON p."organizationId" = ${orgId} AND p."id" = s."itemId"
       WHERE s."sum" <> 0 GROUP BY s."warehouseId", COALESCE(p."folderId", '')` as Promise<{ warehouseId: string; folderId: string; items: number; negative: number }[]>,
    prisma.erpItemFolder.findMany({ where: { organizationId: orgId }, select: { id: true, name: true } }) as Promise<{ id: string; name: string }[]>,
    prisma.erpDocument.findMany({ where: { organizationId: orgId, kind: "stocktaking", state: { in: ["draft", "posted"] } }, select: { id: true, warehouseId: true, state: true, date: true }, orderBy: { date: "desc" }, take: 500 }) as Promise<{ id: string; warehouseId: string | null; state: string; date: Date }[]>,
    prisma.erpWarehouseResponsible.findMany({ where: { organizationId: orgId }, select: { warehouseId: true, validFrom: true, fullName: true } }) as Promise<{ warehouseId: string; validFrom: Date | null; fullName: string }[]>,
  ])
  const folderName = new Map(folders.map((one) => [one.id, one.name]))
  return {
    mainId,
    places: warehouses.map((one) => {
      const inside = held.filter((row) => row.warehouseId === one.id)
      const since = responsibles.filter((row) => row.warehouseId === one.id && row.fullName === one.responsible && row.validFrom && row.validFrom.toISOString().slice(0, 10) <= today)
        .map((row) => row.validFrom!.toISOString().slice(0, 10)).sort().at(-1) ?? null
      return {
        id: one.id, code: one.code, name: one.name, comment: one.comment, responsible: one.responsible, since,
        items: inside.reduce((sum, row) => sum + row.items, 0), negative: inside.reduce((sum, row) => sum + row.negative, 0),
        folders: inside.map((row) => ({ id: row.folderId, name: folderName.get(row.folderId) ?? "", count: row.items })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, "az")),
        counted: counts.find((row) => row.warehouseId === one.id && row.state === "posted")?.date.toISOString().slice(0, 10) ?? null,
        counting: counts.find((row) => row.warehouseId === one.id && row.state === "draft")?.id ?? null,
      }
    }),
  }
}

/** The companies goods come from and go to, the latest first; under «all» and in the search — every company of the CRM. */
export async function readPartnerCards(orgId: string, role: string, asked: { view: PartnerView; search?: string; skip?: number }): Promise<Omit<PartnerCards, "mayWrite">> {
  const [today, dealt, hidden] = await Promise.all([
    organizationNow(orgId).then((now) => now.slice(0, 10)),
    prisma.$queryRaw`
      SELECT DISTINCT ON ("counterpartyId", "kind") "id", "kind", "counterpartyId", to_char("date", 'YYYY-MM-DD"T"HH24:MI:SS') AS "date"
        FROM "erp_documents" WHERE "organizationId" = ${orgId} AND "kind" IN ('receipt', 'sale') AND "state" = 'posted' AND "counterpartyId" IS NOT NULL
       ORDER BY "counterpartyId", "kind", "date" DESC, "number" DESC` as Promise<{ id: string; kind: "receipt" | "sale"; counterpartyId: string; date: string }[]>,
    hiddenFields(orgId, role),
  ])
  const voenHidden = hidden.has("voen")
  const words = foldForSearch((asked.search ?? "").trim())
  const everyone = asked.view === "all" || Boolean(words)
  const [companies, all] = await Promise.all([
    prisma.company.findMany({ where: { organizationId: orgId, ...(everyone ? {} : { id: { in: [...new Set(dealt.map((row) => row.counterpartyId))] } }) }, select: { id: true, name: true, voen: true }, orderBy: { name: "asc" }, take: 20_000 }) as Promise<{ id: string; name: string; voen: string | null }[]>,
    prisma.company.count({ where: { organizationId: orgId } }) as Promise<number>,
  ])
  const byParty = new Map<string, typeof dealt>()
  for (const row of dealt) byParty.set(row.counterpartyId, [...(byParty.get(row.counterpartyId) ?? []), row])
  const known = new Set(companies.map((one) => one.id))
  const lastOf = (id: string) => (byParty.get(id) ?? []).reduce<(typeof dealt)[number] | null>((last, row) => (!last || row.date > last.date ? row : last), null)
  const digits = (asked.search ?? "").replace(/\D/g, "")
  const matching = companies.filter((one) => {
    if (words) return foldForSearch(one.name).includes(words) || (!voenHidden && digits.length > 2 && (one.voen ?? "").includes(digits))
    const kinds = (byParty.get(one.id) ?? []).map((row) => row.kind)
    return asked.view === "all" || (asked.view === "dealt" ? kinds.length > 0 : kinds.includes(asked.view === "suppliers" ? "receipt" : "sale"))
  })
  const ordered = matching.map((one) => ({ ...one, last: lastOf(one.id) })).sort((a, b) => (b.last?.date ?? "").localeCompare(a.last?.date ?? "") || a.name.localeCompare(b.name, "az"))
  const skip = asked.skip ?? 0
  const shown = ordered.slice(skip, skip + PARTNER_PAGE)
  const documents = shown.flatMap((one) => (one.last ? [one.last.id] : []))
  const [sums, lines] = documents.length ? await Promise.all([
    prisma.erpDocumentLine.groupBy({ by: ["documentId"], where: { organizationId: orgId, documentId: { in: documents } }, _count: { _all: true }, _sum: { total: true } }) as Promise<{ documentId: string; _count: { _all: number }; _sum: { total: unknown } }[]>,
    prisma.erpDocumentLine.findMany({ where: { organizationId: orgId, documentId: { in: documents }, lineNo: { lte: NAMES } }, select: { documentId: true, itemId: true }, orderBy: { lineNo: "asc" } }) as Promise<{ documentId: string; itemId: string }[]>,
  ]) : [[], []]
  const items = lines.length ? (await prisma.product.findMany({ where: { organizationId: orgId, id: { in: [...new Set(lines.map((line) => line.itemId))] } }, select: { id: true, name: true } })) as { id: string; name: string }[] : []
  const itemName = new Map(items.map((one) => [one.id, one.name]))
  const sumOf = new Map(sums.map((one) => [one.documentId, one]))
  const parties = [...byParty.entries()].filter(([id]) => known.has(id) || everyone)
  const counted = (kind?: "receipt" | "sale") => parties.filter(([, rows]) => !kind || rows.some((row) => row.kind === kind)).length
  return {
    today, more: ordered.length > skip + PARTNER_PAGE,
    counts: { dealt: counted(), suppliers: counted("receipt"), buyers: counted("sale"), all },
    partners: shown.map(({ id, name, voen, last }): PartnerCard => ({
      id, name, voen: voenHidden ? "" : voen ?? "", sells: (byParty.get(id) ?? []).some((row) => row.kind === "receipt"), buys: (byParty.get(id) ?? []).some((row) => row.kind === "sale"),
      last: last && {
        kind: last.kind, id: last.id, date: last.date, count: sumOf.get(last.id)?._count._all ?? 0, total: money(sumOf.get(last.id)?._sum.total),
        items: lines.filter((line) => line.documentId === last.id).map((line) => itemName.get(line.itemId) ?? "").filter(Boolean),
      },
    })),
  }
}

const moneyOf = (places: readonly { amount: unknown }[]) => fromUnits(places.reduce((sum, one) => sum + toUnits(String(one.amount), SCALE.money), 0n), SCALE.money)
/** The accountant's panel: the e-qaimə, the month, and whether the rules of the books are said. */
export async function readAccountingSummary(orgId: string, { legalEntityId }: { /** «Организация:» over the panel (rule A-04). */ legalEntityId?: string } = {}): Promise<AccountingSummary> {
  const now = await organizationNow(orgId)
  const today = now.slice(0, 10)
  const month = `${today.slice(0, 7)}-01T00:00:00`
  const monthAgo = new Date(new Date(`${today}T00:00:00.000Z`).getTime() - 30 * 86_400_000)
  const ofOne = legalEntityId ? { legalEntityId } : {}
  const withEqaime = { organizationId: orgId, ...ofOne, kind: { in: ["receipt", "sale"] }, state: "posted", /** A supplier abroad writes none (card 047j). */ currency: "AZN" }
  // First and alone: the first reading puts the supplied chart and rules in, and the chart is counted below.
  const waiting = await countNotReflected(orgId)
  const [missing, late, withNumber, sums, entities, policies, taxes, accounts, opening, debt, cancelled, costFrom, places] = await Promise.all([
    prisma.erpDocument.count({ where: { ...withEqaime, incomingNumber: "" } }) as Promise<number>,
    countLateEqaime(orgId, ofOne),
    prisma.erpDocument.count({ where: { ...withEqaime, incomingNumber: { not: "" }, date: { gte: monthAgo } } }) as Promise<number>,
    prisma.$queryRaw`
      SELECT d."kind", COUNT(DISTINCT d."id")::int AS "documents", COALESCE(SUM(l."total"), 0)::text AS "total", COALESCE(SUM(ROUND(l."vat", 2)), 0)::text AS "vat"
        FROM "erp_documents" d LEFT JOIN "erp_document_lines" l ON l."organizationId" = ${orgId} AND l."documentId" = d."id"
       WHERE d."organizationId" = ${orgId} AND (${legalEntityId ?? ""} = '' OR d."legalEntityId" = ${legalEntityId ?? ""}) AND d."state" = 'posted' AND d."kind" IN ('receipt', 'sale') AND d."date" >= ${month}::timestamp AND d."date" <= ${`${today}T23:59:59`}::timestamp
       GROUP BY d."kind"` as Promise<{ kind: string; documents: number; total: string; vat: string }[]>,
    prisma.erpLegalEntity.findMany({ where: { organizationId: orgId, ...(legalEntityId ? { id: legalEntityId } : {}) }, select: { id: true, shortName: true, name: true, voen: true }, orderBy: { createdAt: "asc" } }) as Promise<{ id: string; shortName: string; name: string; voen: string | null }[]>,
    prisma.erpAccountingPolicy.findMany({ where: { organizationId: orgId, ...ofOne }, select: { stockValuation: true }, orderBy: { validFrom: "desc" }, take: 1 }) as Promise<{ stockValuation: "average" | "fifo" }[]>,
    prisma.erpTaxSetting.findMany({ where: { organizationId: orgId, ...ofOne, page: "vat" }, select: { vatExempt: true }, orderBy: { validFrom: "desc" }, take: 1 }) as Promise<{ vatExempt: boolean | null }[]>,
    prisma.erpAccount.count({ where: { organizationId: orgId } }) as Promise<number>,
    prisma.erpDocument.count({ where: { organizationId: orgId, ...ofOne, kind: { in: ["opening", OPENING_BALANCE_KIND] }, state: "posted" } }) as Promise<number>,
    owedToSuppliers(orgId, legalEntityId), cancelledAfter(orgId, legalEntityId), readCostFrom(prisma, orgId),
    prisma.erpCashBalance.findMany({ where: { organizationId: orgId, ...ofOne }, select: { bankAccountId: true, amount: true } }) as Promise<{ bankAccountId: string; amount: unknown }[]>,
  ])
  const of = (kind: string) => sums.find((one) => one.kind === kind)
  // The organization whose month waits, or the first one: a few are asked, a panel is not a report.
  const months = await Promise.all(entities.slice(0, 5).map(async (one) => ({ legalEntityId: one.id, ...(await firstMonthOf(orgId, one.id, now)) })))
  return {
    today, eqaime: { missing, late, withNumber }, vatMonth: months.find((one) => one.waits) ?? months[0] ?? null, debt, waiting, cancelled,
    money: { bank: moneyOf(places.filter((one) => one.bankAccountId)), cash: moneyOf(places.filter((one) => !one.bankAccountId)) },
    month: { bought: money(of("receipt")?.total), sold: money(of("sale")?.total), vat: money(of("sale")?.vat), documents: sums.reduce((sum, one) => sum + one.documents, 0) },
    rules: {
      organization: { count: entities.length, name: entities[0]?.shortName || entities[0]?.name || "", ready: entities.length > 0 && entities.every((one) => Boolean(one.voen)) },
      valuation: policies[0]?.stockValuation ?? WORKING_VALUATION, vatPayer: taxes[0]?.vatExempt !== true, accounts, opening: opening > 0, costFrom,
    },
  }
}
