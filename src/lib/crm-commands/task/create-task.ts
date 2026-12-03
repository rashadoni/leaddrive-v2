import type { Prisma, Task } from "@prisma/client"
import { prisma, logAudit } from "@/lib/prisma"
import { executeWorkflows } from "@/lib/workflow-engine"
import { createNotification } from "@/lib/notifications"
import { requireFieldPermissions } from "@/lib/field-filter"
import { resolveRelated } from "@/lib/resolve-related"
import { validateRequiredCustomFields } from "@/lib/custom-fields-validation"
import { recalcProjectCompletion } from "@/lib/project-rollup"
import { parseRecurrenceRule } from "@/lib/recurrence/parse"
import { generateTaskKey } from "@/lib/tasks/task-key"
import { taskNotificationLocale, taskNotificationText } from "@/lib/tasks/task-notification-text"
import {
  canCreateTask,
  canMoveToStatus,
  type KanbanStatus,
  type BoardPermissionFlags,
} from "@/lib/tasks/board-permission"
import {
  resolveEffectiveBoardPermission,
  isHierarchyConstraintViolation,
} from "@/lib/tasks/board-hierarchy"
import { isValidTaskType, isValidEventType } from "@/lib/tasks/task-types"
import { resolveTaskWatcher } from "@/lib/tasks/task-watcher"
import { follow } from "@/lib/tasks/task-notify"
import type { CrmCommandActorContext } from "../actor-context"
import {
  dispatchOrDeferCommandEffects,
  type CrmCommandExecutionContext,
} from "../execution-context"
import { forbiddenError, validationError } from "../errors"
import { requireWritableFields } from "../field-permissions"
import { createTaskCommandSchema, type CreateTaskCommandInput } from "../schemas/task"

export interface CreateTaskCommandResult {
  entity: Task
}

function firstValidationMessage(error: { issues: Array<{ message: string }> }): string {
  return error.issues[0]?.message ?? "Invalid task"
}

function isTaskKeyRace(error: unknown): boolean {
  const candidate = error as { code?: string; meta?: { target?: unknown } }
  if (candidate?.code !== "P2002") return false
  const target = candidate.meta?.target
  return !Array.isArray(target) || target.includes("taskKey")
}

