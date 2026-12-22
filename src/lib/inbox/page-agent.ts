/**
 * The inbox AI agent of ONE page — an Instagram account, a Facebook page, a Telegram bot.
 *
 * Until 2026-11-13 an organisation had a single inbox agent (`agentType = "inbox"`): one character
 * and one knowledge base for every channel. A company with six Instagram accounts for six product
 * lines answered all of them in one voice from one price list (owner: «нужно разделение по
 * страницам внутри Instagram», then «и включение отключение и рабочее время»).
 *
 * A page agent is its own row, `agentType = "inbox_page"` with `channelConfigId`. The type is
 * deliberately NOT "inbox": a dozen readers find the organisation's common agent with
 * `findFirst({ agentType: "inbox" })`, and a second row of that type would be picked between at
 * random. Only `resolveInboxAgent` knows about page agents.
 *
 * What a page owns: character and rules, knowledge, greeting, reply language, model. What stays
 * the organisation's: the autonomous settings (lead creation, backlog), the AI limits, and the
 * rules about prices and attacks — those are read from the common agent whichever page answers.
 */
import { prisma } from "@/lib/prisma"
import { getBusinessHoursDecision } from "@/lib/inbox/business-hours"
import { normalizeReplyLanguage, type AgentReplyLanguage } from "@/lib/inbox/agent-instruction"
import { learnedPromptBlocks } from "@/lib/inbox/learning/prompt-blocks"
import { knowledgeWithoutApprovedCompanyContacts } from "@/lib/inbox/company-phone-policy"

export const INBOX_AGENT_TYPE = "inbox"
export const INBOX_PAGE_AGENT_TYPE = "inbox_page"

/** When the AI answers on a page, against that page's working hours. */
export const AI_SCHEDULES = ["always", "inside_hours", "outside_hours"] as const
export type AiSchedule = (typeof AI_SCHEDULES)[number]

export function readAiSchedule(settings: unknown): AiSchedule {
  const value = settings && typeof settings === "object" ? (settings as Record<string, unknown>).aiSchedule : null
  return (AI_SCHEDULES as readonly string[]).includes(value as string) ? (value as AiSchedule) : "always"
}

/** Whether the AI may take this turn. Hours nobody configured count as open (`evaluateBusinessHours`). */
export function aiScheduleAllows(schedule: AiSchedule, open: boolean): boolean {
  if (schedule === "inside_hours") return open
  if (schedule === "outside_hours") return !open
  return true
}

/** The fields of an agent that a page may have of its own. */
export const PAGE_AGENT_PERSONA_FIELDS = [
  "systemPrompt", "knowledgeBase", "greeting", "replyLanguage", "model", "temperature", "maxTokens", "escalationEnabled",
] as const

type AgentRow = NonNullable<Awaited<ReturnType<typeof prisma.aiAgentConfig.findFirst>>>

/**
 * The agent that answers this conversation: the page's own, else the organisation's common one,
 * else null (built-in defaults — exactly what the engine did before either existed).
 *
 * A page agent carries the common agent's autonomous switches, so creating one for a page never
 * silently turns lead creation off (or on) there.
 */
export async function resolveInboxAgent(params: {
  organizationId: string
  channelConfigId?: string | null
  conversationId?: string | null
}): Promise<(AgentRow & { pageAgent: boolean }) | null> {
  const { organizationId } = params
  const common = await findCommonAgent(organizationId)

  let channelConfigId = params.channelConfigId ?? null
  if (!channelConfigId && params.conversationId) {
    const conversation = await prisma.socialConversation
      .findFirst({ where: { id: params.conversationId, organizationId }, select: { channelConfigId: true } })
      .catch(() => null)
    channelConfigId = conversation?.channelConfigId ?? null
  }
  const page = await findPageAgent(organizationId, channelConfigId)

  if (!page) return common ? { ...common, pageAgent: false } : null
  return {
    ...page,
    autoLeadEnabled: common?.autoLeadEnabled ?? false,
    autoAssignSales: common?.autoAssignSales ?? true,
    autonomousBacklogEnabled: common?.autonomousBacklogEnabled ?? false,
    autonomousLookbackDays: common?.autonomousLookbackDays ?? page.autonomousLookbackDays,
    autonomousBatchSize: common?.autonomousBatchSize ?? page.autonomousBatchSize,
    pageAgent: true,
  }
}

/** The organisation's common inbox agent, or null. Fail-soft: a failed read means "none". */
async function findCommonAgent(organizationId: string): Promise<AgentRow | null> {
  try {
    return await prisma.aiAgentConfig.findFirst({ where: { organizationId, agentType: INBOX_AGENT_TYPE, isActive: true }, orderBy: { priority: "desc" } })
  } catch {
    return null
  }
}

/** The page's own agent row, or null. Fail-soft: a failed read means "no page agent". */
export async function findPageAgent(organizationId: string, channelConfigId: string | null | undefined): Promise<AgentRow | null> {
  if (!channelConfigId) return null
  try {
    return await prisma.aiAgentConfig.findFirst({ where: { organizationId, agentType: INBOX_PAGE_AGENT_TYPE, channelConfigId } })
  } catch {
    return null
  }
}

/**
 * Whether the AI may take a turn on this page right now, by the page's own «когда отвечает ИИ»
 * against the page's own working hours. One question for every channel — the inbox engine and the
 * WhatsApp webhook both ask it here.
 */
