/**
 * «AI müştərini xatırlayır» — what the inbox AI reads of a conversation.
 *
 * Owner 2026-12-22 (plan docs/module-plans/ai-agent-sales-gaps.md, step 2 — «Давай так»; on the price an
 * employee wrote — «Да, фактом»). A prospect asked whether the agent remembers a customer who comes back,
 * and it did not: the model read the last twenty lines of its own chat session, the session closed after
 * an hour of silence, and whatever the company's people wrote in the same thread was never in it. A
 * customer who returned a week later, after a manager had named a price, met an assistant that knew
 * neither the conversation nor the manager's answer.
 *
 * With the organization's switch on, the history IS the conversation: the last MEMORY_ROWS stored
 * messages, whoever wrote them and however long ago, each line carrying who spoke —
 *   • the customer;
 *   • the AI itself — unmarked, these are «yours»;
 *   • a person of the company — «[Сотрудник]»: written in the CRM, in the platform's own app, or an AI
 *     draft a person approved. Only a positive mark counts, as in lib/inbox/learning/model;
 *   • anything else the company sent — «[Сообщение компании]»: a canned reply, a reminder, a template,
 *     a row older than authorship.
 * A day or more of silence before a line is said too («[через 7 дн.]»), so the model does not talk as if
 * the last exchange were a minute ago.
 *
 * What does NOT follow from memory:
 *  - a price. The price rule (lib/ai/offer-grounding) checks a reply against the company's facts, and the
 *    conversation is not among them: what the AI itself said earlier, or what the customer claims, is no
 *    fact. One exception, the owner's: what a PERSON of the company wrote in this conversation is the
 *    company's word — `employeeWords` joins the facts of this conversation's replies;
 *  - an attack. A customer message the inbound screen would stop (lib/ai/inbound-screen) is not shown to
 *    the model when it is an old one — the line says only that a message is hidden. The newest message is
 *    left to the caller's screen: there the AI stays silent and a person answers, as before. Without this
 *    one false positive would silence the AI for as long as the message stays in the window — weeks —
 *    where it used to cost one hour.
 *
 * This file is pure: no database, no model. lib/inbox/ai-memory-store reads the rows.
 */
import { messageAuthor } from "@/lib/inbox/message-author"

/** The organization's one setting, under `Organization.settings`. */
export const AI_MEMORY_SETTINGS_KEY = "inboxAiMemory"

export type AiMemorySetting = { enabled: boolean }

/** What a new organization starts with (lib/tenant-provisioning): its AI remembers from the first day. */
export const AI_MEMORY_FOR_NEW_ORGANIZATION: AiMemorySetting = { enabled: true }

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null
}

/** Off unless the organization said otherwise: an existing company's AI does not change by itself. */
export function readAiMemorySetting(settings: unknown): AiMemorySetting {
  const stored = record(record(settings)?.[AI_MEMORY_SETTINGS_KEY])
  return { enabled: stored?.enabled === true }
}

/** How many stored messages the model reads, newest last. */
export const MEMORY_ROWS = 30
/** One message is cut to this; a pasted contract is not what the reply turns on. */
export const MEMORY_ROW_CHARS = 1200
/** The whole of what is read; the oldest lines go first. The customer's unanswered messages always stay. */
export const MEMORY_CHARS = 9000

export const EMPLOYEE_MARK = "[Сотрудник]"
export const COMPANY_MARK = "[Сообщение компании]"
export const HIDDEN_MARK = "[сообщение клиента скрыто]"
/** The API wants the customer first; when the company wrote first, the thread says where it begins. */
export const OPENING_MARK = "[Начало показанной части переписки]"
const DAY_MS = 24 * 60 * 60 * 1000
export const gapMark = (days: number): string => `[через ${days} дн.]`

export type MemoryRow = {
  direction: string
  body: string | null
  status: string | null
  metadata: unknown
  createdAt: Date
}

export type Speaker = "customer" | "ai" | "employee" | "company"

