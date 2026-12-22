import { trialAiLimit } from "@/lib/trial/trial"
import { prisma } from "@/lib/prisma"
import {
  latestMonitoringResetBudgetCarryForward,
  monitoringResetAiCostCarrySince,
} from "@/lib/social/paid-provider-run-scope"
import { featureFlagsToArray } from "@/lib/modules"
import { aiCallCostUsd, MODEL_PRICING } from "@/lib/ai/gateway/pricing"

/**
 * How many days a number stored as "per day" stands for once it is read as a
 * monthly one, and the length of the per-customer reply window.
 */
export const AI_LIMIT_DAYS = 30

const positive = (value: unknown): number | null =>
  typeof value === "number" && Number.isFinite(value) && value > 0 ? value : null

/**
 * The organization's own monthly AI limit, in USD, or null when it set none.
 *
 * Owner, 2026-11-11: «зачем ты ставишь лимит? лимит в балансе сколько
 * загрузил… если клиент захочет, то пусть ставит лимит». No limit is imposed:
 * until 2026-11-11 every organization without one stopped at $5 a day (and
 * the Advisor suite wrote $10). The organization's admin sets or clears it in
 * «Настройки → ИИ и расходы»; anything but a positive number is no limit.
 *
 * A sum for the calendar month, not for the day (owner, 2026-12-01: «там нужно
 * не дневной а ежемесячный» — the modules are sold by the month). A limit
 * stored before that day was a sum per day (`aiDailyBudgetUsd`); until the
 * admin saves a monthly one it reads as thirty of those days, so no
 * organization's AI stops earlier than it did the day before the change.
 */
export function readMonthlyAiLimit(settings: unknown): number | null {
  const stored = settings && typeof settings === "object" ? (settings as Record<string, unknown>) : {}
  const monthly = positive(stored.aiMonthlyBudgetUsd)
  if (monthly !== null) return monthly
  const daily = positive(stored.aiDailyBudgetUsd)
  return daily === null ? null : Math.round(daily * AI_LIMIT_DAYS * 100) / 100
}

/** The UTC calendar month `at` falls in: its first instant, and the first instant of the next. */
export function aiBudgetMonth(at: Date): { start: Date; end: Date } {
  return {
    start: new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), 1)),
    end: new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth() + 1, 1)),
  }
}

// One price table for every metered AI call: src/lib/ai/gateway/pricing.ts.
export { MODEL_PRICING, CACHE_READ_PRICE_FACTOR, CACHE_WRITE_5M_PRICE_FACTOR } from "@/lib/ai/gateway/pricing"

/**
 * Model IDs Anthropic no longer serves. Kept priced, because historical
 * interaction logs reference them and their cost must still add up, but never
 * offered for new configuration and never sent to the API.
 *
 * A retired ID is not a soft failure: the API answers 404 and the whole assistant
 * turn dies. On 2026-08-20 two stored agent configs and this repository's own
 * chat default still pointed at `claude-sonnet-4-20250514`, retired months
 * earlier — verified dead against the live account the same day, along with
 * `claude-sonnet-4-5-20250514` and `claude-sonnet-4-6-20250514`, two IDs that
 * never existed at all.
 */
const RETIRED_AI_MODELS = new Set([
  "claude-sonnet-4-20250514",
  "claude-sonnet-4-5-20250514",
  "claude-sonnet-4-6-20250514",
])

/**
 * Priced and served, but not for an agent: the agents' calls send a temperature and count their
 * answer's tokens without any thinking, and Haiku 5.5 refuses the first with a 400 and spends the
 * second on thinking. It is called only through `src/lib/ai/small-task.ts`.
 */
const NOT_AN_AGENT_MODEL = new Set(["claude-haiku-5-5"])

/** What an un-configured caller gets, and what a retired ID falls back to. */
export const DEFAULT_AI_MODEL = "claude-sonnet-4-6"

/**
 * Allowlist of configurable agent model IDs — a model is valid iff we price it
 * and Anthropic still serves it. Tying the allowlist to MODEL_PRICING keys means
 * an un-priced (typo'd or rogue) model can never be stored, so it can't break
 * the AI call or be metered at the wrong rate. Used by the ai-configs validators.
 */
export const KNOWN_AI_MODELS = Object.keys(MODEL_PRICING)
  // Agents talk through the Claude client; the price table also prices the
  // gateway's other providers, which an agent cannot be configured to.
  .filter((model) => model.startsWith("claude-") && !RETIRED_AI_MODELS.has(model) && !NOT_AN_AGENT_MODEL.has(model))

/**
 * The model to actually call, given whatever a tenant's config happens to hold.
 *
 * Configs outlive model generations. Rather than let a stored ID that Anthropic
 * has since retired take the assistant down, substitute the current default and
 * say so in the log — the tenant keeps a working assistant, and the stale row is
 * visible to whoever cleans it up.
 */
export function resolveAiModel(stored?: string | null, fallback: string = DEFAULT_AI_MODEL): string {
  if (!stored) return fallback
  if (!RETIRED_AI_MODELS.has(stored)) return stored
  console.warn(`[ai] configured model ${stored} is retired; using ${fallback}`)
  return fallback
}

