/**
 * «Canlı nümunə» on the settings screen of «Клиент без ответа N минут»: a few invented customers on
 * a clock where a second is a minute, so an administrator sees what the head of sales' phone will
 * show BEFORE saving — which customer is announced, when, and what does not count.
 *
 * Pure, and it decides nothing of its own: who waits, which rung is due and what one person is told
 * are the server's own functions (unanswered-alert.ts). The example can therefore not promise what
 * the minute pass would not do. What it leaves out is what a screen cannot show honestly: channel
 * visibility (one reader, who sees everything) and the five-minute rhythm of the pass that finds
 * what closed hours held — here the held are announced the moment «day» begins.
 *
 * The customers are made up; nothing here is read from or written to the organization.
 */
import {
  dueLevel,
  isClosingMessage,
  noticesForPerson,
  outboundKind,
  waitedMinutes,
  waitingEpisode,
  type AlertMessage,
  type AlertStamp,
  type DueConversation,
  type UnansweredAlertSettings,
} from "@/lib/inbox/unanswered-alert"

/** The moment the example begins. Only differences from it matter. */
const START = Date.UTC(2027, 0, 12, 10, 0, 0)
const at = (minute: number) => new Date(START + minute * 60_000)
/** The example pauses itself here: nothing new happens after it. */
export const EXAMPLE_LAST_MINUTE = 60
export const BURST_SIZE = 12
/** The owner a conversation gets when the phone's reader takes it; the screen says «you» for it. */
export const EXAMPLE_READER = "__reader__"

export type ExampleCustomer = { id: string; name: string; channel: string; owner: string | null }

export type ExampleNotice =
  | { key: string; minute: number; type: "one" | "second"; customerId: string; minutes: number }
  | { key: string; minute: number; type: "many" | "off_hours"; count: number }

export type ExampleState = {
  minute: number
  customers: ExampleCustomer[]
  messages: Record<string, AlertMessage[]>
  stamps: Record<string, AlertStamp>
  /** Oldest first. */
  notices: ExampleNotice[]
  /** When the company opened and closed, oldest first; the first entry is the start. */
  hours: Array<{ from: number; open: boolean }>
  /** Customers held by closed hours at the last pass. */
  held: number
  burst: boolean
}

export type ExampleRow = {
  id: string
  name: string
  channel: string
  owner: string | null
  /** waiting — the clock runs; answered — a person wrote; ai — the AI answered and it counts; thanks — only a thank-you came after the answer. */
  state: "waiting" | "answered" | "ai" | "thanks"
  /** Whole minutes waited, while waiting. */
  minutes: number
  /** 0 — nobody told yet, 1 — the first notice went, 2 — the second person was told. */
  told: 0 | 1 | 2
  /** The AI handed this customer to a person, so its reply did not stop the clock. */
  handedOver: boolean
}

const CUSTOMERS: ExampleCustomer[] = [
  { id: "ex-1", name: "Kamran Əliyev", channel: "whatsapp", owner: "Aynur" },
  { id: "ex-2", name: "Leyla Məmmədova", channel: "instagram", owner: null },
  { id: "ex-3", name: "Orxan Quliyev", channel: "whatsapp", owner: "Tural" },
  { id: "ex-4", name: "Səbinə Hüseynova", channel: "facebook", owner: null },
]

const BURST_NAMES = [
  "Elvin Rzayev", "Günay Abbasova", "Rauf Kərimov", "Nərgiz Vəliyeva", "Samir Həsənli", "Aysel Babayeva",
  "Fuad İsmayılov", "Lalə Qasımova", "Tərlan Əhmədov", "Zeynəb Musayeva", "Vüsal Nəsirov", "Könül Səfərova",
]

let seq = 0
const message = (customerId: string, minute: number, direction: "inbound" | "outbound", body: string, metadata: Record<string, unknown> = {}): AlertMessage => ({
  id: `${customerId}-m${++seq}`, direction, body, status: "delivered", messageType: "text", metadata, createdAt: at(minute),
})

