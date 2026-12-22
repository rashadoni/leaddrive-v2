import { MODEL_PRICING } from "@/lib/ai/gateway/pricing"
import { SMALL_TASK_MODEL, smallTask } from "@/lib/ai/small-task"

/**
 * Which Claude an AI agent may be set to, and how that model is called. No database here: the
 * settings screens read it too.
 */

/**
 * Model IDs Anthropic no longer serves. Kept priced, because a report may still name them, but
 * never offered and never called: the API answers 404 and the whole assistant turn dies.
 */
const RETIRED_AI_MODELS = new Set([
  "claude-sonnet-4-20250514",
  "claude-sonnet-4-5-20250514",
  "claude-sonnet-4-6-20250514",
])

/**
 * Allowlist of configurable agent model IDs — priced by us and still served by Anthropic. The price
 * table also prices the gateway's other providers, which an agent cannot be configured to.
 */
export const KNOWN_AI_MODELS = Object.keys(MODEL_PRICING)
  .filter((model) => model.startsWith("claude-") && !RETIRED_AI_MODELS.has(model))

/**
 * The model to call for whatever a stored configuration holds. Configurations outlive models: one we
 * no longer offer is answered by `fallback`, so a stale row never takes the assistant down.
 */
export function agentModel(stored?: string | null, fallback: string = SMALL_TASK_MODEL): string {
  const model = stored?.trim()
  if (!model) return fallback
  if (KNOWN_AI_MODELS.includes(model)) return model
  console.warn(`[ai] configured model ${model} is not offered any more; using ${fallback}`)
  return fallback
}

/** Haiku 5.5 refuses a temperature with a 400; a screen does not offer what does nothing. */
export function modelTakesTemperature(model: string): boolean {
  return model !== SMALL_TASK_MODEL
}

/**
 * `model`, `max_tokens` and the rest for a call whose model is the agent's own choice. `answerTokens`
 * is how long the ANSWER may be; room to think is added for the model that thinks. Read the answer
 * with `answerText` or by block type, never `content[0]`.
 */
export function modelRequest(model: string, answerTokens: number, temperature?: number) {
  if (!modelTakesTemperature(model)) return smallTask(answerTokens)
  return { model, max_tokens: answerTokens, ...(temperature === undefined ? {} : { temperature }) }
}
