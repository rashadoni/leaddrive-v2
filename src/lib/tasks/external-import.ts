import { z } from "zod"
import type { Prisma } from "@prisma/client"
import { generateTaskKey } from "@/lib/tasks/task-key"
import { slugifyConfigName } from "@/lib/tasks/config-type"
import { STATUS_TO_STAGE } from "@/lib/tasks/board-columns"

/**
 * Bringing another tool's tasks onto a board (2026-11-06: Zeytun's marketing
 * board moved over from Bordio, 1772 tasks with their deadlines, assignees and
 * comments).
 *
 * The payload is source-neutral: whoever reads the other tool (for Bordio — a
 * script in the owner's browser, the tool has no export of its own) turns each
 * task into the shape below, and this module writes it the way the CRM keeps
 * tasks:
 *
 *  - the other tool's task type («DIGITAL MARKETING») becomes an org TaskType,
 *    its project («Pharmastore») the select custom field `brand` — both are
 *    already board / list filters;
 *  - people are matched by e-mail inside the organization. An e-mail nobody in
 *    the organization has is refused unless the caller says to import anyway —
 *    otherwise a run before the users exist would silently drop every assignee;
 *  - nobody is told: no bell, push or e-mail per task. A handover of hundreds of
 *    finished tasks is not something anyone has to act on;
 *  - `externalSource` + `externalId` make a second run update the tasks it
 *    already brought (title, status, dates, people) instead of adding copies.
 *    Comments and checklist items are written only when the task is created, so
 *    a re-run cannot duplicate them;
 *  - a task already brought onto ANOTHER board is refused, unless the caller
 *    says `relocate`: then it moves here (Bordio's projects became their own
 *    boards after the first run had put everything on one — owner, 2026-11-06).
 *    It takes this board's next key, its old key stays reserved, and the move
 *    is written to the task's history;
 *  - `detailsOnly` adds details (followers, history, time) to tasks already
 *    brought over and leaves the tasks themselves alone, wherever they are:
 *    an export a few days old would otherwise put back what people have changed
 *    in the CRM since (Bordio's time records, owner 2026-11-08);
 *  - `appendComments` adds to a task already brought over the messages it does
 *    not have yet — a message is the same one when it was written at the same
 *    moment, so a re-run adds nothing twice. The day before the move people
 *    were still writing in Bordio (owner, 2026-11-11: «за сегодня всё что было
 *    изменено то их перенеси»).
 */

export const EXTERNAL_IMPORT_MAX_TASKS = 200

const isoDate = z.string().refine((value) => !Number.isNaN(Date.parse(value)), "Invalid date")
const email = z.string().trim().toLowerCase().max(320)

