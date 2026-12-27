/**
 * The figures of «Analytics» (owner 2026-12-25, mock-up docs/mockups/analytics — «Давай»): one page for the whole company,
 * a block for every module it has, each figure beside the same days of the period before.
 *
 * - **A figure and the records behind it are one rule.** Each figure is a source below: its number, its groups and its
 *   list are read by the same `where`, so pressing 14 never opens 13.
 * - **The reader sees what their own lists would show**: the section must be open to them, records follow the sharing
 *   rules, an amount hidden from their role is no figure at all. A section that is closed is absent, not zero.
 * - **What stands now has no «before»** (debts, overdue tasks, quotes without an answer): the CRM keeps no history of it.
 * - **One currency at a time**: there are no exchange rates.
 */
import { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { decimalToNumber } from "@/lib/prisma-decimal"
import { getOrgModuleContext, moduleAccessDenial, type AuthResult } from "@/lib/api-auth"
import { notDemoCall } from "@/lib/call-quality/run"
import { callsOf } from "@/lib/call-quality/store"
import { accessibleCallWhere } from "@/lib/calls/access"
import { isManagerOrAbove } from "@/lib/constants"
import { TASK_DONE_STATUSES, dealStageRule, openDealWhere, overdueInvoiceWhere, overdueTaskWhere, reportingZone } from "@/lib/crm-metrics"
import { isFieldVisible, requireFieldPermissions } from "@/lib/field-filter"
import { cents, codeOf, currenciesOf } from "@/lib/finance/open-items"
import { loadMovements, type NamedMovement } from "@/lib/finance/overview-store"
import { organizationToday } from "@/lib/finance/today"
import { hiddenChannelIdsFor, visibleChannelWhere } from "@/lib/inbox/channel-access"
import { firstReplySql } from "@/lib/inbox/first-reply"
import { countUnits, headcount, stepsIn, type DayMark } from "@/lib/mtm/people-analytics"
import { openPeopleBook } from "@/lib/mtm/people-analytics-store"
import { resolveMtmRouteActor } from "@/lib/mtm/route-permissions"
import { scopedVisitWhere } from "@/lib/mtm/visit-scope"
import { resolveOrgDefaultCurrency } from "@/lib/org-default-currency"
import type { Role } from "@/lib/permissions"
import { buildSalesFigures, type MonthFigure } from "@/lib/reports/sales-figures"
import { zoneDay } from "@/lib/sequence-touch-digest"
import { applyRecordFilter } from "@/lib/sharing-rules"
import { buildTaskListWhere, parseTaskListFilters } from "@/lib/tasks/list-query"
import { loadTimeReport } from "@/lib/tasks/time-store"
import { organizationTimezone } from "@/lib/ticketing/customer-locale"
import { localDateTimeToUtc } from "@/lib/timezone"
import { addDays, monthDays, periodDays, type DayRange, type HomePeriod } from "./period"
import { compareGroups, topTwo, type Group, type HomeWhy } from "./story"

export type HomeKind = "money" | "count" | "minutes" | "hours"
export type HomeBlock = "money" | "sales" | "customers" | "team" | "calls" | "till" | "people" | "field" | "contracts"

export interface HomeFigure {
  key: string
  block: HomeBlock
  kind: HomeKind
  /** Which way is good: up, down, or neither. */
  good: 1 | -1 | 0
  /** null — nothing to measure (nobody wrote, so nobody waited). */
  now: number | null
  /** null — the figure stands now, or there was nothing to measure before. */
  before: number | null
  /** The figure is of this moment, not of the period. */
  standing: boolean
  why: HomeWhy | null
}

export interface HomeRecord { id: string; title: string | null; note: string | null; on: string | null; amount: number | null; href: string }

export interface HomeReader extends Pick<AuthResult, "orgId" | "userId" | "role" | "hiddenModules" | "hiddenChannelConfigIds"> { agentId?: string | null }

export const HOME_RECORDS = 50
/** A quote the customer has not answered for this many days. */
export const SILENT_QUOTE_DAYS = 3

/* eslint-disable @typescript-eslint/no-explicit-any -- the client is untyped (src/lib/prisma) */
type Where = Record<string, any>

interface Source {
  key: string
  block: HomeBlock
  kind: HomeKind
  good: 1 | -1 | 0
  standing?: boolean
  read(range: DayRange): Promise<number | null>
  groups?(range: DayRange): Promise<Group[]>
  records(range: DayRange): Promise<HomeRecord[]>
}

export interface HomeContext {
  sources: Source[]
  currency: string
  currencies: string[]
  today: string
  zone: string
  /** Won and expected by month; null — the reader's role does not see deals or their amounts. */
  sales: MonthFigure[] | null
}

/** Everything this reader may see, ready to be read for any range. */
export async function homeContext(reader: HomeReader, options: { now: Date; currency?: string | null }): Promise<HomeContext> {
  const { orgId, userId } = reader
  const role = reader.role as Role
  const { now } = options
  const [organization, own, modules] = await Promise.all([
    prisma.organization.findUnique({ where: { id: orgId }, select: { settings: true } }) as Promise<{ settings: unknown } | null>,
    resolveOrgDefaultCurrency(orgId),
    getOrgModuleContext(orgId),
  ])
  const zone = reportingZone(null, organizationTimezone(organization?.settings))
  const today = zoneDay(now, zone).day
  const open = (scope: string) => !moduleAccessDenial(reader, modules, scope, "read")
  const may = {
    finance: open("finance"), deals: open("deals"), offers: open("offers"), contacts: open("contacts"), inbox: open("inbox"),
    tickets: open("tickets"), tasks: open("tasks"), voip: open("voip"), pos: open("pos"), mtm: open("mtm"), contracts: open("contracts"),
  }

  /** Moments are read by the organization's clock, days typed into a form as they were typed. */
  const moments = ({ from, to }: DayRange) => ({ gte: localDateTimeToUtc(`${from}T00:00`, zone), lt: localDateTimeToUtc(`${addDays(to, 1)}T00:00`, zone) })
  const days = ({ from, to }: DayRange) => ({ gte: new Date(`${from}T00:00:00Z`), lte: new Date(`${to}T23:59:59.999Z`) })
  const dayOf = (moment: Date | null | undefined) => (moment ? zoneDay(moment, zone).day : null)
  const amountOf = (value: unknown) => cents(decimalToNumber(value as never))

  const peopleNames = async (ids: ReadonlyArray<string | null>): Promise<Map<string, string>> => namesOf("user", "name", ids)
  async function namesOf(model: string, field: string, ids: ReadonlyArray<string | null>): Promise<Map<string, string>> {
    const wanted = [...new Set(ids.filter((id): id is string => Boolean(id)))]
    if (wanted.length === 0) return new Map()
    const rows: any[] = await (prisma as any)[model].findMany({ where: { organizationId: orgId, id: { in: wanted } }, select: { id: true, [field]: true } })
    return new Map(rows.map((row) => [row.id, row[field]]))
  }
  /** A model counted by one field: whose, or where from. */
  async function grouped(model: string, where: Where, by: string, names?: (ids: Array<string | null>) => Promise<Map<string, string>>, sum?: string): Promise<Group[]> {
    const rows: any[] = await (prisma as any)[model].groupBy({ by: [by], where, _count: { _all: true }, ...(sum ? { _sum: { [sum]: true } } : {}) })
    const known = names ? await names(rows.map((row) => row[by])) : null
    return rows.flatMap((row) => {
      const name = known ? known.get(row[by]) : row[by]
      return name ? [{ name: String(name), value: sum ? amountOf(row._sum[sum]) : row._count._all }] : []
    })
  }

  // ── Which currencies there are, and which one is on the screen ──
  const rule = may.deals ? await dealStageRule(orgId) : null
  const dealFields = may.deals ? await requireFieldPermissions(orgId, role, "deal") : null
  const seesDealSums = Boolean(dealFields && isFieldVisible(dealFields, role, "valueAmount") && isFieldVisible(dealFields, role, "currency"))
  const dealsWhere = async (where: Where): Promise<Where> => await applyRecordFilter(orgId, userId, role, "deal", { organizationId: orgId, ...where }) as Where
  const distinct = async (model: string, where: Where): Promise<Array<{ currency: string | null }>> =>
    (prisma as any)[model].groupBy({ by: ["currency"], where: { organizationId: orgId, ...where } })
  const currencies = currenciesOf((await Promise.all([
    seesDealSums ? distinct("deal", {}) : [],
    may.finance ? distinct("invoice", { status: { notIn: ["draft", "cancelled"] } }) : [],
    may.finance ? distinct("bill", { status: { notIn: ["draft", "cancelled"] } }) : [],
    may.pos ? distinct("posSale", {}) : [],
  ])).flat(), own)
  const currency = currencies.find((code) => code === options.currency) ?? currencies[0] ?? own
  // A row whose currency was never written is in the organization's own.
  const inCurrency: Where = currency === own ? { currency: { in: [currency, ""] } } : { currency }

  const sources: Source[] = []

  // ── Money ──
  if (may.finance) {
    const read = new Map<string, ReturnType<typeof loadMovements>>()
    const moved = async (range: DayRange, side: "received" | "paid"): Promise<NamedMovement[]> => {
      const key = `${range.from}:${range.to}`
      if (!read.has(key)) read.set(key, loadMovements(orgId, days(range)))
      return (await read.get(key)!)[side].filter((row) => codeOf(row, own) === currency)
    }
    const movement = (key: string, side: "received" | "paid", good: 1 | 0): Source => ({
      key, block: "money", kind: "money", good,
      read: async (range) => cents((await moved(range, side)).reduce((sum, row) => sum + row.amount, 0)),
      groups: async (range) => {
        const by = new Map<string, number>()
        for (const row of await moved(range, side)) if (row.who) by.set(row.who, (by.get(row.who) ?? 0) + row.amount)
        return [...by].map(([name, value]) => ({ name, value: cents(value) }))
      },
      records: async (range) => (await moved(range, side))
        .sort((a, b) => b.amount - a.amount).slice(0, HOME_RECORDS)
        .map((row) => ({ id: row.id, title: row.who ?? row.what, note: row.who ? row.what : null, on: row.on.toISOString().slice(0, 10), amount: cents(row.amount), href: row.href })),
    })
    const { today: dueToday } = organizationToday(organization?.settings, now)
    const owed: Where = { organizationId: orgId, ...overdueInvoiceWhere(dueToday), AND: [inCurrency] }
    sources.push(movement("received", "received", 1), movement("paid", "paid", 0), {
      key: "overdueDebt", block: "money", kind: "money", good: -1, standing: true,
      read: async () => amountOf((await prisma.invoice.aggregate({ where: owed, _sum: { balanceDue: true } }))._sum.balanceDue),
      groups: () => grouped("invoice", owed, "companyId", (ids) => namesOf("company", "name", ids), "balanceDue"),
      records: async () => (await prisma.invoice.findMany({
        where: owed, orderBy: [{ balanceDue: "desc" }, { id: "asc" }], take: HOME_RECORDS,
        select: { id: true, invoiceNumber: true, recipientName: true, balanceDue: true, dueDate: true, company: { select: { name: true } } },
      })).map((row: any) => ({
        id: row.id, title: row.company?.name || row.recipientName || row.invoiceNumber, note: row.invoiceNumber,
        on: row.dueDate?.toISOString().slice(0, 10) ?? null, amount: amountOf(row.balanceDue), href: `/invoices/${row.id}`,
      })),
    })
  }

  // ── Sales ──
  let sales: MonthFigure[] | null = null
  if (may.deals && rule) {
    const dealRecords = async (where: Where, day: "stageChangedAt" | "expectedClose"): Promise<HomeRecord[]> => {
      const rows: any[] = await prisma.deal.findMany({
        where, orderBy: [seesDealSums ? { valueAmount: "desc" } : { [day]: "desc" }, { id: "asc" }], take: HOME_RECORDS,
        select: { id: true, name: true, valueAmount: true, currency: true, assignedTo: true, stageChangedAt: true, expectedClose: true, probability: true, company: { select: { name: true } } },
      })
      const people = await peopleNames(rows.map((row) => row.assignedTo))
      return rows.map((row) => ({
        id: row.id, title: row.name, note: [row.company?.name, people.get(row.assignedTo)].filter(Boolean).join(" · ") || null,
        on: day === "stageChangedAt" ? dayOf(row.stageChangedAt) : row.expectedClose?.toISOString().slice(0, 10) ?? null,
        // A deal in another currency says nothing here rather than a wrong sum.
        amount: seesDealSums && codeOf(row, own) === currency ? amountOf(row.valueAmount) : null, href: `/deals/${row.id}`,
      }))
    }
    const won = (range: DayRange, extra: Where = {}) => dealsWhere({ stage: { in: [...rule.won] }, stageChangedAt: moments(range), AND: [extra] })
    sources.push({
      key: "wonDeals", block: "sales", kind: "count", good: 1,
      read: async (range) => prisma.deal.count({ where: await won(range) }),
      groups: async (range) => grouped("deal", await won(range), "assignedTo", peopleNames),
      records: async (range) => dealRecords(await won(range), "stageChangedAt"),
    })
    if (seesDealSums) {
      sources.push({
        key: "wonSum", block: "sales", kind: "money", good: 1,
        read: async (range) => amountOf((await prisma.deal.aggregate({ where: await won(range, inCurrency), _sum: { valueAmount: true } }))._sum.valueAmount),
        groups: async (range) => grouped("deal", await won(range, inCurrency), "assignedTo", peopleNames, "valueAmount"),
        records: async (range) => dealRecords(await won(range, inCurrency), "stageChangedAt"),
      })
      const months = { from: monthDays(shift(today, -5)).from, to: today }
      const [closed, still] = await Promise.all([
        prisma.deal.findMany({ where: await won(months, inCurrency), select: { valueAmount: true, currency: true, stageChangedAt: true } }),
        prisma.deal.findMany({ where: await dealsWhere({ ...openDealWhere(rule), expectedClose: { gte: new Date(`${today}T00:00:00Z`) }, AND: [inCurrency] }), select: { valueAmount: true, currency: true, probability: true, expectedClose: true } }),
      ])
      sales = buildSalesFigures({
        won: closed.map((deal: any) => ({ amount: decimalToNumber(deal.valueAmount), currency: deal.currency, wonAt: deal.stageChangedAt })),
        open: still.map((deal: any) => ({ amount: decimalToNumber(deal.valueAmount), currency: deal.currency, probability: deal.probability ?? 0, expectedClose: deal.expectedClose })),
        own, now, zone,
      }).find((row) => row.currency === currency)?.months ?? null
      if (sales && sales.every((month) => month.won === 0 && month.expected === 0)) sales = null
    }
  }
  if (may.offers) {
    const sent = (range: DayRange): Where => ({ organizationId: orgId, sentAt: moments(range) })
    const silent: Where = {
      organizationId: orgId, status: { in: ["sent", "viewed"] }, sentAt: { lt: new Date(now.getTime() - SILENT_QUOTE_DAYS * 86_400_000) },
      OR: [{ validUntil: null }, { validUntil: { gte: new Date(`${today}T00:00:00Z`) } }],
    }
    const quoteRecords = async (where: Where, oldest: boolean): Promise<HomeRecord[]> => (await prisma.quote.findMany({
      where, orderBy: [{ sentAt: oldest ? "asc" : "desc" }, { id: "asc" }], take: HOME_RECORDS,
      select: { id: true, quoteNumber: true, customerName: true, totalAmount: true, currency: true, sentAt: true, company: { select: { name: true } }, contact: { select: { fullName: true } }, deal: { select: { company: { select: { name: true } } } }, creator: { select: { name: true } } },
    })).map((row: any) => ({
      id: row.id, title: row.customerName || row.company?.name || row.contact?.fullName || row.deal?.company?.name || row.quoteNumber,
      note: [row.quoteNumber, row.creator?.name].filter(Boolean).join(" · "), on: dayOf(row.sentAt),
      amount: codeOf(row, own) === currency ? amountOf(row.totalAmount) : null, href: `/quotes/${row.id}`,
    }))
    sources.push({
      key: "quotesSent", block: "sales", kind: "count", good: 1,
      read: (range) => prisma.quote.count({ where: sent(range) }),
      groups: (range) => grouped("quote", sent(range), "createdBy", peopleNames),
      records: (range) => quoteRecords(sent(range), false),
    }, {
      key: "quotesSilent", block: "sales", kind: "count", good: -1, standing: true,
      read: () => prisma.quote.count({ where: silent }),
      groups: () => grouped("quote", silent, "createdBy", peopleNames),
      records: () => quoteRecords(silent, true),
    })
  }

  // ── Customers ──
  if (may.contacts) {
    const fresh = async (range: DayRange) => await applyRecordFilter(orgId, userId, role, "contact", { organizationId: orgId, createdAt: moments(range) }) as Where
    sources.push({
      key: "newCustomers", block: "customers", kind: "count", good: 1,
      read: async (range) => prisma.contact.count({ where: await fresh(range) }),
      groups: async (range) => grouped("contact", await fresh(range), "source"),
      records: async (range) => (await prisma.contact.findMany({
        where: await fresh(range), orderBy: [{ createdAt: "desc" }, { id: "asc" }], take: HOME_RECORDS,
        select: { id: true, fullName: true, source: true, createdAt: true, company: { select: { name: true } } },
      })).map((row: any) => ({ id: row.id, title: row.fullName, note: row.company?.name || row.source || null, on: dayOf(row.createdAt), amount: null, href: `/contacts/${row.id}` })),
    })
  }
  if (may.inbox) {
    const hidden = [...await hiddenChannelIdsFor({ ...reader, principalType: "session" })]
    const seen = (column: Prisma.Sql) => hidden.length ? Prisma.sql`AND (${column} IS NULL OR ${column} NOT IN (${Prisma.join(hidden)}))` : Prisma.empty
    const between = (column: Prisma.Sql, range: DayRange) => { const { gte, lt } = moments(range); return Prisma.sql`${column} >= ${gte} AND ${column} < ${lt}` }
    // Whoever wrote: a conversation with a live message from the customer, a visitor's chat on the site.
    const wrote = (range: DayRange) => Prisma.sql`
      SELECT c.id, c."contactName" AS name, c.platform, MAX(m."createdAt") AS at, 'conversation' AS kind
      FROM channel_messages m JOIN social_conversations c ON c.id = m."conversationId"
      WHERE m."organizationId" = ${orgId} AND m.direction = 'inbound' AND m."historyImportedAt" IS NULL AND c."deletedAt" IS NULL
        AND ${between(Prisma.sql`m."createdAt"`, range)} ${seen(Prisma.sql`c."channelConfigId"`)}
      GROUP BY c.id, c."contactName", c.platform
      UNION ALL
      SELECT s.id, s."visitorName", 'web-chat', MAX(m."createdAt"), 'web'
      FROM web_chat_messages m JOIN web_chat_sessions s ON s.id = m."sessionId"
      WHERE s."organizationId" = ${orgId} AND m."fromRole" = 'visitor' AND ${between(Prisma.sql`m."createdAt"`, range)}
      GROUP BY s.id, s."visitorName"`
    const started = (range: DayRange) => firstReplySql(
      Prisma.sql`"organizationId" = ${orgId} AND ${between(Prisma.sql`"createdAt"`, range)} ${seen(Prisma.sql`"channelConfigId"`)}`,
      Prisma.sql`"organizationId" = ${orgId} AND ${between(Prisma.sql`"createdAt"`, range)}`,
    )
    type Wrote = { id: string; name: string | null; platform: string; at: Date; kind: string }
    const conversation = (row: Wrote): HomeRecord => ({
      id: row.id, title: row.name, note: row.platform, on: dayOf(row.at), amount: null,
      href: row.kind === "web" ? "/inbox" : `/inbox?conversation=${encodeURIComponent(row.id)}`,
    })
    const lastWrote = async (range: DayRange) => (await prisma.$queryRaw<Wrote[]>`SELECT * FROM (${wrote(range)}) w ORDER BY at DESC, id LIMIT ${HOME_RECORDS}`).map(conversation)
    sources.push({
      key: "customersWrote", block: "customers", kind: "count", good: 0,
      read: async (range) => (await prisma.$queryRaw<Array<{ n: number }>>`SELECT COUNT(*)::int AS n FROM (${wrote(range)}) w`)[0]?.n ?? 0,
      groups: async (range) => (await prisma.$queryRaw<Array<{ name: string; value: number }>>`SELECT platform AS name, COUNT(*)::int AS value FROM (${wrote(range)}) w GROUP BY platform`),
      records: lastWrote,
    }, {
      key: "firstReply", block: "customers", kind: "minutes", good: -1,
      read: async (range) => {
        const [row] = await prisma.$queryRaw<Array<{ median: number | null }>>`${started(range)} SELECT (percentile_cont(0.5) WITHIN GROUP (ORDER BY frt_min))::float AS median FROM j`
        return row?.median == null ? null : Math.round(row.median * 10) / 10
      },
      records: lastWrote,
    })
  }
  if (may.tickets) {
    const opened = async (range: DayRange) => await applyRecordFilter(orgId, userId, role, "ticket", { organizationId: orgId, createdAt: moments(range) }) as Where
    sources.push({
      key: "newTickets", block: "customers", kind: "count", good: -1,
      read: async (range) => prisma.ticket.count({ where: await opened(range) }),
      groups: async (range) => grouped("ticket", await opened(range), "category"),
      records: async (range) => (await prisma.ticket.findMany({
        where: await opened(range), orderBy: [{ createdAt: "desc" }, { id: "asc" }], take: HOME_RECORDS,
        select: { id: true, ticketNumber: true, subject: true, createdAt: true, contact: { select: { fullName: true } } },
      })).map((row: any) => ({ id: row.id, title: row.subject, note: [row.ticketNumber, row.contact?.fullName].filter(Boolean).join(" · "), on: dayOf(row.createdAt), amount: null, href: `/tickets/${row.id}` })),
    })
  }

  // ── Team ──
  if (may.tasks) {
    const access = await buildTaskListWhere(orgId, userId, role, parseTaskListFilters(new URLSearchParams()))
    if (!access.blocked) {
      const tasks = (where: Where): Where => ({ AND: [access.where, { organizationId: orgId, deletedAt: null, ...where }] })
      const done = (range: DayRange) => tasks({ status: { in: TASK_DONE_STATUSES.filter((status) => status !== "cancelled") }, completedAt: moments(range) })
      const late = tasks(overdueTaskWhere(now))
      const taskRecords = async (where: Where, day: "completedAt" | "dueDate"): Promise<HomeRecord[]> => {
        const rows: any[] = await prisma.task.findMany({ where, orderBy: [{ [day]: day === "dueDate" ? "asc" : "desc" }, { id: "asc" }], take: HOME_RECORDS, select: { id: true, title: true, assignedTo: true, completedAt: true, dueDate: true } })
        const people = await peopleNames(rows.map((row) => row.assignedTo))
        return rows.map((row) => ({ id: row.id, title: row.title, note: people.get(row.assignedTo) ?? null, on: dayOf(row[day]), amount: null, href: `/tasks/${row.id}` }))
      }
      sources.push({
        key: "tasksDone", block: "team", kind: "count", good: 1,
        read: (range) => prisma.task.count({ where: done(range) }),
        groups: (range) => grouped("task", done(range), "assignedTo", peopleNames),
        records: (range) => taskRecords(done(range), "completedAt"),
      }, {
        key: "tasksLate", block: "team", kind: "count", good: -1, standing: true,
        read: () => prisma.task.count({ where: late }),
        groups: () => grouped("task", late, "assignedTo", peopleNames),
        records: () => taskRecords(late, "dueDate"),
      })
    }
    // Colleagues' hours are open to whoever the boards' reports are (lib/tasks/time-store); its own total and people.
    const time = async (range: DayRange) => {
      const report = await loadTimeReport({ ...reader, userId }, { ...range, groupBy: "person", boardId: null }, now)
      return "refused" in report ? null : report
    }
    if (await time({ from: today, to: today })) {
      const hours = (minutes: number) => Math.round(minutes / 6) / 10
      sources.push({
        key: "hoursLogged", block: "team", kind: "hours", good: 0,
        read: async (range) => hours((await time(range))?.totals.minutes ?? 0),
        records: async (range) => ((await time(range))?.rows ?? []).slice(0, HOME_RECORDS)
          .map((row) => ({ id: row.key ?? "none", title: row.label, note: null, on: null, amount: hours(row.minutes), href: "/boards/time" })),
      })
    }
  }

  // ── Calls ──
  if (may.voip) {
    const channels = visibleChannelWhere(await hiddenChannelIdsFor({ ...reader, principalType: "session" }))
    const calls = (range: DayRange): Where => ({ organizationId: orgId, createdAt: moments(range), AND: [accessibleCallWhere(role, userId), notDemoCall, ...(channels ? [channels] : [])] })
    const upset = (range: DayRange): Where => ({ organizationId: orgId, createdAt: moments(range), AND: [callsOf({ organizationId: orgId, userId, role }), notDemoCall], qualitySignals: { some: { kind: "left_upset", status: { not: "dismissed" } } } })
    const callRecords = async (where: Where, card: boolean): Promise<HomeRecord[]> => (await prisma.callLog.findMany({
      where, orderBy: [{ createdAt: "desc" }, { id: "asc" }], take: HOME_RECORDS,
      select: { id: true, direction: true, fromNumber: true, toNumber: true, createdAt: true, contact: { select: { fullName: true } } },
    })).map((row: any) => ({
      id: row.id, title: row.contact?.fullName ?? null, note: null, on: dayOf(row.createdAt), amount: null,
      href: card ? `/voip/insights/${row.id}` : "/inbox/voip",
    }))
    sources.push({
      key: "calls", block: "calls", kind: "count", good: 0,
      read: (range) => prisma.callLog.count({ where: calls(range) }),
      records: (range) => callRecords(calls(range), false),
    }, {
      key: "callsUpset", block: "calls", kind: "count", good: -1,
      read: (range) => prisma.callLog.count({ where: upset(range) }),
      records: (range) => callRecords(upset(range), true),
    })
  }

  // ── The till ──
  if (may.pos) {
    // A cashier reads their own shifts, as on «Növbə və çeklər».
    const mine: Where = isManagerOrAbove(role) ? {} : { cashierId: userId }
    const sold = (range: DayRange): Where => ({ organizationId: orgId, kind: "sale", createdAt: moments(range), ...mine })
    const saleRecords = async (where: Where): Promise<HomeRecord[]> => (await prisma.posSale.findMany({
      where, orderBy: [{ createdAt: "desc" }, { id: "asc" }], take: HOME_RECORDS, select: { id: true, number: true, total: true, currency: true, cashierName: true, customerName: true, createdAt: true, kind: true },
    })).map((row: any) => ({ id: row.id, title: `№ ${row.number}`, note: [row.customerName, row.cashierName].filter(Boolean).join(" · "), on: dayOf(row.createdAt), amount: codeOf(row, own) === currency ? (row.kind === "refund" ? -1 : 1) * amountOf(row.total) : null, href: "/pos/shift" }))
    const tillSum = async (range: DayRange) => {
      const rows: any[] = await prisma.posSale.groupBy({ by: ["kind"], where: { ...sold(range), kind: { in: ["sale", "refund"] }, AND: [inCurrency] }, _sum: { total: true } })
      // A refund is kept as the sum handed back.
      return cents(rows.reduce((sum, row) => sum + (row.kind === "refund" ? -1 : 1) * Math.abs(decimalToNumber(row._sum.total)), 0))
    }
    // Bought again: a receipt of a known customer who had bought before it.
    const again = (range: DayRange) => {
      const { gte, lt } = moments(range)
      return Prisma.sql`SELECT s."contactId" AS id, MAX(s."createdAt") AS at FROM pos_sales s
        WHERE s."organizationId" = ${orgId} AND s.kind = 'sale' AND s."contactId" IS NOT NULL AND s."createdAt" >= ${gte} AND s."createdAt" < ${lt}
          ${isManagerOrAbove(role) ? Prisma.empty : Prisma.sql`AND s."cashierId" = ${userId}`}
          AND EXISTS (SELECT 1 FROM pos_sales e WHERE e."organizationId" = s."organizationId" AND e."contactId" = s."contactId" AND e.kind = 'sale' AND e."createdAt" < s."createdAt")
        GROUP BY s."contactId"`
    }
    sources.push({
      key: "receipts", block: "till", kind: "count", good: 1,
      read: (range) => prisma.posSale.count({ where: sold(range) }),
      groups: (range) => grouped("posSale", sold(range), "cashierName"),
      records: (range) => saleRecords(sold(range)),
    }, {
      key: "tillSum", block: "till", kind: "money", good: 1, read: tillSum,
      records: (range) => saleRecords({ ...sold(range), kind: { in: ["sale", "refund"] }, AND: [inCurrency] }),
    }, {
      key: "boughtAgain", block: "till", kind: "count", good: 1,
      read: async (range) => (await prisma.$queryRaw<Array<{ n: number }>>`SELECT COUNT(*)::int AS n FROM (${again(range)}) a`)[0]?.n ?? 0,
      records: async (range) => {
        const rows = await prisma.$queryRaw<Array<{ id: string; at: Date }>>`SELECT * FROM (${again(range)}) a ORDER BY at DESC, id LIMIT ${HOME_RECORDS}`
        const names = await namesOf("contact", "fullName", rows.map((row: { id: string }) => row.id))
        return rows.map((row: { id: string; at: Date }) => ({ id: row.id, title: names.get(row.id) ?? null, note: null, on: dayOf(row.at), amount: null, href: may.contacts ? `/contacts/${row.id}` : "/pos/shift" }))
      },
    })
  }

  // ── The people of the company: the figures of «Personnel → Analytics», read by its own rules ──
  const people = await openPeopleBook({ organizationId: orgId, userId, principalType: "session" }, now)
  if (people) {
    const cards = new Map(people.cards.map((card) => [card.id, card]))
    const href = (id: string) => (people.manages ? `/mtm/attendance/people/${encodeURIComponent(id)}` : "/mtm/attendance/analytics")
    const units = (rows: ReadonlyArray<{ unit: string | null }>): Group[] => countUnits(rows).flatMap(({ unit, count }) => (unit ? [{ name: unit, value: count }] : []))
    const steps = (kind: "in" | "out", range: DayRange) => stepsIn(people.steps, kind, range).map((step) => ({ ...cards.get(step.agentId)!, on: step.on }))
    sources.push({
      key: "staffWorking", block: "people", kind: "count", good: 0, standing: true,
      read: async () => headcount(people.cards, people.steps, today).length,
      groups: async () => units(headcount(people.cards, people.steps, today)),
      records: async () => headcount(people.cards, people.steps, today).slice(0, HOME_RECORDS).map((card) => ({ id: card.id, title: card.name, note: card.unit, on: null, amount: null, href: href(card.id) })),
    })
    for (const [key, kind, good] of [["staffJoined", "in", 0], ["staffLeft", "out", -1]] as const) sources.push({
      key, block: "people", kind: "count", good,
      read: async (range) => steps(kind, range).length,
      groups: async (range) => units(steps(kind, range)),
      records: async (range) => steps(kind, range).sort((a, b) => b.on.localeCompare(a.on)).slice(0, HOME_RECORDS).map((one) => ({ id: `${one.id}:${one.on}`, title: one.name, note: one.unit, on: one.on, amount: null, href: href(one.id) })),
    })
    if (people.firstDay) for (const [key, kind] of [["staffLate", "late"], ["staffAbsent", "absent"]] as const) {
      const marks = async (range: DayRange) => (await people.marks(range)).filter((mark: DayMark) => mark.kind === kind)
      sources.push({
        key, block: "people", kind: "count", good: -1,
        // Before the company began to mark there is nothing to compare with.
        read: async (range) => (range.to < today && !people.comparable(range) ? null : (await marks(range)).length),
        groups: async (range) => units(await marks(range)),
        records: async (range) => (await marks(range)).sort((a, b) => b.on.localeCompare(a.on) || a.name.localeCompare(b.name, "az")).slice(0, HOME_RECORDS)
          .map((mark) => ({ id: `${mark.agentId}:${mark.on}`, title: mark.name, note: mark.unit, on: mark.on, amount: null, href: href(mark.agentId) })),
      })
    }
  }

  // ── The field ──
  if (may.mtm) {
    const actor = await resolveMtmRouteActor(prisma, { organizationId: orgId, userId, webRole: role, agentId: reader.agentId ?? undefined })
    if (actor) {
      const visits = (range: DayRange) => scopedVisitWhere(actor, orgId, { checkInAt: moments(range), status: { not: "CANCELLED" } }) as Where
      sources.push({
        key: "visits", block: "field", kind: "count", good: 1,
        read: (range) => prisma.mtmVisit.count({ where: visits(range) }),
        groups: (range) => grouped("mtmVisit", visits(range), "agentId", (ids) => namesOf("mtmAgent", "name", ids)),
        records: async (range) => (await prisma.mtmVisit.findMany({
          where: visits(range), orderBy: [{ checkInAt: "desc" }, { id: "asc" }], take: HOME_RECORDS,
          select: { id: true, checkInAt: true, agent: { select: { name: true } }, customer: { select: { name: true } }, contact: { select: { displayName: true } } },
        })).map((row: any) => ({ id: row.id, title: row.contact?.displayName || row.customer?.name, note: row.agent?.name ?? null, on: dayOf(row.checkInAt), amount: null, href: "/mtm/visits" })),
      })
    }
  }

  // ── Contracts ──
  if (may.contracts) {
    const signed = (range: DayRange): Where => ({ organizationId: orgId, signedAt: moments(range) })
    sources.push({
      key: "contractsSigned", block: "contracts", kind: "count", good: 1,
      read: (range) => prisma.contract.count({ where: signed(range) }),
      groups: (range) => grouped("contract", signed(range), "createdBy", peopleNames),
      records: async (range) => (await prisma.contract.findMany({
        where: signed(range), orderBy: [{ signedAt: "desc" }, { id: "asc" }], take: HOME_RECORDS,
        select: { id: true, contractNumber: true, title: true, valueAmount: true, currency: true, signedAt: true, company: { select: { name: true } } },
      })).map((row: any) => ({ id: row.id, title: row.company?.name || row.title, note: row.contractNumber, on: dayOf(row.signedAt), amount: row.valueAmount != null && codeOf(row, own) === currency ? amountOf(row.valueAmount) : null, href: `/contracts/${row.id}` })),
    })
  }

  return { sources, currency, currencies, today, zone, sales }
}

/** «2026-12-25» and −5 → «2026-07». */
function shift(day: string, months: number): string {
  const [year, month] = day.split("-").map(Number)
  return new Date(Date.UTC(year, month - 1 + months, 1)).toISOString().slice(0, 7)
}

export interface HomePage {
  period: HomePeriod
  range: { now: DayRange; before: DayRange }
  currency: string
  currencies: string[]
  figures: HomeFigure[]
  sales: { months: MonthFigure[]; currentMonth: string } | null
}

export async function loadHome(reader: HomeReader, options: { period: HomePeriod; currency?: string | null; now?: Date }): Promise<HomePage> {
  const now = options.now ?? new Date()
  const context = await homeContext(reader, { now, currency: options.currency })
  const range = periodDays(options.period, context.today)
  // A few at a time: twenty figures over a year must not take every connection of the page.
  const figures: HomeFigure[] = []
  for (let from = 0; from < context.sources.length; from += 4) {
    figures.push(...await Promise.all(context.sources.slice(from, from + 4).map(async (source): Promise<HomeFigure> => {
      const { key, block, kind, good, standing = false } = source
      const [value, before] = await Promise.all([source.read(range.now), standing ? null : source.read(range.before)])
      const groups = source.groups && value !== null && (standing ? value > 0 : before !== null && value !== before)
        ? await Promise.all([source.groups(range.now), standing ? [] : source.groups(range.before)]) : null
      const why = !groups ? null : standing ? topTwo(groups[0], value!) : compareGroups(groups[0], groups[1], value! - before!)
      return { key, block, kind, good, standing, now: value, before, why }
    })))
  }
  return {
    period: options.period, range, currency: context.currency, currencies: context.currencies, figures,
    sales: context.sales && { months: context.sales, currentMonth: context.today.slice(0, 7) },
  }
}

/** The records behind one figure; null — this reader has no such figure. `month` — one bar of the sales chart. */
export async function loadHomeRecords(reader: HomeReader, options: { figure: string; period: HomePeriod; currency?: string | null; month?: string | null; now?: Date }): Promise<HomeRecord[] | null> {
  const context = await homeContext(reader, { now: options.now ?? new Date(), currency: options.currency })
  const source = context.sources.find((candidate) => candidate.key === options.figure)
  if (!source) return null
  return source.records(options.month ? monthDays(options.month) : periodDays(options.period, context.today).now)
}
