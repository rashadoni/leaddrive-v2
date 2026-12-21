/**
 * The steps of a pipeline stage — what a manager does while a deal stands on it
 * (owner 2026-12-07, mock «Шаги этапа и группировка», «Давай»; Dynamics shows the
 * same as a business process flow).
 *
 * An administrator writes them per stage, up to `STAGE_STEPS_MAX`. A step is
 * one of two kinds:
 *   - ticked by hand (`field: null`) — «Позвонить ЛПР»; the deal remembers the
 *     tick (`Deal.stageStepTicks`, step id → when);
 *   - done by a field (`field` set) — «Указать срок поставки»: done while that
 *     field of the deal is filled, never by hand. «quoteSent» is such a step
 *     too: done once a quote of the deal has gone to the customer (2026-12-14).
 *
 * Steps advise, they do not stop: a deal moves on with steps left. What stops a
 * move stays the stage's validation rules.
 *
 * Pure: no React, no database.
 */

export const STAGE_STEPS_MAX = 8
export const STAGE_STEP_TEXT_MAX = 120

/** Standard deal fields a step can wait for; own fields are `own:<fieldName>`. */
export const STAGE_STEP_STANDARD_FIELDS = ["contactId", "companyId", "valueAmount", "expectedClose", "quoteSent"] as const
export type StageStepStandardField = (typeof STAGE_STEP_STANDARD_FIELDS)[number]
export const STAGE_STEP_OWN_PREFIX = "own:"

export interface StageStep {
  id: string
  text: string
  /** null — ticked by hand; otherwise the field whose value makes it done. */
  field: string | null
}

const STEP_ID = /^[a-z0-9]{6,32}$/

export const isStandardStepField = (field: string): field is StageStepStandardField =>
  (STAGE_STEP_STANDARD_FIELDS as readonly string[]).includes(field)
export const ownStepField = (field: string): string | null =>
  field.startsWith(STAGE_STEP_OWN_PREFIX) ? field.slice(STAGE_STEP_OWN_PREFIX.length) || null : null

/** Steps as stored. Anything malformed is dropped rather than shown half-read. */
export function readStageSteps(raw: unknown): StageStep[] {
  if (!Array.isArray(raw)) return []
  const steps: StageStep[] = []
  for (const item of raw) {
    if (!item || typeof item !== "object") continue
    const { id, text, field } = item as Record<string, unknown>
    if (typeof id !== "string" || !STEP_ID.test(id) || steps.some((step) => step.id === id)) continue
    if (typeof text !== "string" || !text.trim()) continue
    steps.push({ id, text: text.trim().slice(0, STAGE_STEP_TEXT_MAX), field: typeof field === "string" && field ? field : null })
    if (steps.length === STAGE_STEPS_MAX) break
  }
  return steps
}

/** Ticks as stored: step id → ISO moment. */
export function readStepTicks(raw: unknown): Record<string, string> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {}
  const ticks: Record<string, string> = {}
  for (const [id, at] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof at === "string" && at) ticks[id] = at
  }
  return ticks
}

export type StageStepsProblem =
  | { code: "TOO_MANY"; max: number }
  | { code: "TEXT_EMPTY"; index: number }
  | { code: "TEXT_TOO_LONG"; index: number; max: number }
  | { code: "UNKNOWN_FIELD"; index: number; field: string }

/**
 * Steps an administrator sent, checked: the text is there and short, the field
 * is a standard one or one of `ownFieldNames`. Ids are kept when sent (a tick
 * stays with its step through an edit) and made for new steps by `newId`.
 */
export function checkStageSteps(
  input: readonly { id?: unknown; text?: unknown; field?: unknown }[],
  ownFieldNames: readonly string[],
  newId: () => string,
): { steps: StageStep[] } | { problem: StageStepsProblem } {
  if (input.length > STAGE_STEPS_MAX) return { problem: { code: "TOO_MANY", max: STAGE_STEPS_MAX } }
  const steps: StageStep[] = []
  for (const [index, item] of input.entries()) {
    const text = typeof item.text === "string" ? item.text.trim() : ""
    if (!text) return { problem: { code: "TEXT_EMPTY", index } }
    if (text.length > STAGE_STEP_TEXT_MAX) return { problem: { code: "TEXT_TOO_LONG", index, max: STAGE_STEP_TEXT_MAX } }
    const field = typeof item.field === "string" && item.field ? item.field : null
    if (field !== null) {
      const own = ownStepField(field)
      const known = own === null ? isStandardStepField(field) : ownFieldNames.includes(own)
      if (!known) return { problem: { code: "UNKNOWN_FIELD", index, field } }
    }
    const sentId = typeof item.id === "string" && STEP_ID.test(item.id) && !steps.some((step) => step.id === item.id) ? item.id : null
    steps.push({ id: sentId ?? newId(), text, field })
  }
  return { steps }
}

/** What of a deal decides its field steps. */
export interface StepDealValues {
  contactId?: string | null
  companyId?: string | null
  valueAmount?: number | string | null
  expectedClose?: string | Date | null
  customFields?: Record<string, unknown> | null
  /** A quote of this deal has gone to the customer. */
  quoteSent?: boolean | null
}

function filled(value: unknown): boolean {
  if (value === null || value === undefined) return false
  if (typeof value === "string") return value.trim().length > 0
  if (typeof value === "boolean") return value
  if (typeof value === "number") return Number.isFinite(value)
  if (Array.isArray(value)) return value.length > 0
  return true
}

/** Whether a field step's field is filled on this deal. A sum counts only above zero. */
export function stepFieldFilled(field: string, deal: StepDealValues): boolean {
  const own = ownStepField(field)
  if (own !== null) return filled(deal.customFields?.[own])
  if (field === "valueAmount") return Number(deal.valueAmount ?? 0) > 0
  return filled((deal as Record<string, unknown>)[field])
}

export interface StageStepState extends StageStep {
  done: boolean
  /** By hand: the moment it was ticked; null for a field step or an unticked one. */
  tickedAt: string | null
}

export function stageStepStates(steps: readonly StageStep[], deal: StepDealValues, ticks: Record<string, string>): StageStepState[] {
  return steps.map((step) =>
    step.field === null
      ? { ...step, done: Boolean(ticks[step.id]), tickedAt: ticks[step.id] ?? null }
      : { ...step, done: stepFieldFilled(step.field, deal), tickedAt: null },
  )
}
