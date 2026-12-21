/**
 * What a channel learned, as the two blocks the reply prompt takes (lib/inbox/learning/prompt-blocks).
 *
 * Character joins the rules; knowledge joins the facts. Only CONFIRMED knowledge is a fact: a price or
 * a discount that waits for «Подтвердить» (status "pending"), or that people named differently
 * ("conflict"), is left out — so the price rule (lib/ai/offer-grounding) finds no fact behind it and
 * hands the question to a person instead of letting the AI promise it (owner 2026-11-15: «только
 * после «Подтвердить»»). A removed row is gone from both.
 */
import { APPROVED_ANSWER_TYPE, MONEY_TYPES } from "@/lib/inbox/learning/model"

export type LearnedRow = {
  kind: string
  type: string
  title: string
  body: string
  status: string
  source: string
  approvedAt: Date | null
  removedAt: Date | null
}

/** A row a person added with «Добавить знание»: the company's own word, a price included. */
export const MANUAL_SOURCE = "manual"

/**
 * The share of the prompt the learned knowledge may take. What a person added comes first, then what
 * a person confirmed, then the newest-seen learned rows: learned rows refresh their date on every
 * conversation, so by date alone a price the company typed in or confirmed would be the first thing
 * to fall out, and the price rule would stop finding it among the facts. An active row's approvedAt
 * vouches for its text: a different price sends the row to "conflict" and out of the facts
 * (lib/inbox/learning/merge).
 */
export const LEARNED_KNOWLEDGE_MAX_CHARS = 6000

const promptRank = (row: Pick<LearnedRow, "source" | "approvedAt">): number =>
  row.source === MANUAL_SOURCE ? 0 : row.approvedAt ? 1 : 2

const TRAIT_LABEL: Record<string, string> = {
  tone: "Тон",
  address: "Обращение к покупателю",
  length: "Длина ответа",
  language: "Язык",
  emoji: "Эмодзи",
  phrases: "Типичные фразы",
  avoid: "Чего не делать",
}

/** Whether a learned row may be stated to a customer. */
export function isUsableKnowledge(row: Pick<LearnedRow, "kind" | "type" | "status" | "removedAt">): boolean {
  if (row.kind !== "knowledge" || row.removedAt) return false
  if (row.status !== "active") return false
  return true
}

/** An answer the company wrote for a question, in force: it goes out as written, not as one fact among others. */
export function isApprovedAnswer(row: Pick<LearnedRow, "kind" | "type" | "status" | "removedAt">): boolean {
  return isUsableKnowledge(row) && row.type === APPROVED_ANSWER_TYPE
}

/** The share of the prompt the approved answers may take, beside the learned knowledge. */
export const APPROVED_ANSWERS_MAX_CHARS = 6000

export function composeLearnedCharacter(rows: readonly LearnedRow[]): string {
  const traits = rows.filter((r) => r.kind === "trait" && !r.removedAt && r.body.trim())
  if (traits.length === 0) return ""
  const order = Object.keys(TRAIT_LABEL)
  const lines = traits
    .sort((a, b) => order.indexOf(a.type) - order.indexOf(b.type))
    .map((r) => {
      const body = r.type === "phrases"
        ? r.body.split("\n").map((p) => p.trim()).filter(Boolean).map((p) => `«${p}»`).join(", ")
        : r.body.trim().replace(/\s+/g, " ")
      return `- ${TRAIT_LABEL[r.type] ?? r.title}: ${body}`
    })
  return `\n\nХАРАКТЕР ЭТОЙ СТРАНИЦЫ (так здесь отвечают сотрудники компании; пиши так же, но правила выше главнее):\n${lines.join("\n")}`
}

export function composeLearnedKnowledge(rows: readonly LearnedRow[], maxChars = LEARNED_KNOWLEDGE_MAX_CHARS): string {
  const usable = rows.filter((row) => isUsableKnowledge(row) && row.type !== APPROVED_ANSWER_TYPE)
  const ordered = [...usable].sort((a, b) => promptRank(a) - promptRank(b))
  const lines: string[] = []
  let used = 0
  for (const row of ordered) {
    const line = `- ${row.title.trim()}: ${row.body.trim().replace(/\s+/g, " ")}`
    // One long row does not cost the shorter ones after it their place.
    if (used + line.length + 1 > maxChars) continue
    lines.push(line)
    used += line.length + 1
  }
  if (lines.length === 0) return ""
  return `Выучено из ответов сотрудников этой страницы и проверено компанией:\n${lines.join("\n")}`
}

/**
 * The company's own answers, whole, with the instruction to give them as written.
 *
 * A fact joins the others as one line («Цена: 180 AZN») and the model words the reply itself, so the
 * same question came back different every time. An approved answer is the reply: the question it
 * answers and the company's text, line breaks and all, and the rule that the text is given nearly
 * word for word. It stands among the facts too, so a price in it is the company's word for the price
 * rule (lib/ai/offer-grounding). The newest-saved first; one that does not fit leaves the rest their place.
 */
export function composeApprovedAnswers(rows: readonly LearnedRow[], maxChars = APPROVED_ANSWERS_MAX_CHARS): string {
  const entries: string[] = []
  let used = 0
  for (const row of rows.filter(isApprovedAnswer)) {
    const question = row.title.trim().replace(/\s+/g, " ")
    const answer = row.body.trim()
    if (!question || !answer) continue
    const entry = `Вопрос: «${question}»\nОтвет:\n<<<\n${answer}\n>>>`
    if (used + entry.length + 2 > maxChars) continue
    entries.push(entry)
    used += entry.length + 2
  }
  if (entries.length === 0) return ""
  return [
    "ГОТОВЫЕ ОТВЕТЫ КОМПАНИИ (их написала сама компания; на эти вопросы это главный источник):",
    "Если вопрос покупателя по смыслу совпадает с одним из вопросов ниже, ответь текстом этого ответа почти дословно: "
      + "те же факты, цены, пункты, их порядок и формулировки. Не пересказывай, не сокращай и ничего не добавляй от себя. "
      + "Меняй только то, без чего ответ не подходит к разговору: приветствие не в первом сообщении, обращение по имени. "
      + "Покупатель пишет на другом языке — переведи этот ответ как можно ближе к тексту. "
      + "Не совпадает ни с одним — отвечай как обычно.",
    "",
    entries.join("\n\n"),
  ].join("\n")
}

/** Rows a person still has to decide on — shown on the screen, never stated by the AI. */
export function waitsForPerson(row: Pick<LearnedRow, "kind" | "type" | "status" | "removedAt">): boolean {
  return row.kind === "knowledge" && !row.removedAt && (row.status === "pending" || row.status === "conflict")
}

/** A learned money row starts out waiting; everything else is usable at once. */
export function initialStatus(type: string): "active" | "pending" {
  return MONEY_TYPES.has(type) ? "pending" : "active"
}
