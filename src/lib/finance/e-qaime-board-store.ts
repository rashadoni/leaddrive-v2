/**
 * What «E-qaimə» shows, read from the database (rules: e-qaime-board.ts): the list by what there is to do, the band above
 * it, and one invoice. What a payment is called comes from «Biz ödəyirik», what the registry said — from the check beside
 * a contract: the screens cannot disagree. Runs inside the tenant scope of the route.
 */
import type { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { checkIsOld } from "@/lib/clm/counterparty-check"
import { readTaxChecks, type StoredTaxCheck } from "@/lib/clm/counterparty-check-store"
import { eQaimeWhere, type EQaimeDirection } from "@/lib/finance/e-qaime"
import { WAITING_E_QAIME_STATUSES, periodDays, periodsOf, priceNews, readPeriod, shiftMonths, type AnalysisInvoice, type PriceNews } from "@/lib/finance/e-qaime-analysis"
import { billTitle } from "@/lib/finance/e-qaime-bill"
import {
  INBOX_GROUPS, OUTBOX_GROUPS, SIMILAR_DAYS, STILL_OPEN_DAYS, byGroup, daysSince, eQaimeGroup, isLive, monthSides, similarBill,
  type EQaimeGroup, type MaybeBill, type MonthSide,
} from "@/lib/finance/e-qaime-board"
import { eQaimeCalendar } from "@/lib/finance/e-qaime-insight-store"
import { stateOf, type RiskState } from "@/lib/finance/e-qaime-risks"
import { cents } from "@/lib/finance/open-items"
import type { PayRow } from "@/lib/finance/pay/board"
import { sheetOf, type PayCardEQaime } from "@/lib/finance/pay/card"
import { loadBillRows, type PayReader } from "@/lib/finance/pay/store"
import { bringsGoods, eQaimeReceipts, eQaimeReceived } from "@/lib/invoices/books-link"
import { decimalToNumber } from "@/lib/prisma-decimal"

/** More than this in one view: the screen says so instead of a short sum. */
const VIEW_MAX = 5_000
/** The last purchases of a supplier an earlier price is looked for in. */
const EARLIER_MAX = 60
const DAY_MS = 86_400_000

export interface EQaimeRow {
  id: string
  direction: EQaimeDirection
  number: string
  /** On the organization's calendar. */
  day: string
  /** Whole days since then. */
  days: number
  party: { name: string; voen: string | null; companyId: string | null }
  /** What it is for, in a few words: the first line and how many more. */
  what: string
  net: number
  vat: number
  total: number
  /** The portal's own words. */
  status: string
  kind: string | null
  group: EQaimeGroup
  /** Its payment, as «Biz ödəyirik» shows it. */
  pay: PayRow | null
  /** A bill entered by hand that may be this purchase: asked before a second one is written. */
  similar: Pick<MaybeBill, "id" | "number" | "title" | "day"> | null
  /** «Ödəniş lazım deyil». */
  hidden: boolean
  /** The warehouse receipt made from it. */
  receipt: { id: string; number: string } | null
  /** Taken into the accounting: its debt is kept there. */
  received: boolean
  risk: RiskState
}

export interface EQaimeBoard {
  today: string
  direction: EQaimeDirection
  /** null — a search looks through all of them. */
  period: string | null
  periods: string[]
  groups: { id: EQaimeGroup; count: number; sum: number; rows: EQaimeRow[] }[]
  /** Invoices of the view that count, a direction each. */
  counts: Record<EQaimeDirection, number>
  /** Whatever is picked below: all that wait for our answer, and this month. */
  waiting: { count: number; sum: number; days: number }
  month: { id: string; bought: MonthSide; sold: MonthSide }
  /** Of the last twelve months' counterparties: those the registry has something against. */
  risky: { count: number; name: string | null }
  companies: { voen: string; name: string }[]
  lastSync: { at: string; ownName: string; ownVoen: string; by: string | null } | null
  capped: boolean
}

export interface EQaimeCard {
  row: EQaimeRow
  sheet: PayCardEQaime
  comment: string | null
  check: StoredTaxCheck | null
  /** Older than thirty days: worth asking again. */
  old: boolean
  prices: PriceNews[]
  goods: boolean
  /** The bill was entered by hand and tied to it: it can be untied. */
  tied: boolean
}

const SEEN = {
  id: true, direction: true, kind: true, status: true, serialNumber: true, issuedAt: true, netAmount: true, vatAmount: true, totalAmount: true,
  counterpartyVoen: true, counterpartyName: true, counterpartyCompany: { select: { id: true, name: true } }, billId: true, payHiddenAt: true,
} satisfies Prisma.EQaimeInvoiceSelect
type Seen = Prisma.EQaimeInvoiceGetPayload<{ select: typeof SEEN }>
const sum = (value: unknown) => cents(decimalToNumber(value as Prisma.Decimal))

/** The rows of a page: the group is decided already, the rest is read for these only. */
async function fill(reader: PayReader, seen: readonly Seen[], groups: ReadonlyMap<string, EQaimeGroup>, received: ReadonlySet<string>, checks: ReadonlyMap<string, StoredTaxCheck>, dayOf: (at: Date) => string, today: string, now: Date): Promise<EQaimeRow[]> {
  if (seen.length === 0) return []
  const { orgId } = reader
  const ids = seen.map((row) => row.id)
  const open = seen.filter((row) => groups.get(row.id) === "pay")
  const days = open.map((row) => row.issuedAt.getTime())
  const [items, bills, receipts, maybe] = await Promise.all([
    prisma.eQaimeInvoice.findMany({ where: { organizationId: orgId, id: { in: ids } }, select: { id: true, items: true } }) as Promise<{ id: string; items: unknown }[]>,
    loadBillRows(reader, seen.flatMap((row) => row.billId ?? []), now),
    eQaimeReceipts(orgId, seen.filter((row) => row.direction === "inbox").map((row) => row.id)),
    (open.length === 0 ? Promise.resolve([]) : prisma.bill.findMany({
      where: {
        organizationId: orgId, currency: "AZN", status: { not: "cancelled" }, eQaime: { is: null }, totalAmount: { in: [...new Set(open.map((row) => sum(row.totalAmount)))] },
        issueDate: { gte: new Date(Math.min(...days) - (SIMILAR_DAYS + 1) * DAY_MS), lte: new Date(Math.max(...days) + (SIMILAR_DAYS + 1) * DAY_MS) },
      },
      select: { id: true, billNumber: true, title: true, issueDate: true, vendorId: true, vendorName: true, totalAmount: true }, orderBy: { issueDate: "desc" }, take: 500,
    })) as Promise<{ id: string; billNumber: string; title: string; issueDate: Date; vendorId: string | null; vendorName: string; totalAmount: Prisma.Decimal }[]>,
  ])
  const titles = new Map(items.map((row) => [row.id, row.items]))
  const byHand: MaybeBill[] = maybe.map((bill) => ({ id: bill.id, number: bill.billNumber, title: bill.title, day: bill.issueDate.toISOString().slice(0, 10), vendorId: bill.vendorId, vendorName: bill.vendorName, total: sum(bill.totalAmount) }))
  return seen.map((row): EQaimeRow => {
    const group = groups.get(row.id)!
    const party = { name: row.counterpartyCompany?.name ?? row.counterpartyName, voen: row.counterpartyVoen, companyId: row.counterpartyCompany?.id ?? null }
    const [day, total] = [dayOf(row.issuedAt), sum(row.totalAmount)]
    const like = group === "pay" ? similarBill({ party, total, day }, byHand) : null
    return {
      id: row.id, direction: row.direction as EQaimeDirection, number: row.serialNumber, day, days: daysSince(day, today), party, what: billTitle(titles.get(row.id), row.serialNumber),
      net: sum(row.netAmount), vat: sum(row.vatAmount), total, status: row.status, kind: row.kind, group,
      pay: row.billId ? bills.get(row.billId) ?? null : null, similar: like && { id: like.id, number: like.number, title: like.title, day: like.day },
      hidden: !!row.payHiddenAt, receipt: receipts.get(row.id) ?? null, received: received.has(row.id), risk: stateOf(checks.get(row.counterpartyVoen ?? "") ?? null).state,
    }
  })
}

const grouped = (rows: readonly Seen[], received: ReadonlySet<string>) =>
  new Map(rows.map((row) => [row.id, eQaimeGroup({ direction: row.direction, kind: row.kind, status: row.status, written: !!row.billId || !!row.payHiddenAt || received.has(row.id) })]))

export async function loadEQaimeBoard(reader: PayReader, query: { direction: EQaimeDirection; period: string | null; q: string; own: string | null; limit: number }, now = new Date()): Promise<EQaimeBoard> {
  const { orgId } = reader
  const { dayOf, today } = await eQaimeCalendar(orgId, now)
  const whose = eQaimeWhere(orgId, new URLSearchParams({ ...(query.own ? { own: query.own } : {}) }))
  const period = readPeriod(query.period, today)
  const thisMonth = today.slice(0, 7)
  // A day wider than asked on both sides: the invoice's own day is on the organization's calendar and is compared after.
  const within = (from: string, to: string) => ({ gte: new Date(Date.parse(`${from}T00:00:00Z`) - DAY_MS), lt: new Date(Date.parse(`${to}T00:00:00Z`) + 2 * DAY_MS) })
  const days = periodDays(period)
  const open = new Date(now.getTime() - STILL_OPEN_DAYS * DAY_MS)
  const month = periodDays(thisMonth)
  const search = query.q.trim()

  const [found, monthRows, waiting, parties, companies, last, first] = await Promise.all([
    prisma.eQaimeInvoice.findMany({
      where: search ? eQaimeWhere(orgId, new URLSearchParams({ q: search, ...(query.own ? { own: query.own } : {}) })) : {
        ...whose,
        OR: [
          { issuedAt: within(days.from, days.to) },
          // What is still to be done does not leave with the old month.
          ...(period === thisMonth ? [
            { status: { in: WAITING_E_QAIME_STATUSES } }, { direction: "inbox", billId: null, payHiddenAt: null, issuedAt: { gte: open } }, { direction: "outbox", status: "rejected", issuedAt: { gte: open } },
          ] : []),
        ],
      },
      select: SEEN, orderBy: [{ issuedAt: "desc" }, { id: "asc" }], take: VIEW_MAX + 1,
    }) as Promise<Seen[]>,
    prisma.eQaimeInvoice.findMany({ where: { ...whose, issuedAt: within(month.from, month.to) }, select: { direction: true, kind: true, status: true, issuedAt: true, netAmount: true, vatAmount: true }, take: VIEW_MAX }) as Promise<Pick<Seen, "direction" | "kind" | "status" | "issuedAt" | "netAmount" | "vatAmount">[]>,
    prisma.eQaimeInvoice.aggregate({ where: { ...whose, direction: "inbox", status: { in: WAITING_E_QAIME_STATUSES } }, _count: { _all: true }, _sum: { totalAmount: true }, _min: { issuedAt: true } }),
    prisma.eQaimeInvoice.findMany({ where: { ...whose, counterpartyVoen: { not: null }, issuedAt: { gte: new Date(`${shiftMonths(today, -12)}T00:00:00Z`) } }, distinct: ["counterpartyVoen"], select: { counterpartyVoen: true, counterpartyName: true }, orderBy: { issuedAt: "desc" } }) as Promise<{ counterpartyVoen: string; counterpartyName: string }[]>,
    prisma.eQaimeInvoice.findMany({ where: { organizationId: orgId }, distinct: ["ownVoen"], select: { ownVoen: true, ownName: true }, orderBy: [{ ownVoen: "asc" }, { portalSyncedAt: "desc" }] }) as Promise<{ ownVoen: string; ownName: string }[]>,
    prisma.eQaimeInvoice.findFirst({ where: { organizationId: orgId }, orderBy: { portalSyncedAt: "desc" }, select: { portalSyncedAt: true, ownVoen: true, ownName: true, importedByUserId: true } }),
    prisma.eQaimeInvoice.findFirst({ where: whose, orderBy: { issuedAt: "asc" }, select: { issuedAt: true } }),
  ])

  const inside = found.slice(0, VIEW_MAX).filter((row) => {
    const day = dayOf(row.issuedAt)
    return !!search || (day >= days.from && day <= days.to) || (period === thisMonth && (WAITING_E_QAIME_STATUSES.includes(row.status) || row.issuedAt >= open))
  })
  const received = await eQaimeReceived(orgId, inside.filter((row) => row.direction === "inbox" && !row.billId).map((row) => row.id))
  const groups = grouped(inside, received)
  // A purchase of last month that is written, and a sale of last month that is agreed, belong to last month.
  const view = inside.filter((row) => {
    const day = dayOf(row.issuedAt)
    return !!search || (day >= days.from && day <= days.to) || ["answer", "pay", "refused", "sent"].includes(groups.get(row.id)!)
  })
  const checks = await readTaxChecks(orgId, [...parties.map((row) => row.counterpartyVoen), ...view.map((row) => row.counterpartyVoen ?? "")])
  const bad = parties.filter((row) => stateOf(checks.get(row.counterpartyVoen) ?? null).state === "bad")

  const light = view.filter((row) => row.direction === query.direction).map((row) => ({ row, group: groups.get(row.id)!, day: dayOf(row.issuedAt), number: row.serialNumber }))
  const ids = query.direction === "inbox" ? INBOX_GROUPS : OUTBOX_GROUPS
  const shown = ids.map((id) => { const rows = byGroup(light, id); return { id, count: rows.length, sum: cents(rows.reduce((total, one) => total + sum(one.row.totalAmount), 0)), rows: rows.slice(0, query.limit).map((one) => one.row) } })
  const filled = new Map((await fill(reader, shown.flatMap((group) => group.rows), groups, received, checks, dayOf, today, now)).map((row) => [row.id, row]))
  const by = last?.importedByUserId ? await prisma.user.findFirst({ where: { id: last.importedByUserId, organizationId: orgId }, select: { name: true } }) : null

  return {
    today, direction: query.direction, period: search ? null : period,
    periods: periodsOf(today, first ? Array.from({ length: Math.max(0, Number(today.slice(0, 4)) - Number(dayOf(first.issuedAt).slice(0, 4))) }, (_, i) => Number(today.slice(0, 4)) - 1 - i) : []),
    groups: shown.filter((group) => group.count > 0).map((group) => ({ ...group, rows: group.rows.map((row) => filled.get(row.id)!) })),
    counts: { inbox: view.filter((row) => row.direction === "inbox" && isLive(groups.get(row.id)!)).length, outbox: view.filter((row) => row.direction === "outbox" && isLive(groups.get(row.id)!)).length },
    waiting: { count: waiting._count._all, sum: sum(waiting._sum.totalAmount ?? 0), days: waiting._min.issuedAt ? daysSince(dayOf(waiting._min.issuedAt), today) : 0 },
    month: { id: thisMonth, ...monthSides(monthRows.filter((row) => dayOf(row.issuedAt).startsWith(thisMonth)).map((row) => ({ direction: row.direction, kind: row.kind, status: row.status, net: String(row.netAmount), vat: String(row.vatAmount) }))) },
    risky: { count: bad.length, name: bad.length === 1 ? bad[0].counterpartyName : null },
    companies: companies.map((row) => ({ voen: row.ownVoen, name: row.ownName })),
    lastSync: last && { at: last.portalSyncedAt.toISOString(), ownName: last.ownName, ownVoen: last.ownVoen, by: by?.name ?? null },
    capped: found.length > VIEW_MAX,
  }
}

export async function loadEQaimeCard(reader: PayReader, id: string, now = new Date()): Promise<EQaimeCard | null> {
  const { orgId } = reader
  const invoice = await prisma.eQaimeInvoice.findFirst({ where: { id, organizationId: orgId }, select: { ...SEEN, items: true, ownName: true, ownVoen: true, pdfFile: true, comment: true, comment2: true } })
  if (!invoice) return null
  const { dayOf, today } = await eQaimeCalendar(orgId, now)
  const earlier: { id: string; serialNumber: string; direction: string; kind: string | null; status: string; issuedAt: Date; items: unknown }[] = invoice.direction !== "inbox" ? [] : await prisma.eQaimeInvoice.findMany({
    where: { organizationId: orgId, direction: "inbox", ownVoen: invoice.ownVoen, issuedAt: { lt: invoice.issuedAt }, ...(invoice.counterpartyVoen ? { counterpartyVoen: invoice.counterpartyVoen } : { counterpartyName: invoice.counterpartyName }) },
    select: { id: true, serialNumber: true, direction: true, kind: true, status: true, issuedAt: true, items: true }, orderBy: { issuedAt: "desc" }, take: EARLIER_MAX,
  })
  const asInvoice = (row: (typeof earlier)[number]): AnalysisInvoice => ({
    id: row.id, serialNumber: row.serialNumber, direction: row.direction, kind: row.kind, status: row.status, day: dayOf(row.issuedAt), counterpartyVoen: invoice.counterpartyVoen, counterpartyName: invoice.counterpartyName,
    net: "0", vat: "0", items: Array.isArray(row.items) ? (row.items as AnalysisInvoice["items"]) : [],
  })
  const [received, checks] = await Promise.all([eQaimeReceived(orgId, invoice.direction === "inbox" ? [id] : []), readTaxChecks(orgId, [invoice.counterpartyVoen ?? ""])])
  const [row] = await fill(reader, [invoice], grouped([invoice], received), received, checks, dayOf, today, now)
  const check = checks.get(invoice.counterpartyVoen ?? "") ?? null
  return {
    row, sheet: { ...sheetOf(invoice, invoice.direction), day: row.day }, comment: [invoice.comment, invoice.comment2].map((text) => text?.trim()).filter(Boolean).join("\n") || null,
    check, old: check ? checkIsOld(check.checkedAt, now) : false, prices: priceNews(asInvoice(invoice), earlier.map(asInvoice)), goods: bringsGoods(invoice.items),
    tied: !!row.pay && row.pay.number !== row.number,
  }
}
