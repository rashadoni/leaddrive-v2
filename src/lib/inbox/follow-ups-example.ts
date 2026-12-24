/**
 * «Susan müştərilər» — what the rule's screen shows beside the form: one made-up conversation, and what
 * the rule as it stands in the form would do to it.
 *
 * The example decides nothing itself. Which text goes, in which language, whether Meta's window is
 * still open at a step's moment and what is ticked for when it is not, whether «not interested» stops
 * it — every answer is the rules' own function (lib/inbox/follow-ups), the ones the pass over the
 * database calls. A new rule there shows here without a line changed; a screen that drew its own idea of
 * the rule would promise what the pass does not do.
 *
 * Pure and client-safe.
 */
import {
  TEMPLATES_PER_CUSTOMER,
  channelHasWindow,
  followUpLanguage,
  followUpText,
  isPastWindow,
  lateAction,
  saysNotInterested,
  stepCannotGo,
  windowOpen,
  type FollowUpLanguage,
  type FollowUpStep,
} from "@/lib/inbox/follow-ups"

/** What the made-up customer does after our answer. */
export type ExampleScenario = "silent" | "replied" | "declined" | "staff"
export const EXAMPLE_SCENARIOS: readonly ExampleScenario[] = ["silent", "replied", "declined", "staff"]

export type ExampleEvent =
  /** The customer's message. `afterMinutes` counts from our answer; the question is before it. */
  | { kind: "customer"; afterMinutes: number; text: string }
  | { kind: "answer"; afterMinutes: 0; text: string }
  /** `paid` — an approved WhatsApp template: its language is the template's own. */
  | { kind: "reminder"; step: number; afterMinutes: number; text: string; language: FollowUpLanguage | null; paid?: true }
  /** The step's moment came and nothing went. `goesOn` — a later step still can; otherwise the reminders of the silence end here. */
  | { kind: "not_sent"; step: number; afterMinutes: number; reason: "outside_window" | "no_template" | "template_limit"; goesOn?: true }
  /** An employee gets a task instead of the customer a message: they hold the conversation, or nothing can be written there. */
  | { kind: "task"; step: number; afterMinutes: number; because: "holder" | "window" }
  | { kind: "end"; reason: "customer_replied" | "customer_declined" | "handed_to_employee" | "nothing_more" | "no_steps" }

export type ExampleInput = {
  steps: readonly FollowUpStep[]
  channel: string
  scenario: ExampleScenario
  /** The customer's name as the channel gave it; empty — the channel gave none. */
  customerName: string
  /** What a customer who wrote `customerText` reads when this template goes to them; null — it cannot go. */
  templateText?: (name: string, customerText: string) => string | null
  /** The made-up words, in the language the made-up customer writes. */
  words: { question: string; answer: string; reply: string; decline: string; goodbye: string }
}

/** How long before our answer the made-up customer asked. */
const ASKED_BEFORE_MINUTES = 10
/** How long after the first reminder the made-up customer answers, in «replied». */
const REPLIED_AFTER_MINUTES = 20
/** Any moment will do: only distances between moments are read. */
const ANSWER_AT = Date.UTC(2027, 0, 12, 6, 0, 0)

const at = (minutes: number) => new Date(ANSWER_AT + minutes * 60_000)

export function followUpExample(input: ExampleInput): ExampleEvent[] {
  const declined = input.scenario === "declined"
  const question = declined ? input.words.decline : input.words.question
  const events: ExampleEvent[] = [
    { kind: "customer", afterMinutes: -ASKED_BEFORE_MINUTES, text: question },
    { kind: "answer", afterMinutes: 0, text: declined ? input.words.goodbye : input.words.answer },
  ]
  if (input.steps.length === 0) return [...events, { kind: "end", reason: "no_steps" }]
  // The pass's own stop: the customer's last message said no.
  if (saysNotInterested(question)) return [...events, { kind: "end", reason: "customer_declined" }]

  const lastInbound = { createdAt: at(-ASKED_BEFORE_MINUTES), metadata: {} }
  const cannotGo = (step: FollowUpStep) =>
    stepCannotGo({ step, channel: input.channel, lastInbound, at: at(step.afterMinutes), lateOn: true })
  let templates = 0

  for (const [index, step] of input.steps.entries()) {
    const moment = { step: index + 1, afterMinutes: step.afterMinutes }
    if (input.scenario === "staff") {
      return [...events, { kind: "task", ...moment, because: "holder" }, { kind: "end", reason: "handed_to_employee" }]
    }
    if (cannotGo(step)) {
      // The pass's own rule (dueStep): a lost step is passed over while a later one can still go.
      if (input.steps.slice(index + 1).every(cannotGo)) return [...events, { kind: "not_sent", ...moment, reason: "outside_window" }]
      events.push({ kind: "not_sent", ...moment, reason: "outside_window", goesOn: true })
      continue
    }

    if (windowOpen(input.channel, lastInbound, at(step.afterMinutes))) {
      const language = followUpLanguage(step, question)
      events.push({ kind: "reminder", ...moment, text: followUpText(step, language, input.customerName), language })
    } else {
      const template = lateAction(step, input.channel) === "template" ? step.late?.template : null
      const text = template ? input.templateText?.(template, question) ?? null : null
      if (text) {
        if (templates >= TEMPLATES_PER_CUSTOMER) return [...events, { kind: "not_sent", ...moment, reason: "template_limit" }]
        templates += 1
        events.push({ kind: "reminder", ...moment, text, language: null, paid: true })
      } else if (step.late?.task) {
        return [...events, { kind: "task", ...moment, because: "window" }, { kind: "end", reason: "handed_to_employee" }]
      } else {
        return [...events, { kind: "not_sent", ...moment, reason: "no_template" }]
      }
    }

    if (input.scenario === "replied") {
      return [
        ...events,
        { kind: "customer", afterMinutes: step.afterMinutes + REPLIED_AFTER_MINUTES, text: input.words.reply },
        { kind: "end", reason: "customer_replied" },
      ]
    }
  }
  return [...events, { kind: "end", reason: "nothing_more" }]
}

/**
 * The channels on which this step's own words can never go: Meta's window is counted from the customer's
 * own message, which is older than our answer, so a step this late is always past it. A shorter step may
 * still miss the window when we answered late — that the screen says in words, not per step.
 */
export function channelsPastWindow(afterMinutes: number, channels: readonly string[]): string[] {
  return isPastWindow(afterMinutes) ? channels.filter(channelHasWindow) : []
}