/**
 * Calculate cost in USD for a given model + token usage.
 * Centralised pricing — use this everywhere instead of inline formulas.
 *
 * With prompt caching Anthropic's `input_tokens` is only the uncached rest of
 * the prompt; the cached part comes back separately as read and written
 * tokens. A caller that caches must pass them, or the budget misses that part
 * of the prompt entirely.
 */
export function calculateAiCost(
  model: string,
  inputTokens: number,
  outputTokens: number,
  cache?: { readTokens?: number; writeTokens?: number },
): number {
  return aiCallCostUsd(model, inputTokens, outputTokens, cache)
}

/**
 * Check if organization has remaining AI budget for this month.
 * Sums the (UTC) calendar month's spend in the gateway's journal `ai_usage` —
 * every paid AI call on the platform's key (src/lib/ai/gateway); calls on the
 * organization's own key are its own business at its provider. Until 2026-11-09 it
 * summed AiInteractionLog.costUsd, which only the features that remembered to
 * log wrote, and only for Claude. Until 2026-12-01 the sum and the limit were
 * for the day.
 * Returns { allowed, spent, limit, remaining, resetsAt }; limit and remaining
 * are null when the organization set no limit (`readMonthlyAiLimit`), and then
 * it is always allowed. `resetsAt` is the instant the month turns over.
 */
export async function checkAiBudget(orgId: string, now: Date = new Date()): Promise<{
  allowed: boolean
  spent: number
  limit: number | null
  remaining: number | null
  resetsAt: string
}> {
  const month = aiBudgetMonth(now)

  const [result, resetCarry] = await Promise.all([
    prisma.aiUsage.aggregate({
      where: {
        organizationId: orgId,
        createdAt: { gte: month.start, lt: month.end },
        // The limit guards the platform's key. A call on the organization's
        // own key is paid by the organization at its provider.
        keySource: "platform",
      },
      _sum: { costUsd: true },
    }),
    latestMonitoringResetBudgetCarryForward(prisma, orgId),
  ])

  const spent = (result._sum.costUsd || 0)
    + monitoringResetAiCostCarrySince(resetCarry, month.start)

  const org = await prisma.organization.findUnique({
    where: { id: orgId },
    select: { settings: true },
  })
  // A company on a trial it registered for itself spends no more than the trial's month (lib/trial).
  const limit = trialAiLimit(org?.settings, readMonthlyAiLimit(org?.settings))
  const allowed = limit === null || spent < limit
  if (limit !== null && !allowed) {
    // A month's limit does not come back tomorrow: whoever can raise it is told, once per month
    // per limit (budget-exhausted-notify.ts). Loaded on use, never awaited, never thrown.
    void import("./budget-exhausted-notify")
      .then(({ noteAiBudgetExhausted }) => noteAiBudgetExhausted(orgId, { limit, resetsAt: month.end.toISOString() }))
      .catch(() => {})
  }

  return {
    allowed,
    spent: Math.round(spent * 1000) / 1000,
    limit,
    remaining: limit === null ? null : Math.round(Math.max(0, limit - spent) * 1000) / 1000,
    resetsAt: month.end.toISOString(),
  }
}

/**
 * A6 (Creatio 10X roadmap) — granular AI limits, one level below the monthly USD budget.
 * Stored in Organization.settings.aiLimits (JSON, merged over defaults). Protects
 * against a single flooding customer burning the whole budget: caps replies to one
 * customer in a rolling thirty days, and output tokens per reply.
 *
 * There is no lifetime cap per conversation any more (owner, 2026-12-01: «убрать лимит»).
 * It was 50 AI replies per conversation for ever: a salon's regular client who books,
 * moves and confirms by WhatsApp reached it in a few months, and from then on the
 * booking agent and every other AI path skipped them in silence — no reply, no error,
 * nobody told. A stored `maxRepliesPerConversation` is ignored.
 *
 * The cap on one customer is per thirty days, not per day (owner, the same day: «там
 * нужно не дневной а ежемесячный», and to «какой из двух» — «оба»). The window rolls:
 * a calendar month would hand a flooder a second allowance at midnight on the 1st.
 * A number stored as per-day reads as thirty of those days until the admin saves a
 * monthly one — the same total, so no customer loses the AI earlier than before.
 */
export interface AiGranularLimits {
  /** AI replies to one customer in a rolling thirty days (flooder guard). */
  maxRepliesPerContactPerMonth: number
  /** Hard clamp on max_tokens per generated reply. */
  maxOutputTokens: number
}

/** The per-customer default is what one customer could get before the change: 30 a day, every day. */
export const DEFAULT_AI_LIMITS: AiGranularLimits = {
  maxRepliesPerContactPerMonth: 30 * AI_LIMIT_DAYS,
  maxOutputTokens: 1024,
}

/** The largest per-customer cap an admin may store. */
export const MAX_REPLIES_PER_CONTACT_PER_MONTH = 1000 * AI_LIMIT_DAYS