/** The script: who writes when. A message dated after the example's minute has not been written yet. */
function script(): Record<string, AlertMessage[]> {
  return {
    // Nobody answers him.
    "ex-1": [message("ex-1", 0, "inbound", "3 otaqlı variant varmı?")],
    // The AI answers her within a minute.
    "ex-2": [
      message("ex-2", 1, "inbound", "Qiymət neçədir?"),
      message("ex-2", 2, "outbound", "Qiymətlər 120 000 AZN-dən başlayır.", { autoReply: true, aiAutoReply: true }),
    ],
    // A person answers him, and he says thank you.
    "ex-3": [
      message("ex-3", 2, "inbound", "İpoteka ilə olur?"),
      message("ex-3", 4, "outbound", "Bəli, olur.", { authorType: "operator" }),
      message("ex-3", 5, "inbound", "Çox sağ olun!"),
    ],
    // The AI hands her to a person: its reply is no answer.
    "ex-4": [
      message("ex-4", 4, "inbound", "Mənzilə nə vaxt baxmaq olar?"),
      message("ex-4", 5, "outbound", "Sizi menecerə yönləndirirəm.", { autoReply: true, aiAutoReply: true, escalated: true }),
    ],
  }
}

export function startExample(open = true): ExampleState {
  return { minute: 0, customers: CUSTOMERS, messages: script(), stamps: {}, notices: [], hours: [{ from: 0, open }], held: 0, burst: false }
}

const openAt = (hours: ExampleState["hours"], minute: number): boolean => {
  let open = hours[0]?.open ?? true
  for (const change of hours) if (change.from <= minute) open = change.open
  return open
}

const written = (messages: readonly AlertMessage[] | undefined, minute: number): AlertMessage[] =>
  (messages ?? []).filter((item) => item.createdAt.getTime() <= at(minute).getTime())

/** One pass at the example's current minute — the server's rules, the example's clock. */
function pass(state: ExampleState, settings: UnansweredAlertSettings): ExampleState {
  if (!settings.enabled) return { ...state, held: 0 }
  const now = at(state.minute)
  const open = openAt(state.hours, state.minute)
  const stamps = { ...state.stamps }
  const notices = [...state.notices]
  const first: DueConversation[] = []
  let held = 0
  for (const customer of state.customers) {
    const episode = waitingEpisode(written(state.messages[customer.id], state.minute), { aiCounts: settings.aiCounts, since: null })
    if (!episode) continue
    const level = dueLevel(episode, stamps[customer.id] ?? { messageId: null, level: null, at: null }, settings, now)
    if (level === 0) continue
    if (settings.onlyBusinessHours && !open) {
      held += 1
      continue
    }
    const minutes = waitedMinutes(episode, now)
    if (level === 2) {
      stamps[customer.id] = { messageId: episode.messageId, level: 2, at: now }
      notices.push({ key: `${customer.id}:${episode.messageId}:2`, minute: state.minute, type: "second", customerId: customer.id, minutes })
      continue
    }
    const cameDue = Math.round((episode.since.getTime() - START) / 60_000) + settings.minutes
    first.push({
      conversationId: customer.id, messageId: episode.messageId, channelConfigId: null, minutes,
      offHours: settings.onlyBusinessHours && !openAt(state.hours, cameDue),
    })
  }
  for (const due of first) stamps[due.conversationId] = { messageId: due.messageId, level: 1, at: now }
  for (const notice of noticesForPerson(first)) {
    if (notice.type === "one") {
      notices.push({ key: `${notice.item.conversationId}:${notice.item.messageId}:1`, minute: state.minute, type: "one", customerId: notice.item.conversationId, minutes: notice.item.minutes })
    } else {
      notices.push({ key: `${notice.type}:${state.minute}`, minute: state.minute, type: notice.type, count: notice.items.length })
    }
  }
  return { ...state, stamps, notices, held }
}

