/**
 * MTM (Route & Field) group aggregator.
 *
 * The per-agent groupBy logic was EXTRACTED verbatim from
 * `src/app/api/v1/mtm/leaderboard/route.ts` (which now calls
 * `computeMtmRankings`) so the existing `/mtm/leaderboard` page keeps its exact
 * contract. Two derived rates — `photoApproval` and `routeCompletion` — are
 * ADDED (extra fields, non-breaking). The Arena's board does not use these rankings: it
 * has its own rule below (buildFieldBoard).
 */
import { prisma } from "@/lib/prisma"
import { DEFAULT_MTM_WEIGHTS, DEFAULT_STATUS_THRESHOLDS, type LeaderboardBoard, type MtmWeightKey, type StatusThresholds, type WaitingAgent } from "./types"
import { board, rankFrom, share, weighed, type BoardPerson, type Scored } from "./score"
import { inTime, localDay, within, type ScoreWindow } from "./window"

export interface MtmRanking {
  agentId: string
  name: string
  avatar: string | null
  score: number
  visits: number
  completedTasks: number
  approvedPhotos: number
  onTimeRoutes: number
  taskCompletion: number
  photoApproval: number
  routeCompletion: number
  achievements: { id: string; progress: number; total: number }[]
  rank: number
}

type CountRow = { agentId: string; _count: number | { _all?: number } }
function toMap(arr: CountRow[]): Map<string, number> {
  const m = new Map<string, number>()
  for (const row of arr) {
    const c = typeof row._count === "number" ? row._count : (row._count as { _all?: number })?._all ?? 0
    m.set(row.agentId, c)
  }
  return m
}

/**
 * Per-agent MTM rankings. `startDate` undefined = all-time; otherwise filters
 * activity by `createdAt >= startDate`. Pure given (orgId, startDate, now) apart
 * from the DB reads. O(1) query count: 1 findMany + 8 groupBy + 1 bounded
 * findMany, independent of agent count.
 */
