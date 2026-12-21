/**
 * «Предложить ответ» in the inbox composer, for a conversation the AI can answer.
 *
 * Owner 2026-11-28: on an Instagram comment «+» under a post the button wrote, in English, «I don't see
 * the customer's message… could you provide it?». The old compose helper (ai-assist.ts) sent the model
 * one line — the last inbound text — with none of the page's character, knowledge or learned facts, no
 * conversation and no post; «+» alone read as nothing, and the model answered the operator instead.
 *
 * Now the suggestion is the reply a customer on this page would get from the AI right now: the same
 * generator as the live auto-reply (generateChannelAiReply), with the page's agent, the knowledge the
 * page learned, the KB, the price rule — on the conversation as it stands, a comment framed as a comment
 * under its post. Silent: nothing is sent, nothing joins the AI chat session, nothing is scored. The
 * operator reads it before sending, so the reviewed-by-person rules apply: no «передаю менеджеру»,
 * «___» where a fact is missing, and a sentence the final rule would stop (a price the facts do not
 * hold, a promise of a time, a claim that something is done) is kept but flagged — with its reason and
 * the sentence, which the screen names (lib/inbox/ai-suggest-warning).
 *
 * Owner 2026-12-01, on a «+» under the «GECƏ» post with «Direct-ə yaz» chosen: the suggestion read
 * «…ətraflı məlumat üçün direktə «GECƏ» yazın» — a public reply inviting the person to Direct, offered
 * for a message that IS the Direct. The model was told only «a comment under a post», and the page's
 * learned character says a comment is answered briefly and continued in Direct. So the answer to a
 * comment now knows where it goes (`commentMode`, the composer's switch): privately — the full first
 * Direct message, from the knowledge; publicly — the short line under the post.
 *
 * Inbox training drafts comments the same way (lib/inbox/learning/run): the comment under its post,
 * the rule for where the person answered it. So the venue rules say nothing of «___» — that is the
 * reviewed-by-person rule's, which a training draft (measured as a live reply) does not get.
 */
import { prisma } from "@/lib/prisma"
import { generateChannelAiReply } from "@/lib/social/ai-autoreply"
import { storedInstagramComment } from "@/lib/social/instagram-comments"
import type { UnverifiedReply } from "@/lib/inbox/ai-suggest-warning"

/** Platforms whose conversations the live AI reply engine answers. Others keep the plain helper. */
export const SUGGEST_REPLY_CHANNELS: ReadonlySet<string> = new Set([
  "instagram", "facebook", "whatsapp", "telegram", "vkontakte", "tiktok", "chatwoot",
])

const HISTORY_ROWS = 20
const CAPTION_CHARS = 300

/** Where the operator's answer to a comment goes — the composer's «Direct-ə yaz» / «Şərhə cavab». */
export type CommentReplyMode = "direct" | "public"

/**
 * The answer goes privately to the commenter's Direct. This IS the «continue in Direct» of the
 * page's own manner, so the line that belongs under the post — «write to us in Direct», the post's
 * code word, «we sent the details» — is wrong here: the person is already there.
 */
export const COMMENT_DIRECT_RULE = `\n\nКУДА УЙДЁТ ЭТОТ ОТВЕТ (главнее правил выше о комментариях): клиент оставил комментарий под постом, а сотрудник отвечает ему ЛИЧНО — сообщением в Direct, которое увидит только этот человек. Под постом этот текст НЕ появится. Это и есть «продолжение в директе»: напиши полноценное первое личное сообщение по теме поста.
- Короткий знак в комментарии («+», кодовое слово из поста, смайл) значит «мне интересно то, о чём пост, расскажите». Не переспрашивай, чем он интересуется.
- Сначала База знаний: возьми за основу то, что компания уже отвечает в директе про продукт или услугу из поста (выученные ответы сотрудников, знания страницы) — что это и что оно даёт клиенту, затем уточняющие вопросы, если у компании так принято. Только если в Базе знаний по теме поста ничего нет, напиши короткое приветствие с вопросом, что именно интересует; фактов не выдумывай.
- НЕ пиши «напишите нам в директ», «ətraflı məlumatı direktə göndərdik», не проси написать кодовое слово и не повторяй призыв из поста (написать в директ, позвонить) — человек уже в директе.
- Не пересказывай пост дословно: он его видел.`

/** The answer is published under the post, where everyone reads it. */
export const COMMENT_PUBLIC_RULE = `\n\nКУДА УЙДЁТ ЭТОТ ОТВЕТ: он будет опубликован ПОД ПОСТОМ как ответ на комментарий — его увидят все, а не только автор. Пиши коротко, одной-двумя фразами, в манере компании для комментариев; ничего личного о клиенте. Подробности компания присылает лично: если уместно, скажи, что они в директе, так, как это принято у компании.`

