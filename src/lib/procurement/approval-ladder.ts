/**
 * «Təsdiq limitləri» as a person sees them (owner 2026-12-29, docs/mockups/approval-limits): steps by the sum of the order,
 * each beginning where the one before ends — so there is neither a gap nor an overlap to get wrong. Stored as before, as bands
 * (`approvalRules`); the screen, its test and the server read the same functions.
 */
import type { ApprovalRule, Approver } from "@/lib/procurement/approval"

export interface LadderStep { from: number; who: Approver[] }
export interface LadderPerson { id: string; name: string; role: string }
/** Somebody a rule names who cannot decide any more: has left, or «Təchizat» is closed to them. */
export interface LadderMissing { id: string; name: string; left: boolean }

export const MAX_STEPS = 10, MAX_APPROVERS = 5
const MANAGER: Approver = { role: "manager" }
export const keyOf = (one: Approver) => ("role" in one ? `role:${one.role}` : `user:${one.userId}`)
export const sameApprover = (a: Approver, b: Approver) => keyOf(a) === keyOf(b)

/** The bands as steps. A sum no band covers is decided by the manager (`DEFAULT_APPROVERS`): it is shown as such a step. */
export function ladderOf(rules: readonly ApprovalRule[]): LadderStep[] {
  const steps: LadderStep[] = []
  let covered: number | null = 0
  for (const rule of [...rules].sort((a, b) => a.minAmount - b.minAmount)) {
    if (covered !== null && rule.minAmount > covered) steps.push({ from: covered, who: [MANAGER] })
    steps.push({ from: rule.minAmount, who: [...rule.approvers] })
    covered = rule.maxAmount
  }
  if (rules.length && covered !== null) steps.push({ from: covered, who: [MANAGER] })
  return steps
}

export const rulesOf = (steps: readonly LadderStep[]): ApprovalRule[] =>
  steps.map((step, index) => ({ minAmount: step.from, maxAmount: steps[index + 1]?.from ?? null, approvers: [...step.who] }))

export const endOf = (steps: readonly LadderStep[], index: number): number | null => steps[index + 1]?.from ?? null

/** The step a sum falls on; a sum nobody could work out (no rate that day) falls on the last one. */
export function stepOf(steps: readonly LadderStep[], sum: number | null): number {
  if (sum === null) return Math.max(0, steps.length - 1)
  let at = 0
  steps.forEach((step, index) => { if (sum >= step.from) at = index })
  return at
}

/** Who may decide it: everybody in the role, or the named person — if they still can. */
export const decidersOf = (one: Approver, people: readonly LadderPerson[]): LadderPerson[] =>
  people.filter((person) => ("role" in one ? person.role === one.role : person.id === one.userId))

/** The first approver of the step nobody stands behind: there the order waits for an administrator. */
export const holeOf = (step: LadderStep, people: readonly LadderPerson[]): Approver | null => step.who.find((one) => !decidersOf(one, people).length) ?? null

export type BorderProblem = { problem: "low" | "high"; limit: number }
/** A step begins above the one before it and below the next. */
export function withBorder(steps: readonly LadderStep[], index: number, sum: number): LadderStep[] | BorderProblem {
  const low = steps[index - 1]?.from ?? 0, high = endOf(steps, index)
  if (!(sum > low)) return { problem: "low", limit: low }
  if (high !== null && sum >= high) return { problem: "high", limit: high }
  return steps.map((step, at) => (at === index ? { ...step, from: sum } : step))
}

/** One more step for larger orders: the people of the last one and one more, whoever of the roles is there. */
export function withStep(steps: readonly LadderStep[], people: readonly LadderPerson[]): LadderStep[] {
  const last = steps[steps.length - 1]
  if (!last || steps.length >= MAX_STEPS) return [...steps]
  const inIt = new Set(last.who.flatMap((one) => decidersOf(one, people).map((person) => person.id)))
  const more = (["admin", "finance", "procurement"] as const).map((role): Approver => ({ role })).find((one) => {
    const behind = decidersOf(one, people)
    return behind.length > 0 && !last.who.some((other) => sameApprover(other, one)) && behind.some((person) => !inIt.has(person.id))
  })
  return [...steps, { from: last.from ? last.from * 5 : 1000, who: [...last.who, ...(more && last.who.length < MAX_APPROVERS ? [more] : [])] }]
}

/** The step goes, and its sums join the one below it; the first one's — the one above. */
export const withoutStep = (steps: readonly LadderStep[], index: number): LadderStep[] =>
  steps.filter((_, at) => at !== index).map((step, at) => (at === 0 ? { ...step, from: 0 } : step))