export async function computeMtmRankings(
  orgId: string,
  startDate: Date | undefined,
  now: Date = new Date(),
): Promise<MtmRanking[]> {
  const dateFilter = startDate ? { createdAt: { gte: startDate } } : {}

  // Field employees only (owner, 2026-10-16, from a picture): administrators,
  // managers and supervisors make no visits, and the board ranked them second
  // and third with 0 points. The Arena's «Полевые агенты» group reads the same.
  const agents = await prisma.mtmAgent.findMany({
    where: { organizationId: orgId, status: "ACTIVE", role: "AGENT" },
    select: { id: true, name: true, avatar: true },
  })
  if (agents.length === 0) return []
  const agentIds = agents.map((a: { id: string; name: string; avatar: string | null }) => a.id)

  const baseWhere = { organizationId: orgId, agentId: { in: agentIds }, ...dateFilter }
  const [
    visitAgg,
    tasksAllAgg,
    tasksDoneAgg,
    photosAllAgg,
    photosApprovedAgg,
    routesAllAgg,
    routesDoneAgg,
    alertsAgg,
    recentVisitDays,
  ] = await Promise.all([
    prisma.mtmVisit.groupBy({ by: ["agentId"], where: { ...baseWhere, deletedAt: null }, _count: true }),
    prisma.mtmTask.groupBy({ by: ["agentId"], where: { ...baseWhere, deletedAt: null }, _count: true }),
    prisma.mtmTask.groupBy({ by: ["agentId"], where: { ...baseWhere, status: "COMPLETED", deletedAt: null }, _count: true }),
    prisma.mtmPhoto.groupBy({ by: ["agentId"], where: baseWhere, _count: true }),
    prisma.mtmPhoto.groupBy({ by: ["agentId"], where: { ...baseWhere, status: "APPROVED" }, _count: true }),
    prisma.mtmRoute.groupBy({ by: ["agentId"], where: { ...baseWhere, deletedAt: null }, _count: true }),
    prisma.mtmRoute.groupBy({ by: ["agentId"], where: { ...baseWhere, status: "COMPLETED", deletedAt: null }, _count: true }),
    startDate
      ? prisma.mtmAlert.groupBy({
          by: ["agentId"],
          where: { organizationId: orgId, agentId: { in: agentIds }, category: "WARNING", createdAt: { gte: startDate } },
          _count: true,
        })
      : Promise.resolve([] as CountRow[]),
    prisma.mtmVisit.findMany({
      where: {
        organizationId: orgId,
        agentId: { in: agentIds },
        createdAt: { gte: new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000) },
        deletedAt: null,
      },
      select: { agentId: true, createdAt: true },
      orderBy: { createdAt: "desc" },
      take: agentIds.length * 30,
    }),
  ])

  const visits = toMap(visitAgg as CountRow[])
  const tasksAll = toMap(tasksAllAgg as CountRow[])
  const tasksDone = toMap(tasksDoneAgg as CountRow[])
  const photosAll = toMap(photosAllAgg as CountRow[])
  const photosApproved = toMap(photosApprovedAgg as CountRow[])
  const routesAll = toMap(routesAllAgg as CountRow[])
  const routesDone = toMap(routesDoneAgg as CountRow[])
  const alerts = toMap(alertsAgg as CountRow[])

  const daysByAgent = new Map<string, Set<string>>()
  for (const v of recentVisitDays) {
    const day = v.createdAt.toISOString().slice(0, 10)
    const set = daysByAgent.get(v.agentId) ?? new Set<string>()
    set.add(day)
    daysByAgent.set(v.agentId, set)
  }

  const rankings: MtmRanking[] = agents.map((agent: { id: string; name: string; avatar: string | null }) => {
    const visitsCount = visits.get(agent.id) ?? 0
    const totalTasks = tasksAll.get(agent.id) ?? 0
    const completedTasks = tasksDone.get(agent.id) ?? 0
    const totalPhotos = photosAll.get(agent.id) ?? 0
    const approvedPhotos = photosApproved.get(agent.id) ?? 0
    const totalRoutes = routesAll.get(agent.id) ?? 0
    const onTimeRoutes = routesDone.get(agent.id) ?? 0
    const warningAlerts = alerts.get(agent.id) ?? 0

    const score = visitsCount * 10 + completedTasks * 15 + approvedPhotos * 5 + onTimeRoutes * 20
    const taskCompletion = totalTasks > 0 ? Math.round((completedTasks / totalTasks) * 100) : 0
    const photoApproval = totalPhotos > 0 ? Math.round((approvedPhotos / totalPhotos) * 100) : 0
    const routeCompletion = totalRoutes > 0 ? Math.round((onTimeRoutes / totalRoutes) * 100) : 0
    const uniqueDays = daysByAgent.get(agent.id)?.size ?? 0

    const achievements = [
      { id: "speed_master", progress: onTimeRoutes, total: Math.max(totalRoutes, 1) },
      { id: "photo_champion", progress: approvedPhotos, total: 100 },
      { id: "consistent_success", progress: Math.min(uniqueDays, 10), total: 10 },
      { id: "customer_friend", progress: photoApproval >= 95 ? 1 : 0, total: 1 },
      { id: "perfect_week", progress: startDate && warningAlerts === 0 ? 1 : 0, total: 1 },
    ]

    return {
      agentId: agent.id,
      name: agent.name,
      avatar: agent.avatar,
      score,
      visits: visitsCount,
      completedTasks,
      approvedPhotos,
      onTimeRoutes,
      taskCompletion,
      photoApproval,
      routeCompletion,
      achievements,
      rank: 0,
    }
  })

  rankings.sort((a, b) => b.score - a.score)
  return rankings.map((r, i) => ({ ...r, rank: i + 1 }))
}

type AgentTotals = Map<string, { done: number; total: number }>
const tally = (rows: ReadonlyArray<{ agentId: string; done: number; total: number }>): AgentTotals => {
  const sums: AgentTotals = new Map()
  for (const { agentId, done, total } of rows) {
    const sum = sums.get(agentId) ?? { done: 0, total: 0 }
    sums.set(agentId, { done: sum.done + done, total: sum.total + total })
  }
  return sums
}

/**
 * The Arena's field board: visits of the plan made, tasks done in time, photos accepted — by the organization's weights.
 * What was not asked of an agent weighs nothing: until 2026-12-29 an agent with every visit made and no photo asked had 20 %.
 */
