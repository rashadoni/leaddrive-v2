import { prisma } from "@/lib/prisma"
import { checkPermission } from "@/lib/permissions"
import { addTaskCommentCommand } from "@/lib/crm-commands/task/task-work"
import { MAX_LIST_LINES, newSubtaskTitles } from "@/lib/tasks/list-lines"
import { refusedTaskIds } from "@/lib/tasks/task-ownership"
import { hasModule } from "@/lib/modules"
import { z } from "zod"
import type { McpPerson } from "./person"
import { Refused, assigneeOf, changesOf, day, dayText, defineTool, line, lines, pastDay, pickNamed, recordOf, sendAsPerson, text } from "./write-kit"

/** Work inside a task: its messages and its checklist. Colleagues see both, a customer neither. */

const id = line(64)
const TASK_ID = text("The task's id, from a list")
const made = (taskId: string) => ({ type: "task", id: taskId, href: `/tasks/${taskId}` })
const checklistRoute = () => import("@/app/api/v1/tasks/[id]/checklist/route")

const mayManage = async (person: McpPerson, taskId: string) =>
  (await refusedTaskIds(prisma, person.orgId, person.role, person.userId, [taskId], "manage")).length === 0
const NOT_THEIRS = "Only the task's author, assignee or co-assignees may change it. A comment may be written by anybody who sees it."

const addComment = defineTool({
  title: "Comment on a task", needs: { permission: "tasks", section: "crm" },
  // As on the screen: whoever sees the task writes in it.
  offered: (person) => hasModule(person.org, "crm") && checkPermission(person.role, "tasks", "read"),
  description: "Write a comment on a task. Its followers and the colleagues mentioned are notified, as when it is written in the CRM.",
  input: z.strictObject({ id, text: line(5000), mention: z.array(line(200)).max(10).optional() }),
  properties: { id: TASK_ID, text: text("The comment itself"), mention: { type: "array", maxItems: 10, items: { type: "string" }, description: "Colleagues to call to it, by name or e-mail" } },
  required: ["id", "text"],
  prepare: async (person, input) => {
    const task = await recordOf(person, "task", input.id)
    const called = await Promise.all((input.mention ?? []).map((name) => assigneeOf(person, name)))
    const body = { content: input.text, ...(called.length ? { mentions: [...new Set(called.map((one) => one.id))] } : {}) }
    return {
      shown: lines({ comment: input.text, on: `task: ${task}`, mentioned: called.map((one) => one.name).join(", ") }),
      warning: "The task's followers will be notified.",
      payload: { task: input.id, ...body },
      make: async (actor) => {
        await addTaskCommentCommand(actor, input.id, body)
        return made(input.id)
      },
    }
  },
})

const addChecklist = defineTool({
  title: "Add checklist items to a task", needs: { permission: "tasks", section: "crm" },
  description: "Add items to a task's checklist: several at once, or one with its own assignee and day. An item already there is not added twice.",
  input: z.strictObject({ id, items: z.array(line(500)).min(1).max(MAX_LIST_LINES), assignee: line(200).optional(), dueDate: day.optional() })
    .refine((input) => input.items.length === 1 || !(input.assignee || input.dueDate), "An assignee or a day is for one item: add such items one by one"),
  properties: {
    id: TASK_ID, items: { type: "array", minItems: 1, maxItems: MAX_LIST_LINES, items: { type: "string" }, description: "What to do, one item each" },
    assignee: text("Only with one item: a colleague's name or e-mail"), dueDate: text("Only with one item: YYYY-MM-DD"),
  },
  required: ["id", "items"],
  prepare: async (person, input, now) => {
    const task = await recordOf(person, "task", input.id)
    if (!await mayManage(person, input.id)) throw new Refused(NOT_THEIRS)
    const there: Array<{ title: string }> = await prisma.taskChecklist.findMany({ where: { organizationId: person.orgId, taskId: input.id }, select: { title: true } })
    const titles = newSubtaskTitles(input.items, there.map((one) => one.title))
    if (!titles.length) throw new Refused("All of this is already in the checklist.")
    const to = input.assignee ? await assigneeOf(person, input.assignee) : null
    const body = to || input.dueDate ? { title: titles[0], ...(to ? { assignedTo: to.id } : {}), ...(input.dueDate ? { dueDate: input.dueDate } : {}) } : { titles }
    const skipped = input.items.length - titles.length
    return {
      shown: lines({ task, ...Object.fromEntries(titles.map((title, index) => [`item ${index + 1}`, title])), for: to?.name, due: input.dueDate }),
      warning: skipped ? `Already in the checklist and not added again: ${skipped}.` : pastDay(input.dueDate, now),
      payload: { task: input.id, ...body },
      make: async () => {
        await sendAsPerson(person, "POST", `/api/v1/tasks/${encodeURIComponent(input.id)}/checklist`, async () => (await checklistRoute()).POST, { params: { id: input.id }, body })
        return made(input.id)
      },
    }
  },
})

