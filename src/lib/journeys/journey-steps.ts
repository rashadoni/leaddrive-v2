/**
 * What the journey engine (src/lib/journey-engine.ts), the step editor and the participants list
 * agree on: which step comes next, and the words for a step that did not reach the customer.
 *
 * Until 2026-12-06 a step that sent nothing — no phone, no template, the provider refused — was
 * counted as «passed» and the chain went on as if the customer had it. Now it is «skipped» (the
 * customer has no address, refused the channel, is outside WhatsApp's 24-hour window) or «failed»
 * (the company's channel is not connected, the provider refused, the step broke), with one of the
 * codes below stored on the participant (`journey_enrollments.lastError`, `<code>` or
 * `<code>: <provider's words>`) and counted on the step (`statsSkipped`, `statsFailed`).
 */

/** The customer side: nothing was wrong with the company's setup. Counted as skipped. */
export const SKIP_PROBLEMS = ["no_email", "no_phone", "no_chat", "refused", "outside_window", "nothing_to_send", "not_supported"] as const
/** The company side or the provider. Counted as failed. */
export const FAIL_PROBLEMS = ["no_channel", "send_failed", "step_error"] as const

export type StepProblem = (typeof SKIP_PROBLEMS)[number] | (typeof FAIL_PROBLEMS)[number]

const ALL_PROBLEMS: readonly string[] = [...SKIP_PROBLEMS, ...FAIL_PROBLEMS]

/** `lastError` as stored: the code, and after «: » what the provider said, if anything. */
export function stepProblemText(problem: StepProblem, detail?: string | null): string {
  const clean = (detail || "").replace(/\s+/g, " ").trim().slice(0, 300)
  return clean ? `${problem}: ${clean}` : problem
}

/** Reads `lastError` back; an unknown code (an older row) comes back as `step_error` with the text. */
export function readStepProblem(stored: string | null | undefined): { problem: StepProblem; detail: string } | null {
  if (!stored) return null
  const at = stored.indexOf(": ")
  const code = at === -1 ? stored : stored.slice(0, at)
  const detail = at === -1 ? "" : stored.slice(at + 2)
  if (ALL_PROBLEMS.includes(code)) return { problem: code as StepProblem, detail }
  return { problem: "step_error", detail: stored }
}

export type JourneyStepLink = {
  id: string
  stepOrder: number
  yesNextStepId?: string | null
  noNextStepId?: string | null
}

/**
 * The step after `current`. A condition says which way it went (`branch`): its «no» link, or its
 * «yes» link; any other step follows its link (the visual builder draws one). No link, or a link
 * to a step that is not in the journey any more, or to the step itself — the next step in order.
 * None after it: null, the participant is done.
 *
 * Until 2026-12-06 a «wait» looked only for `stepOrder + 1` and, when it was the last step, put the
 * participant back on itself: it waited again, forever.
 */
export function nextJourneyStep<T extends JourneyStepLink>(steps: readonly T[], current: T, branch?: "yes" | "no"): T | null {
  const linked = (id: string | null | undefined) =>
    id && id !== current.id ? steps.find((step) => step.id === id) ?? null : null
  const byLink = branch === "no" ? linked(current.noNextStepId) : linked(current.yesNextStepId)
  if (byLink) return byLink
  let next: T | null = null
  for (const step of steps) {
    if (step.stepOrder <= current.stepOrder) continue
    if (!next || step.stepOrder < next.stepOrder) next = step
  }
  return next
}

/** How long a «wait» step holds the participant. */
export function waitMilliseconds(config: { days?: unknown; unit?: unknown } | null | undefined): number {
  const amount = Math.max(1, Math.min(10_000, Math.floor(Number(config?.days) || 1)))
  switch (config?.unit) {
    case "minutes": return amount * 60_000
    case "hours": return amount * 3_600_000
    case "weeks": return amount * 7 * 86_400_000
    default: return amount * 86_400_000
  }
}

/** The task step: who does it. "owner" — the person responsible for the customer. */
export const TASK_ASSIGNEE_OWNER = "owner"

/** The task step: in how many days it is due (0 — today). */
export function taskDueDays(config: { dueDays?: unknown } | null | undefined): number {
  const days = Math.floor(Number(config?.dueDays))
  if (!Number.isFinite(days)) return 1
  return Math.max(0, Math.min(365, days))
}