function intInRange(v: unknown, min: number, max: number): number | null {
  return typeof v === "number" && Number.isInteger(v) && v >= min && v <= max ? v : null
}

/** The limits one organization stored, merged over defaults; junk values fall back to the default. */
export function readAiLimits(settings: unknown): AiGranularLimits {
  const raw = ((settings as Record<string, unknown> | null | undefined) || {}).aiLimits
  const l = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>
  const perDay = intInRange(l.maxRepliesPerContactPerDay, 1, 1000)
  return {
    maxRepliesPerContactPerMonth:
      intInRange(l.maxRepliesPerContactPerMonth, 1, MAX_REPLIES_PER_CONTACT_PER_MONTH)
      ?? (perDay === null ? null : perDay * AI_LIMIT_DAYS)
      ?? DEFAULT_AI_LIMITS.maxRepliesPerContactPerMonth,
    maxOutputTokens: intInRange(l.maxOutputTokens, 64, 4096) ?? DEFAULT_AI_LIMITS.maxOutputTokens,
  }
}

/** Org limits merged over defaults. */
export async function getAiLimits(orgId: string): Promise<AiGranularLimits> {
  const org = await prisma.organization
    .findUnique({ where: { id: orgId }, select: { settings: true } })
    .catch(() => null)
  return readAiLimits(org?.settings)
}

export type AiLimitVerdict =
  | { allowed: true; limits: AiGranularLimits }
  | { allowed: false; limits: AiGranularLimits; reason: "contact_monthly_cap" }

/**
 * Counter check BEFORE generation (a flooding customer must not burn tokens): AI
 * replies to this customer in the last thirty days. The customer is the contact when
 * there is one; otherwise the conversation or the web chat session stands for them,
 * so an anonymous sender is capped too. Fail-open on counter errors — the monthly USD
 * budget above remains the hard backstop.
 */
export async function checkConversationAiLimits(opts: {
  orgId: string
  conversationId?: string | null
  contactId?: string | null
  webChatSessionId?: string | null
  now?: Date
}): Promise<AiLimitVerdict> {
  const limits = await getAiLimits(opts.orgId)
  const windowStart = new Date((opts.now ?? new Date()).getTime() - AI_LIMIT_DAYS * 24 * 60 * 60 * 1000)
  try {
    if (opts.contactId || opts.conversationId) {
      const toCustomer = await prisma.channelMessage.count({
        where: {
          organizationId: opts.orgId,
          ...(opts.contactId ? { contactId: opts.contactId } : { conversationId: opts.conversationId }),
          direction: "outbound",
          metadata: { path: ["aiAutoReply"], equals: true },
          createdAt: { gte: windowStart },
        },
      })
      if (toCustomer >= limits.maxRepliesPerContactPerMonth) return { allowed: false, limits, reason: "contact_monthly_cap" }
    }
    if (opts.webChatSessionId) {
      // aiGenerated filter: the session-open GREETING is also fromRole "bot" but costs
      // no tokens — only real generated replies count against the cap.
      const inSession = await prisma.webChatMessage.count({
        where: {
          organizationId: opts.orgId,
          sessionId: opts.webChatSessionId,
          fromRole: "bot",
          metadata: { path: ["aiGenerated"], equals: true },
          createdAt: { gte: windowStart },
        },
      })
      if (inSession >= limits.maxRepliesPerContactPerMonth) return { allowed: false, limits, reason: "contact_monthly_cap" }
    }
  } catch {
    /* counter failure must not block replies — the USD budget still guards */
  }
  return { allowed: true, limits }
}

/**
 * Check if a specific AI automation feature is enabled for the organization.
 * Features are stored in Organization.features JSON array.
 */
export async function isAiFeatureEnabled(orgId: string, featureName: string): Promise<boolean> {
  const org = await prisma.organization.findUnique({
    where: { id: orgId },
    select: { features: true },
  })

  // Флаги живут в JSON-поле и на проде встречались ЗАПАКОВАННЫМИ в строку
  // (brandprotection, 2026-08-03: список внутри строки). Узкая проверка
  // `Array.isArray` отвечала на это «выключено» — и вся автоматика ИИ у
  // тенанта молча останавливалась, а крон рапортовал «ноль действий», что
  // читается как «нечего делать». Разбор обеих форм уже есть в проекте.
  return featureFlagsToArray(org?.features).includes(featureName)
}

/**
 * Guard function: checks both feature flag AND budget before running an AI automation.
 * Returns { proceed: true } or { proceed: false, reason: string }.
 */
export async function canRunAiAutomation(
  orgId: string,
  featureName: string,
): Promise<{ proceed: boolean; reason?: string }> {
  const enabled = await isAiFeatureEnabled(orgId, featureName)
  if (!enabled) {
    return { proceed: false, reason: `Feature "${featureName}" is not enabled` }
  }

  const budget = await checkAiBudget(orgId)
  if (!budget.allowed) {
    return { proceed: false, reason: `Monthly AI budget exceeded: $${budget.spent}/$${budget.limit}` }
  }

  return { proceed: true }
}