export async function pageAiScheduleAllowsNow(params: {
  organizationId: string
  channelType: string
  channelConfigId?: string | null
  settings: unknown
  now?: Date
}): Promise<boolean> {
  const schedule = readAiSchedule(params.settings)
  if (schedule === "always") return true
  const hours = await getBusinessHoursDecision({
    organizationId: params.organizationId,
    channelType: params.channelType,
    channelConfigId: params.channelConfigId,
    now: params.now,
  })
  return aiScheduleAllows(schedule, hours.open)
}

/**
 * A WhatsApp number's turn.
 *
 * WhatsApp is answered live by Da Vinci, the support assistant — it files tickets, reads
 * contracts and hands booking requests on — not by the inbox engine. So a number does not swap
 * assistants when it gets words of its own: Da Vinci keeps its abilities and its base prompt, and
 * the words take the place of the organisation-wide «дополнительные инструкции» of the support agent.
 *
 * Whose words: the number's own page agent, else the organisation's common one — the same choice
 * `resolveInboxAgent` makes for every other channel. Until 2026-12-22 a number without a page agent
 * got neither: the «ИИ-агент» screen said of the common text «работает на всех каналах без своего»,
 * a company typed its prices (or «цены не называй») there, and WhatsApp never read them (owner, on
 * hearing it: «Да, делай»). A common agent that has no rules leaves the support agent's in place.
 *
 * The numbers whose AI was answering that day keep the words they had: migration
 * 20270311090000_whatsapp_numbers_keep_their_words gave each a page agent holding exactly those. One
 * organisation's common text was written for another company's pages, and its own WhatsApp number would
 * have introduced itself as that company the minute the release went out.
 *
 * `instructions` is appended to Da Vinci's base prompt BEFORE the customer context, so the
 * page's knowledge counts as the company's own facts for the price rule (lib/ai/offer-grounding).
 * It is also what decides whether Da Vinci names prices at all: a price among these words (or among
 * the knowledge base and the booking services the webhook adds) gives the turn the rules that answer
 * from them; with none, prices go to a manager as they always did (lib/inbox/whatsapp-assistant-rules).
 *
 * The page's reply language is NOT among those words: it is returned as `replyLanguage` («az», «ru»,
 * «en», or null for «по языку клиента»), and the webhook turns it — or, without one, the language of
 * the customer's message — into the last instruction of the turn (lib/inbox/whatsapp-reply-language).
 * Until 2026-12-22 it was a sentence here that, for «по языку клиента», began «по умолчанию отвечай на
 * АЗЕРБАЙДЖАНСКОМ» — the second of two such defaults in one prompt.
 */
export async function whatsAppPageTurn(params: {
  organizationId: string
  channelConfigId?: string | null
  channelSettings: unknown
  /** The support agent's own extra instructions — used when neither the number nor the common agent has rules. */
  supportPrompt?: string | null
  now?: Date
}): Promise<{ allowed: boolean; instructions: string; pageAgent: boolean; replyLanguage: AgentReplyLanguage | null }> {
  const allowed = await pageAiScheduleAllowsNow({
    organizationId: params.organizationId,
    channelType: "whatsapp",
    channelConfigId: params.channelConfigId,
    settings: params.channelSettings,
    now: params.now,
  })
  const page = allowed ? await findPageAgent(params.organizationId, params.channelConfigId) : null
  const words = page ?? (allowed ? await findCommonAgent(params.organizationId) : null)
  // What the number learned from its own people in training (lib/inbox/learning): its character joins
  // the instructions, its confirmed knowledge the facts — with or without a page agent.
  const learned = allowed
    ? await learnedPromptBlocks({ organizationId: params.organizationId, channelConfigId: params.channelConfigId })
    : { character: "", knowledge: "", answers: "" }
  // The company's approved answers count among its facts here as in the inbox engine.
  const learnedFacts = [
    learned.knowledge ? `ФАКТЫ КОМПАНИИ (утверждены компанией; цены и условия называй только отсюда):\n${learned.knowledge}` : "",
    learned.answers.trim(),
  ].filter(Boolean).join("\n\n")
  const rules = words?.systemPrompt?.trim() || (page ? "" : params.supportPrompt?.trim())
  // The company's phone and address may stand in the text as control lines only code may disclose
  // (lib/inbox/company-phone-policy). No such code runs on WhatsApp, so there the model does not see them.
  const knowledge = knowledgeWithoutApprovedCompanyContacts(words?.knowledgeBase)
  const parts: string[] = []
  if (rules) parts.push(`ДОПОЛНИТЕЛЬНЫЕ ИНСТРУКЦИИ:\n${rules}`)
  if (learned.character.trim()) parts.push(learned.character.trim())
  if (knowledge) parts.push(`ФАКТЫ КОМПАНИИ (утверждены компанией; цены и условия называй только отсюда):\n${knowledge}`)
  if (learnedFacts) parts.push(learnedFacts)
  if (words?.greeting?.trim()) parts.push(`ПРИВЕТСТВИЕ (используй ТОЛЬКО в самом первом ответе нового диалога): ${words.greeting.trim()}`)
  return {
    allowed,
    pageAgent: Boolean(page),
    replyLanguage: normalizeReplyLanguage(words?.replyLanguage),
    instructions: parts.length ? `\n\n${parts.join("\n\n")}` : "",
  }
}
