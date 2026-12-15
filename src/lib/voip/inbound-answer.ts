/**
 * Who answers a call the customer places to the station number.
 *
 * One setting on the VoIP page, stored in the Asterisk channel config:
 *
 *  - "human": the call rings salespeople's browsers; nobody answers → missed.
 *  - "ai": the AI voice agent answers at once.
 *  - "human_then_ai": salespeople first; if nobody has answered after N rings,
 *    the AI voice agent picks the call up.
 *
 * The station asks the CRM once a second while the caller hears ringing
 * (`/api/internal/asterisk/inbound-browser-ready`), so the decision lives here
 * and the station only follows it. The station stops asking after 25 seconds,
 * which is why the ring count is capped: four rings must fit inside that wait.
 */

export const INBOUND_ANSWER_MODES = ["human", "ai", "human_then_ai"] as const
export type InboundAnswerMode = (typeof INBOUND_ANSWER_MODES)[number]

/** Azerbaijani/Russian ring cadence: one second of tone, four of silence. */
export const RING_SECONDS = 5
export const MIN_RINGS_BEFORE_AI = 1
export const MAX_RINGS_BEFORE_AI = 4
export const DEFAULT_RINGS_BEFORE_AI = 3
export const MAX_INBOUND_GREETING_LENGTH = 500
export const MAX_INBOUND_RULES_LENGTH = 1_000
// The PBX reads an 8 KiB response and at most 2,000 context characters.
// Bound escaped text too, so unusual control characters cannot consume the
// response budget reserved for the exact greeting and call instructions.
export const MAX_INBOUND_RULES_JSON_BYTES = 3_002

export function inboundRulesFitTransport(value: string): boolean {
  return new TextEncoder().encode(JSON.stringify(value)).length <= MAX_INBOUND_RULES_JSON_BYTES
}

/**
 * Spoken word for word when the AI picks up an inbound call and the org has
 * not written its own. Neutral on purpose: the outbound opening says "I am
 * calling you", which is wrong to somebody who just dialled us.
 */
export const DEFAULT_INBOUND_GREETING =
  "Salam! Zənginiz üçün təşəkkür edirik. Mən virtual köməkçiyəm. Sizə necə kömək edə bilərəm?"

export const MAX_OUTBOUND_GREETING_LENGTH = 500

/**
 * Spoken word for word when the customer picks up a call the AI placed and the
 * organization has not written its own. Until 2026-12-14 these words were baked
 * into the station and named one company for everybody; no screen could change
 * them. The CRM now always sends them.
 */
export const DEFAULT_OUTBOUND_GREETING =
  "Salam! Mən virtual köməkçiyəm, müraciətinizlə bağlı zəng edirəm. İndi bir-iki dəqiqə danışa bilərik?"

/** The first words of the AI's outgoing call, from its VoIP channel's settings. */
export function readOutboundGreeting(settingsValue: unknown): string {
  const stored = record(settingsValue).voiceAgentOutboundGreeting
  const greeting = typeof stored === "string" ? stored.trim().slice(0, MAX_OUTBOUND_GREETING_LENGTH) : ""
  return greeting || DEFAULT_OUTBOUND_GREETING
}

/**
 * Appended to the AI's instructions for an inbound call. The org prompt is
 * usually written for outbound sales; this one paragraph is what keeps the
 * agent from treating the caller as somebody it phoned.
 */
export const INBOUND_CALL_CONTEXT =
  "Bu zəngi müştəri özü edib: o, bizim nömrəmizə zəng edib və sən zəngə cavab verirsən. "
  + "Müştəriyə zəng etdiyini demə və zəngin səbəbini özün uydurma. "
  + "Əvvəlcə onun nə istədiyini soruş, sonra qaydalarına uyğun kömək et."

export type InboundAnswerPolicy = {
  mode: InboundAnswerMode
  ringsBeforeAi: number
  greeting: string
  conversationRules: string
}

