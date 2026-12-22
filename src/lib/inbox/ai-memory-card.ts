/**
 * «Карточка клиента в CRM» for the inbox AI — what the CRM knows about the person the AI is answering,
 * beyond the conversation itself (plan docs/module-plans/ai-agent-sales-gaps.md, step 2, the second PR;
 * owner 2026-12-22: «Давай»).
 *
 * The AI of a company that remembers its customers (lib/inbox/ai-memory) read the thread and nothing
 * else: it did not know that a lead already has an owner, that a deal is open, that a quote went out
 * last week, that the customer is booked for Thursday or wrote on Instagram yesterday — and asked for
 * what the company already had.
 *
 * One pure function turns what was read into the block, and ONLY these fields ever reach it:
 *   • the lead — its status and the owner's name;
 *   • the open deal — its stage as the company named it, the expected close, the owner's name;
 *   • the last quote that reached the customer — its number, the day it went, what the customer did;
 *   • the nearest booked meeting — day, time and the service's public title;
 *   • that a task about the customer is planned, and for which day — never its text;
 *   • the person's other channels — the channel, how long ago, and the last thing said there.
 * No deal name, no amount, no probability, no internal note, no task title, no loss reason: a field
 * that is not in `CrmCard` cannot be printed. A new field is added here deliberately, with a line in
 * the test, or not at all.
 *
 * The block stands AFTER the «end of instructions» line, as customer context: it is data, the rule
 * about how to use it is in AI_MEMORY_RULE. It is never among the facts the price rule reads.
 *
 * Pure: no database, no clock of its own. lib/inbox/ai-memory-store reads the rows.
 */

export type CrmCard = {
  lead: { status: string; owner: string | null } | null
  deal: { stage: string; expectedClose: Date | null; owner: string | null; more: number } | null
  quote: { number: string; at: Date; state: QuoteState } | null
  meeting: { at: Date; title: string } | null
  task: { due: Date } | null
  channels: Array<{ channel: string; at: Date; from: "customer" | "company"; said: string | null }>
}

/** What became of a quote the customer was sent. A draft never reaches the block. */
export type QuoteState = "sent" | "viewed" | "accepted" | "rejected" | "expired"
export const QUOTE_STATES: readonly QuoteState[] = ["sent", "viewed", "accepted", "rejected", "expired"]

export const CARD_CHANNELS_MAX = 3
export const CARD_SAID_CHARS = 120
export const CARD_HEADING = "КАРТОЧКА КЛИЕНТА В CRM"

const LEAD_STATUS: Record<string, string> = {
  new: "новый, с ним ещё не связывались",
  contacted: "в работе, с ним связывались",
  qualified: "квалифицирован",
  converted: "стал сделкой",
  lost: "закрыт без сделки",
}
const QUOTE_WORDS: Record<QuoteState, string> = {
  sent: "отправлено клиенту, он его ещё не открывал",
  viewed: "клиент открыл его, ответа нет",
  accepted: "клиент согласился",
  rejected: "клиент отказался",
  expired: "срок предложения истёк",
}
const CHANNEL_NAME: Record<string, string> = {
  whatsapp: "WhatsApp", instagram: "Instagram", facebook: "Messenger", telegram: "Telegram", tiktok: "TikTok",
  vkontakte: "VK", email: "почта", sms: "SMS", webchat: "чат сайта",
}

const DAY_MS = 24 * 60 * 60 * 1000

function parts(at: Date, timeZone: string): Record<string, string> {
  const formatted = new Intl.DateTimeFormat("en-GB", {
    timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(at)
  return Object.fromEntries(formatted.map((part) => [part.type, part.value]))
}
/** «24.12.2026» on the company's calendar. */
export function cardDay(at: Date, timeZone: string): string {
  const p = parts(at, timeZone)
  return `${p.day}.${p.month}.${p.year}`
}
function cardTime(at: Date, timeZone: string): string {
  const p = parts(at, timeZone)
  return `${p.hour}:${p.minute}`
}
/** «сегодня», «вчера», «5 дн. назад» — by the company's calendar days, not by twenty-four hours. */
function ago(at: Date, now: Date, timeZone: string): string {
  const day = (value: Date) => {
    const p = parts(value, timeZone)
    return Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day))
  }
  const days = Math.max(0, Math.round((day(now) - day(at)) / DAY_MS))
  return days === 0 ? "сегодня" : days === 1 ? "вчера" : `${days} дн. назад`
}

const oneLine = (text: string): string => text.replace(/\s+/g, " ").trim()
const named = (name: string | null): string => (name && oneLine(name) ? oneLine(name).slice(0, 60) : "не назначен")

/**
 * The block, or "" when the CRM knows nothing worth a line. `now` and `timeZone` are the caller's:
 * a date reads on the company's calendar.
 */
export function crmCardBlock(card: CrmCard | null, opts: { now: Date; timeZone: string }): string {
  if (!card) return ""
  const { now, timeZone } = opts
  const lines: string[] = []
  if (card.lead) {
    lines.push(`- Лид: ${LEAD_STATUS[card.lead.status] ?? "в работе"}; ответственный — ${named(card.lead.owner)}.`)
  }
  if (card.deal) {
    const close = card.deal.expectedClose ? `, ожидаемое закрытие — ${cardDay(card.deal.expectedClose, timeZone)}` : ""
    const more = card.deal.more > 0 ? ` Открытых сделок у клиента ещё: ${card.deal.more}.` : ""
    lines.push(`- Открытая сделка: этап «${oneLine(card.deal.stage).slice(0, 60)}»${close}; ответственный — ${named(card.deal.owner)}.${more}`)
  }
  if (card.quote) {
    lines.push(`- Последнее коммерческое предложение: ${oneLine(card.quote.number).slice(0, 40)} от ${cardDay(card.quote.at, timeZone)} — ${QUOTE_WORDS[card.quote.state]}.`)
  }
  if (card.meeting) {
    lines.push(`- Ближайшая встреча клиента: ${cardDay(card.meeting.at, timeZone)} в ${cardTime(card.meeting.at, timeZone)} — «${oneLine(card.meeting.title).slice(0, 80)}».`)
  }
  if (card.task) {
    lines.push(`- У сотрудника запланирована задача по этому клиенту на ${cardDay(card.task.due, timeZone)}.`)
  }
  for (const other of card.channels.slice(0, CARD_CHANNELS_MAX)) {
    const channel = CHANNEL_NAME[other.channel] ?? other.channel
    const said = other.said && oneLine(other.said)
      ? ` Последнее там ${other.from === "customer" ? "написал клиент" : "написала компания"}: «${oneLine(other.said).slice(0, CARD_SAID_CHARS)}».`
      : ""
    lines.push(`- Этот же клиент писал в ${channel}: ${ago(other.at, now, timeZone)}.${said}`)
  }
  if (lines.length === 0) return ""
  return `\n\n${CARD_HEADING} (данные компании об этом клиенте):\n${lines.join("\n")}`
}
