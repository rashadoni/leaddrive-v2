/**
 * What one person's percent on the KPI Arena is made of: the deals, requests, tasks, projects or visited points behind it, with
 * what is late and still open first. The conditions are the boards' own (sales.ts, tasks.ts…), so the list explains the figure.
 */
import { workingAs } from "@/lib/role-ids"
import { prisma } from "@/lib/prisma"
import { decimalToNumber } from "@/lib/prisma-decimal"
import { orgStageVocabulary } from "@/lib/deal-stage-vocabulary"
import type { AgentItem, AgentItemsResult } from "./agent-items-types"
import { planQuarters, wonWhere } from "./sales"
import { taskWorkWhere } from "./tasks"
import { finishedAt, ticketWorkWhere } from "./tickets"
import { type LeaderboardGroup } from "./types"
import { inTime, localDay, within, type ScoreWindow } from "./window"

/** One more is read than shown: that is how «there are more» is known. */
const ITEM_LIMIT = 100

/** i18n: the heading of the list. For the field they are visited points of the routes, not tasks. */
const LABEL_KEY: Record<LeaderboardGroup, string> = { sales: "items.sales", mtm: "items.mtm", tickets: "items.tickets", projects: "items.projects", tasks: "items.tasks" }

export interface DeadlineRow { id: string; title: string; doneAt: Date | null; due: Date | null; href?: string }

/** Work with a deadline: late and still open first, then what was finished, the newest first. */
export function buildDeadlineItems(rows: DeadlineRow[], window: ScoreWindow): AgentItem[] {
  const done = (row: DeadlineRow) => (row.doneAt && row.doneAt < window.end ? row.doneAt : null)
  return rows
    .flatMap((row): Array<AgentItem & { at: number }> => {
      const at = done(row) ?? row.due
      return at ? [{ id: row.id, title: row.title, date: at.toISOString(), onTime: row.due ? inTime(row.doneAt, row.due, window) : null, ...(done(row) ? {} : { open: true }), ...(row.href ? { href: row.href } : {}), at: at.getTime() }] : []
    })
    .sort((a, b) => Number(b.open ?? false) - Number(a.open ?? false) || b.at - a.at)
    .map(({ at, ...item }) => (void at, item))
}

export async function computeAgentItems(orgId: string, group: LeaderboardGroup, agentId: string, window: ScoreWindow): Promise<AgentItemsResult> {
  const rows = await fetchItems(orgId, group, agentId, window)
  return { group, period: window.period, agentId, items: rows.slice(0, ITEM_LIMIT), total: Math.min(rows.length, ITEM_LIMIT), capped: rows.length > ITEM_LIMIT, labelKey: LABEL_KEY[group] }
}

/**
 * Roster gate (Codex-flagged RBAC fix): is `agentId` actually ON this group's
 * board? `canViewGroup` only gates the GROUP, so without this a same-org viewer
 * could pull items for an agent the board itself HIDES (e.g. a deactivated rep's
 * WON deals, a non-support user's tickets). Each branch mirrors the aggregator's
 * eligibility predicate; org-scoped so cross-tenant ids return false.
 * KEEP IN SYNC with the aggregators' rosters (sales.ts/tickets.ts/mtm.ts/…).
 */
export async function isAgentOnRoster(
  orgId: string,
  group: LeaderboardGroup,
  agentId: string,
  window: ScoreWindow,
): Promise<boolean> {
  switch (group) {
    case "sales": {
      // sales.ts: somebody with a plan for these days.
      const { year, quarter } = planQuarters(window)
      const q = await prisma.salesQuota.findFirst({
        where: { organizationId: orgId, userId: agentId, year, ...(quarter ? { quarter } : {}), user: { isActive: true } },
        select: { id: true },
      })
      return q != null
    }
    case "tickets": {
      // tickets.ts roster = active support users.
      const u = await prisma.user.findFirst({
        where: { id: agentId, organizationId: orgId, ...workingAs("support"), isActive: true },
        select: { id: true },
      })
      return u != null
    }
    case "tasks": {
      // tasks.ts roster = active users (blocks deactivated; a no-task active user
      // simply gets an empty list, no leak).
      const u = await prisma.user.findFirst({
        where: { id: agentId, organizationId: orgId, isActive: true },
        select: { id: true },
      })
      return u != null
    }
    case "projects": {
      // projects.ts roster = managers of at least one project (any status).
      const p = await prisma.project.findFirst({
        where: { organizationId: orgId, managerId: agentId },
        select: { id: true },
      })
      return p != null
    }
    case "mtm": {
      // mtm.ts roster = active field agents.
      const a = await prisma.mtmAgent.findFirst({
        where: { id: agentId, organizationId: orgId, status: "ACTIVE", role: "AGENT" },
        select: { id: true },
      })
      return a != null
    }
  }
}