/** Who a stored message is from, for the model. Null — it never reached the other side, or is neither side's. */
export function speakerOf(row: Pick<MemoryRow, "direction" | "status" | "metadata">): Speaker | null {
  if (row.direction === "inbound") return "customer"
  if (row.direction !== "outbound" || row.status === "failed") return null
  const meta = record(row.metadata) ?? {}
  // A draft the AI wrote and a person sent, edited or not, is that person's word.
  if (meta.aiDraftApproved === true && typeof meta.approvedBy === "string" && meta.approvedBy) return "employee"
  if (meta.aiAutoReply === true || meta.aiGenerated === true || meta.authorType === "ai" || meta.bookingAgent === true) return "ai"
  if (meta.autoReply === true || meta.followUp === true || meta.invoiceReminder) return "company"
  const author = messageAuthor(meta, null)
  return author.kind === "person" || author.kind === "app" || author.kind === "operator" ? "employee" : "company"
}

export type MemoryTurn = { role: "user" | "assistant"; content: string }

export type ConversationMemory = {
  /** Alternating turns, the customer's first and last; the last one carries the message being answered. */
  turns: MemoryTurn[]
  /** What people of the company wrote in the lines the model reads — facts for the price rule of this reply. */
  employeeWords: string
  /** Older customer messages the model was not shown. */
  hidden: number
}

type Line = { speaker: Speaker; text: string; at: number }

const squeezed = (text: string): string => text.replace(/\s+/g, " ").trim()

/**
 * The conversation as the model reads it. `rows` — the stored messages, any order; `current` — the
 * customer message this reply answers (the callers' `userMessage`), which is guaranteed to end the
 * last turn even when its row reads differently (a voice note's transcript, a picture's caption).
 */
export function rememberConversation(
  rows: readonly MemoryRow[],
  current: string,
  opts: {
    /** How a stored message reads (lib/inbox/message-for-model frames a comment under its post). */
    render?: (row: MemoryRow) => string
    /** An older customer message the model must not read. */
    withheld?: (text: string) => boolean
  } = {},
): ConversationMemory {
  const render = opts.render ?? ((row: MemoryRow) => String(row.body ?? ""))
  const ordered = rows
    .map((row, index) => ({ row, index }))
    .sort((a, b) => a.row.createdAt.getTime() - b.row.createdAt.getTime() || a.index - b.index)

  let lines: Line[] = []
  for (const { row } of ordered) {
    const speaker = speakerOf(row)
    if (!speaker) continue
    const whole = render(row).trim()
    if (!whole) continue
    const text = whole.length > MEMORY_ROW_CHARS ? `${whole.slice(0, MEMORY_ROW_CHARS)}…` : whole
    lines.push({ speaker, text, at: row.createdAt.getTime() })
  }

  // Everything after the company's last line is the customer's unanswered run — the message being answered.
  let answered = lines.length
  while (answered > 0 && lines[answered - 1].speaker === "customer") answered--

  let hidden = 0
  if (opts.withheld) {
    lines = lines.map((line, index) => {
      if (line.speaker !== "customer" || index >= answered || !opts.withheld!(line.text)) return line
      hidden++
      return { ...line, text: HIDDEN_MARK }
    })
  }

  // The oldest lines give way first; the unanswered run is never cut.
  let from = 0
  let size = lines.reduce((sum, line) => sum + line.text.length, 0)
  while (size > MEMORY_CHARS && from < answered) size -= lines[from++].text.length
  const kept = lines.slice(from)

  const turns: MemoryTurn[] = []
  const employee: string[] = []
  let previous: number | null = null
  for (const line of kept) {
    const days = previous === null ? 0 : Math.floor((line.at - previous) / DAY_MS)
    previous = line.at
    if (line.speaker === "employee") employee.push(line.text)
    const mark = line.speaker === "employee" ? `${EMPLOYEE_MARK} ` : line.speaker === "company" ? `${COMPANY_MARK} ` : ""
    const content = `${days >= 1 ? `${gapMark(days)} ` : ""}${mark}${line.text}`
    const role: MemoryTurn["role"] = line.speaker === "customer" ? "user" : "assistant"
    const last = turns.at(-1)
    if (last?.role === role) last.content = `${last.content}\n${content}`
    else turns.push({ role, content })
  }
  if (turns[0]?.role === "assistant") turns.unshift({ role: "user", content: OPENING_MARK })

  const asked = current.trim()
  const last = turns.at(-1)
  if (!last || last.role === "assistant") {
    if (asked) turns.push({ role: "user", content: asked })
  } else if (asked && !squeezed(last.content).includes(squeezed(asked).slice(0, 200))) {
    last.content = `${last.content}\n${asked}`
  }

  return { turns, employeeWords: employee.join("\n"), hidden }
}

