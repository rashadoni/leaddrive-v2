/**
 * The line under the inbox composer when a suggested AI reply broke a rule the customer's reply
 * would have been stopped by (lib/inbox/omnichannel-commitment-rules): a price the knowledge does not
 * back, a promise of a time, a claim that something is already done. An operator reads the
 * suggestion before sending, so the reply keeps the model's words and this line says what to check.
 *
 * Owner 2026-12-01: under a «+» comment both suggestions carried the line «a price or discount that
 * is not in the knowledge», with no price in them. The rule that fired was the promise of a time —
 * «bütün yazışma səhər sizə danışır» (the product tells you everything in the morning) — and the
 * screen named every reason «price». The line now names the reason the rule gave, and the sentence.
 */
import type { OmnichannelCommitmentViolation } from "@/lib/inbox/omnichannel-commitment-rules"

/** What the suggestion broke: the rules, and the first sentence that broke one (as the model wrote it). */
export type UnverifiedReply = {
  reasons: OmnichannelCommitmentViolation[]
  sentence: string | null
}

type Lang = "ru" | "az" | "en"

const ORDER: OmnichannelCommitmentViolation[] = ["ungrounded_offer", "unconfirmed_time", "unsupported_completion"]

const REASON: Record<Lang, Record<OmnichannelCommitmentViolation, string>> = {
  ru: {
    ungrounded_offer: "цена или скидка, которой нет в знаниях",
    unconfirmed_time: "обещание срока",
    unsupported_completion: "слова о том, что что-то уже сделано",
  },
  az: {
    ungrounded_offer: "biliklərdə olmayan qiymət və ya endirim",
    unconfirmed_time: "vaxt vədi",
    unsupported_completion: "artıq edilib deyilən iş",
  },
  en: {
    ungrounded_offer: "a price or discount that is not in the knowledge",
    unconfirmed_time: "a promise of a time",
    unsupported_completion: "a claim that something is already done",
  },
}

const AND: Record<Lang, string> = { ru: " и ", az: " və ", en: " and " }

/** A long sentence is cut at a word, so the line stays a line. */
export const WARNING_SENTENCE_MAX = 200

function lang(locale: string): Lang {
  return locale === "ru" || locale === "az" ? locale : "en"
}

function list(items: string[], l: Lang): string {
  if (items.length <= 1) return items[0] ?? ""
  return `${items.slice(0, -1).join(", ")}${AND[l]}${items[items.length - 1]}`
}

function quote(sentence: string): string {
  const text = sentence.replace(/\s+/g, " ").trim()
  if (text.length <= WARNING_SENTENCE_MAX) return text
  const cut = text.slice(0, WARNING_SENTENCE_MAX)
  const atWord = cut.lastIndexOf(" ")
  return `${(atWord > WARNING_SENTENCE_MAX / 2 ? cut.slice(0, atWord) : cut).trimEnd()}…`
}

/**
 * The warning for a suggestion. With no reason named (a server older than this screen) it says only
 * «check it» — never «price», which is one reason of three.
 */
export function aiSuggestionWarning(locale: string, unverified: UnverifiedReply | null | undefined): string {
  const l = lang(locale)
  const reasons = ORDER.filter((r) => unverified?.reasons?.includes(r)).map((r) => REASON[l][r])
  if (reasons.length === 0) {
    return l === "ru"
      ? "Проверьте ответ ИИ перед отправкой"
      : l === "az"
        ? "Göndərməzdən əvvəl AI cavabını yoxlayın"
        : "Check the AI reply before sending"
  }
  const what = list(reasons, l)
  const lead = l === "ru"
    ? `Проверьте перед отправкой — в ответе ИИ ${what}`
    : l === "az"
      ? `Göndərməzdən əvvəl yoxlayın — AI cavabında ${what} var`
      : `Check before sending — the AI reply has ${what}`
  const sentence = unverified?.sentence?.trim()
  return sentence ? `${lead}: «${quote(sentence)}»` : lead
}