export const externalTaskSchema = z.strictObject({
  externalId: z.string().min(1).max(100),
  // The other tool's own human key ("ZEYT-35"), kept in the activity log only.
  externalKey: z.string().max(60).nullable().optional(),
  title: z.string().trim().min(1).max(500),
  description: z.string().max(50_000).nullable().optional(),
  status: z.enum(["backlog", "todo", "in_progress", "testing", "review", "done", "cancelled"]),
  priority: z.enum(["low", "medium", "high", "urgent", "critical"]).nullable().optional(),
  type: z.strictObject({
    label: z.string().trim().min(1).max(60),
    color: z.string().regex(/^#[0-9a-fA-F]{6}$/u).optional(),
  }).nullable().optional(),
  brand: z.string().trim().min(1).max(120).nullable().optional(),
  dueDate: isoDate.nullable().optional(),
  createdAt: isoDate.optional(),
  completedAt: isoDate.nullable().optional(),
  // First e-mail is the primary assignee, the rest become co-assignees.
  assigneeEmails: z.array(email).max(20).default([]),
  creatorEmail: email.nullable().optional(),
  checklist: z.array(z.strictObject({
    title: z.string().trim().min(1).max(500),
    completed: z.boolean(),
    // Bordio subtasks have their own assignee and deadline (2026-11-07).
    assigneeEmail: email.nullable().optional(),
    dueDate: isoDate.nullable().optional(),
    completedAt: isoDate.nullable().optional(),
  })).max(200).default([]),
  // Bordio-style card fields (2026-11-07). Absent = leave as it is on a re-run.
  startDate: isoDate.nullable().optional(),
  reporterEmail: email.nullable().optional(),
  tags: z.array(z.string().trim().min(1).max(40)).max(20).optional(),
  followerEmails: z.array(email).max(50).optional(),
  estimatedMinutes: z.number().int().min(0).max(100_000).nullable().optional(),
  // The other tool's own history of the task («changed the due date to …»),
  // shown in the card's time line in its words. `externalId` keeps a re-run
  // from writing an event twice.
  events: z.array(z.strictObject({
    externalId: z.string().min(1).max(120),
    at: isoDate,
    actorEmail: email.nullable().optional(),
    actorName: z.string().trim().max(200).nullable().optional(),
    text: z.string().trim().min(1).max(2000),
  })).max(1000).optional(),
  // Time the other tool recorded on the task (Bordio: per day and person). A
  // re-run writes only the entries the task does not hold yet.
  timeEntries: z.array(z.strictObject({
    userEmail: email.nullable().optional(),
    startedAt: isoDate,
    minutes: z.number().int().min(1).max(100_000),
    source: z.enum(["timer", "manual"]).default("manual"),
  })).max(500).optional(),
  comments: z.array(z.strictObject({
    authorEmail: email.nullable().optional(),
    authorName: z.string().trim().max(200).nullable().optional(),
    createdAt: isoDate,
    text: z.string().trim().min(1).max(20_000),
  })).max(500).default([]),
})

export const externalImportSchema = z.strictObject({
  source: z.string().regex(/^[a-z0-9_-]{1,40}$/u, "source must be a short lowercase name"),
  dryRun: z.boolean().default(false),
  // Import even though some e-mails match nobody in the organization: those
  // people are left off (an unmatched comment author is named in the text).
  allowUnmatched: z.boolean().default(false),
  // Move tasks this source already put on another board of the organization.
  relocate: z.boolean().default(false),
  // On tasks already brought over: rebuild the subtasks from the payload (with
  // their assignees and deadlines) and add the events not written yet.
  // Messages are never touched again.
  refreshDetails: z.boolean().default(false),
  // Only add details to tasks already brought over (see the module comment).
  // A task not brought over yet is refused, not created.
  detailsOnly: z.boolean().default(false),
  // On tasks already brought over: add the messages they do not have yet
  // (matched by the moment they were written).
  appendComments: z.boolean().default(false),
  tasks: z.array(externalTaskSchema).min(1).max(EXTERNAL_IMPORT_MAX_TASKS),
})

export type ExternalTask = z.infer<typeof externalTaskSchema>
export type ExternalImportInput = z.infer<typeof externalImportSchema>

export const BRAND_FIELD_NAME = "brand"
const BRAND_FIELD_LABEL = "Brend"
const POSITION_STEP = 1024

export interface ExternalImportResult {
  dryRun: boolean
  created: number
  updated: number
  /** Of `updated`: tasks that move here from another board (`relocate`). */
  moved: number
  /** E-mails in the payload that match nobody in the organization, with how often they occur. */
  unmatchedEmails: Record<string, number>
  /** Task types / brands that do not exist yet (created by a real run). */
  newTaskTypes: string[]
  newBrands: string[]
  /** Messages added to tasks already brought over (`appendComments`, real run only). */
  commentsAdded?: number
}

export class ExternalImportError extends Error {
  constructor(message: string, readonly status: number, readonly detail?: unknown) {
    super(message)
  }
}

type Tx = Prisma.TransactionClient

function laneFor(status: ExternalTask["status"], columns: Array<{ key: string; mapsToStatus: string }>): string | null {
  const stage = STATUS_TO_STAGE[status] ?? status
  return columns.find((column) => column.mapsToStatus === stage)?.key ?? null
}

function isFinished(status: ExternalTask["status"]) {
  return status === "done" || status === "cancelled"
}

/**
 * Write one batch. Runs inside the caller's transaction and tenant scope; the
 * whole batch lands or none of it does, so a failed request is simply resent.
 */
export async function importExternalTasks(
  tx: Tx,
  args: { organizationId: string; actorUserId: string | null; divisionId: string; input: ExternalImportInput },
): Promise<ExternalImportResult> {
  const { organizationId, actorUserId, divisionId, input } = args

  const division = await tx.division.findFirst({
    where: { id: divisionId, organizationId }, // a board in «Архив» still works (board-archive.ts)
    select: { id: true, key: true, name: true, isDepartment: true, boardColumns: { select: { key: true, mapsToStatus: true } } },
  })
  if (!division) throw new ExternalImportError("Board not found", 404)
  if (division.isDepartment) throw new ExternalImportError("A department holds no tasks — import into one of its sections", 400)

  const ids = input.tasks.map((task) => task.externalId)
  if (new Set(ids).size !== ids.length) throw new ExternalImportError("externalId repeats inside the batch", 400)

  // ── people ────────────────────────────────────────────────────────────────
  const wanted = new Map<string, number>()
  const want = (value: string | null | undefined) => {
    if (value) wanted.set(value, (wanted.get(value) ?? 0) + 1)
  }
  for (const task of input.tasks) {
    task.assigneeEmails.forEach(want)
    want(task.creatorEmail)
    want(task.reporterEmail)
    task.followerEmails?.forEach(want)
    task.checklist.forEach((item) => want(item.assigneeEmail))
    task.events?.forEach((event) => want(event.actorEmail))
    task.comments.forEach((comment) => want(comment.authorEmail))
    task.timeEntries?.forEach((entry) => want(entry.userEmail))
  }
  const users = wanted.size === 0 ? [] : await tx.user.findMany({
    where: { organizationId, email: { in: [...wanted.keys()], mode: "insensitive" } },
    select: { id: true, email: true, isActive: true },
  })
  const userByEmail = new Map(users.map((user) => [user.email.toLowerCase(), user]))
  const unmatchedEmails: Record<string, number> = {}
  for (const [address, count] of wanted) if (!userByEmail.has(address)) unmatchedEmails[address] = count

  // ── types and brands ──────────────────────────────────────────────────────
  const typeLabels = new Map<string, { label: string; color?: string }>()
  for (const task of input.tasks) {
    if (task.type) typeLabels.set(slugifyConfigName(task.type.label), task.type)
  }
  const existingTypes = typeLabels.size === 0 ? [] : await tx.taskType.findMany({
    where: { organizationId, name: { in: [...typeLabels.keys()] } },
    select: { name: true, isActive: true },
  })
  const newTaskTypes = [...typeLabels.keys()].filter((name) => !existingTypes.some((type) => type.name === name))

  const brandField = await tx.customField.findFirst({
    where: { organizationId, entityType: "task", fieldName: BRAND_FIELD_NAME },
    select: { id: true, options: true, fieldType: true },
  })
  if (brandField && brandField.fieldType !== "select" && input.tasks.some((task) => task.brand)) {
    throw new ExternalImportError(`The task field "${BRAND_FIELD_NAME}" exists and is not a list`, 409)
  }
  const brands = [...new Set(input.tasks.map((task) => task.brand).filter((brand): brand is string => Boolean(brand)))]
  const newBrands = brands.filter((brand) => !(brandField?.options ?? []).includes(brand))

  const existing = await tx.task.findMany({
    where: { organizationId, externalSource: input.source, externalId: { in: ids } },
    select: { id: true, externalId: true, divisionId: true, taskKey: true, customFields: true, deletedAt: true },
  })
  const existingById = new Map(existing.map((task) => [task.externalId!, task]))
  if (input.detailsOnly) {
    const missing = ids.find((id) => !existingById.has(id))
    if (missing) throw new ExternalImportError(`Task ${missing} was not brought over yet`, 409)
  }
  const elsewhere = input.detailsOnly ? [] : existing.filter((task) => task.divisionId !== division.id)
  if (elsewhere.length > 0 && !input.relocate) {
    throw new ExternalImportError(`Task ${elsewhere[0].externalId} was already imported onto another board`, 409)
  }
  const fromBoards = elsewhere.length === 0 ? [] : await tx.division.findMany({
    where: { organizationId, id: { in: [...new Set(elsewhere.map((task) => task.divisionId).filter((id): id is string => Boolean(id)))] } },
    select: { id: true, name: true },
  })
  const boardName = new Map(fromBoards.map((board) => [board.id, board.name]))

  const base: ExternalImportResult = {
    dryRun: input.dryRun,
    created: ids.filter((id) => !existingById.has(id)).length,
    updated: existingById.size,
    moved: elsewhere.length,
    unmatchedEmails,
    newTaskTypes: input.detailsOnly ? [] : newTaskTypes,
    newBrands: input.detailsOnly ? [] : newBrands,
  }
  if (input.dryRun) return base
  if (input.appendComments) base.commentsAdded = 0
  if (Object.keys(unmatchedEmails).length > 0 && !input.allowUnmatched) {
    throw new ExternalImportError("Some e-mails match nobody in this organization", 422, { unmatchedEmails })
  }

  // ── configuration first, so every task below validates against it ─────────
  if (!input.detailsOnly) {
    if (newTaskTypes.length > 0) {
      const max = await tx.taskType.aggregate({ where: { organizationId }, _max: { sortOrder: true } })
      let sortOrder = (max._max.sortOrder ?? -1) + 1
      for (const name of newTaskTypes) {
        const type = typeLabels.get(name)!
        await tx.taskType.create({
          data: { organizationId, name, displayName: type.label, color: type.color ?? "#6B7280", sortOrder: sortOrder++ },
        })
      }
    }
    const inactiveTypes = existingTypes.filter((type) => !type.isActive).map((type) => type.name)
    if (inactiveTypes.length > 0) {
      await tx.taskType.updateMany({ where: { organizationId, name: { in: inactiveTypes } }, data: { isActive: true } })
    }
    if (brands.length > 0) {
      if (!brandField) {
        await tx.customField.create({
          data: {
            organizationId,
            entityType: "task",
            fieldName: BRAND_FIELD_NAME,
            fieldLabel: BRAND_FIELD_LABEL,
            fieldType: "select",
            options: brands,
          },
        })
      } else if (newBrands.length > 0) {
        await tx.customField.update({ where: { id: brandField.id }, data: { options: [...brandField.options, ...newBrands] } })
      }
    }
  }

  // ── tasks ─────────────────────────────────────────────────────────────────
  const userId = (address: string | null | undefined) => {
    const user = address ? userByEmail.get(address) : undefined
    return user?.id ?? null
  }
  const activeUserId = (address: string) => {
    const user = userByEmail.get(address)
    return user?.isActive ? user.id : null
  }

  const firstKey = await generateTaskKey(tx, organizationId, division.key)
  let nextNumber = Number(firstKey.slice(division.key.length + 1))
  const positionRow = await tx.task.aggregate({
    where: { organizationId, divisionId: division.id },
    _max: { boardPosition: true },
  })
  let nextPosition = (positionRow._max.boardPosition ?? 0) + POSITION_STEP
  const now = new Date()

  for (const task of input.tasks) {
    const people = [...new Set(task.assigneeEmails.map(activeUserId).filter((id): id is string => Boolean(id)))]
    const [assignedTo = null, ...collaboratorIds] = people
    const finished = isFinished(task.status)
    const completedAt = finished ? new Date(task.completedAt ?? task.createdAt ?? now) : null
    const fields = {
      title: task.title,
      description: task.description || null,
      status: task.status,
      priority: task.priority ?? "medium",
      type: task.type ? slugifyConfigName(task.type.label) : "task",
      dueDate: task.dueDate ? new Date(task.dueDate) : null,
      completedAt,
      assignedTo,
      boardColumnKey: laneFor(task.status, division.boardColumns),
      ...(task.startDate !== undefined ? { startDate: task.startDate ? new Date(task.startDate) : null } : {}),
      ...(task.reporterEmail !== undefined ? { reporterId: userId(task.reporterEmail) } : {}),
      ...(task.tags !== undefined ? { tags: [...new Set(task.tags)] } : {}),
      ...(task.estimatedMinutes !== undefined
        ? { estimatedHours: task.estimatedMinutes ? Math.round((task.estimatedMinutes / 60) * 100) / 100 : null }
        : {}),
    }
    const writeChecklist = (taskId: string) => tx.taskChecklist.createMany({
      data: task.checklist.map((item, sortOrder) => ({
        organizationId, taskId, title: item.title, completed: item.completed, sortOrder,
        assignedTo: userId(item.assigneeEmail),
        dueDate: item.dueDate ? new Date(item.dueDate) : null,
        completedAt: item.completed ? new Date(item.completedAt ?? task.completedAt ?? task.createdAt ?? now) : null,
      })),
    })
    const commentRow = (taskId: string, comment: ExternalTask["comments"][number]) => {
      const author = userId(comment.authorEmail)
      const name = comment.authorName || comment.authorEmail
      return {
        organizationId,
        taskId,
        userId: author,
        content: author || !name ? comment.text : `${name}: ${comment.text}`,
        createdAt: new Date(comment.createdAt),
      }
    }
    const writeDetails = async (taskId: string, isNew: boolean) => {
      const followers = [...new Set((task.followerEmails ?? []).map(userId).filter((id): id is string => Boolean(id)))]
      if (followers.length > 0) {
        await tx.taskFollower.createMany({ data: followers.map((id) => ({ organizationId, taskId, userId: id })), skipDuplicates: true })
      }
      if (!isNew && input.refreshDetails) {
        await tx.taskChecklist.deleteMany({ where: { organizationId, taskId } })
        if (task.checklist.length > 0) await writeChecklist(taskId)
      }
      if (!isNew && input.appendComments && task.comments.length > 0) {
        const held = await tx.taskComment.findMany({ where: { organizationId, taskId }, select: { createdAt: true } })
        const seen = new Set(held.map((row) => row.createdAt.getTime()))
        const fresh = task.comments.filter((comment) => !seen.has(new Date(comment.createdAt).getTime()))
        if (fresh.length > 0) {
          await tx.taskComment.createMany({ data: fresh.map((comment) => commentRow(taskId, comment)) })
          base.commentsAdded = (base.commentsAdded ?? 0) + fresh.length
        }
      }
      if (task.events?.length) {
        const written = isNew ? [] : await tx.taskActivity.findMany({
          where: { organizationId, taskId, action: "external_event" },
          select: { metadata: true },
        })
        const seen = new Set(written.map((row) => (row.metadata as { externalEventId?: string } | null)?.externalEventId).filter(Boolean))
        const fresh = task.events.filter((event) => !seen.has(event.externalId))
        if (fresh.length > 0) {
          await tx.taskActivity.createMany({
            data: fresh.map((event) => ({
              organizationId, taskId, userId: userId(event.actorEmail), action: "external_event", createdAt: new Date(event.at),
              metadata: { importedFrom: input.source, externalEventId: event.externalId, text: event.text, actorName: event.actorName ?? null },
            })),
          })
        }
      }
      if (task.timeEntries?.length) {
        // Same person, day and minutes = the same record; counted, so two equal
        // records of one day both land and a re-run adds neither.
        const held = new Map<string, number>()
        const keyOf = (user: string | null, at: Date, minutes: number | null) => `${user ?? "-"}|${at.toISOString()}|${minutes ?? 0}`
        if (!isNew) {
          for (const row of await tx.taskTimeEntry.findMany({ where: { organizationId, taskId }, select: { userId: true, startedAt: true, minutes: true } })) {
            const key = keyOf(row.userId, row.startedAt, row.minutes)
            held.set(key, (held.get(key) ?? 0) + 1)
          }
        }
        const fresh = task.timeEntries.map((entry) => ({ ...entry, userId: userId(entry.userEmail), at: new Date(entry.startedAt) })).filter((entry) => {
          const key = keyOf(entry.userId, entry.at, entry.minutes)
          const count = held.get(key) ?? 0
          if (count > 0) held.set(key, count - 1)
          return count === 0
        })
        if (fresh.length > 0) {
          await tx.taskTimeEntry.createMany({
            // Finished records: `endedAt` is set, or the card would read one as a running timer.
            data: fresh.map((entry) => ({
              organizationId, taskId, userId: entry.userId, source: entry.source, startedAt: entry.at, endedAt: entry.at, minutes: entry.minutes,
            })),
          })
        }
      }
    }

    const previous = existingById.get(task.externalId)
    if (previous && input.detailsOnly) {
      await writeDetails(previous.id, false)
      continue
    }
    if (previous) {
      const customFields = { ...((previous.customFields as Record<string, unknown> | null) ?? {}) }
      if (task.brand) customFields[BRAND_FIELD_NAME] = task.brand
      else delete customFields[BRAND_FIELD_NAME]
      const moving = previous.divisionId !== division.id
      await tx.task.update({
        where: { id: previous.id },
        data: {
          ...fields,
          customFields: customFields as Prisma.InputJsonValue,
          ...(moving ? { divisionId: division.id, taskKey: `${division.key}-${nextNumber++}`, boardPosition: nextPosition } : {}),
        },
      })
      if (moving) {
        nextPosition += POSITION_STEP
        await tx.taskActivity.create({
          data: {
            organizationId,
            taskId: previous.id,
            userId: actorUserId,
            action: "board_changed",
            oldValue: (previous.divisionId && boardName.get(previous.divisionId)) ?? null,
            newValue: division.name,
            metadata: { importedFrom: input.source, externalId: task.externalId, previousTaskKey: previous.taskKey },
          },
        })
      }
      await tx.taskCollaborator.deleteMany({ where: { taskId: previous.id } })
      if (collaboratorIds.length > 0) {
        await tx.taskCollaborator.createMany({
          data: collaboratorIds.map((collaborator) => ({ organizationId, taskId: previous.id, userId: collaborator })),
          skipDuplicates: true,
        })
      }
      await writeDetails(previous.id, false)
      continue
    }

    const createdAt = task.createdAt ? new Date(task.createdAt) : now
    const created = await tx.task.create({
      data: {
        organizationId,
        divisionId: division.id,
        taskKey: `${division.key}-${nextNumber++}`,
        boardPosition: nextPosition,
        createdBy: userId(task.creatorEmail) ?? actorUserId,
        createdAt,
        externalSource: input.source,
        externalId: task.externalId,
        customFields: (task.brand ? { [BRAND_FIELD_NAME]: task.brand } : {}) as Prisma.InputJsonValue,
        ...fields,
      },
      select: { id: true },
    })
    nextPosition += POSITION_STEP

    if (collaboratorIds.length > 0) {
      await tx.taskCollaborator.createMany({
        data: collaboratorIds.map((collaborator) => ({ organizationId, taskId: created.id, userId: collaborator })),
        skipDuplicates: true,
      })
    }
    if (task.checklist.length > 0) await writeChecklist(created.id)
    await writeDetails(created.id, true)
    if (task.comments.length > 0) {
      await tx.taskComment.createMany({ data: task.comments.map((comment) => commentRow(created.id, comment)) })
    }
    // History the board reports read (cycle time, flow): when it was made and,
    // for a finished task, when it was finished — at the other tool's dates.
    const origin = { importedFrom: input.source, externalId: task.externalId, externalKey: task.externalKey ?? null }
    await tx.taskActivity.create({
      data: { organizationId, taskId: created.id, userId: actorUserId, action: "created", newValue: "todo", metadata: origin, createdAt },
    })
    if (task.status !== "todo" && task.status !== "backlog") {
      await tx.taskActivity.create({
        data: {
          organizationId,
          taskId: created.id,
          userId: actorUserId,
          action: "status_changed",
          oldValue: "todo",
          newValue: task.status,
          metadata: origin,
          createdAt: completedAt ?? createdAt,
        },
      })
    }
  }

  return base
}

/**
 * Each person's day for a task in another tool's calendar — Bordio's time
 * blocks, its My work → Calendar (owner, 2026-11-10: «Да, перенеси дни» → «Да,
 * свой у каждого»). In Bordio every assignee places the same task on their own
 * day (53 Sabunçu: one on 2 Nov, two in the waiting list), so the CRM keeps
 * one TaskPlan per task and person, which «Mənim işlərim → Təqvim» reads.
 * `day: null` is that person's waiting list: their plan row goes.
 *
 * Only plans change: nothing on the task, no history line, nobody told — a
 * plan carried over is not a change anyone made. A re-run writes only what
 * differs. A person the organization does not have is counted, not created.
 */
export const externalPlansSchema = z.strictObject({
  source: z.string().regex(/^[a-z0-9_-]{1,40}$/u, "source must be a short lowercase name"),
  dryRun: z.boolean().default(false),
  plans: z.array(z.strictObject({
    externalId: z.string().min(1).max(100),
    userEmail: email,
    day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/u).nullable(),
    // The card's place inside the day in the other tool (Bordio's time block rank).
    rank: z.number().finite().nullable().optional(),
  })).min(1).max(2000),
})
export type ExternalPlansInput = z.infer<typeof externalPlansSchema>

