/**
 * The model of the CRM's small text tasks: sorting a ticket or a complaint, the mood of a message,
 * a short summary for the employee, what a conversation teaches the inbox AI.
 *
 * Owner, 2026-12-13 («Да, переводи»), after a comparison on 55 invented Azerbaijani examples run
 * twice through these very prompts: Claude Haiku 5.5 got 106 of 110 wholly right, the model before it 94,
 * and a call costs four to six times less. The Da Vinci chat
 * followed on 2026-12-15, the inbox agents that answer customers on 2026-12-23. The booking agent has not.
 *
 * Haiku 5.5 is not called the way older models were, and the differences are silent or fatal:
 *  - it thinks before it answers, and the thinking is paid from `max_tokens`: a limit measured for
 *    the answer alone («100 tokens for a small JSON») is used up before the first word. Say how long
 *    the ANSWER may be, `smallTask(answerTokens)` adds the room to think;
 *  - the answer is not the first block: read it with `answerText`, never `content[0]`;
 *  - `temperature`, `top_p` and `top_k` are refused with a 400, so is a prefilled answer.
 *
 * Effort is `medium`: at `low` it explained itself where one word was asked for.
 */
export const SMALL_TASK_MODEL = "claude-haiku-5-5"

/** Room to think, on top of the answer. The comparison's longest reply, thinking included, was 916 tokens. */
export const SMALL_TASK_THINKING_TOKENS = 3000

export function smallTask(answerTokens: number) {
  return {
    model: SMALL_TASK_MODEL,
    max_tokens: answerTokens + SMALL_TASK_THINKING_TOKENS,
    output_config: { effort: "medium" as const },
  }
}

/** What the model wrote: its text blocks, without the thinking that comes before them. */
export function answerText(content: ReadonlyArray<unknown> | null | undefined): string {
  return (content ?? [])
    .map((block) => {
      const b = block as { type?: unknown; text?: unknown } | null
      return b?.type === "text" && typeof b.text === "string" ? b.text : ""
    })
    .join("")
}
