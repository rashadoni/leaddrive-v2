/**
 * Undo on the template page (owner 2026-12-03: «как отменить? тут только удалить» → «Да, сделай»). The text of a
 * clause has its editor's own Cmd+Z; what happens to the clauses as a whole — a clause removed, moved, its «Show»
 * changed, a question removed — had no way back but leaving the page and losing every other change.
 *
 * Each such change is kept as a step that knows how to put back only itself: undoing a removed clause brings that
 * clause back before the clause that followed it, and leaves alone whatever was typed elsewhere since. So an older
 * step can be undone from its own «Вернуть» while later ones stay. Pure: the page holds the steps.
 */
import { clauseBlocks, type ClauseBlock, type TemplateQuestion } from "@/lib/clm/template-model"

export interface UndoClause {
  id: string
  title: string
  body: string
  conditional?: { var: string; equals: string | number | boolean }
}

export type TemplateStep<C extends UndoClause = UndoClause> =
  /** A block taken out: its clauses, the clause that followed it, where it stood. */
  | { id: number; kind: "remove"; clauses: C[]; beforeId: string | null; at: number }
  /** A block moved one place: a clause of it, and which way. */
  | { id: number; kind: "move"; clauseId: string; by: -1 | 1 }
  /** «Show» of a clause changed: what it was. */
  | { id: number; kind: "show"; clauseId: string; before: C["conditional"] }
  /** A question removed: the question and its place among the questions. */
  | { id: number; kind: "question"; question: TemplateQuestion; at: number }
  /** Clauses put into the text (the requisites of a Word document brought back): undoing takes them out again. */
  | { id: number; kind: "add"; clauseIds: string[] }

/** How many steps the page keeps: more is a history nobody walks back. */
export const UNDO_LIMIT = 30

function blockIndices(block: ClauseBlock): number[] {
  return block.kind === "single" ? [block.index] : block.indices
}

/** The block at `from` moved one place up or down; the same array when it cannot move. */
export function moveBlockAt<C extends UndoClause>(clauses: readonly C[], from: number, by: -1 | 1): readonly C[] {
  const runs = clauseBlocks(clauses).map((block) => blockIndices(block).map((i) => clauses[i]))
  const to = from + by
  if (from < 0 || from >= runs.length || to < 0 || to >= runs.length) return clauses
  const [run] = runs.splice(from, 1)
  runs.splice(to, 0, run)
  return runs.flat()
}

/** The block that holds the clause `clauseId` moved one place; the same array when there is no such clause. */
export function moveBlockOf<C extends UndoClause>(clauses: readonly C[], clauseId: string, by: -1 | 1): readonly C[] {
  const at = clauseBlocks(clauses).findIndex((block) => blockIndices(block).some((i) => clauses[i].id === clauseId))
  return at < 0 ? clauses : moveBlockAt(clauses, at, by)
}

/** The clauses without the block of `ids`, and the step that brings it back. */
export function removeBlock<C extends UndoClause>(
  clauses: readonly C[],
  ids: readonly string[],
  id: number,
): { clauses: C[]; step: Extract<TemplateStep<C>, { kind: "remove" }> | null } {
  const removed = clauses.filter((c) => ids.includes(c.id))
  if (removed.length === 0) return { clauses: [...clauses], step: null }
  const at = clauses.findIndex((c) => ids.includes(c.id))
  const last = clauses.reduce((end, c, i) => (ids.includes(c.id) ? i : end), at)
  const beforeId = clauses[last + 1]?.id ?? null
  return { clauses: clauses.filter((c) => !ids.includes(c.id)), step: { id, kind: "remove", clauses: removed, beforeId, at } }
}

/** The clauses with one step taken back. Text typed anywhere since stays as it is. */
export function undoClauses<C extends UndoClause>(clauses: readonly C[], step: TemplateStep<C>): readonly C[] {
  switch (step.kind) {
    case "remove": {
      // Already back (the step undone twice): nothing to do.
      if (step.clauses.some((c) => clauses.some((x) => x.id === c.id))) return clauses
      const before = step.beforeId === null ? -1 : clauses.findIndex((c) => c.id === step.beforeId)
      const at = before >= 0 ? before : step.beforeId === null ? clauses.length : Math.min(step.at, clauses.length)
      return [...clauses.slice(0, at), ...step.clauses, ...clauses.slice(at)]
    }
    case "move":
      return moveBlockOf(clauses, step.clauseId, step.by === 1 ? -1 : 1)
    case "show":
      if (!clauses.some((c) => c.id === step.clauseId)) return clauses
      return clauses.map((c) => {
        if (c.id !== step.clauseId) return c
        const next: C = { ...c }
        if (step.before) next.conditional = step.before
        else delete next.conditional
        return next
      })
    case "add":
      return clauses.filter((c) => !step.clauseIds.includes(c.id))
    case "question":
      return clauses
  }
}

/** The questions with one step taken back. */
export function undoQuestions(questions: readonly TemplateQuestion[], step: TemplateStep): readonly TemplateQuestion[] {
  if (step.kind !== "question" || questions.some((q) => q.name === step.question.name)) return questions
  const at = Math.min(step.at, questions.length)
  return [...questions.slice(0, at), step.question, ...questions.slice(at)]
}

/** The steps with one more, the oldest dropped past the limit. */
export function pushStep<S>(steps: readonly S[], step: S): S[] {
  const next = [...steps, step]
  return next.length > UNDO_LIMIT ? next.slice(next.length - UNDO_LIMIT) : next
}
