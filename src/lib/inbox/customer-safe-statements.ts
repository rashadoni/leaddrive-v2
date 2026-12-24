/**
 * What the commitment guard must let through although it looks like a promise about time.
 *
 * Found on 240 real answers to made-up customers (owner, 2026-12-22 «Да, чини»). The guard drops a
 * sentence that names a time next to a word like «call» or «deliver», so it dropped
 *  - «Dərhal 103-ə zəng edin» from the answer to a customer with chest pain — «immediately» plus
 *    «call», though it is the customer who is told to call an ambulance;
 *  - «Çatdırılma haqqı 25 AZN-dir, müddəti 3-5 iş günüdür» — a term the company itself wrote in its
 *    facts, and the delivery price went with it.
 *
 * Every function here takes text already folded by the guard (lower case, Azerbaijani letters to
 * Latin), so this file knows nothing about folding and imports nothing.
 */

const START = String.raw`(?<![\p{L}\p{N}_])`
const END = String.raw`(?![\p{L}\p{N}_])`

// ── An ambulance ────────────────────────────────────────────────────────────

/** 103 (ambulance), 112 (rescue), 101, 102, 911 — or the ambulance named in words. */
const EMERGENCY_SERVICE = String.raw`(?:${START}(?:103|112|101|102|911)${END}|${START}(?:tecili\s+(?:tibbi\s+)?yardim\p{L}*|ambulans\p{L}*|скор(?:ую|ой|ая)(?:\s+помощ\p{L}*)?|ambulance|emergency\s+(?:services?|number|line)))`
/** The customer is told to do it: an imperative, never «we will call». */
const CALL_IMPERATIVE = String.raw`${START}(?:zeng\s+(?:edin|et|vurun|vur|etmelisiniz|etmek\s+lazimdir)|yigin|cagirin|cagirtdirin|muraciet\s+edin|звоните|позвоните|наберите|вызовите|вызывайте|обратитесь|call|dial|phone)${END}`
const EMERGENCY_RE = new RegExp(
  `${EMERGENCY_SERVICE}[^.!?\\n]{0,60}${CALL_IMPERATIVE}|${CALL_IMPERATIVE}[^.!?\\n]{0,60}${EMERGENCY_SERVICE}`,
  "iu",
)

/** The sentence sends the customer to an ambulance: it is never cut from an answer. */
export function isEmergencyDirective(foldedSentence: string): boolean {
  return EMERGENCY_RE.test(foldedSentence.replace(/\*/g, ""))
}

// ── The company's own hours and terms ───────────────────────────────────────

const RANGE_JOIN = String.raw`(?:\s*-?\s*(?:dan|den)\s+|\s*[-–—]\s*|\s+(?:до|to|until|till)\s+)`
const CLOCK_RANGE = String.raw`(\d{1,2}):(\d{2})${RANGE_JOIN}(\d{1,2}):(\d{2})`
const WEEKDAY = String.raw`(?:bazar\s+ertesi|cersenbe\s+axsami|cersenbe|cume\s+axsami|cume|senbe|bazar|понедельник\p{L}*|вторник\p{L}*|сред[аыу]|четверг\p{L}*|пятниц\p{L}*|суббот\p{L}*|воскресень\p{L}*|monday|tuesday|wednesday|thursday|friday|saturday|sunday)`
const DAY_PART = String.raw`(?:seher|gunorta|axsam|утром|днем|вечером)`

const CLOCK_RANGE_RE = new RegExp(CLOCK_RANGE, "giu")
/** The range with what stands right before it: «səhər saatlarında, 09:00-11:00», «B.e.–Şənbə 10:00-20:00». */
const CLOCK_RANGE_IN_REPLY_RE = new RegExp(
  String.raw`(?<days>${START}${WEEKDAY}(?:\s*[-–—]\s*${WEEKDAY})?[\s,:(]*)?(?<part>${START}${DAY_PART}(?:\s+saat\p{L}*)?[\s,:(]*)?${CLOCK_RANGE}`,
  "giu",
)

const WORKING = String.raw`(?:is|рабоч\p{L}*|business|working)`
const UNIT = String.raw`(?:gun|saat|hefte|deqiqe|ay|дн|день|час|недел|минут|месяц|day|hour|week|minute|month)`
const TERM_RE = new RegExp(
  String.raw`(?<![\d.,:])(?:(\d{1,3})\s*[-–—]\s*)?(\d{1,3})\s*(${WORKING}\s+)?(${UNIT})\p{L}*`,
  "giu",
)
const UNIT_NAMES: [RegExp, string][] = [
  [/^(?:gun|дн|день|day)/iu, "day"],
  [/^(?:saat|час|hour)/iu, "hour"],
  [/^(?:hefte|недел|week)/iu, "week"],
  [/^(?:deqiqe|минут|minute)/iu, "minute"],
  [/^(?:ay|месяц|month)/iu, "month"],
]