/** Moves the example's clock to `minute`, running the pass at every minute on the way. */
export function tickExample(state: ExampleState, settings: UnansweredAlertSettings, minute: number): ExampleState {
  let next = state
  for (let m = state.minute + 1; m <= Math.min(minute, EXAMPLE_LAST_MINUTE); m += 1) next = pass({ ...next, minute: m }, settings)
  return next
}

/** Somebody of the company answers this customer now. */
export function answerInExample(state: ExampleState, settings: UnansweredAlertSettings, customerId: string): ExampleState {
  const answer = message(customerId, state.minute, "outbound", "Bəli, indi baxıram.", { authorType: "operator" })
  return pass({ ...state, messages: { ...state.messages, [customerId]: [...(state.messages[customerId] ?? []), answer] } }, settings)
}

/** Twelve customers write in the same minute. */
export function burstInExample(state: ExampleState, settings: UnansweredAlertSettings): ExampleState {
  if (state.burst) return state
  const extra: ExampleCustomer[] = BURST_NAMES.slice(0, BURST_SIZE).map((name, index) => ({
    id: `ex-b${index + 1}`, name, channel: index % 3 === 0 ? "instagram" : "whatsapp", owner: null,
  }))
  const messages = { ...state.messages }
  for (const customer of extra) messages[customer.id] = [message(customer.id, state.minute, "inbound", "Salam, qiymət?")]
  return pass({ ...state, customers: [...state.customers, ...extra], messages, burst: true }, settings)
}

/** Day or night from this minute on. Opening announces what the night held. */
export function setExampleHours(state: ExampleState, settings: UnansweredAlertSettings, open: boolean): ExampleState {
  if (openAt(state.hours, state.minute) === open) return state
  return pass({ ...state, hours: [...state.hours, { from: state.minute, open }] }, settings)
}

/** «Götür» on the phone: the reader takes the conversation. Taking is not answering — the clock runs on. */
export function takeInExample(state: ExampleState, customerId: string): ExampleState {
  return { ...state, customers: state.customers.map((customer) => (customer.id === customerId ? { ...customer, owner: EXAMPLE_READER } : customer)) }
}

export const exampleIsOpen = (state: ExampleState): boolean => openAt(state.hours, state.minute)

/** The list an inbox would show: everybody who has written by now, the longest wait first. */
export function exampleRows(state: ExampleState, settings: UnansweredAlertSettings): ExampleRow[] {
  const now = at(state.minute)
  const rows: ExampleRow[] = []
  for (const customer of state.customers) {
    const messages = written(state.messages[customer.id], state.minute)
    if (messages.length === 0) continue
    const episode = waitingEpisode(messages, { aiCounts: settings.aiCounts, since: null })
    const last = messages[messages.length - 1]
    const lastOutbound = [...messages].reverse().find((item) => item.direction === "outbound")
    const handedOver = !!lastOutbound && outboundKind(lastOutbound) === "ai_handoff"
    const stamp = state.stamps[customer.id]
    const told = episode && stamp?.messageId === episode.messageId ? ((stamp.level ?? 0) as 0 | 1 | 2) : 0
    rows.push({
      id: customer.id, name: customer.name, channel: customer.channel, owner: customer.owner,
      state: episode
        ? "waiting"
        : last.direction === "inbound" && isClosingMessage(last)
          ? "thanks"
          : lastOutbound && outboundKind(lastOutbound) === "ai" ? "ai" : "answered",
      minutes: episode ? Math.max(0, Math.floor((now.getTime() - episode.since.getTime()) / 60_000)) : 0,
      told,
      handedOver: !!episode && handedOver,
    })
  }
  return rows.sort((a, b) => Number(b.state === "waiting") - Number(a.state === "waiting") || b.minutes - a.minutes)
}