/** The rule for the venue; an unknown or absent mode is the composer's default — Direct (owner, 2026-11-16). */
export function commentVenueRule(mode: CommentReplyMode | null | undefined): string {
  return mode === "public" ? COMMENT_PUBLIC_RULE : COMMENT_DIRECT_RULE
}

type Turn = { role: "user" | "assistant"; content: string }

export type SuggestReplyOutcome =
  | { ok: true; suggestion: string; unverifiedOffer: boolean; unverified: UnverifiedReply | null }
  | { ok: false; error: "not_found" | "no_customer_message" | "budget" | "prompt_attack" | "ai_failed" }

/** What the model reads for one stored message: a comment says it is a comment, and under which post. */
export function messageForModel(body: string, metadata: unknown): string {
  const text = String(body ?? "").trim()
  const comment = storedInstagramComment(metadata)
  if (!comment) return text
  const caption = comment.caption?.replace(/\s+/g, " ").trim()
  const post = caption
    ? ` (текст поста: «${caption.length > CAPTION_CHARS ? `${caption.slice(0, CAPTION_CHARS)}…` : caption}»)`
    : ""
  return `[Комментарий клиента под постом Instagram${post}]\n${text}`
}

/**
 * The conversation as model turns, oldest first, ending at the customer's latest message: consecutive
 * messages of one side are joined (the generator would otherwise keep only the last), a failed send is
 * not something the customer saw, and an operator reply after the last customer message is dropped —
 * the suggestion answers the customer.
 */
export function historyForSuggestion(
  rows: Array<{ direction: string; body: string | null; status: string | null; metadata: unknown }>,
): Turn[] {
  const turns: Turn[] = []
  for (const row of rows) {
    if (row.direction === "outbound" && row.status === "failed") continue
    const role: Turn["role"] | null = row.direction === "inbound" ? "user" : row.direction === "outbound" ? "assistant" : null
    if (!role) continue
    const content = messageForModel(row.body ?? "", row.metadata)
    if (!content) continue
    const last = turns.at(-1)
    if (last?.role === role) last.content = `${last.content}\n${content}`
    else turns.push({ role, content })
  }
  while (turns.length && turns.at(-1)!.role !== "user") turns.pop()
  while (turns[0]?.role === "assistant") turns.shift()
  return turns
}

/**
 * The suggestion, or null when this conversation's platform is not one the AI reply engine answers
 * (the caller then uses the plain compose helper).
 */
export async function suggestConversationReply(input: {
  organizationId: string
  conversationId: string
  /** Where the answer to a comment goes; ignored when the customer's latest message is not a comment. */
  commentMode?: CommentReplyMode | null
  now?: Date
}): Promise<SuggestReplyOutcome | null> {
  const { organizationId, conversationId } = input
  const conversation = await prisma.socialConversation.findFirst({
    where: { id: conversationId, organizationId },
    select: { id: true, platform: true, externalId: true, contactName: true, contactId: true, channelConfigId: true },
  })
  if (!conversation) return { ok: false, error: "not_found" }
  if (!SUGGEST_REPLY_CHANNELS.has(conversation.platform)) return null

  const rows = await prisma.channelMessage.findMany({
    where: { organizationId, conversationId },
    orderBy: { createdAt: "desc" },
    take: HISTORY_ROWS,
    select: { direction: true, body: true, status: true, metadata: true },
  })
  const history = historyForSuggestion([...rows].reverse())
  const customerMessage = history.at(-1)?.content
  if (!customerMessage) return { ok: false, error: "no_customer_message" }
  // The customer's newest message decides what is being answered — as the composer does.
  const newestInbound = rows.find((row: { direction: string }) => row.direction === "inbound")
  const answersComment = Boolean(newestInbound && storedInstagramComment(newestInbound.metadata))

  const ai = await generateChannelAiReply({
    orgId: organizationId,
    channel: conversation.platform,
    externalId: conversation.externalId,
    userMessage: customerMessage,
    senderName: conversation.contactName ?? "",
    contactId: conversation.contactId,
    conversationId: conversation.id,
    channelConfigId: conversation.channelConfigId,
    reviewedByPerson: true,
    shadow: {
      history,
      asOf: input.now ?? new Date(),
      purpose: "assist",
      ...(answersComment ? { venueRule: commentVenueRule(input.commentMode) } : {}),
    },
  })
  if (ai.reply) {
    return {
      ok: true,
      suggestion: ai.reply.slice(0, 4000),
      unverifiedOffer: ai.unverifiedOffer === true,
      unverified: ai.unverifiedOffer === true ? ai.unverified ?? null : null,
    }
  }
  if (ai.skipped === "budget" || ai.skipped === "budget_unavailable") return { ok: false, error: "budget" }
  if (ai.skipped === "prompt_attack") return { ok: false, error: "prompt_attack" }
  return { ok: false, error: "ai_failed" }
}
