/**
 * Da Vinci answers on Claude Haiku 5.5 (owner 2026-12-15, «Да, переводи», after the probe of lib/ai/model-probe.ts:
 * 20 of 20 answered in the question's language, no figure the tools did not give, half the time, a twentieth of the
 * price of Sonnet 4.6). The agent's own configured model and temperature no longer apply to the staff chat.
 *
 * Haiku 5.5 takes no temperature, and its thinking would forbid the forced tool call the evidence paths rely on, so a
 * round asks with thinking off. Should Anthropic refuse that request (400), the chat finishes the turn on the model it
 * ran before, rather than fail: `fallbackRound`.
 */
export const DAVINCI_MODEL = "claude-haiku-5-5"
export const DAVINCI_FALLBACK_MODEL = "claude-sonnet-4-6"

export function davinciRoundModel(model: string): Record<string, unknown> {
  return model === DAVINCI_MODEL
    ? { model, thinking: { type: "disabled" } }
    : { model, temperature: 0.2 }
}

/** A refusal of the request's shape, not of its content or of the network: the turn goes on on the fallback. */
export function refusesRequestShape(error: unknown): boolean {
  const status = (error as { status?: unknown } | null)?.status
  return status === 400
}
