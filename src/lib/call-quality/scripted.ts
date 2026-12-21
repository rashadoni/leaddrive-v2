/**
 * What a company told its AI to say word for word is not the AI operator's fault when it says it.
 *
 * Owner, 2026-12-21, on Zeytun's order line: «Mən yalnız sifariş qəbul edirəm, nə əlavə edək?» — the sentence the
 * line is told to answer anything off the order with (CLAUDE.md, «Линия говорит только по теме») — came back as
 * «Operator kobud danışdı» on one call and «problemini başqasının üstünə atdı» on another. The model is not trusted
 * to remember the rule (the principle of derive.ts): a «said» signal about the operator whose quote lies within such
 * a sentence is dropped by code. Only on a call the AI took — a person's words are never anyone's script.
 *
 * The sentences: the line's own (kept here, held equal to the line's rules by a test, so the line's module with its
 * catalogue and claims is not loaded by the analysis job); what the organization wrote for the AI — its greetings
 * whole, and the sentences its rules put in quotes.
 */
import { readLineSpeech } from "@/lib/voice-agent/pharmacy/zeytun-line-speech"

/** The order line's fixed sentences (ZEYTUN_LINE_PROMPT, ZEYTUN_INBOUND_CLOSING in zeytun-inbound-pilot.ts). */
export const LINE_SCRIPTED_SENTENCES = [
  "Mən yalnız sifariş qəbul edirəm, nə əlavə edək?",
  "Sağ olun, xoş günlər!",
] as const

/** A quoted sentence of a rule is a sentence to say when it has a few words; «history:» is a tool's word. */
const MIN_WORDS = 3
const QUOTED = /[«"“„]([^«»"“”„\n]{3,300})[»"”]/gu

/** The sentences a text of rules puts in quotes, of a few words each. */
export function quotedSentences(text: string): string[] {
  const found: string[] = []
  for (const match of text.matchAll(QUOTED)) {
    const sentence = match[1].trim()
    if (sentence.split(/\s+/u).filter((word) => /\p{L}/u.test(word)).length >= MIN_WORDS) found.push(sentence)
  }
  return found
}

const text = (value: unknown) => (typeof value === "string" ? value : "")

/**
 * The sentences the AI of this call was told to say: for a call of the order line, the line's and those of the
 * organization's line speech; for any AI call, the greetings and quoted sentences of the VoIP channel it came on.
 */
export function scriptedSentencesFor(input: { orderLine: boolean; organizationSettings: unknown; channelSettings: unknown }): string[] {
  const sentences: string[] = []
  if (input.orderLine) {
    const speech = readLineSpeech(input.organizationSettings)
    sentences.push(...LINE_SCRIPTED_SENTENCES)
    for (const own of [speech.greeting, speech.closing]) if (own.trim()) sentences.push(own.trim())
    for (const rules of [speech.rules, speech.manner]) sentences.push(...quotedSentences(rules))
  }
  const channel = (input.channelSettings && typeof input.channelSettings === "object" ? input.channelSettings : {}) as Record<string, unknown>
  for (const greeting of [channel.voiceAgentInboundGreeting, channel.voiceAgentOutboundGreeting]) {
    if (text(greeting).trim()) sentences.push(text(greeting).trim())
  }
  sentences.push(...quotedSentences(text(channel.voiceAgentPrompt)), ...quotedSentences(text(channel.voiceAgentKnowledge)))
  return sentences
}