export interface ExternalPlansResult {
  dryRun: boolean
  /** Plan rows written new, moved to another day, removed (to the waiting list). */
  created: number
  moved: number
  removed: number
  unchanged: number
  /** externalIds this source never brought over (first 20) and how many. */
  missingTasks: string[]
  missingTaskCount: number
  /** E-mails in the payload nobody in the organization has, with how often. */
  unmatchedEmails: Record<string, number>
}

const dayKey = (at: Date) => at.toISOString().slice(0, 10)

export async function importExternalPlans(
  tx: Tx,
  args: { organizationId: string; input: ExternalPlansInput },
): Promise<ExternalPlansResult> {
  const { organizationId, input } = args
  const pairs = new Set<string>()
  for (const plan of input.plans) {
    const key = `${plan.externalId}|${plan.userEmail}`
    if (pairs.has(key)) throw new ExternalImportError("A task and person repeat inside the batch", 400)
    pairs.add(key)
  }

  const ids = [...new Set(input.plans.map((plan) => plan.externalId))]
  const emails = [...new Set(input.plans.map((plan) => plan.userEmail))]
  const [tasks, users] = await Promise.all([
    tx.task.findMany({
      where: { organizationId, externalSource: input.source, externalId: { in: ids }, deletedAt: null },
      select: { id: true, externalId: true },
    }),
    tx.user.findMany({
      where: { organizationId, email: { in: emails, mode: "insensitive" } },
      select: { id: true, email: true },
    }),
  ])
  const taskByExternal = new Map(tasks.map((task) => [task.externalId!, task.id]))
  const userByEmail = new Map(users.map((user) => [user.email.toLowerCase(), user.id]))
  const missing = ids.filter((id) => !taskByExternal.has(id))
  const unmatchedEmails: Record<string, number> = {}

  const current = await tx.taskPlan.findMany({
    where: { organizationId, taskId: { in: tasks.map((task) => task.id) } },
    select: { taskId: true, userId: true, day: true, rank: true },
  })
  const planOf = new Map(current.map((plan) => [`${plan.taskId}|${plan.userId}`, { day: dayKey(plan.day), rank: plan.rank }]))

  const writes: Array<{ taskId: string; userId: string; day: string | null; rank: number | null; kind: "created" | "moved" | "removed" }> = []
  let unchanged = 0
  for (const plan of input.plans) {
    const taskId = taskByExternal.get(plan.externalId)
    if (!taskId) continue
    const userId = userByEmail.get(plan.userEmail)
    if (!userId) {
      unmatchedEmails[plan.userEmail] = (unmatchedEmails[plan.userEmail] ?? 0) + 1
      continue
    }
    const now = planOf.get(`${taskId}|${userId}`) ?? null
    // A rank left out keeps the one there is.
    const rank = plan.rank === undefined ? (now?.rank ?? null) : plan.rank
    if ((now?.day ?? null) === plan.day && (plan.day === null || (now?.rank ?? null) === rank)) { unchanged++; continue }
    writes.push({ taskId, userId, day: plan.day, rank, kind: plan.day === null ? "removed" : now === null ? "created" : "moved" })
  }

  const result: ExternalPlansResult = {
    dryRun: input.dryRun,
    created: writes.filter((write) => write.kind === "created").length,
    moved: writes.filter((write) => write.kind === "moved").length,
    removed: writes.filter((write) => write.kind === "removed").length,
    unchanged,
    missingTasks: missing.slice(0, 20),
    missingTaskCount: missing.length,
    unmatchedEmails,
  }
  if (input.dryRun) return result
  for (const write of writes) {
    if (write.day === null) {
      await tx.taskPlan.deleteMany({ where: { organizationId, taskId: write.taskId, userId: write.userId } })
      continue
    }
    const day = new Date(`${write.day}T00:00:00.000Z`)
    await tx.taskPlan.upsert({
      where: { taskId_userId: { taskId: write.taskId, userId: write.userId } },
      create: { organizationId, taskId: write.taskId, userId: write.userId, day, rank: write.rank },
      update: { day, rank: write.rank },
    })
  }
  return result
}
