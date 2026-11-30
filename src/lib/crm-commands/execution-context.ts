import type { Prisma } from "@prisma/client"

export type CrmCommandPostCommitEffect = () => void | Promise<void>

/**
 * Internal execution boundary for adapters that must include a canonical CRM
 * mutation in a wider transaction. Callers providing a transaction must also
 * provide an effect collector so notifications, webhooks and workflows cannot
 * escape before that wider transaction commits.
 */
export type CrmCommandExecutionContext = Readonly<{
  transaction?: Prisma.TransactionClient
  postCommitEffects?: CrmCommandPostCommitEffect[]
}>

/**
 * Effects the adapter's ANSWER has to wait for.
 *
 * Almost every effect is something the command tells the outside world —
 * a notification, a webhook, a workflow — and the caller should not wait for
 * the outside world. A few are different: the command still owes a write to
 * the record it has just changed. Scoring a lead is one: it runs after the
 * commit and moves the lead's `updatedAt`, which is the version every later
 * edit is checked against.
 *
 * If the adapter answers before that write lands, the caller reads the record,
 * prepares the next change against the version it saw, and is refused when the
 * late write moves the version underneath it — "the record changed", although
 * nobody touched it. 2026-11-30 this is how a voice receipt answered 409 to
 * «сделай из него сделку» right after «он квалифицирован» (PR checks run
 * 46326448294): the score of the previous action landed between the proposal
 * and the press.
 *
 * The REST path never had the problem because it awaits these writes inline,
 * before it responds. The mark gives the transactional path the same moment.
 */
const effectsTheAnswerWaitsFor = new WeakSet<CrmCommandPostCommitEffect>()

export function dispatchOrDeferCommandEffects(
  context: CrmCommandExecutionContext | undefined,
  effect: CrmCommandPostCommitEffect,
  /**
   * `answerWaits` — the effect's awaited part writes to the record the command
   * changed, so the adapter must not answer before it settles. Only what the
   * effect itself awaits is waited for: whatever it starts and lets go
   * (notifications, webhooks) stays fire-and-forget.
   */
  options?: Readonly<{ answerWaits?: boolean }>,
): void {
  if (!context?.transaction) {
    try {
      void Promise.resolve(effect()).catch((error) => {
        console.error("[crm-command] post-commit effect failed", error)
      })
    } catch (error) {
      console.error("[crm-command] post-commit effect failed", error)
    }
    return
  }
  if (!context.postCommitEffects) {
    throw new TypeError("Transactional CRM commands require a post-commit effect collector")
  }
  if (options?.answerWaits) effectsTheAnswerWaitsFor.add(effect)
  context.postCommitEffects.push(effect)
}

/**
 * Start every collected effect, now that the adapter's transaction has
 * committed.
 *
 * All of them start here, synchronously and in order; none can fail the
 * caller. The returned promise settles when the effects marked `answerWaits`
 * have finished — an adapter that answers a person awaits it, so that its
 * answer means "the record is at rest". It never rejects, and an adapter with
 * nobody waiting on the record may ignore it.
 */
export function dispatchCollectedCommandEffects(
  effects: readonly CrmCommandPostCommitEffect[],
): Promise<void> {
  const owedBeforeAnswer: Promise<void>[] = []
  for (const effect of effects) {
    try {
      const running = Promise.resolve(effect()).catch((error) => {
        console.error("[crm-command] deferred post-commit effect failed", error)
      })
      if (effectsTheAnswerWaitsFor.has(effect)) owedBeforeAnswer.push(running)
    } catch (error) {
      console.error("[crm-command] deferred post-commit effect failed", error)
    }
  }
  return Promise.all(owedBeforeAnswer).then(() => undefined)
}
