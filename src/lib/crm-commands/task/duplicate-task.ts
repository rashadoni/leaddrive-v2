import type { Prisma, Task } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { filterWritableFields, requireFieldPermissions } from "@/lib/field-filter"
import { activeMembers, openTaskFor } from "@/lib/tasks/task-access"
import { isValidEventType, isValidTaskType } from "@/lib/tasks/task-types"
import type { CrmCommandActorContext } from "../actor-context"
import { notFoundError } from "../errors"
import { createTaskCommand } from "./create-task"

/**
 * «Dublikat yarat» — a new task with everything the task in hand is set up
 * with, so a task of the same kind is not filled in from nothing again.
 *
 * Sabina, Zeytun, 2026-12-01: «eynitipli tasklar üçün mən Bordioda dublicate
 * edib təkcə adda bir hissəni dəyişirdim. İndi bütün ayarları hər task üçün
 * sıfırdan edirəm». Owner: «Да, делай».
 *
 * The copy is made through createTaskCommand, so the board's own rules stand:
 * who may create on that board, a new key, the top of the board, the assignee's
 * notice, the watcher of every task. It starts as a new task does — in the
 * first stage — and carries the setup: name, description with its formatting,
 * type, event type, priority, category, dates, assignee, co-assignees,
 * «Tapşırığı verən», tags, estimate, the board's fields and the subtasks
 * (unticked). The work done on the original stays there: messages, files,
 * time, history, a reminder already sent, a repeat series.
 *
 * What the person may not write is left out, not refused; so is a person who
 * left and a type or event type that is no longer offered.
 */
export interface DuplicateTaskCommandResult {
  entity: Task
}

export async function duplicateTaskCommand(
  actor: CrmCommandActorContext,
  taskId: string,
): Promise<DuplicateTaskCommandResult> {
  const { organizationId: orgId, userId, role } = actor
  const open = await openTaskFor(prisma, { organizationId: orgId, userId, role, taskId })
  if (!open) throw notFoundError("Task not found")

  const source = await prisma.task.findFirst({
    where: { id: taskId, organizationId: orgId, deletedAt: null },
    select: {
      title: true, description: true, descriptionHtml: true, priority: true, type: true, eventType: true,
      category: true, dueDate: true, startDate: true, assignedTo: true, reporterId: true, divisionId: true,
      projectId: true, relatedType: true, relatedId: true, estimatedHours: true, estimatedPrice: true,
      customFields: true, tags: true,
      collaborators: { select: { userId: true } },
      checklist: { orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }], select: { title: true, sortOrder: true, assignedTo: true, dueDate: true } },
    },
  })
  if (!source) throw notFoundError("Task not found")

  const people = new Set(await activeMembers(prisma, orgId, [
    source.assignedTo, source.reporterId,
    ...source.collaborators.map((c: { userId: string }) => c.userId),
    ...source.checklist.map((item: { assignedTo: string | null }) => item.assignedTo),
  ].filter((id): id is string => Boolean(id))))
  const [typeOffered, eventOffered] = await Promise.all([
    isValidTaskType(orgId, source.type),
    isValidEventType(orgId, source.eventType),
  ])

  const setup: Record<string, unknown> = {
    title: source.title.slice(0, 200),
    // A copy on a board starts in the board's first column (create-task.ts), like any new task there.
    ...(source.divisionId ? {} : { status: "pending" }),
    priority: source.priority,
    ...(typeOffered ? { type: source.type } : {}),
    ...(source.eventType && eventOffered ? { eventType: source.eventType } : {}),
    ...(source.category ? { category: source.category } : {}),
    ...(source.dueDate ? { dueDate: source.dueDate.toISOString() } : {}),
    ...(source.assignedTo && people.has(source.assignedTo) ? { assignedTo: source.assignedTo } : {}),
    ...(source.reporterId && people.has(source.reporterId) ? { reporterId: source.reporterId } : {}),
    ...(source.divisionId ? { divisionId: source.divisionId } : {}),
    ...(source.projectId ? { projectId: source.projectId } : {}),
    ...(source.relatedType && source.relatedId ? { relatedType: source.relatedType, relatedId: source.relatedId } : {}),
    ...(source.estimatedHours != null ? { estimatedHours: Number(source.estimatedHours) } : {}),
    ...(source.estimatedPrice != null ? { estimatedPrice: Number(source.estimatedPrice) } : {}),
    ...(source.customFields && typeof source.customFields === "object" && !Array.isArray(source.customFields) && Object.keys(source.customFields).length
      ? { customFields: source.customFields } : {}),
  }
  const collaboratorIds = source.collaborators.map((c: { userId: string }) => c.userId).filter((id: string) => people.has(id))
  if (collaboratorIds.length) setup.collaboratorIds = collaboratorIds.slice(0, 20)

  // What the create path takes as it is; the rest — a long name or description, the formatting,
  // tags, the start date — is written onto the new row right after.
  const permissions = await requireFieldPermissions(orgId, role, "task")
  const writable = filterWritableFields(setup, permissions, role)
  const after = filterWritableFields({
    ...(source.title.length > 200 ? { title: source.title } : {}),
    ...(source.description ? { description: source.description, descriptionHtml: source.descriptionHtml } : {}),
    ...(source.tags.length ? { tags: source.tags } : {}),
    ...(source.startDate ? { startDate: source.startDate } : {}),
  }, permissions, role) as Prisma.TaskUpdateInput

  const { entity } = await createTaskCommand(actor, { ...writable, title: setup.title })

  const subtasks = source.checklist.map((item: { title: string; sortOrder: number; assignedTo: string | null; dueDate: Date | null }) => ({
    organizationId: orgId,
    taskId: entity.id,
    title: item.title,
    sortOrder: item.sortOrder,
    assignedTo: item.assignedTo && people.has(item.assignedTo) ? item.assignedTo : null,
    dueDate: item.dueDate,
  }))
  if (!Object.keys(after).length && !subtasks.length) return { entity }

  try {
    const copy = await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
      if (subtasks.length) await tx.taskChecklist.createMany({ data: subtasks })
      return Object.keys(after).length
        ? tx.task.update({ where: { id: entity.id }, data: after })
        : entity
    })
    return { entity: copy }
  } catch (error) {
    // Half a copy is worse than none: the person would fill in what is missing without knowing it.
    await prisma.task.update({ where: { id: entity.id }, data: { deletedAt: new Date() } }).catch(() => {})
    throw error
  }
}
