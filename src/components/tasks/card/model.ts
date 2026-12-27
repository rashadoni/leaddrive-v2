import { isClosedStatus } from "@/lib/tasks/status"
import { pipeStatusBucket } from "@/lib/tasks/status-pipeline"

export interface CardStage { key: string; label: string; columnKey?: string }
export interface CardCheck { id: string; title: string; completed: boolean }

/** How a task stands: not begun, being done, past its day, finished, called off. */
export type TaskGroup = "new" | "work" | "late" | "done" | "off"

const DAY = 86_400_000
const dayNumber = (day: string): number => Date.parse(`${day}T00:00:00Z`) / DAY

/** The calendar day a stored value means. A form keeps a day as midnight UTC; a moment is the person's own day. */
export function dayOf(value: string): string {
  return value.length === 10 || /T00:00:00(\.0+)?Z$/.test(value) ? value.slice(0, 10) : new Date(value).toLocaleDateString("en-CA")
}

/** Whole calendar days from `today` to `due` (both as a form keeps them); negative — the day is behind. */
export function daysTo(due: string | null, today: string): number | null {
  if (!due) return null
  const left = dayNumber(dayOf(due)) - dayNumber(today)
  return Number.isFinite(left) ? left : null
}

export function taskGroup(status: string, due: string | null, today: string): { group: TaskGroup; left: number | null } {
  const left = daysTo(due, today)
  if (status === "cancelled") return { group: "off", left }
  if (isClosedStatus(status)) return { group: "done", left }
  if (left !== null && left < 0) return { group: "late", left }
  const bucket = pipeStatusBucket(status)
  return { group: bucket === "todo" || bucket === "backlog" ? "new" : "work", left }
}

/** The stage a press moves the task to. A board may have no such column: then there is no such button. */
export const stageFor = (stages: readonly CardStage[], bucket: "in_progress" | "done"): CardStage | null =>
  stages.find((stage) => pipeStatusBucket(stage.key) === bucket) ?? null

/** The stage a finished or a called-off task comes back to: being done, else the first open one. */
export const stageBack = (stages: readonly CardStage[]): CardStage | null =>
  stageFor(stages, "in_progress") ?? stages.find((stage) => !isClosedStatus(stage.key)) ?? null

export function checklistOf(items: readonly CardCheck[]): { done: number; total: number; next: CardCheck | null } {
  return { done: items.filter((item) => item.completed).length, total: items.length, next: items.find((item) => !item.completed) ?? null }
}

/** The types every organization starts with carry English names; one it renamed keeps its own. */
export const isStockTaskType = (name: string, displayName: string): boolean => name === "task" && displayName === "Task"
