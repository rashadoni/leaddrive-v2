/**
 * Words the server writes about a sales sequence («Сценарии продаж») — tasks, timeline entries and bell
 * rows — in the organization's language (organizationLocale). Until 2026-12-08 they were English
 * whatever the organization spoke: «Call — Sequence: …», «Client replied», «Sequence stopped — reply
 * received».
 */
import type { Locale } from "@/i18n/routing"

export type SequenceStepKind = "email" | "call" | "task" | "sms" | "whatsapp"
export type SequenceOutcome = "done" | "no_answer" | "skipped" | "opt_out" | "sent" | "agreed"
export type SequenceExitTrigger = "replied" | "meeting_booked" | "deal_closed"

type Words = {
  step: Record<SequenceStepKind, string>
  outcome: Record<SequenceOutcome, string>
  /** A step nobody owns, handed over as a task: «Звонок — сценарий «X»». */
  stepTask: (kind: string, sequence: string) => string
  /** What the timeline says a person did with a touch: ««X», шаг 1 из 3 — готово — тема». */
  stepDone: (sequence: string, step: number, steps: number, outcome: string, subject: string | null) => string
  replyTask: string
  replyTaskBody: (from: string | null) => string
  stopped: Record<SequenceExitTrigger, string>
  paused: string
  stoppedBody: (sequence: string, person: string) => string
  pausedBody: (sequence: string, person: string) => string
  thirdParty: string
  thirdPartyBody: (sequence: string, from: string) => string
  /** The link at the bottom of every sequence email. */
  unsubscribe: string
  /** The 9 o'clock bell row: how many touches are the person's today, how many of them are late. */
  digestTitle: (count: number) => string
  digestBody: (overdue: number, first: string | null) => string
  /** A deal started a sequence by itself — for the deal's owner. */
  autoStarted: (sequence: string, person: string) => string
  autoStartedBody: (why: string) => string
  autoWhy: { stage: (stage: string) => string; quote: string }
  /** The default stages as the deal's track names them (messages: deals.stage*). */
  stages: Record<string, string>
}

