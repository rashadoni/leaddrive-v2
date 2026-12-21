/**
 * How each step of a person's sequence ended — and what a mistaken press needs to be taken back
 * (owner 2026-12-13, mockup «План касаний в сделке» — «Давай»).
 *
 * `SequenceEnrollment.stepLog` is a list of entries, oldest first. A step that ended has an entry with
 * its number; moving the touch to tomorrow and stopping the sequence leave an entry too, only so that
 * they can be undone. Steps made before 2026-12-13 have none: the card says «сделано».
 */
export const STEP_RESULTS = ["done", "no_answer", "skipped", "sent", "agreed", "task"] as const
export type StepResult = (typeof STEP_RESULTS)[number]
type Entry = {
  /** 0-based number of the step that was current when the press was made. */
  step: number
  what: StepResult | "snoozed" | "stopped"
  at: string
  /** Who pressed: only that person can take it back. */
  by: string | null
  /** When the step was due — where it returns to. */
  dueAt: string | null
  /** The timeline row the press wrote. */
  activityId?: string | null
}
export type StepLogEntry = Entry

/** A press can be taken back for ten minutes; a letter that has gone cannot. */
export const UNDO_MS = 10 * 60_000
const MAX_ENTRIES = 80

export function readStepLog(value: unknown): StepLogEntry[] {
  if (!Array.isArray(value)) return []
  return value.filter((row): row is StepLogEntry =>
    !!row && typeof row === "object" && Number.isInteger((row as Entry).step) && typeof (row as Entry).what === "string" && typeof (row as Entry).at === "string")
}

export const withEntry = (value: unknown, entry: StepLogEntry): StepLogEntry[] => [...readStepLog(value), entry].slice(-MAX_ENTRIES)

type Standing = { stepLog: unknown; status: string; currentStep: number; exitReason: string | null }

/** Is the sequence still where this press left it? The client's reply or the closed deal may have stopped it since. */
function standsAfter(entry: Entry, now: Standing): boolean {
  if (entry.what === "snoozed") return now.status === "active" && now.currentStep === entry.step
  if (entry.what === "stopped") return now.status === "stopped" && (now.exitReason === "manual" || now.exitReason === "replied")
  if (entry.what === "agreed") return now.status === "stopped" && now.exitReason === "agreed"
  return (now.status === "active" || now.status === "completed") && now.currentStep === entry.step + 1
}

/** What the last press needs to be undone by this person now, or null when it cannot be. */
export function undoable(enrollment: Standing, userId: string | null, now: Date): StepLogEntry | null {
  const last = readStepLog(enrollment.stepLog).at(-1)
  if (!last || last.what === "sent" || last.what === "task") return null
  if (!userId || last.by !== userId || !standsAfter(last, enrollment)) return null
  return now.getTime() - new Date(last.at).getTime() <= UNDO_MS ? last : null
}

/** The result of each finished step, by its number. */
export function stepResults(value: unknown): Map<number, { result: StepResult; at: string }> {
  const results = new Map<number, { result: StepResult; at: string }>()
  for (const row of readStepLog(value)) {
    if ((STEP_RESULTS as readonly string[]).includes(row.what)) results.set(row.step, { result: row.what as StepResult, at: row.at })
  }
  return results
}
