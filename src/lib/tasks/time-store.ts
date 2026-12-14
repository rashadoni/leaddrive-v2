import type { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { DEFAULT_TASK_TYPES } from "@/lib/constants"
import { checkPermission, type Role } from "@/lib/permissions"
import { readerHasModule } from "@/lib/org-module-check"
import { dateInputValueInTimezone, localDateTimeToUtc, resolveEffectiveTimezone } from "@/lib/timezone"
import { organizationTimezone } from "@/lib/ticketing/customer-locale"
import { getAccessibleDivisionIds } from "@/lib/tasks/board-access"
import { getDepartmentSectionIds } from "@/lib/tasks/board-hierarchy"
import { boardReportsOpenFor } from "@/lib/tasks/board-reports-access"
import { CLOSED_TASK_STATUSES } from "@/lib/tasks/my-work"
import { timerMinutes } from "@/lib/tasks/task-feed"
import {
  addDays, groupTime, overEstimate, weekStart,
  type TimeGroup, type TimeReportEntry, type TimeReportTask,
} from "@/lib/tasks/time-entries"

/**
 * Reads and writes behind time on tasks (src/lib/tasks/time-entries.ts holds
 * the rules): the running timer, «Vaxtım» and «Vaxt hesabatı». Callers are
 * inside the tenant's RLS scope.
 *
 * Who sees what. One's own time — everybody. Other people's — whoever the
 * boards' «Hesabatlar» are open for (board-reports-access.ts, no second
 * setting), and only on boards that person may see; time on a task off any
 * board counts for them too, as such a task is open to the organization.
 */

type Db = Prisma.TransactionClient
export interface TimeReader { orgId: string; userId: string; role: string; hiddenModules?: string[] }

const CHUNK = 5_000
function chunks<T>(list: readonly T[]): T[][] {
  const out: T[][] = []
  for (let i = 0; i < list.length; i += CHUNK) out.push(list.slice(i, i + CHUNK))
  return out
}

/** The zone an organization's days are counted in; most of them are in Baku and set none. */
export async function timeZoneOf(orgId: string): Promise<string> {
  const org = await prisma.organization.findUnique({ where: { id: orgId }, select: { settings: true } })
  return resolveEffectiveTimezone({ orgTimezone: organizationTimezone(org?.settings) ?? "Asia/Baku" })
}

export const dayOf = (at: Date, zone: string) => dateInputValueInTimezone(at, zone)
const startOf = (day: string, zone: string) => localDateTimeToUtc(`${day}T00:00`, zone)

/** The moment an entry written for a day is kept at: now for today, that day's noon otherwise. */
export function momentOfDay(day: string, zone: string, now: Date): Date {
  return day === dayOf(now, zone) ? now : localDateTimeToUtc(`${day}T12:00`, zone)
}

// ── the running timer ───────────────────────────────────────────────────────

export interface RunningTimer { id: string; startedAt: Date; task: { id: string; title: string } }

export async function runningTimerOf(orgId: string, userId: string): Promise<RunningTimer | null> {
  return prisma.taskTimeEntry.findFirst({
    where: { organizationId: orgId, userId, endedAt: null },
    select: { id: true, startedAt: true, task: { select: { id: true, title: true } } },
  })
}

/**
 * Stops a timer once: two «Dayandır» at the same moment leave one finished
 * entry. `minutes` is what the person says it really was (a forgotten timer);
 * the entry then ends that long after it began.
 */
export async function closeTimer(db: Pick<Db, "taskTimeEntry">, timer: { id: string; startedAt: Date }, now: Date, minutes?: number): Promise<boolean> {
  const spent = minutes ?? timerMinutes(timer.startedAt, now)
  const closed = await db.taskTimeEntry.updateMany({
    where: { id: timer.id, endedAt: null },
    data: { minutes: spent, endedAt: minutes === undefined ? now : new Date(timer.startedAt.getTime() + minutes * 60_000) },
  })
  return closed.count > 0
}

// ── «Vaxtım» ────────────────────────────────────────────────────────────────

const boardSelect = { select: { id: true, name: true, color: true, parent: { select: { name: true } } } } as const
type BoardRow = { id: string; name: string; color: string | null; parent: { name: string } | null }
const boardName = (board: BoardRow) => (board.parent ? `${board.parent.name} · ${board.name}` : board.name)

const estimateOf = (hours: unknown): number | null => {
  const value = hours === null || hours === undefined ? 0 : Number(hours)
  return value > 0 ? Math.round(value * 60) : null
}

/** Everything ever written on these tasks, by anyone. */
async function allTime(orgId: string, taskIds: readonly string[]): Promise<Map<string, number>> {
  const total = new Map<string, number>()
  for (const ids of chunks(taskIds)) {
    const rows = await prisma.taskTimeEntry.groupBy({
      by: ["taskId"], where: { organizationId: orgId, taskId: { in: ids }, minutes: { not: null } }, _sum: { minutes: true },
    })
    for (const row of rows) total.set(row.taskId, row._sum.minutes ?? 0)
  }
  return total
}

export async function loadMyWeek(orgId: string, userId: string, anyDay: string | null, now = new Date()) {
  const zone = await timeZoneOf(orgId)
  const today = dayOf(now, zone)
  const from = weekStart(anyDay ?? today)
  const to = addDays(from, 6)
  const [entries, previous, running] = await Promise.all([
    prisma.taskTimeEntry.findMany({
      where: {
        organizationId: orgId, userId, task: { deletedAt: null }, minutes: { not: null },
        startedAt: { gte: startOf(from, zone), lt: startOf(addDays(to, 1), zone) },
      },
      // Time written by hand for a past day all stands at that day's noon: without a second key the
      // week's rows changed places after every save (seen while filming the help video, 2026-12-14).
      orderBy: [{ startedAt: "asc" }, { createdAt: "asc" }, { id: "asc" }],
      select: { id: true, taskId: true, startedAt: true, minutes: true, note: true, source: true },
    }),
    prisma.taskTimeEntry.aggregate({
      where: {
        organizationId: orgId, userId, task: { deletedAt: null }, minutes: { not: null },
        startedAt: { gte: startOf(addDays(from, -7), zone), lt: startOf(from, zone) },
      },
      _sum: { minutes: true },
    }),
    runningTimerOf(orgId, userId),
  ])
  const runningDay = running ? dayOf(running.startedAt, zone) : null
  const runningHere = running && runningDay! >= from && runningDay! <= to ? running : null
  const taskIds = [...new Set([...entries.map((entry) => entry.taskId), ...(runningHere ? [runningHere.task.id] : [])])]
  const [tasks, spent] = await Promise.all([
    prisma.task.findMany({
      where: { organizationId: orgId, id: { in: taskIds } },
      select: { id: true, title: true, estimatedHours: true, division: boardSelect },
    }),
    allTime(orgId, taskIds),
  ])
  return {
    today, from, to,
    previousMinutes: previous._sum.minutes ?? 0,
    running: running ? { taskId: running.task.id, title: running.task.title, startedAt: running.startedAt, day: runningDay } : null,
    entries: entries.map(({ startedAt, ...entry }) => ({ ...entry, minutes: entry.minutes ?? 0, day: dayOf(startedAt, zone) })),
    tasks: taskIds.flatMap((id) => {
      const task = tasks.find((row) => row.id === id)
      if (!task) return []
      return [{
        id, title: task.title,
        board: task.division ? { name: boardName(task.division), color: task.division.color } : null,
        overMinutes: overEstimate({ estimateMinutes: estimateOf(task.estimatedHours), allTimeMinutes: spent.get(id) ?? 0 }),
      }]
    }),
  }
}

// ── «Vaxt hesabatı» ─────────────────────────────────────────────────────────

export interface TimeReportQuery { from: string; to: string; groupBy: TimeGroup; boardId?: string | null }

/** Whether the report may name clients — companies and people: both are the CRM's, with its own switch and rights. */
async function mayNameClients(reader: TimeReader): Promise<boolean> {
  const mayRead = (["companies", "contacts"] as const).every((module) => checkPermission(reader.role as Role, module, "read"))
  return mayRead && (await readerHasModule(reader, "crm"))
}

/** The boards the report covers: «all», a list, or null when the named board is not open to the reader. */
async function boardsInView(reader: TimeReader, boardId: string | null | undefined) {
  const accessible = await getAccessibleDivisionIds(prisma, reader.orgId, reader.userId, reader.role as Role)
  if (!boardId) return { accessible, only: null, board: null }
  const board = await prisma.division.findFirst({ where: { id: boardId, organizationId: reader.orgId }, select: { id: true, name: true, isDepartment: true, isActive: true } })
  if (!board) return null
  const ids = board.isDepartment ? await getDepartmentSectionIds(prisma, reader.orgId, boardId, { archived: board.isActive === false }) : [boardId]
  const open = [...ids, boardId].filter((id) => accessible === "all" || accessible.includes(id))
  return open.length === 0 ? null : { accessible, only: open, board: { id: board.id, name: board.name } }
}

/** Company and person names behind tasks: the task's own link, else its project, its deal, its contact. */
async function clientsOf(orgId: string, tasks: readonly { id: string; relatedType: string | null; relatedId: string | null; projectId: string | null }[]) {
  const idsOf = (type: string) => [...new Set(tasks.flatMap((task) => (task.relatedType === type && task.relatedId ? [task.relatedId] : [])))]
  const projectIds = [...new Set(tasks.flatMap((task) => (task.projectId ? [task.projectId] : [])))]
  const [projects, deals, contacts] = await Promise.all([
    projectIds.length ? prisma.project.findMany({ where: { organizationId: orgId, id: { in: projectIds } }, select: { id: true, companyId: true } }) : [],
    idsOf("deal").length ? prisma.deal.findMany({ where: { organizationId: orgId, id: { in: idsOf("deal") } }, select: { id: true, companyId: true, contactId: true } }) : [],
    idsOf("contact").length ? prisma.contact.findMany({ where: { organizationId: orgId, id: { in: idsOf("contact") } }, select: { id: true, companyId: true } }) : [],
  ])
  const projectCompany = new Map<string, string | null>(projects.map((row: { id: string; companyId: string | null }) => [row.id, row.companyId]))
  const dealClient = new Map<string, string | null>(deals.map((row: { id: string; companyId: string | null; contactId: string | null }) => [row.id, row.companyId ? `company:${row.companyId}` : row.contactId ? `contact:${row.contactId}` : null]))
  const contactClient = new Map<string, string | null>(contacts.map((row: { id: string; companyId: string | null }) => [row.id, row.companyId ? `company:${row.companyId}` : `contact:${row.id}`]))
  const byTask = new Map<string, string | null>()
  for (const task of tasks) {
    const linked = !task.relatedId ? null
      : task.relatedType === "company" ? `company:${task.relatedId}`
      : task.relatedType === "deal" ? dealClient.get(task.relatedId) ?? null
      : task.relatedType === "contact" ? contactClient.get(task.relatedId) ?? null
      : null
    const ofProject = task.projectId ? projectCompany.get(task.projectId) : null
    byTask.set(task.id, linked ?? (ofProject ? `company:${ofProject}` : null))
  }
  const named = (kind: string) => [...new Set([...byTask.values()].flatMap((key) => (key?.startsWith(`${kind}:`) ? [key.slice(kind.length + 1)] : [])))]
  const [companyRows, contactRows] = await Promise.all([
    named("company").length ? prisma.company.findMany({ where: { organizationId: orgId, id: { in: named("company") } }, select: { id: true, name: true } }) : [],
    named("contact").length ? prisma.contact.findMany({ where: { organizationId: orgId, id: { in: named("contact") } }, select: { id: true, fullName: true } }) : [],
  ])
  const names = new Map<string, string>([
    ...companyRows.map((row) => [`company:${row.id}`, row.name] as [string, string]),
    ...contactRows.map((row) => [`contact:${row.id}`, row.fullName] as [string, string]),
  ])
  // A link to a record that is gone names nobody.
  for (const [id, key] of byTask) if (key && !names.has(key)) byTask.set(id, null)
  return { byTask, names }
}

export type TimeReportRefusal = { refused: "REPORTS_CLOSED" | "CLIENTS_CLOSED" | "BOARD_NOT_FOUND" }

export async function loadTimeReport(reader: TimeReader, query: TimeReportQuery, now = new Date()) {
  const { orgId } = reader
  if (!(await boardReportsOpenFor(prisma, orgId, reader.userId, reader.role))) return { refused: "REPORTS_CLOSED" } as TimeReportRefusal
  const [view, withClients, zone] = await Promise.all([boardsInView(reader, query.boardId), mayNameClients(reader), timeZoneOf(orgId)])
  if (!view) return { refused: "BOARD_NOT_FOUND" } as TimeReportRefusal
  if (query.groupBy === "client" && !withClients) return { refused: "CLIENTS_CLOSED" } as TimeReportRefusal

  const today = dayOf(now, zone)
  const { from, to } = query
  // The last seven days of the period have their own little chart, whole even when the period began yesterday.
  const chartEnd = to < today ? to : today
  const chartStart = addDays(chartEnd, -6)
  const readFrom = chartStart < from ? chartStart : from

  const onBoards: Prisma.TaskWhereInput = view.only
    ? { divisionId: { in: view.only } }
    : view.accessible === "all" ? {} : { OR: [{ divisionId: null }, { divisionId: { in: view.accessible } }] }
  const rows = await prisma.taskTimeEntry.findMany({
    where: {
      organizationId: orgId, minutes: { not: null }, task: { deletedAt: null, ...onBoards },
      startedAt: { gte: startOf(readFrom, zone), lt: startOf(addDays(to, 1), zone) },
    },
    orderBy: { startedAt: "asc" },
    select: { taskId: true, userId: true, startedAt: true, minutes: true, note: true },
  })
  const all = rows.map((row) => ({ taskId: row.taskId, userId: row.userId, day: dayOf(row.startedAt, zone), minutes: row.minutes ?? 0, note: row.note }))
  const entries: (TimeReportEntry & { note: string | null })[] = all.filter((entry) => entry.day >= from && entry.day <= to)

  const taskIds = [...new Set(entries.map((entry) => entry.taskId))]
  const taskSelect = { id: true, title: true, taskKey: true, type: true, estimatedHours: true, relatedType: true, relatedId: true, projectId: true, division: boardSelect } as const
  const [taskRows, spent, types, assigned] = await Promise.all([
    Promise.all(chunks(taskIds).map((ids) => prisma.task.findMany({ where: { organizationId: orgId, id: { in: ids } }, select: taskSelect }))).then((parts) => parts.flat()),
    allTime(orgId, taskIds),
    prisma.taskType.findMany({ where: { organizationId: orgId }, select: { name: true, displayName: true } }),
    // Whoever has open work on these boards is expected to write time.
    prisma.task.findMany({
      where: { organizationId: orgId, ...onBoards, status: { notIn: [...CLOSED_TASK_STATUSES] }, assignedTo: { not: null } },
      distinct: ["assignedTo"], select: { assignedTo: true },
    }),
  ])
  const clients = withClients ? await clientsOf(orgId, taskRows) : { byTask: new Map<string, string | null>(), names: new Map<string, string>() }

  const wrote = new Set(entries.flatMap((entry) => (entry.userId ? [entry.userId] : [])))
  const peopleIds = [...new Set([...wrote, ...assigned.flatMap((row) => (row.assignedTo ? [row.assignedTo] : []))])]
  const people = await prisma.user.findMany({ where: { organizationId: orgId, id: { in: peopleIds } }, select: { id: true, name: true, isActive: true } })
  const silent = people.filter((person) => person.isActive && !wrote.has(person.id)).map((person) => person.name).sort((a, b) => a.localeCompare(b))

  const tasks = new Map<string, TimeReportTask>(taskRows.map((task) => [task.id, {
    id: task.id, title: task.title, taskKey: task.taskKey, boardId: task.division?.id ?? null, type: task.type || null,
    clientId: clients.byTask.get(task.id) ?? null, estimateMinutes: estimateOf(task.estimatedHours), allTimeMinutes: spent.get(task.id) ?? 0,
  }]))
  const boards = new Map<string, { name: string; color: string | null }>(taskRows.flatMap((task) => (task.division ? [[task.division.id, { name: boardName(task.division), color: task.division.color }] as const] : [])))
  const typeNames = new Map<string, string>((types.length ? types : DEFAULT_TASK_TYPES).map((type: { name: string; displayName: string }) => [type.name, type.displayName] as [string, string]))
  const personNames = new Map<string, string>(people.map((person: { id: string; name: string }) => [person.id, person.name]))
  const labelOf = (by: TimeGroup, key: string | null): string | null => {
    if (key === null) return null
    if (by === "person") return personNames.get(key) ?? null
    if (by === "board") return boards.get(key)?.name ?? null
    if (by === "type") return typeNames.get(key) ?? key
    return clients.names.get(key) ?? null
  }
  const named = (by: TimeGroup) => groupTime(entries, tasks, by).map((row) => ({
    ...row, label: labelOf(by, row.key), color: by === "board" && row.key ? boards.get(row.key)?.color ?? null : null,
  }))

  const over = [...tasks.values()].map(overEstimate).filter((minutes) => minutes > 0)
  return {
    period: { from, to }, today, groupBy: query.groupBy, board: view.board, mayGroupByClient: withClients,
    totals: {
      minutes: entries.reduce((sum, entry) => sum + entry.minutes, 0),
      tasks: tasks.size,
      over: { tasks: over.length, minutes: over.reduce((sum, minutes) => sum + minutes, 0) },
      people: { wrote: wrote.size, all: wrote.size + silent.length, silent },
    },
    rows: named(query.groupBy),
    // Beside the table: the other axis, so the two never repeat each other.
    side: { by: query.groupBy === "board" ? "person" as const : "board" as const, rows: named(query.groupBy === "board" ? "person" : "board").map(({ tasks: _tasks, ...row }) => row) },
    days: Array.from({ length: 7 }, (_, i) => addDays(chartStart, i)).map((day) => ({
      day, minutes: all.reduce((sum, entry) => (entry.day === day ? sum + entry.minutes : sum), 0),
    })),
    tasks: Object.fromEntries([...tasks.values()].map((task) => [task.id, {
      title: task.title, taskKey: task.taskKey, board: task.boardId ? boards.get(task.boardId)?.name ?? null : null,
      estimateMinutes: task.estimateMinutes, overMinutes: overEstimate(task),
    }])),
    /** One line per entry, for the Excel file. */
    lines: entries.map((entry) => {
      const task = tasks.get(entry.taskId)!
      return {
        day: entry.day, person: entry.userId ? personNames.get(entry.userId) ?? null : null, board: labelOf("board", task.boardId),
        taskKey: task.taskKey, title: task.title, type: labelOf("type", task.type), client: labelOf("client", task.clientId),
        minutes: entry.minutes, note: entry.note,
      }
    }),
  }
}