async function fetchItems(orgId: string, group: LeaderboardGroup, agentId: string, window: ScoreWindow): Promise<AgentItem[]> {
  const take = ITEM_LIMIT + 1, mine = { organizationId: orgId, assignedTo: agentId }
  switch (group) {
    case "sales": {
      const { year, quarter } = planQuarters(window)
      const [{ wonStages }, plan] = await Promise.all([
        orgStageVocabulary(orgId),
        prisma.salesQuota.findFirst({ where: { organizationId: orgId, userId: agentId, year, ...(quarter ? { quarter } : {}), amount: { gt: 0 } }, orderBy: { quarter: "desc" }, select: { currency: true } }) as Promise<{ currency: string } | null>,
      ])
      const deals: Array<{ id: string; name: string; valueAmount: unknown; currency: string; stageChangedAt: Date | null; createdAt: Date }> = await prisma.deal.findMany({
        where: { ...mine, ...wonWhere(wonStages, window), ...(plan ? { currency: plan.currency } : {}) },
        select: { id: true, name: true, valueAmount: true, currency: true, stageChangedAt: true, createdAt: true }, orderBy: [{ stageChangedAt: { sort: "desc", nulls: "last" } }, { createdAt: "desc" }], take,
      })
      return deals.map((deal) => ({ id: deal.id, title: deal.name, value: decimalToNumber(deal.valueAmount), valueFormat: "currency" as const, currency: deal.currency, date: (deal.stageChangedAt ?? deal.createdAt).toISOString(), href: `/deals/${deal.id}` }))
    }
    case "tickets": {
      const rows: Array<{ id: string; subject: string; resolvedAt: Date | null; closedAt: Date | null; slaDueAt: Date | null }> = await prisma.ticket.findMany({
        where: { ...mine, ...ticketWorkWhere(window) },
        select: { id: true, subject: true, resolvedAt: true, closedAt: true, slaDueAt: true }, orderBy: [{ resolvedAt: { sort: "desc", nulls: "first" } }], take,
      })
      // A promise to a customer is an hour, not a day.
      return buildDeadlineItems(rows.map((row) => ({ id: row.id, title: row.subject, doneAt: finishedAt(row), due: row.slaDueAt, href: `/tickets/${row.id}` })), window)
        .map((item) => { const row = rows.find((one) => one.id === item.id)!; return row.slaDueAt && !item.open ? { ...item, onTime: finishedAt(row)! <= row.slaDueAt } : item })
    }
    case "projects": {
      const rows: Array<{ id: string; name: string; status: string; actualEndDate: Date | null; endDate: Date | null }> = await prisma.project.findMany({
        where: { organizationId: orgId, managerId: agentId, OR: [{ status: "completed", actualEndDate: within(window) }, { status: { notIn: ["completed", "cancelled"] }, endDate: within(window) }] },
        select: { id: true, name: true, status: true, actualEndDate: true, endDate: true }, orderBy: { updatedAt: "desc" }, take,
      })
      return buildDeadlineItems(rows.map((row) => ({ id: row.id, title: row.name, doneAt: row.status === "completed" ? row.actualEndDate : null, due: row.endDate, href: `/projects/${row.id}` })), window)
    }
    case "tasks": {
      const query = { select: { id: true, title: true, completedAt: true, dueDate: true }, orderBy: [{ completedAt: { sort: "desc" as const, nulls: "first" as const } }], take }
      type Row = { id: string; title: string; completedAt: Date | null; dueDate: Date | null }
      const [tasks, projectTasks]: [Row[], Row[]] = await Promise.all([prisma.task.findMany({ where: { ...mine, deletedAt: null, ...taskWorkWhere(window) }, ...query }), prisma.projectTask.findMany({ where: { ...mine, ...taskWorkWhere(window) }, ...query })])
      return buildDeadlineItems([...tasks.map((row) => ({ ...row, href: `/tasks/${row.id}` })), ...projectTasks].map((row: Row & { href?: string }) => ({ id: row.id, title: row.title, doneAt: row.completedAt, due: row.dueDate, href: row.href })), window)
    }
    case "mtm": {
      const from = window.start ? localDay(window.start, window.timezone) : null, day = (key: string) => new Date(`${key}T00:00:00Z`)
      const rows: Array<{ id: string; orderIndex: number; visitedAt: Date | null; route: { date: Date }; customer: { name: string } | null }> = await prisma.mtmRoutePoint.findMany({
        where: { status: "VISITED", deletedAt: null, route: { organizationId: orgId, agentId, deletedAt: null, status: { notIn: ["DRAFT", "CANCELLED"] }, date: { ...(from ? { gte: day(from) } : {}), lte: day(localDay(window.end, window.timezone)) } } },
        select: { id: true, orderIndex: true, visitedAt: true, route: { select: { date: true } }, customer: { select: { name: true } } }, orderBy: { visitedAt: "desc" }, take,
      })
      return rows.map((row) => ({ id: row.id, title: row.customer?.name ?? `#${row.orderIndex + 1}`, date: (row.visitedAt ?? row.route.date).toISOString() }))
    }
  }
}