const WORDS: Record<Locale, Words> = {
  az: {
    step: { email: "Məktub", call: "Zəng", task: "Tapşırıq", sms: "SMS", whatsapp: "WhatsApp" },
    outcome: { done: "edildi", no_answer: "cavab vermədi", skipped: "ötürüldü", opt_out: "bir daha əlaqə istəmir", sent: "göndərildi", agreed: "razılaşdıq" },
    stepTask: (kind, sequence) => `${kind} — «${sequence}» ssenarisi`,
    stepDone: (sequence, step, steps, outcome, subject) =>
      `«${sequence}», addım ${step}/${steps} — ${outcome}${subject ? ` — ${subject}` : ""}`,
    replyTask: "Müştəri cavab verdi",
    replyTaskBody: (from) => from
      ? `${from} cavab yazdı. Söhbət soyumamış cavab verin.`
      : "Müştəri cavab verdi. Söhbət soyumamış cavab verin.",
    stopped: {
      replied: "Ssenari dayandı — müştəri cavab verdi",
      meeting_booked: "Ssenari dayandı — görüş təyin olundu",
      deal_closed: "Ssenari dayandı — sövdələşmə bağlandı",
    },
    paused: "Ssenari fasilədədir — müştəri cavab verdi",
    stoppedBody: (sequence, person) => `${person}: «${sequence}» ssenarisi dayandırıldı.`,
    pausedBody: (sequence, person) => `${person}: «${sequence}» ssenarisi fasiləyə qoyuldu.`,
    thirdParty: "Yazışmaya başqa şəxs cavab verdi",
    thirdPartyBody: (sequence, from) => `«${sequence}»: ${from} cavab yazdı — bu, ssenaridəki şəxs deyil. Ssenari davam edir.`,
    unsubscribe: "Abunəlikdən çıx",
    digestTitle: (count) => `Bu gün ${count} toxunuş`,
    digestBody: (overdue, first) => (overdue > 0 ? `${overdue}-i gecikib.` : "Hamısı vaxtındadır.") + (first ? ` Birincisi: ${first}.` : ""),
    autoStarted: (sequence, person) => `${person}: «${sequence}» ssenarisi özü başladı`,
    autoStartedBody: (why) => `${why}. Toxunuşlar «Satış ssenariləri» siyahınızdadır.`,
    autoWhy: { stage: (stage) => `Sövdələşmə «${stage}» mərhələsinə keçdi`, quote: "Müştəriyə kommersiya təklifi göndərildi" },
    stages: { LEAD: "Lid", QUALIFIED: "Kvalifikasiya", PROPOSAL: "Təklif", NEGOTIATION: "Danışıqlar", WON: "Qazanıldı", LOST: "İtirildi" },
  },
  ru: {
    step: { email: "Письмо", call: "Звонок", task: "Задача", sms: "SMS", whatsapp: "WhatsApp" },
    outcome: { done: "сделано", no_answer: "не дозвонился", skipped: "пропущено", opt_out: "просит больше не связываться", sent: "отправлено", agreed: "договорились" },
    stepTask: (kind, sequence) => `${kind} — сценарий «${sequence}»`,
    stepDone: (sequence, step, steps, outcome, subject) =>
      `«${sequence}», шаг ${step} из ${steps} — ${outcome}${subject ? ` — ${subject}` : ""}`,
    replyTask: "Клиент ответил",
    replyTaskBody: (from) => from
      ? `Ответ от ${from}. Ответьте, пока разговор не остыл.`
      : "Клиент ответил. Ответьте, пока разговор не остыл.",
    stopped: {
      replied: "Сценарий остановлен — клиент ответил",
      meeting_booked: "Сценарий остановлен — назначена встреча",
      deal_closed: "Сценарий остановлен — сделка закрыта",
    },
    paused: "Сценарий на паузе — клиент ответил",
    stoppedBody: (sequence, person) => `${person}: сценарий «${sequence}» остановлен.`,
    pausedBody: (sequence, person) => `${person}: сценарий «${sequence}» поставлен на паузу.`,
    thirdParty: "В переписку ответил другой человек",
    thirdPartyBody: (sequence, from) => `«${sequence}»: ответил ${from} — это не тот, кто записан в сценарий. Сценарий продолжается.`,
    unsubscribe: "Отписаться",
    digestTitle: (count) => `Сегодня касаний: ${count}`,
    digestBody: (overdue, first) => (overdue > 0 ? `Просрочено: ${overdue}.` : "Все в срок.") + (first ? ` Первое: ${first}.` : ""),
    autoStarted: (sequence, person) => `${person}: сценарий «${sequence}» запустился сам`,
    autoStartedBody: (why) => `${why}. Касания — в вашем списке «Сценарии продаж».`,
    autoWhy: { stage: (stage) => `Сделка перешла на этап «${stage}»`, quote: "Клиенту отправлено коммерческое предложение" },
    stages: { LEAD: "Лид", QUALIFIED: "Квалификация", PROPOSAL: "Предложение", NEGOTIATION: "Переговоры", WON: "Выиграна", LOST: "Проиграна" },
  },
  en: {
    step: { email: "Email", call: "Call", task: "Task", sms: "SMS", whatsapp: "WhatsApp" },
    outcome: { done: "done", no_answer: "no answer", skipped: "skipped", opt_out: "asked not to be contacted", sent: "sent", agreed: "agreed" },
    stepTask: (kind, sequence) => `${kind} — sequence «${sequence}»`,
    stepDone: (sequence, step, steps, outcome, subject) =>
      `«${sequence}», step ${step} of ${steps} — ${outcome}${subject ? ` — ${subject}` : ""}`,
    replyTask: "Client replied",
    replyTaskBody: (from) => from
      ? `Reply from ${from}. Answer while the conversation is warm.`
      : "The client replied. Answer while the conversation is warm.",
    stopped: {
      replied: "Sequence stopped — the client replied",
      meeting_booked: "Sequence stopped — a meeting was booked",
      deal_closed: "Sequence stopped — the deal closed",
    },
    paused: "Sequence paused — the client replied",
    stoppedBody: (sequence, person) => `${person}: sequence «${sequence}» stopped.`,
    pausedBody: (sequence, person) => `${person}: sequence «${sequence}» paused.`,
    thirdParty: "Someone else replied in the thread",
    thirdPartyBody: (sequence, from) => `«${sequence}»: ${from} replied — not the person in the sequence. The sequence keeps running.`,
    unsubscribe: "Unsubscribe",
    digestTitle: (count) => `${count} touch${count === 1 ? "" : "es"} today`,
    digestBody: (overdue, first) => (overdue > 0 ? `${overdue} overdue.` : "All on time.") + (first ? ` First: ${first}.` : ""),
    autoStarted: (sequence, person) => `${person}: sequence «${sequence}» started by itself`,
    autoStartedBody: (why) => `${why}. The touches are in your «Sales Sequences» list.`,
    autoWhy: { stage: (stage) => `The deal moved to «${stage}»`, quote: "A quote was sent to the client" },
    stages: { LEAD: "Lead", QUALIFIED: "Qualified", PROPOSAL: "Proposal", NEGOTIATION: "Negotiation", WON: "Won", LOST: "Lost" },
  },
}

export function sequenceWords(locale: Locale): Words {
  return WORDS[locale] ?? WORDS.ru
}

export function stepKindWord(locale: Locale, kind: string): string {
  const words = sequenceWords(locale)
  return (words.step as Record<string, string>)[kind] ?? words.step.task
}

export function outcomeWord(locale: Locale, outcome: string): string {
  return (sequenceWords(locale).outcome as Record<string, string>)[outcome] ?? outcome
}

/**
 * Every language's «client replied» task title, old English included: the follow-up task is created
 * once per person while one is still open, whatever language the organization spoke when it was made.
 */
export const REPLY_TASK_TITLES: readonly string[] = [...new Set(Object.values(WORDS).map((words) => words.replyTask))]
