/**
 * Taking back an action on a template's clauses (owner 2026-12-03: «как отменить? тут только удалить») —
 * src/lib/clm/template-undo.ts. A step undoes only itself: text typed elsewhere after it stays, a step taken back
 * twice changes nothing, and a two-wording place of the contract comes back whole, where it stood.
 */
import { describe, expect, it } from "vitest"
import { clauseBlocks, type TemplateQuestion } from "@/lib/clm/template-model"
import { moveBlockAt, moveBlockOf, pushStep, removeBlock, undoClauses, undoQuestions, UNDO_LIMIT, type TemplateStep, type UndoClause } from "@/lib/clm/template-undo"

const c = (id: string, extra: Partial<UndoClause> = {}): UndoClause => ({ id, title: id.toUpperCase(), body: `${id} text`, ...extra })
const ids = (clauses: readonly UndoClause[]) => clauses.map((x) => x.id)

// a, then the term in two wordings (b1 «renews», b2 «does not»), then d
const TERM = [
  c("a"),
  c("b1", { title: "8. Müddət", conditional: { var: "renew", equals: true } }),
  c("b2", { title: "8. Müddət", conditional: { var: "renew", equals: false } }),
  c("d"),
]

describe("removing a block and taking it back", () => {
  it("comes back before the clause that followed it", () => {
    const start = [c("a"), c("b"), c("d")]
    const { clauses, step } = removeBlock(start, ["b"], 1)
    expect(ids(clauses)).toEqual(["a", "d"])
    expect(step).toMatchObject({ kind: "remove", beforeId: "d", at: 1 })
    expect(ids(undoClauses(clauses, step!))).toEqual(["a", "b", "d"])
  })

  it("the last clause comes back at the end, after clauses added since", () => {
    const { clauses, step } = removeBlock([c("a"), c("b")], ["b"], 1)
    expect(step!.kind === "remove" && step!.beforeId).toBeNull()
    expect(ids(undoClauses([...clauses, c("new")], step!))).toEqual(["a", "new", "b"])
  })

  it("its neighbour gone too, it comes back at its old place", () => {
    const { clauses, step } = removeBlock([c("a"), c("b"), c("d"), c("e")], ["b"], 1)
    const withoutD = clauses.filter((x) => x.id !== "d")
    expect(ids(undoClauses(withoutD, step!))).toEqual(["a", "b", "e"])
  })

  it("keeps what was typed after it in the other clauses, and brings back its own text", () => {
    const { clauses, step } = removeBlock([c("a"), c("b")], ["b"], 1)
    const typed = clauses.map((x) => (x.id === "a" ? { ...x, body: "typed later" } : x))
    expect(undoClauses(typed, step!)).toEqual([{ ...c("a"), body: "typed later" }, c("b")])
  })

  it("taken back twice, it comes back once", () => {
    const { clauses, step } = removeBlock([c("a"), c("b")], ["b"], 1)
    const once = undoClauses(clauses, step!)
    expect(undoClauses(once, step!)).toBe(once)
  })

  it("a place in two wordings goes and comes back whole, still one place", () => {
    const { clauses, step } = removeBlock(TERM, ["b1", "b2"], 1)
    expect(ids(clauses)).toEqual(["a", "d"])
    const back = undoClauses(clauses, step!)
    expect(back).toEqual(TERM)
    expect(clauseBlocks(back).map((b) => b.kind)).toEqual(["single", "variants", "single"])
  })

  it("ids that are not there make no step", () => {
    const start = [c("a")]
    expect(removeBlock(start, ["zz"], 1)).toEqual({ clauses: start, step: null })
  })
})

describe("moving a block and taking it back", () => {
  it("moves a whole two-wording place, and back", () => {
    const down = moveBlockAt(TERM, 1, 1)
    expect(ids(down)).toEqual(["a", "d", "b1", "b2"])
    const step: TemplateStep = { id: 1, kind: "move", clauseId: "b1", by: 1 }
    expect(undoClauses(down, step)).toEqual(TERM)
  })

  it("a move past either end changes nothing", () => {
    expect(moveBlockAt(TERM, 0, -1)).toBe(TERM)
    expect(moveBlockAt(TERM, 2, 1)).toBe(TERM)
    expect(moveBlockOf(TERM, "nobody", 1)).toBe(TERM)
  })

  it("text typed after the move stays when it is taken back", () => {
    const up = moveBlockAt([c("a"), c("b")], 1, -1).map((x) => (x.id === "a" ? { ...x, body: "typed" } : x))
    expect(undoClauses(up, { id: 1, kind: "move", clauseId: "b", by: -1 })).toEqual([{ ...c("a"), body: "typed" }, c("b")])
  })
})

describe("the show condition and a removed question", () => {
  it("brings back the old condition, or «always»", () => {
    const shown = [c("a", { conditional: { var: "renew", equals: false } })]
    expect(undoClauses(shown, { id: 1, kind: "show", clauseId: "a", before: { var: "renew", equals: true } })[0].conditional).toEqual({ var: "renew", equals: true })
    const back = undoClauses(shown, { id: 2, kind: "show", clauseId: "a", before: undefined })[0]
    expect("conditional" in back).toBe(false)
  })

  it("a condition step of a clause removed since changes nothing", () => {
    const now = [c("a")]
    expect(undoClauses(now, { id: 1, kind: "show", clauseId: "gone", before: undefined })).toBe(now)
  })

  it("a question comes back to its place in the list, once", () => {
    const q = (name: string): TemplateQuestion => ({ name, type: "string", required: false, label: name })
    const step: TemplateStep = { id: 1, kind: "question", question: q("b"), at: 1 }
    const back = undoQuestions([q("a"), q("c")], step)
    expect(back.map((x) => x.name)).toEqual(["a", "b", "c"])
    expect(undoQuestions(back, step)).toBe(back)
    // a question step does not touch the clauses
    expect(undoClauses(TERM, step)).toBe(TERM)
  })
})

describe("the list of steps", () => {
  it("keeps the last thirty", () => {
    let steps: number[] = []
    for (let i = 1; i <= UNDO_LIMIT + 5; i++) steps = pushStep(steps, i)
    expect(steps).toHaveLength(UNDO_LIMIT)
    expect(steps[0]).toBe(6)
    expect(steps.at(-1)).toBe(UNDO_LIMIT + 5)
  })
})