export function buildFieldBoard(
  agents: BoardPerson[],
  work: { points: AgentTotals; tasks: AgentTotals; photos: AgentTotals; visits: Map<string, number> },
  minimum: number,
  weights: Readonly<Record<MtmWeightKey, number>> = DEFAULT_MTM_WEIGHTS,
  thresholds: StatusThresholds = DEFAULT_STATUS_THRESHOLDS,
): LeaderboardBoard {
  const scored: Scored[] = [], waiting: WaitingAgent[] = []
  for (const agent of agents) {
    const of = (key: string, sums: AgentTotals) => { const { done, total } = sums.get(agent.id) ?? { done: 0, total: 0 }; return share(key, Math.min(done, total), total) }
    const visits = of("visits", work.points), tasks = of("tasks", work.tasks), photos = of("photos", work.photos)
    const attainmentPct = weighed([{ part: visits, weight: weights.route }, { part: tasks, weight: weights.task }, { part: photos, weight: weights.photo }])
    const count = visits.total + tasks.total + photos.total, volume = work.visits.get(agent.id) ?? 0
    if (attainmentPct === null || count < minimum) { waiting.push({ ...agent, reason: count > 0 && attainmentPct !== null ? "few" : "no_work", count }); continue }
    scored.push({
      ...agent, volume, volumeFormat: "count", attainmentPct, parts: [visits, tasks, photos],
      metrics: [
        { key: "visits", value: volume, format: "count" },
        { key: "completedTasks", value: tasks.done, format: "count" },
        ...([["routeCompletion", visits], ["taskCompletion", tasks], ["photoApproval", photos]] as const).flatMap(([key, part]) => (part.pct === null ? [] : [{ key, value: part.pct, format: "percent" as const }])),
      ],
    })
  }
  return board(scored, waiting, thresholds)
}

export async function computeMtmLeaderboard(
  orgId: string,
  window: ScoreWindow,
  weights: Readonly<Record<MtmWeightKey, number>> = DEFAULT_MTM_WEIGHTS,
  thresholds: StatusThresholds = DEFAULT_STATUS_THRESHOLDS,
): Promise<LeaderboardBoard> {
  const agents: BoardPerson[] = await prisma.mtmAgent.findMany({ where: { organizationId: orgId, status: "ACTIVE", role: "AGENT" }, select: { id: true, name: true, avatar: true } })
  if (agents.length === 0) return { agents: [], waiting: [] }
  const mine = { organizationId: orgId, agentId: { in: agents.map((agent) => agent.id) } }
  // A route belongs to its day. Today's is judged once it is finished: at ten in the morning nobody is behind.
  const from = window.start ? localDay(window.start, window.timezone) : null, until = localDay(window.end, window.timezone)
  const day = (key: string) => new Date(`${key}T00:00:00Z`)
  const [routes, tasks, photos, visits] = await Promise.all([
    prisma.mtmRoute.findMany({
      where: { ...mine, deletedAt: null, status: { notIn: ["DRAFT", "CANCELLED"] }, AND: [...(from ? [{ date: { gte: day(from) } }] : []), { OR: [{ date: { lt: day(until) } }, { date: day(until), status: "COMPLETED", completedAt: { lt: window.end } }] }] },
      select: { agentId: true, totalPoints: true, visitedPoints: true },
    }),
    prisma.mtmTask.findMany({
      where: { ...mine, deletedAt: null, status: { not: "CANCELLED" }, dueDate: { not: null }, OR: [{ completedAt: within(window) }, { completedAt: null, dueDate: within(window) }, { completedAt: { gte: window.end }, dueDate: within(window) }] },
      select: { agentId: true, dueDate: true, completedAt: true },
    }),
    // A photo nobody has looked at yet is not the agent's fault.
    prisma.mtmPhoto.groupBy({ by: ["agentId", "status"], where: { ...mine, status: { in: ["APPROVED", "REJECTED"] }, createdAt: within(window) }, _count: true }),
    prisma.mtmVisit.groupBy({ by: ["agentId"], where: { ...mine, deletedAt: null, status: { not: "CANCELLED" }, checkInAt: within(window) }, _count: true }),
  ])
  return buildFieldBoard(agents, {
    points: tally(routes.map((route: { agentId: string; totalPoints: number; visitedPoints: number }) => ({ agentId: route.agentId, done: route.visitedPoints, total: route.totalPoints }))),
    tasks: tally(tasks.map((task: { agentId: string; dueDate: Date; completedAt: Date | null }) => ({ agentId: task.agentId, done: inTime(task.completedAt, task.dueDate, window) ? 1 : 0, total: 1 }))),
    photos: tally((photos as Array<{ agentId: string; status: string; _count: number }>).map((row) => ({ agentId: row.agentId, done: row.status === "APPROVED" ? row._count : 0, total: row._count }))),
    visits: toMap(visits as CountRow[]),
  }, rankFrom(window.period), weights, thresholds)
}

/**
 * Who the board leaves out, by name: the active administrators, managers and
 * supervisors of the field team. Office employees (Personnel) are not MTM's
 * people at all and are not named.
 */
export async function readMtmLeaderboardNotRanked(orgId: string): Promise<string[]> {
  const people = await prisma.mtmAgent.findMany({
    where: { organizationId: orgId, status: "ACTIVE", role: { in: ["ADMIN", "MANAGER", "SUPERVISOR"] } },
    select: { name: true },
    orderBy: { name: "asc" },
  })
  return people.map((person: { name: string }) => person.name)
}
