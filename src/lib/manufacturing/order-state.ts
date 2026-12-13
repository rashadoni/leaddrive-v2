/**
 * Where an order of the workshop stands (docs/module-plans/manufacturing.md). Pure.
 * «Planned → in work → ready» is read from the stages and never set by hand; only
 * «handed over» and «cancelled» are a person's word.
 */
export const ORDER_STATUSES = ["planned", "in_work", "ready", "delivered", "cancelled"] as const
export type ProductionOrderStatus = (typeof ORDER_STATUSES)[number]
/** On the workshop's board. */
export const OPEN_STATUSES = ["planned", "in_work", "ready"] as const

export const PROBLEMS = ["no_material", "broken_machine", "unclear_size", "other"] as const
export type ProductionProblem = (typeof PROBLEMS)[number]

export type StageStatus = "waiting" | "running" | "done"
export type MaterialState = "have" | "buy" | "asked"

export interface StageLike { id: string; status: string }

export function statusFromStages(stages: readonly { status: string }[]): "planned" | "in_work" | "ready" {
  if (stages.length > 0 && stages.every((stage) => stage.status === "done")) return "ready"
  return stages.some((stage) => stage.status !== "waiting") ? "in_work" : "planned"
}

/** The stage the order stands on: the first not finished one. */
export function currentStage<T extends { status: string }>(stages: readonly T[]): T | null {
  return stages.find((stage) => stage.status !== "done") ?? null
}

/** Stages go one after another: this one can start when the one before it is finished. */
export function stageCanStart(stages: readonly StageLike[], stageId: string): boolean {
  const index = stages.findIndex((stage) => stage.id === stageId)
  if (index < 0 || stages[index].status !== "waiting") return false
  return index === 0 || stages[index - 1].status === "done"
}

/** A finished stage is taken back only while nobody has started what follows it. */
export function stageCanReopen(stages: readonly StageLike[], stageId: string): boolean {
  const index = stages.findIndex((stage) => stage.id === stageId)
  if (index < 0 || stages[index].status !== "done") return false
  return index === stages.length - 1 || stages[index + 1].status === "waiting"
}

/** `due` and `today` are days, `YYYY-MM-DD`; the due day itself is still on time. */
export function daysLate(order: { status: string; dueDate: string }, today: string): number {
  if (order.status !== "planned" && order.status !== "in_work") return 0
  const days = Math.round((Date.parse(today) - Date.parse(order.dueDate)) / 86_400_000)
  return days > 0 ? days : 0
}

/**
 * The clock between «started» and «finished» is the work only when it is one
 * stretch of a shift. A night in between is not work, so past this the worker is
 * asked how long it took.
 */
export const CLOCK_TRUSTED_MINUTES = 10 * 60

export function clockMinutes(startedAt: Date | string, finishedAt: Date | string): number {
  return Math.max(0, Math.round((new Date(finishedAt).getTime() - new Date(startedAt).getTime()) / 60_000))
}

/**
 * The state people act on. A material «asked from purchasing» whose request was
 * cancelled is missing again — otherwise it would wait for ever.
 */
export function effectiveMaterialState(material: { state: string; requestStatus: string | null }): MaterialState {
  if (material.state === "asked" && (material.requestStatus === null || material.requestStatus === "cancelled")) return "buy"
  return material.state as MaterialState
}

export type NextStep =
  | { kind: "problem"; stageId: string | null }
  | { kind: "deliver" }
  | { kind: "done" }
  | { kind: "cancelled" }
  | { kind: "buy"; count: number }
  | { kind: "running"; stageId: string }
  | { kind: "start"; stageId: string; onTheWay: number }

/** The one thing the order needs now, in the order of what hurts first. */
export function nextStepOf(order: {
  status: string
  problem: string | null
  problemStageId: string | null
  stages: readonly StageLike[]
  materials: readonly { state: MaterialState }[]
}): NextStep {
  if (order.status === "cancelled") return { kind: "cancelled" }
  if (order.status === "delivered") return { kind: "done" }
  if (order.problem) return { kind: "problem", stageId: order.problemStageId }
  const stage = currentStage(order.stages)
  if (!stage) return { kind: "deliver" }
  const missing = order.materials.filter((material) => material.state === "buy").length
  if (missing > 0) return { kind: "buy", count: missing }
  if (stage.status === "running") return { kind: "running", stageId: stage.id }
  return { kind: "start", stageId: stage.id, onTheWay: order.materials.filter((material) => material.state === "asked").length }
}

/** İS-0001 — the number people say aloud. */
export function productionNumber(seq: number): string {
  return `İS-${String(seq).padStart(4, "0")}`
}