const changed = (steps: readonly LadderStep[], index: number, who: Approver[]) => steps.map((step, at) => (at === index ? { ...step, who } : step))

/** A press adds the approver to the end of the queue, the next takes them out; somebody always stays. */
export function withApprover(steps: readonly LadderStep[], index: number, one: Approver): LadderStep[] {
  const who = steps[index].who
  if (who.some((other) => sameApprover(other, one))) return who.length > 1 ? changed(steps, index, who.filter((other) => !sameApprover(other, one))) : [...steps]
  return who.length < MAX_APPROVERS ? changed(steps, index, [...who, one]) : [...steps]
}

export function withOrder(steps: readonly LadderStep[], index: number, at: number, by: -1 | 1): LadderStep[] {
  const who = [...steps[index].who], to = at + by
  if (to < 0 || to >= who.length) return [...steps]
  ;[who[at], who[to]] = [who[to], who[at]]
  return changed(steps, index, who)
}

export const sameLadder = (a: readonly LadderStep[], b: readonly LadderStep[]) => JSON.stringify(rulesOf(a)) === JSON.stringify(rulesOf(b))

// ── the ruler of sums ────────────────────────────────────────────────────────
const LOWEST = 100, NARROWEST = 0.12
const nice = (sum: number) => { const unit = 10 ** Math.max(1, Math.floor(Math.log10(Math.max(sum, 1))) - 1) * (sum < 1000 ? 5 : 1); return Math.max(unit, Math.round(sum / unit) * unit) }

/** A rounded sum that has stepped over a border comes back to the step it was meant for. */
const kept = (steps: readonly LadderStep[], index: number, sum: number): number => {
  const end = endOf(steps, index)
  return Math.max(steps[index].from, end !== null && sum >= end ? end - Math.max(1, end / 100) : sum)
}

/**
 * The ruler: sums stand on it by their logarithm, so that 300 and 15 000 are both in sight. A step is never narrower than an
 * eighth of it, or its name would not fit.
 */
export function rulerOf(steps: readonly LadderStep[]) {
  const highest = Math.max(30_000, (steps[steps.length - 1]?.from ?? 0) * 3), low = Math.log(LOWEST), high = Math.log(highest)
  const share = (sum: number) => Math.min(1, Math.max(0, (Math.log(Math.max(sum, LOWEST)) - low) / (high - low)))
  const edges = steps.map((step, index) => ({ from: index ? share(step.from) : 0, to: endOf(steps, index) === null ? 1 : share(endOf(steps, index)!) }))
  const widths = edges.map((edge) => Math.max(edge.to - edge.from, NARROWEST)), all = widths.reduce((a, b) => a + b, 0)
  /** Where a sum stands, 0–1. */
  const placeOf = (sum: number): number => {
    const at = stepOf(steps, sum), edge = edges[at]
    return (widths.slice(0, at).reduce((a, b) => a + b, 0) + widths[at] * Math.min(1, Math.max(0, (share(sum) - edge.from) / (edge.to - edge.from || 1)))) / all
  }
  /** The sum at a place, rounded the way people say it; it stays on the step the place is on. */
  const sumAt = (place: number): number => {
    let left = Math.min(1, Math.max(0, place)) * all, at = 0
    while (at < widths.length - 1 && left > widths[at]) { left -= widths[at]; at += 1 }
    const edge = edges[at]
    return kept(steps, at, nice(Math.exp(low + (edge.from + (edge.to - edge.from) * (left / widths[at])) * (high - low))))
  }
  return { widths: widths.map((width) => width / all), placeOf, sumAt }
}

/** One order for every step, to press instead of moving the ruler. */
export function samplesOf(steps: readonly LadderStep[]): number[] {
  if (steps.length < 2) return [300, 2400, 15_000]
  return steps.map((step, index) => { const end = endOf(steps, index); return kept(steps, index, nice(index === 0 ? end! * 0.3 : end === null ? step.from * 2.4 : Math.sqrt(step.from * end))) })
}

/** Rules to begin with, for an organization that has none. */
export const READY_LADDERS: readonly LadderStep[][] = [
  [{ from: 0, who: [{ role: "manager" }] }],
  [{ from: 0, who: [{ role: "manager" }] }, { from: 1000, who: [{ role: "manager" }, { role: "admin" }] }],
  [{ from: 0, who: [{ role: "manager" }] }, { from: 1000, who: [{ role: "manager" }, { role: "finance" }] }, { from: 10_000, who: [{ role: "manager" }, { role: "finance" }, { role: "admin" }] }],
]