export function inboundCallContext(policy: InboundAnswerPolicy): string {
  return policy.conversationRules
    ? `${INBOUND_CALL_CONTEXT}\n\nDaxil olan zəng üçün əlavə qaydalar:\n${policy.conversationRules}`
    : INBOUND_CALL_CONTEXT
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {}
}

/**
 * «Создавать лиды и задачи из звонков ИИ» on the VoIP page. Off unless someone
 * turned it on: a CRM that starts writing leads by itself after a release is
 * exactly what the owner did not ask for.
 */
export function aiCallLeadsEnabled(settingsValue: unknown): boolean {
  return record(settingsValue).aiCallLeadsEnabled === true
}

export function clampRingsBeforeAi(value: unknown): number {
  const rings = typeof value === "number" && Number.isInteger(value)
    ? value
    : DEFAULT_RINGS_BEFORE_AI
  return Math.min(MAX_RINGS_BEFORE_AI, Math.max(MIN_RINGS_BEFORE_AI, rings))
}

/**
 * Read the policy from a VoIP channel config's settings.
 *
 * The AI can only answer when the voice agent itself is switched on — it has
 * no rules to speak by otherwise — so a disabled agent reads as "human" no
 * matter what the select says. Every unreadable value falls back to "human",
 * which is how inbound calls behaved before this setting existed.
 */
export function readInboundAnswerPolicy(settingsValue: unknown): InboundAnswerPolicy {
  const settings = record(settingsValue)
  const stored = settings.inboundAnswerMode
  const mode: InboundAnswerMode = (INBOUND_ANSWER_MODES as readonly unknown[]).includes(stored)
    ? stored as InboundAnswerMode
    : "human"
  const greeting = typeof settings.voiceAgentInboundGreeting === "string"
    ? settings.voiceAgentInboundGreeting.trim().slice(0, MAX_INBOUND_GREETING_LENGTH)
    : ""
  let conversationRules = typeof settings.voiceAgentInboundRules === "string"
    ? settings.voiceAgentInboundRules.trim().slice(0, MAX_INBOUND_RULES_LENGTH)
    : ""
  // Legacy/imported settings may predate the write-time transport guard.
  while (!inboundRulesFitTransport(conversationRules)) {
    conversationRules = conversationRules.slice(0, -1)
  }
  return {
    mode: settings.provider === "asterisk" && settings.voiceAgentEnabled === true ? mode : "human",
    ringsBeforeAi: clampRingsBeforeAi(settings.inboundAiAfterRings),
    greeting: greeting || DEFAULT_INBOUND_GREETING,
    conversationRules,
  }
}

/**
 * Whether the AI should take this ringing call now.
 *
 * A salesperson who has already pressed "Answer" keeps the call while their
 * claim is live: their browser is opening the microphone, and handing the
 * customer to the AI a second before the person says "hello" would put two
 * voices on one call. If the claim lapses, the countdown applies as usual.
 */
export function shouldAiAnswer(params: {
  policy: InboundAnswerPolicy
  ringingSince: Date
  now: Date
  hasLiveBrowserClaim: boolean
}): boolean {
  if (params.policy.mode === "human") return false
  if (params.hasLiveBrowserClaim) return false
  if (params.policy.mode === "ai") return true
  const ringingMs = params.now.getTime() - params.ringingSince.getTime()
  return ringingMs >= params.policy.ringsBeforeAi * RING_SECONDS * 1_000
}

/**
 * The legacy voice-agent mode, derived from the inbound answer and outbound
 * switches so the page keeps one control instead of two that can disagree.
 */
export function deriveVoiceAgentMode(params: {
  inboundAnswerMode: InboundAnswerMode
  outboundAiEnabled: boolean
}): "inbound" | "outbound" | "both" {
  const inboundAi = params.inboundAnswerMode !== "human"
  if (inboundAi && params.outboundAiEnabled) return "both"
  if (inboundAi) return "inbound"
  return "outbound"
}