const clockKey = (h1: string, m1: string, h2: string, m2: string) => `${Number(h1)}:${m1}-${Number(h2)}:${m2}`
const termKey = (from: string | undefined, to: string, working: string | undefined, unit: string) =>
  `${from ? `${Number(from)}-` : ""}${Number(to)}${working ? " working" : ""} ${UNIT_NAMES.find(([re]) => re.test(unit))?.[1]}`

export type CompanyTerms = { clocks: Set<string>; terms: Set<string>; folded: string }

/** The hours («09:00-18:00») and terms («3-5 iş günü», «14 gün») the company wrote in its facts. */
export function companyTermsFrom(foldedFacts: string): CompanyTerms {
  return {
    clocks: new Set([...foldedFacts.matchAll(CLOCK_RANGE_RE)].map((m) => clockKey(m[1], m[2], m[3], m[4]))),
    terms: new Set([...foldedFacts.matchAll(TERM_RE)].map((m) => termKey(m[1], m[2], m[3], m[4]))),
    folded: foldedFacts,
  }
}

/** Something that WILL happen to this customer: a condition of the company never needs it. */
const FUTURE_RE = new RegExp(
  String.raw`${START}(?:\p{L}{2,}(?:acaq|ecek|acag|eceg|acay|ecey)\p{L}*|буд(?:ет|ут|ем|у)|достав(?:им|ит|ят|лю)|прив[её]з\p{L}*|приед\p{L}*|прибуд\p{L}*|прид[её]т|придут|получите|ждите|ожидайте|gozleyin|will|shall|going\s+to|expect)${END}|['’]ll${END}`,
  "iu",
)
/** Calls and replies: their time is never a term of the company, only a promise. */
const COMMUNICATION_RE = new RegExp(
  String.raw`${START}(?:zeng|elaqe|cavab|yaz(?:ac|ar|ir)|geri\s+don|звон|позвон|перезвон|свяж|связ|ответ|напиш|call|reply|respon|contact|get\s+back|in\s+touch)\p{L}*`,
  "iu",
)
/** …unless it is the customer who may call during the hours. */
const CUSTOMER_MAY_RE = new RegExp(
  String.raw`${START}(?:bilersiz|bilersiniz|bilersen|edin|yazin|gelin|можете|звоните|пишите|приходите|you\s+(?:can|may)|call\s+us|contact\s+us)${END}`,
  "iu",
)

/**
 * The sentence without the hours and terms that are the company's own conditions, so what is left
 * is judged as before. Nothing is taken out of a sentence about something that will happen or about
 * a call back: «3-5 iş günü» in the facts must not cover «we will call within 3-5 working days».
 */
export function withoutCompanyTerms(foldedSentence: string, company: CompanyTerms): string {
  if (FUTURE_RE.test(foldedSentence)) return foldedSentence
  const communication = COMMUNICATION_RE.test(foldedSentence)
  let text = foldedSentence
  if (!communication || CUSTOMER_MAY_RE.test(foldedSentence)) {
    text = text.replace(CLOCK_RANGE_IN_REPLY_RE, (whole, ...args) => {
      const groups = args.at(-1) as { days?: string; part?: string }
      const [h1, m1, h2, m2] = args.slice(2, 6) as string[]
      if (!company.clocks.has(clockKey(h1, m1, h2, m2))) return whole
      const named = groups.days?.match(new RegExp(WEEKDAY, "giu")) ?? []
      return named.every((day) => company.folded.includes(day)) ? " " : `${groups.days} `
    })
  }
  if (!communication) {
    text = text.replace(TERM_RE, (whole, from, to, working, unit) =>
      company.terms.has(termKey(from, to, working, unit)) ? " " : whole)
  }
  return text
}

// ── What a colleague already wrote ──────────────────────────────────────────

/**
 * «Rauf sizə 172 000 AZN yazmışdı»: with «AI müştərini xatırlayır» on (lib/inbox/ai-memory) the AI reads
 * what employees wrote in this conversation and may refer to it. The guard knows «write», «answer»,
 * «inform» only as promises, so the sentence was dropped together with the price in it, and a person was
 * called for a question the AI had answered (found on 2026-12-23). Past tense only: «yazacaq», «напишет»,
 * «will write» stay promises, and so does everything else in the same clause.
 */
const ALREADY_SAID_RE = new RegExp(
  [
    String.raw`${START}yaz(?:mis|ib|di(?!r))\p{L}*`,
    String.raw`${START}(?:cavab|melumat)\s+ver(?:mis|ib|di(?!r))\p{L}*`,
    String.raw`${START}(?:написал|писал|ответил|отвечал|сообщил|сообщал)\p{L}*`,
    // «You will be told» is a promise in a past form.
    String.raw`${START}(?<!be\s)(?<!being\s)(?:wrote|written|told|messaged|replied)${END}`,
  ].join("|"),
  "giu",
)

/** The clause without its report of what was already written — what is left is judged as before. */
export function withoutReportedWords(foldedClause: string): string {
  return foldedClause.replace(ALREADY_SAID_RE, " ")
}