export async function createTaskCommand(
  actor: CrmCommandActorContext,
  rawInput: unknown,
  execution?: CrmCommandExecutionContext,
): Promise<CreateTaskCommandResult> {
  const parsed = createTaskCommandSchema.safeParse(rawInput)
  if (!parsed.success) throw validationError(firstValidationMessage(parsed.error))

  const { organizationId: orgId, userId, role } = actor
  const db = execution?.transaction ?? prisma
  const fieldPermissions = await requireFieldPermissions(orgId, role, "task")
  const input = requireWritableFields(
    parsed.data as Record<string, unknown>,
    fieldPermissions,
    role,
  ) as CreateTaskCommandInput

  const requiredFieldError = await validateRequiredCustomFields(
    orgId,
    "task",
    input.customFields ?? {},
  )
  if (requiredFieldError) throw validationError(requiredFieldError)

  if (!(await isValidTaskType(orgId, input.type))) {
    throw validationError("Invalid task type")
  }
  if (!(await isValidEventType(orgId, input.eventType))) {
    throw validationError("Invalid event type")
  }

  if (input.assignedTo) {
    const assignee = await db.user.findFirst({
      where: { id: input.assignedTo, organizationId: orgId, isActive: true },
      select: { id: true },
    })
    if (!assignee) throw validationError("Assignee must be an active member of this organization")
  }

  if (input.relatedType && input.relatedId) {
    const related = await resolveRelated(orgId, input.relatedType, input.relatedId)
    if (!related) throw validationError("Related record not found")
  }

  if (input.projectId) {
    const project = await db.project.findFirst({
      where: { id: input.projectId, organizationId: orgId },
      select: { id: true },
    })
    if (!project) throw validationError("Project not found")
  }

  let divisionKey: string | null = null
  // A task made on a board without a stage of its own goes into the board's first column, as
  // the board names it (owner, 2026-12-03, on Zeytun's «New task / In progress / Completed»:
  // tasks were made «Backlog», a stage none of their boards has — «В New task»).
  let firstColumn: { key: string; mapsToStatus: string } | null = null
  if (input.divisionId) {
    const division = await db.division.findFirst({
      where: { id: input.divisionId, organizationId: orgId },
      select: {
        id: true,
        key: true,
        headUserId: true,
        isDepartment: true,
        parentDivisionId: true,
        parent: { select: { id: true, headUserId: true } },
      },
    })
    if (!division) throw validationError("Division not found")
    if (division.isDepartment) {
      throw validationError("Cannot create tasks on a department — pick one of its sections")
    }

    const [sectionRow, departmentRow] = userId
      ? await Promise.all([
          db.boardPermission.findUnique({
            where: { userId_divisionId: { userId, divisionId: division.id } },
          }),
          division.parentDivisionId
            ? db.boardPermission.findUnique({
                where: { userId_divisionId: { userId, divisionId: division.parentDivisionId } },
              })
            : Promise.resolve(null),
        ])
      : [null, null]
    const permission = resolveEffectiveBoardPermission(
      sectionRow as BoardPermissionFlags | null,
      departmentRow as BoardPermissionFlags | null,
    )
    const isDivisionHead = Boolean(
      userId && (division.headUserId === userId || division.parent?.headUserId === userId),
    )
    const access = { role, perm: permission, isOwnDivision: isDivisionHead, isDivisionHead }
    if (!canCreateTask(access)) {
      throw forbiddenError("No permission to create tasks on this board")
    }

    if (!input.status) {
      firstColumn = await db.boardColumn.findFirst({
        where: { organizationId: orgId, divisionId: division.id },
        orderBy: [{ sortOrder: "asc" }, { key: "asc" }],
        select: { key: true, mapsToStatus: true },
      })
    }
    const createStatus = input.status || firstColumn?.mapsToStatus || "pending"
    // The board's own first column is where anyone who may create a task starts it; only a
    // stage the caller names is checked against moving there.
    if (
      input.status
      && !["backlog", "todo", "pending"].includes(createStatus)
      && !canMoveToStatus(access, createStatus as KanbanStatus, "backlog")
    ) {
      throw forbiddenError(`No permission to create a task in status "${createStatus}"`)
    }
    divisionKey = division.key
  }

  if (input.recurrenceRule && !parseRecurrenceRule(input.recurrenceRule)) {
    throw validationError(
      "Unknown recurrenceRule — expected daily/weekly/monthly/yearly or every:N:day|week|month",
    )
  }

  const collaboratorIds = [...new Set(input.collaboratorIds ?? [])]
    .filter((id) => id !== input.assignedTo)
  if (collaboratorIds.length > 0) {
    const memberCount = await db.user.count({
      where: { id: { in: collaboratorIds }, organizationId: orgId },
    })
    if (memberCount !== collaboratorIds.length) {
      throw validationError("collaboratorIds must be members of this organization")
    }
  }

  // «Tapşırığı verən»: whoever the maker picked; nobody picked — none (the card still names its author).
  let reporterId: string | null = null
  if (input.reporterId) {
    const reporter = await db.user.findFirst({
      where: { id: input.reporterId, organizationId: orgId, isActive: true },
      select: { id: true },
    })
    if (!reporter) throw validationError("reporterId must be an active member of this organization")
    reporterId = reporter.id
  }
  // The person who follows every board task (task-watcher.ts).
  const watcher = input.divisionId ? await resolveTaskWatcher(db, orgId) : null

  const baseData = {
    organizationId: orgId,
    title: input.title,
    description: input.description,
    status: input.status || firstColumn?.mapsToStatus || "pending",
    ...(firstColumn ? { boardColumnKey: firstColumn.key } : {}),
    priority: input.priority || "medium",
    type: input.type || "task",
    eventType: input.eventType || null,
    category: input.category ?? null,
    dueDate: input.dueDate ? new Date(input.dueDate) : null,
    remindAt: input.remindAt ? new Date(input.remindAt) : null,
    // A reminder must reach somebody: unassigned, it reminds the person who set it.
    assignedTo: input.assignedTo ?? (input.remindAt && userId ? userId : undefined),
    divisionId: input.divisionId ?? null,
    estimatedHours: input.estimatedHours ?? null,
    estimatedPrice: input.estimatedPrice ?? null,
    relatedType: input.relatedType,
    relatedId: input.relatedId,
    projectId: input.projectId ?? null,
    createdBy: userId,
    reporterId,
    customFields: input.customFields ?? {},
    recurrenceRule: input.recurrenceRule || null,
    recurrenceEndAt: input.recurrenceEndAt ? new Date(input.recurrenceEndAt) : null,
    recurrenceCount: input.recurrenceCount ?? null,
  }

  // A new task on a board goes to the top of it, where it was typed — not under
  // hundreds of tasks brought over from Bordio (Zeytun, 2026-11-12: «yeni
  // tasklar ən üstdə olur?», «yoxdur, yenidən yazdım»).
  let boardPosition: number | undefined
  if (input.divisionId) {
    const top = await db.task.aggregate({
      where: { organizationId: orgId, divisionId: input.divisionId, deletedAt: null },
      _min: { boardPosition: true },
    })
    boardPosition = Math.min(0, top._min.boardPosition ?? 0) - 1024
  }

  let task: Task | null = null
  const maxKeyRetries = 3
  try {
    const createInTransaction = async (tx: Prisma.TransactionClient, taskKey: string | null) => {
      const created = await tx.task.create({ data: { ...baseData, ...(boardPosition !== undefined ? { boardPosition } : {}), taskKey } })
      if (collaboratorIds.length > 0) {
        await tx.taskCollaborator.createMany({
          data: collaboratorIds.map((collaboratorId) => ({
            organizationId: orgId,
            taskId: created.id,
            userId: collaboratorId,
          })),
          skipDuplicates: true,
        })
      }
      await tx.taskActivity.create({
        data: {
          organizationId: orgId,
          taskId: created.id,
          userId,
          action: "created",
          newValue: created.status,
        },
      })
      // The reporter follows the task from its first minute — the point of
      // being it is hearing what happens there (as a later change of reporter does).
      if (reporterId) await follow(tx, orgId, created.id, [reporterId])
      if (watcher) await follow(tx, orgId, created.id, [watcher.id])
      return created
    }

    if (execution?.transaction) {
      const taskKey = divisionKey
        ? await generateTaskKey(execution.transaction, orgId, divisionKey)
        : null
      task = await createInTransaction(execution.transaction, taskKey)
    } else {
      for (let attempt = 0; attempt < maxKeyRetries; attempt += 1) {
        const taskKey = divisionKey ? await generateTaskKey(prisma, orgId, divisionKey) : null
        try {
          task = await prisma.$transaction((tx: Prisma.TransactionClient) =>
            createInTransaction(tx, taskKey))
          break
        } catch (error) {
          if (taskKey && isTaskKeyRace(error) && attempt < maxKeyRetries - 1) continue
          throw error
        }
      }
    }
  } catch (error) {
    if (isHierarchyConstraintViolation(error)) {
      throw validationError("Cannot create tasks on a department — pick one of its sections")
    }
    throw error
  }
  if (!task) throw new Error("Task creation did not produce a record")
  const createdTask = task

  dispatchOrDeferCommandEffects(execution, () => {
    logAudit(orgId, "create", "task", createdTask.id, createdTask.title, {
      userId: userId ?? undefined,
    })
    if (createdTask.projectId) {
      recalcProjectCompletion(createdTask.projectId, orgId).catch((error) =>
        console.error("[createTaskCommand] rollup failed", error),
      )
    }
    executeWorkflows(orgId, "task", "created", createdTask).catch(() => {})
    const urgent = createdTask.priority === "urgent" || createdTask.priority === "critical"
    void (async () => {
      // In the assignee's language (task-notification-text.ts).
      const recipient = createdTask.assignedTo
        ? await prisma.user.findFirst({ where: { id: createdTask.assignedTo, organizationId: orgId }, select: { preferredLanguage: true } }).catch(() => null)
        : null
      const text = taskNotificationText("created", taskNotificationLocale(recipient?.preferredLanguage, actor.locale), createdTask)
      await createNotification({
        organizationId: orgId,
        userId: createdTask.assignedTo || "",
        type: urgent ? "warning" : "info",
        title: text.title,
        message: text.message,
        entityType: "task",
        entityId: createdTask.id,
        push: true,
        kind: "task.created",
        email: Boolean(createdTask.assignedTo) && createdTask.assignedTo !== userId,
      })
    })().catch(() => {})
    // The person who follows every task hears of a new one — unless she made it or it is hers to do.
    if (watcher && watcher.id !== userId && watcher.id !== createdTask.assignedTo) {
      const text = taskNotificationText("created", taskNotificationLocale(watcher.preferredLanguage, actor.locale), createdTask)
      createNotification({
        organizationId: orgId,
        userId: watcher.id,
        type: urgent ? "warning" : "info",
        title: text.title,
        message: text.message,
        entityType: "task",
        entityId: createdTask.id,
        push: true,
        kind: "task.created",
      }).catch(() => {})
    }
  })

  return { entity: createdTask }
}