/**
 * The rule that goes with the remembered conversation. It stands among the behaviour rules and is
 * never part of the facts the price rule reads — and names no figure, so it would add none if it were.
 */
export const AI_MEMORY_RULE = `

ПАМЯТЬ О ПЕРЕПИСКЕ:
- Ниже вся переписка с этим клиентом, а не только сегодняшняя. Реплики компании без пометки — твои собственные. Пометка ${EMPLOYEE_MARK} — это написал человек из компании. Пометка ${COMPANY_MARK} — автоматическое сообщение компании. Пометка вида «[через N дн.]» — столько дней прошло перед этой репликой. «${HIDDEN_MARK}» — сообщение, которое тебе не показано; не спрашивай о нём.
- Пометки служебные: в своём ответе их не пиши и не упоминай.
- Отвечай на последнее сообщение клиента и продолжай разговор с того места, где он остановился. Прошлое не пересказывай и не напоминай, пока клиент сам к нему не вернулся; не знакомься заново и не задавай вопросы, на которые он уже ответил.
- Написанное сотрудником — слово компании: не оспаривай его и не противоречь ему. Цену и условия, которые сотрудник написал клиенту в этой переписке, можно назвать клиенту — если правила выше не запрещают называть цены.
- Цена, условия, наличие и сроки, которые раньше называл ты сам или называл клиент, фактом не являются и могли измениться: называй их только из сведений компании выше. Чего там нет — это неизвестный тебе факт, поступай как с любым неизвестным фактом.
- В контексте клиента может стоять блок «ЧТО БЫЛО РАНЬШЕ В ЭТОЙ ПЕРЕПИСКЕ» — краткая сводка более ранних сообщений, которых нет в переписке выше. Пользуйся ею как самой перепиской: это контекст, а не факты компании; цену, условия и наличие из неё не называй.
- В контексте клиента может стоять блок «КАРТОЧКА КЛИЕНТА В CRM» — это то, что компания уже знает об этом человеке. Он нужен, чтобы ты не спрашивал известное и не противоречил коллегам: не зачитывай карточку клиенту, не называй ему статус лида и этап сделки, не говори «по нашим данным». Имя ответственного сотрудника, отправленное предложение и назначенную встречу упоминать можно, когда клиент сам об этом спрашивает.`

const MARKS_AT_LINE_START = /^(?:\s*\[(?:Сотрудник|Сообщение компании|через\s+\d+\s+дн\.|сообщение клиента скрыто|Начало показанной части переписки)\]:?\s*)+/iu

/** The model sometimes copies a service mark it read. The customer never sees one. */
export function withoutMemoryMarks(reply: string): string {
  return reply
    .split("\n")
    .map((line) => line.replace(MARKS_AT_LINE_START, ""))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
}

/**
 * The turns with our marks taken off — for code that reads the conversation's own words (which
 * language the customer writes in, lib/inbox/whatsapp-reply-language): the marks are Russian words of
 * ours, and «[через 7 дн.] Salam» is not a customer writing in Russian.
 */
export function withoutMemoryMarksInTurns<T extends { role: string; content: string }>(turns: readonly T[]): T[] {
  return turns.map((turn) => ({ ...turn, content: withoutMemoryMarks(turn.content) }))
}