type Item = { id: string; title: string; completed: boolean; assignedTo: string | null; dueDate: Date | null; assignee: { name: string | null } | null }

const updateChecklistItem = defineTool({
  title: "Change a checklist item", needs: { permission: "tasks", section: "crm" },
  description: "Tick an item of a task's checklist as done or open it again, rename it, give it to a colleague or set its day.",
  input: z.strictObject({ id, item: line(500), done: z.boolean().optional(), title: line(500).optional(), assignee: line(200).optional(), dueDate: day.optional() })
    .refine((input) => Object.keys(input).length > 2, "Name at least one thing to change"),
  properties: {
    id: TASK_ID, item: text("The item: its words or its id, from tasks/[id]/checklist"), done: { type: "boolean", description: "true — done, false — open again" },
    title: text("New words"), assignee: text("A colleague's name or e-mail"), dueDate: text("Day, YYYY-MM-DD"),
  },
  required: ["id", "item"],
  prepare: async (person, input) => {
    const task = await recordOf(person, "task", input.id)
    const items: Item[] = await prisma.taskChecklist.findMany({
      where: { organizationId: person.orgId, taskId: input.id }, orderBy: { sortOrder: "asc" },
      select: { id: true, title: true, completed: true, assignedTo: true, dueDate: true, assignee: { select: { name: true } } },
    })
    const item = pickNamed(items, input.item, (one) => [one.title, one.id], "checklist item", (one) => one.title)
    const onlyTick = input.done !== undefined && !input.title && !input.assignee && !input.dueDate
    if (!(onlyTick && item.assignedTo === person.userId) && !await mayManage(person, input.id)) throw new Refused(NOT_THEIRS)
    const to = input.assignee ? await assigneeOf(person, input.assignee) : null
    const state = (done: boolean) => done ? "done" : "open"
    const shown = changesOf({
      state: [state(item.completed), input.done === undefined ? undefined : state(input.done)], title: [item.title, input.title],
      for: to?.id === item.assignedTo ? [null, undefined] : [item.assignee?.name, to?.name], due: [dayText(item.dueDate), input.dueDate],
    })
    const body = {
      id: item.id, ...(input.done === undefined ? {} : { completed: input.done }), ...(input.title ? { title: input.title } : {}),
      ...(to ? { assignedTo: to.id } : {}), ...(input.dueDate ? { dueDate: input.dueDate } : {}),
    }
    return {
      shown: { task, item: item.title, ...shown },
      version: JSON.stringify([item.title, item.completed, item.assignedTo, item.dueDate]),
      payload: { task: input.id, ...body },
      make: async () => {
        await sendAsPerson(person, "PATCH", `/api/v1/tasks/${encodeURIComponent(input.id)}/checklist`, async () => (await checklistRoute()).PATCH, { params: { id: input.id }, body })
        return made(input.id)
      },
    }
  },
})

export const TASK_WORK_TOOLS = { add_task_comment: addComment, add_checklist_items: addChecklist, update_checklist_item: updateChecklistItem }
