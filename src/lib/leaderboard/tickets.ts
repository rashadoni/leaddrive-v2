/**
 * The support board: of the requests with a promised time that were solved in these days or whose time ran out in them, how
 * many were solved in time. A company that promises no time is judged by how many of the requests that came were solved.
 *
 * A request may be closed without «solved» ever being pressed: it is finished on the day it was closed.
 *
 * Reopened and escalated requests are shown on the card and are not part of the percent.
 */
import { workingAs } from "@/lib/role-ids"
import { prisma } from "@/lib/prisma"
import { board, rankFrom, share, type BoardPerson, type Scored } from "./score"
import { DEFAULT_STATUS_THRESHOLDS, round1, type LeaderboardBoard, type MetricDetail, type StatusThresholds, type WaitingAgent } from "./types"
import { within, type ScoreWindow } from "./window"

export interface TicketRow {
  assignedTo: string | null
  resolvedAt: Date | null
  slaDueAt: Date | null
  firstResponseAt: Date | null
  satisfactionRating: number | null
  handleTimeSeconds: number
  escalationLevel: number
  reopenCount: number
  createdAt: Date
}

export const finishedAt = (row: { resolvedAt: Date | null; closedAt: Date | null }) => row.resolvedAt ?? row.closedAt

/** Finished in the window, or promised for it and not finished when it closed. */
export const ticketWorkWhere = (window: ScoreWindow) => ({
  OR: [
    { resolvedAt: within(window) },
    { resolvedAt: null, closedAt: within(window) },
    { slaDueAt: within(window), OR: [{ resolvedAt: null, closedAt: null }, { resolvedAt: { gte: window.end } }, { resolvedAt: null, closedAt: { gte: window.end } }] },
  ],
})

const median = (values: number[]) => {
  const sorted = [...values].sort((a, b) => a - b), mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
}

/** `rows` — solved in the window, came in it, or promised for it. */
export function buildTicketBoard(users: BoardPerson[], rows: TicketRow[], window: ScoreWindow, thresholds: StatusThresholds = DEFAULT_STATUS_THRESHOLDS): LeaderboardBoard {
  const scored: Scored[] = [], waiting: WaitingAgent[] = []
  const solvedBefore = (row: TicketRow, moment: Date) => row.resolvedAt !== null && row.resolvedAt < moment
  for (const user of users) {
    const mine = rows.filter((row) => row.assignedTo === user.id)
    const solved = mine.filter((row) => solvedBefore(row, window.end) && (!window.start || row.resolvedAt! >= window.start))
    const promised = solved.filter((row) => row.slaDueAt !== null)
    const late = mine.filter((row) => row.slaDueAt !== null && row.slaDueAt < window.end && (!window.start || row.slaDueAt >= window.start) && !solvedBefore(row, window.end))
    const came = mine.filter((row) => row.createdAt < window.end && (!window.start || row.createdAt >= window.start))
    const part = promised.length + late.length > 0
      ? share("sla", promised.filter((row) => row.resolvedAt! <= row.slaDueAt!).length, promised.length + late.length)
      : share("solved", came.filter((row) => solvedBefore(row, window.end)).length, came.length)
    if (part.pct === null || part.total < rankFrom(window.period)) { waiting.push({ ...user, reason: part.total > 0 ? "few" : "no_work", count: part.total }); continue }
    const rated = solved.flatMap((row) => (row.satisfactionRating === null ? [] : [row.satisfactionRating]))
    const replies = solved.flatMap((row) => (row.firstResponseAt && row.firstResponseAt >= row.createdAt ? [(row.firstResponseAt.getTime() - row.createdAt.getTime()) / 60_000] : []))
    const handled = solved.flatMap((row) => (row.handleTimeSeconds > 0 ? [row.handleTimeSeconds / 60] : []))
    const mean = (values: number[]) => round1(values.reduce((a, b) => a + b, 0) / values.length)
    const only = (key: string, format: MetricDetail["format"], values: number[], of: (values: number[]) => number): MetricDetail[] => (values.length ? [{ key, value: round1(of(values)), format }] : [])
    scored.push({
      ...user, volume: solved.length, volumeFormat: "count", attainmentPct: part.pct, parts: [part],
      metrics: [
        { key: "resolved", value: solved.length, format: "count" },
        { key: part.key === "sla" ? "slaAdherence" : "resolutionRate", value: part.pct, format: "percent" },
        { key: "overdue", value: late.length, format: "count" },
        // What nobody measured is absent, not a zero.
        ...only("csat", "count", rated, mean),
        ...only("frtMedianMin", "minutes", replies, median),
        ...only("avgHandleMin", "minutes", handled, mean),
        ...(solved.length ? [
          { key: "reopenRate", value: round1((solved.filter((row) => row.reopenCount > 0).length / solved.length) * 100), format: "percent" as const },
          { key: "escalationRate", value: round1((solved.filter((row) => row.escalationLevel > 0).length / solved.length) * 100), format: "percent" as const },
        ] : []),
      ],
    })
  }
  return board(scored, waiting, thresholds)
}

export async function computeTicketsLeaderboard(orgId: string, window: ScoreWindow, thresholds: StatusThresholds = DEFAULT_STATUS_THRESHOLDS): Promise<LeaderboardBoard> {
  const users: BoardPerson[] = await prisma.user.findMany({ where: { organizationId: orgId, ...workingAs("support"), isActive: true }, select: { id: true, name: true, avatar: true } })
  if (users.length === 0) return { agents: [], waiting: [] }
  const rows: Array<TicketRow & { closedAt: Date | null }> = await prisma.ticket.findMany({
    where: { organizationId: orgId, assignedTo: { in: users.map((user) => user.id) }, OR: [...ticketWorkWhere(window).OR, { createdAt: within(window) }] },
    select: { assignedTo: true, resolvedAt: true, closedAt: true, slaDueAt: true, firstResponseAt: true, satisfactionRating: true, handleTimeSeconds: true, escalationLevel: true, reopenCount: true, createdAt: true },
  })
  return buildTicketBoard(users, rows.map((row) => ({ ...row, resolvedAt: finishedAt(row) })), window, thresholds)
}
