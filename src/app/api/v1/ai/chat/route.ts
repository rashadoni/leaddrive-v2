import { NextResponse } from "next/server"
import { withRlsAuth } from "@/lib/with-rls"
import { prisma } from "@/lib/prisma"
import type Anthropic from "@anthropic-ai/sdk"
import { anthropicAccess, aiUnavailableText, isAiUnavailable } from "@/lib/ai/gateway"
import { ModelStreamStalledError, streamRoundGuarded } from "@/lib/ai/model-stream-guard"
import { calculateAiCost } from "@/lib/ai/budget"
import { checkRateLimit, RATE_LIMIT_CONFIG } from "@/lib/rate-limit"
import { earlierFigures, markUncheckedNumbers, uncheckedNumbers } from "@/lib/ai/number-check"
import { DAVINCI_FALLBACK_MODEL, DAVINCI_MODEL, davinciRoundModel, refusesRequestShape } from "@/lib/ai/davinci-model"
import { jevRoute, toolsForRoute } from "@/lib/ai/jev-router"
import { COUNT_RECORDS_TOOL, countEntityModule, executeCountRecords } from "@/lib/ai/count-records"
import { ACTIVITIES_TOOL, RECORD_HISTORY_TOOL, executeActivities, executeRecordHistory, historyEntityModule } from "@/lib/ai/record-history"
import { TOOL_META, filterToolsByTenantModules, getEnabledTools, type RiskLevel } from "@/lib/ai/tools"
import { READ_TOOLS, READ_TOOL_MODULE, READ_TOOL_PERMISSION, type ReadResultData } from "@/lib/ai/read-tools"
import { VOICE_SUMMARY_TOOLS, type VoiceToolName } from "@/lib/ai/voice/read-tools"
import { voiceTools } from "@/lib/ai/voice/realtime-tool-contract"
import { executeVoiceReadTool } from "@/lib/ai/voice/execute-read-tool"
import { getOrgModuleContext } from "@/lib/api-auth"
import { moduleContextForUser } from "@/lib/user-module-access"
import { hasModule } from "@/lib/modules"
import { executeTool } from "@/lib/ai/tool-executor"
import { predictDealWin } from "@/lib/ai/predictive"
import { generateNextBestActions } from "@/lib/ai/next-best-action"
import { routeToAgent } from "@/lib/ai/agent-router"
import { PiiMasker } from "@/lib/ai/pii-masker"
import { LiveReply, sseFrame } from "@/lib/ai/chat-live-reply"
import { startChatTiming } from "@/lib/ai/chat-timing"
import { cachedSystemPrompt, roundUsage, withCachedTail } from "@/lib/ai/chat-prompt-cache"
import { isPhoneRestrictedPrincipal } from "@/lib/customer-phone-privacy"
import { dateInputValueInTimezone } from "@/lib/timezone"
import {
  CHAT_ANALYTICS_TOOLS,
  chatAnalyticsInputMatchesRequest,
  hasMixedChatAnalyticsIntent,
  isChatAnalyticsToolName,
  messageCarriesExplicitPeriod,
  requiredChatAnalyticsTool,
} from "@/lib/ai/chat-analytics-tools"
import {
  executeChatAnalyticsTool,
  loadChatAnalyticsTimezone,
} from "@/lib/ai/chat-analytics-executor"
import { localizedSectionTitle, renderChatAnalyticsEvidence } from "@/lib/ai/chat-analytics-renderer"
import { STAFF_CHAT_LOG } from "@/lib/ai/interaction-log"
import { RecordLinks, recordName } from "@/lib/ai/record-links"
import { analyticsFamily, namedRecords, periodRecordLines, recordFamilies, sectionLinks, type RecordReader, type SectionKey, type SectionLink } from "@/lib/ai/chat-records"
import { recordRoute } from "@/lib/ai/voice/record-types"
import { VOICE_SECTIONS } from "@/lib/ai/voice/sections"
import { replyLocale } from "@/lib/ai/reply-language"
import { isConversationId, keepTurn, type StoredAnswer } from "@/lib/ai/conversations"
import { ADVISORY_GROUNDING_RULES, advisoryGroundingTool } from "@/lib/ai/chat-advisory"
import {
  CURRENT_STATE_GROUNDING_RULES,
  currentStateGrounding,
  currentStateInputMatches,
  type CurrentStateGrounding,
} from "@/lib/ai/chat-current-state"
import { canRead } from "@/lib/permissions"
import {
  isManagerOrAbove,
  COMPANY_LEGAL_NAME,
  COMPANY_LEGAL_ADDRESS,
} from "@/lib/constants"
import { applyRecordFilter } from "@/lib/sharing-rules"

const MAX_TOOL_ROUNDS = 5
/** Room for an answer that names its records with links; only what is written is paid for. */
const ANSWER_TOKENS = 2048

function analyticsUnavailableReply(locale: unknown): string {
  if (locale === "az") return "CRM məlumatlarını təsdiqləyə bilmədim. Yoxlanmış rəqəm olmadan təxmin verməyəcəyəm."
  if (locale === "en") return "I could not verify the CRM data. I will not estimate a number without verified evidence."
  return "Не удалось проверить данные CRM. Я не буду оценивать или придумывать число без подтверждённых данных."
}

function analyticsPeriodNeededReply(locale: unknown): string {
  if (locale === "az") return "Bu sual keçmiş hadisə barədədir, ona görə dövr lazımdır. Hansı dövrü götürüm — bu gün, bu həftə, bu ay, yoxsa konkret tarixlər?"
  if (locale === "en") return "That question is about past events, so it needs a period. Which one should I use — today, this week, this month, or exact dates?"
  return "Этот вопрос о прошедших событиях, поэтому нужен период. Какой взять — сегодня, эта неделя, этот месяц или конкретные даты?"
}

/**
 * What the model reads when it reaches for a verified report the question did
 * not ask for. Such a call is always refused (the evidence path only accepts
 * the tool the server itself bound to the message), and until 2026-11-26 that
 * refusal ended the turn: "Hansı sövdələşmələrimiz var" in Fanumsec got "CRM
 * məlumatlarını təsdiqləyə bilmədim" with list_deals sitting unused beside it.
 * Now the model is told to read the records instead and answer from them.
 */
const UNREQUESTED_ANALYTICS_GUIDANCE =
  "Not used for this question: the verified period report, ranking, KPI arena and section guide answer only "
  + "questions that ask for a figure over a period, a ranking, or what a CRM section is, and this question is none "
  + "of those. Do not answer it from this tool. Read the records with the other read tools (list_*, find_record, "
  + "read_record, the summaries) and answer from what they return. If none of them covers what the user asked, "
  + "say plainly that you cannot see that data - never estimate."

function splitAnalyticsQuestionReply(locale: unknown): string {
  if (locale === "az") return "Dəqiq cavab üçün bölmə izahını və hesabat sualını ayrı-ayrılıqda göndərin."
  if (locale === "en") return "For a verified answer, ask the section-help question and the reporting question separately."
  return "Чтобы ответ был проверяемым, задайте отдельно вопрос о разделе и отдельно вопрос по отчёту."
}

type ChatHistoryEntry = {
  role?: unknown
  content?: unknown
}

type AiToolAction = {
  tool: string
  input: unknown
  status: "pending_approval" | "executed" | "failed"
  pendingActionId?: string
  result?: unknown
  error?: string
  riskLevel: RiskLevel
}

export const POST = withRlsAuth("ai", "read", async (req, session) => {
  const { orgId, userId } = session
  // Prep, first word and total of this turn, into the log (cold start after
  // a deploy: src/lib/ai/chat-timing.ts).
  const timing = startChatTiming()

  const aiLimitKey = `ai:${orgId}`
  if (!checkRateLimit(aiLimitKey, RATE_LIMIT_CONFIG.ai)) {
    return NextResponse.json({ error: "Too many Da Vinci requests. Please try again later." }, { status: 429 })
  }

  const { message, context, history, locale: screenLocale, previousAgentId, sessionId, stream, conversationId } = await req.json()
  if (!message) return NextResponse.json({ error: "Message required" }, { status: 400 })
  const askedAt = new Date()
  // The language of the question, not of the screen (src/lib/ai/reply-language.ts).
  const locale = replyLocale(message, history, screenLocale)

  // The organization's key (or the platform's) and its AI budget, read while
  // the turn is prepared (src/lib/ai/gateway). A refusal is answered in words.
  const clientAccess = anthropicAccess(orgId, "davinci-chat")
  clientAccess.catch(() => {})

  // The answer streams (src/lib/ai/chat-live-reply.ts) only when the panel
  // asks for it and nothing has to inspect the whole reply first: for a user
  // whose customer phones are hidden, withCustomerPhonePrivacy masks phones in
  // the JSON body and refuses any other response, so that user keeps the
  // single JSON answer.
  const phonesHidden = isPhoneRestrictedPrincipal(session) && session.hideCustomerPhoneForOperators === true
  if (stream === true && !phonesHidden) {
    const encoder = new TextEncoder()
    const pending: string[] = []
    let controllerRef: ReadableStreamDefaultController<Uint8Array> | null = null
    const push = (event: Parameters<typeof sseFrame>[0]) => {
      const frame = sseFrame(event)
      if (!controllerRef) { pending.push(frame); return }
      try { controllerRef.enqueue(encoder.encode(frame)) } catch { /* reader went away */ }
    }
    // Started here, inside the request's tenant scope, so every query of the
    // turn keeps its RLS context (src/lib/rls-context.ts).
    const result = answerAndKeep((unmask) => new LiveReply(push, unmask))
    void result.then((response) => timing.finish(response.status, true), () => timing.finish(500, true))
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controllerRef = controller
        for (const frame of pending.splice(0)) controller.enqueue(encoder.encode(frame))
        void result.then(async (response) => {
          const json = await response.json().catch(() => ({ error: "Da Vinci request failed" }))
          push({ type: "done", status: response.status, body: json })
        }).finally(() => {
          try { controller.close() } catch { /* already closed */ }
        })
      },
    })
    return new Response(body, {
      headers: {
        "content-type": "text/event-stream; charset=utf-8",
        "cache-control": "no-cache, no-store",
        // nginx would otherwise hold the whole answer in its buffer.
        "x-accel-buffering": "no",
      },
    })
  }
  const reply = await answerAndKeep(null)
  timing.firstText()
  timing.finish(reply.status, false)
  return reply

  // The panel names the conversation: the question and its answer are kept in it, whether or not the panel is still
  // open by then (src/lib/ai/conversations.ts). An answer that could not be kept is still an answer.
  async function answerAndKeep(openLive: Parameters<typeof answer>[0]): Promise<NextResponse> {
    const response = await answer(openLive)
    if (!response.ok || !userId || !isConversationId(conversationId) || typeof message !== "string") return response
    const body = await response.json() as { success?: boolean; data?: StoredAnswer & Record<string, unknown> }
    if (typeof body.data?.reply === "string") {
      try {
        const conversation = await keepTurn({ orgId, userId }, { conversationId, question: message, askedAt, answer: body.data })
        if (conversation) body.data.conversation = conversation
      } catch (error) {
        console.error("[davinci] the conversation was not kept:", error instanceof Error ? error.message : "unknown error")
      }
    }
    return NextResponse.json(body, { status: response.status })
  }

  // Context enrichment: deal prediction + next actions when on deal page.
  async function dealInsightsContext(orgRead: ReturnType<typeof getOrgModuleContext>): Promise<string> {
    const dealPageMatch = context?.url?.match(/\/deals\/([^/]+)/)
    if (!dealPageMatch) return ""
    const orgCtx = moduleContextForUser(await orgRead, session)
    if (canRead(session.role, "deals") && hasModule(orgCtx, "sales")) {
      try {
        const visibleDealWhere = await applyRecordFilter(
          orgId,
          userId,
          session.role,
          "deal",
          { id: dealPageMatch[1], organizationId: orgId },
        )
        const visibleDeal = await prisma.deal.findFirst({
          where: visibleDealWhere,
          select: { id: true },
        })
        if (!visibleDeal) throw new Error("Deal is not visible to this user")
        const [prediction, nextActions] = await Promise.all([
          predictDealWin(visibleDeal.id, orgId),
          generateNextBestActions(orgId, userId, 3, {
            role: session.role,
            deals: canRead(session.role, "deals") && hasModule(orgCtx, "sales"),
            leads: canRead(session.role, "leads") && hasModule(orgCtx, "sales"),
            tasks: canRead(session.role, "tasks") && hasModule(orgCtx, "crm"),
            tickets: canRead(session.role, "tickets") && hasModule(orgCtx, "support"),
          }),
        ])
        return `\n\nAI Insights for current deal:
- Win Probability: ${prediction.winProbability}% (confidence: ${prediction.confidence}%)
- Risk Factors: ${prediction.riskFactors.join(", ") || "none"}
- Recommended Actions: ${nextActions.map(a => a.titleKey).join("; ") || "none"}`
      } catch { /* ignore enrichment errors */ }
    }
    return ""
  }


  async function answer(openLive: ((unmask: (text: string) => string) => LiveReply) | null): Promise<NextResponse> {
  try {
    // One clock for the whole turn: period boundaries, prompt context and tool
    // evidence cannot drift across midnight while the model is thinking.
    const requestNow = new Date()
    const langMap: Record<string, string> = {
      az: "Azerbaijani (Azərbaycan dili)",
      ru: "Russian (Русский)",
      en: "English",
    }
    const forceLang = langMap[locale]
    const analyticsCandidate = requiredChatAnalyticsTool(String(message))
    // "How many leads do we have" is a state question, and the period report
    // it would otherwise be forced onto refuses every message without a
    // parsable window. Ground those on the snapshot tool that can actually
    // answer them; only the period-report class is ever intercepted, so
    // rankings and section help keep their existing verified paths.
    const stateGrounding = analyticsCandidate === null || analyticsCandidate === "get_crm_period_report"
      ? currentStateGrounding(String(message))
      : null
    const requiredAnalyticsTool = stateGrounding ? null : analyticsCandidate
    // Advice grounds on read tools, never on the analytics evidence path: the
    // deterministic renderer would replace the advice with a number template.
    const advisoryTool = requiredAnalyticsTool || stateGrounding
      ? null
      : advisoryGroundingTool(String(message))
    if (hasMixedChatAnalyticsIntent(String(message))) {
      return NextResponse.json({
        success: true,
        data: {
          reply: splitAnalyticsQuestionReply(locale),
          queryError: "Ask one verified analytics question at a time.",
        },
      })
    }

    // Reads that do not depend on which agent answers start now and run while
    // the agent is picked, instead of one after another (each is a database
    // round trip in front of the answer's first word).
    const orgModulesRead = getOrgModuleContext(orgId)
    const timezoneRead = loadChatAnalyticsTimezone(orgId, userId).then(
      (timezone) => ({ ok: true as const, timezone }),
      (error: unknown) => ({ ok: false as const, error }),
    )
    // Jev guesses which kind of tool answers; awaited only where the tools are chosen.
    const routeRead = jevRoute(String(message))
    const knownNamesRead = Promise.all([
      prisma.contact.findMany({ where: { organizationId: orgId }, select: { fullName: true }, take: 200 }),
      prisma.company.findMany({ where: { organizationId: orgId }, select: { name: true }, take: 100 }),
    ]).catch(() => null)
    // A failed read is handled where it is used; never an unhandled rejection.
    orgModulesRead.catch(() => {})
    // Deal insights depend on the page and the org, not on the agent: they
    // are read while the agent is picked instead of after it.
    const insightsRead = dealInsightsContext(orgModulesRead).then((text) => {
      timing.mark("insights")
      return text
    }, () => "")

    // Multi-agent routing: classify intent and find best agent
    const { agent: agentConfig, intent, confidence, classified, isHandoff } = await routeToAgent(
      orgId, message, previousAgentId
    )
    timing.mark("routed")
    timing.classified(classified)
    const client = (await clientAccess)(agentConfig?.id)

    // Record handoff if agent changed
    if (isHandoff && previousAgentId && agentConfig) {
      try {
        await prisma.agentHandoff.create({
          data: {
            organizationId: orgId,
            sessionId: sessionId ?? crypto.randomUUID(),
            fromAgentId: previousAgentId,
            toAgentId: agentConfig.id,
            reason: `Intent: ${intent} (confidence: ${confidence})`,
            context: {},
          },
        })
      } catch { /* ignore handoff logging errors */ }
    }

    // Da Vinci reads the CRM in every organization (owner, 2026-11-26: "Да,
    // для всех"). Until then the read tools reached the model only behind the
    // `ai_smart_search` flag, which no screen could set: on the day it was
    // dropped Fanumsec and Zeytun Pharma had asked 45 questions in a month
    // with no tool that could see a single record. What still decides who may
    // read what: the role (below), the paid module and the role matrix per
    // tool, hidden fields, and RLS - all checked again by the executors.
    const orgCtx = moduleContextForUser(await orgModulesRead, session)
    // The record lists (list_*) are narrowed to what each person's own screen
    // shows - sharing rules, board access, hidden fields (read-tool-executor's
    // `visibleWhere`) - so every role that may read an entity gets its list.
    // The summaries and record cards still count across the whole organization
    // without those rules, so they stay with managers and above: a salesperson
    // would otherwise hear other people's deals.
    const crmReadsOffered = isManagerOrAbove(session.role)
    let analyticsTimezone: string
    const timezone = await timezoneRead
    if (timezone.ok) {
      analyticsTimezone = timezone.timezone
    } else {
      const error = timezone.error
      console.error("[chat-analytics] timezone lookup failed", error instanceof Error ? error.message : "unknown error")
      if (requiredAnalyticsTool) {
        return NextResponse.json({
          success: true,
          data: {
            reply: analyticsUnavailableReply(locale),
            queryError: "Verified CRM analytics are unavailable.",
            agentId: agentConfig?.id,
            agentName: agentConfig?.configName,
            agentType: agentConfig?.agentType,
            intent,
          },
        })
      }
      throw error
    }
    timing.mark("read")
    const localDate = dateInputValueInTimezone(requestNow, analyticsTimezone)

    // The routed agent's own tools were write actions; Da Vinci offers none (below).
    let tools = getEnabledTools([])
    // Da Vinci only reads (owner, 2026-12-15, «Да, по рекомендациям»: no change to any data at this stage). No write
    // action is offered, whatever the agent's own settings list, and one the model names anyway is refused below,
    // before any card or record. Reading is not a per-agent setting: the lists the caller's role and the tenant's
    // modules allow are added here, on any agent. Tenant scoping still holds (RLS + organizationId in every builder).
    tools = []
    const allowedReadTools = READ_TOOLS.filter((t) => {
      const mod = READ_TOOL_MODULE[t.name]
      const permission = READ_TOOL_PERMISSION[t.name]
      return Boolean(permission && canRead(session.role, permission))
        && (!mod || hasModule(orgCtx, mod))
    })
    tools = [...tools, ...allowedReadTools]
    // count_records counts only what the same person's lists show: offered when one of its entities is.
    // record_history and list_activities read only a record the same person may open (their own list's rule).
    if (allowedReadTools.length > 0) tools = [...tools, COUNT_RECORDS_TOOL, RECORD_HISTORY_TOOL, ACTIVITIES_TOOL]
    // The voice assistant's read tools, verbatim. For months the two surfaces
    // answered the same question differently because they had different tools;
    // now chat carries the voice set - briefings, pipeline, overdue, workload,
    // find_record and read_record (deal cards with MEDDPICC, cashback and
    // competitors) - executed by the same shared executor with the same module,
    // role and hidden-field gates. Two are deliberately absent: period sales
    // stay on get_crm_period_report (chat's timezone-forced evidence path),
    // and section guides stay on explain_crm_section.
    const voiceChatToolNames = (VOICE_SUMMARY_TOOLS as readonly string[]).filter(
      (name) => name !== "get_sales_in_period" && name !== "explain_section",
    )
    // The attendance summary is the exception: the attendance report narrows
    // the employees to the ones this person may see (HR with the grant: all;
    // a manager: their own people), so it goes to everyone who may open
    // Personnel, HR included whatever their role. The executor checks the rest.
    const attendanceOffered = canRead(session.role, "mtm") && hasModule(orgCtx, "mtm")
    const voiceChatOffered = (name: string) => voiceChatToolNames.includes(name)
      && (crmReadsOffered || (name === "get_attendance_summary" && attendanceOffered))
    const voiceChatTools = crmReadsOffered || attendanceOffered
      ? voiceTools(undefined, forceLang === "Russian" ? "ru" : forceLang === "English" ? "en" : "az")
          .filter((t) => voiceChatOffered(t.name))
          .map((t) => ({ name: t.name, description: t.description, input_schema: t.parameters }))
      : []

    tools = filterToolsByTenantModules(tools, orgCtx)
    // Deterministic reports/rankings/section help are part of Da Vinci itself,
    // not the hidden Smart Search rollout flag. Each executor call still checks
    // the caller's role and the metric's paid module before touching data.
    tools = [...tools, ...CHAT_ANALYTICS_TOOLS, ...(voiceChatTools as typeof tools)]
    // A question the server binds to an evidence tool keeps every tool; otherwise a sure Jev narrows the choice.
    // A state or advisory question is grounded on its own snapshot tool: narrowing must not take that tool away (live
    // check 2026-12-15: «open tickets» and «leads by source» lost theirs and were refused as unverifiable).
    const routed = requiredAnalyticsTool || stateGrounding || advisoryTool ? null : await routeRead
    tools = toolsForRoute(tools, routed)

    const aiInsightsContext = await insightsRead

    const agentName = agentConfig?.configName || "Da Vinci"
    const agentSystemPrompt = agentConfig?.systemPrompt ? `${agentConfig.systemPrompt}\n\n` : ""
    // Two parts, in this order, for the prompt cache
    // (src/lib/ai/chat-prompt-cache.ts). The rules depend only on the agent and
    // the locale and are read back from the cache by the next question; the
    // page, the clock and the deal insights change with every request and go
    // after them. Nothing per-request may be added to `stableSystemPrompt`.
    const stableSystemPrompt = `${agentSystemPrompt}You are ${agentName} — an intelligent CRM assistant (type: ${agentConfig?.agentType || "general"}) for LeadDrive, a CRM platform built by ${COMPANY_LEGAL_NAME} in ${COMPANY_LEGAL_ADDRESS}.

CRITICAL RULE #1: The user wrote in ${forceLang}, so respond in ${forceLang} — whatever language the interface, the CRM records, the tool results or your earlier answers are in. The only exception: the user's latest message is itself clearly written in some other language; then respond in that language.

Rules:
- Be concise and actionable
- Open with the answer itself in one or two sentences. Add short sections only when there is more to say: a bold heading line, then bullets like "- **Label:** value". Use a table only to compare three or more rows; say one or two rows in words. No emoji, no "---" separators, no title above the answer. When the data shows something stuck or overdue, end with what needs attention and the next step
- Reference specific data when possible
- Name the records, not only the totals. Tools return rows with a "link" mark such as r3 (in "byName", in "rows", in "matches"): the answer names the three to six that matter most and says about each what a person needs to act - the client, the amount, who is responsible, what is wrong and for how long. An owner of null means nobody is responsible: say so. These rows are a selection - the totals come from the summary, never from counting them
- Write the name of every record you mention as a link with its own mark: the name itself in the brackets, [name](r3), never [r3](r3) or a mark after the name. Never write a mark any other way, never make one up, never write an address or an id
- Format numbers with locale formatting
- You only read the CRM: you cannot create, change or send anything. When asked to, say in one sentence that it is done on the CRM's own screen, and name the screen
- A value in square brackets made of a capital word and a number is a real name, company or contact hidden from you; write it as it is and never call it a placeholder or comment on it
- Never mention tools, tool results, marks or field names; write dates as people do (18 dekabr / 18 декабря / 18 December) and statuses in words
- For HOW MANY / HOW MUCH about records as they stand now (open deals, overdue tasks or invoices, leads by source, deals by stage), call count_records; for what happened to one record, record_history; for calls, e-mails and meetings, list_activities
- When the user asks to SEE / LIST / FIND / FILTER records (invoices, deals, tasks, tickets, contacts), call the matching list_* read tool with ONLY the supported filter fields. After it returns, give a SHORT summary (counts, the notable ones by name) — do NOT re-print every row; a results table is shown to the user separately
- If a list_* tool returns "Invalid filter", do not invent field names — ask the user to clarify what they meant
- For HOW MANY / REPORT / STATISTICS / TODAY / WEEK / MONTH / CUSTOM DATE questions, call get_crm_period_report. For WHO DID MOST/LEAST/TOP/BOTTOM, call get_crm_ranking or get_kpi_arena. For questions about a CRM section, call explain_crm_section
- Period semantics are exact: "за неделю/last week period" = rolling last_7_days; "за месяц/last month period" = rolling last_30_days; "на этой неделе/this week" = this_week; "в этом месяце/this month" = this_month; custom dateFrom/dateTo are inclusive local calendar dates
- NEVER state a tenant-specific count, amount, percentage, ranking, trend, or date-bounded fact unless a successful read/analytics tool in THIS turn returned it. Never estimate, round into a range, extrapolate from the all-time snapshot, or reuse a number from chat history
- Answer like a colleague, not a report generator: lead with the number and the period in plain words ("В июле выиграно 12 сделок на 84 000 AZN"), then one short sentence of caveats if any exist. Translate every coverage caveat into plain language the user's own terms ("у 89 выигранных сделок нет даты перехода, они не вошли в этот период"). NEVER mention internal identifiers, database fields, table or model names (PipelineStageTransition, transitionedAt, transitionType and the like) - the user has no idea what they are and should never need to. If the tool fails or says data is unavailable, say so explicitly and give NO number
${ADVISORY_GROUNDING_RULES}
${CURRENT_STATE_GROUNDING_RULES}
- For a briefing, pipeline, overdue, workload, quotes, inbox, leads, marketing, forecast or boards question, call the matching get_*_summary tool. To answer about ONE record's contents - a deal's MEDDPICC, a contact's cashback, competitors, an invoice - call find_record first, then read_record with the returned id. Null fields are genuinely empty: say the field is not filled in, never guess. Never read record ids aloud or print them
- For section help, translate or concisely paraphrase only the verified explain_crm_section guide into ${forceLang}; do not add product behavior that is absent from the guide
- Use AI insights context below to proactively suggest relevant actions`
    const requestSystemPrompt = `Current page: ${context?.url || "unknown"} (${context?.title || ""})
Reporting clock: ${requestNow.toISOString()} (local date ${localDate || "unknown"}, timezone ${analyticsTimezone})${aiInsightsContext}`

    const historyEntries: ChatHistoryEntry[] = Array.isArray(history) ? history : []
    const messages: Anthropic.MessageParam[] = [
      ...historyEntries.map((h) => ({
        role: h.role === "assistant" ? "assistant" as const : "user" as const,
        content: typeof h.content === "string" ? h.content : "",
      })),
      { role: "user", content: message },
    ]

    const start = Date.now()
    let totalInputTokens = 0
    let totalCacheReadTokens = 0
    let totalCacheWriteTokens = 0
    let totalOutputTokens = 0
    const allActions: AiToolAction[] = []
    let queryResult: ReadResultData | undefined
    let queryError: string | undefined
    let textReply = ""
    const toolsCalled: string[] = []
    let numericAnalyticsAttempted = false
    let guideAnalyticsAttempted = false
    let latestNumericEvidence: Record<string, unknown> | undefined
    let latestGuideEvidence: Record<string, unknown> | undefined
    let latestNumericError: string | undefined
    let latestGuideError: string | undefined
    let stateEvidenceObserved = false
    // A verified report the question did not ask for was refused, and whether
    // the model then read anything real decides if its prose may stand.
    let unrequestedAnalyticsRefused = false
    let readEvidenceObserved = false
    // Records named in the answer, and the sections they come from (src/lib/ai/chat-records.ts).
    const links = new RecordLinks(historyEntries.map((h) => (typeof h.content === "string" ? h.content : "")).join("\n"))
    const reader: RecordReader = { orgId, userId, role: session.role, org: orgCtx, timezone: analyticsTimezone, now: requestNow, links }
    const families: SectionKey[] = []
    // Everything the tools told the model this turn: a figure of the answer outside it is marked unchecked.
    const evidence: string[] = []
    let guideLink: SectionLink | undefined

    // PII masking — load known names from CRM, mask messages + system prompt
    const piiMasker = new PiiMasker()
    const knownNames = await knownNamesRead
    timing.mark("names")
    if (knownNames) {
      const [contacts, companies]: [Array<{ fullName: string | null }>, Array<{ name: string | null }>] = knownNames
      piiMasker.addKnownNames(contacts.map((c) => c.fullName).filter((name): name is string => Boolean(name)))
      piiMasker.addKnownCompanies(companies.map((c) => c.name).filter((name): name is string => Boolean(name)))
    } /* else non-critical: the turn goes on without known names */

    // The stable part is masked first, so its placeholders depend only on its
    // own text and the org's known names, never on this request's page or
    // question: the cached prefix stays byte-identical between questions.
    const maskedSystemPrompt = cachedSystemPrompt(
      piiMasker.mask(stableSystemPrompt),
      piiMasker.mask(requestSystemPrompt),
    )
    let currentMessages: Anthropic.MessageParam[] = messages.map((m) => ({
      ...m,
      content: typeof m.content === "string" ? piiMasker.mask(m.content) : m.content,
    }))
    const configuredMaxRounds = agentConfig?.maxToolRounds || MAX_TOOL_ROUNDS
    // A forced evidence call needs one round for tool_use and one round for the
    // model to observe tool_result. The deterministic renderer below remains
    // the final authority, but a one-round agent config must not cut the loop.
    // The advisory ground exists only when the read tools are exposed (smart
    // search flag + manager role); for everyone else the prompt rules alone
    // apply and the model must say its advice is general.
    const advisoryForcedTool = advisoryTool && tools.some((t) => t.name === advisoryTool) ? advisoryTool : null
    // A state question is only grounded when its tool is actually exposed to
    // this caller. When Smart Search is off, or the role or module gate hides
    // the tool, the question falls back to the ordinary un-grounded answer
    // rather than being force-called into a tool that does not exist.
    const stateForced: CurrentStateGrounding | null = stateGrounding
      && tools.some((t) => t.name === stateGrounding.tool)
      ? stateGrounding
      : null
    const groundedForcedTool = stateForced?.tool ?? advisoryForcedTool
    const maxRounds = requiredAnalyticsTool || groundedForcedTool
      ? Math.max(2, configuredMaxRounds)
      : configuredMaxRounds
    // Forced evidence turns are never streamed: their answer is the verified
    // rendering, not the model's prose.
    const live = openLive && !requiredAnalyticsTool && !groundedForcedTool && !stateGrounding
      ? openLive((text) => piiMasker.unmask(text))
      : null
    let roundModel = DAVINCI_MODEL
    for (let round = 0; round < maxRounds; round++) {
      const roundParams: Anthropic.MessageCreateParamsNonStreaming = {
        ...(davinciRoundModel(roundModel) as { model: string }),
        max_tokens: Math.max(agentConfig?.maxTokens || 0, ANSWER_TOKENS),
        system: maskedSystemPrompt,
        tools: tools.length > 0 ? tools : undefined,
        messages: withCachedTail(currentMessages),
        ...(round === 0 && (requiredAnalyticsTool || groundedForcedTool)
          ? { tool_choice: { type: "tool" as const, name: (requiredAnalyticsTool || groundedForcedTool)! } }
          : {}),
      }
      let response!: Anthropic.Message
      timing.modelCall()
      const ask = async (params: Anthropic.MessageCreateParamsNonStreaming): Promise<Anthropic.Message> => {
        if (!live) return client.messages.create(params)
        live.startRound()
        // A stream that goes silent is cut off and asked once more
        // (src/lib/ai/model-stream-guard.ts).
        const liveRound = live
        return streamRoundGuarded({
          open: () => client.messages.stream(params),
          onEvent: (event: Anthropic.MessageStreamEvent) => {
            if (event.type === "content_block_start" && event.content_block.type === "tool_use") liveRound.toolUse()
            else if (event.type === "content_block_delta" && event.delta.type === "text_delta") {
              timing.firstText()
              liveRound.text(event.delta.text)
            }
          },
          onRetry: () => liveRound.restartRound(),
          onStall: (attempt) => console.warn(JSON.stringify({ evt: "ai_model_stall", attempt, round, model: params.model })),
        })
      }
      try {
        response = await ask(roundParams)
      } catch (error) {
        if (roundModel !== DAVINCI_MODEL || !refusesRequestShape(error)) throw error
        // Anthropic refused Haiku this request: the turn goes on, on the model it ran before (lib/ai/davinci-model.ts).
        console.warn(JSON.stringify({ evt: "davinci_model_fallback", round, from: roundModel, to: DAVINCI_FALLBACK_MODEL }))
        roundModel = DAVINCI_FALLBACK_MODEL
        const { thinking: _haikuOnly, ...shared } = roundParams as Anthropic.MessageCreateParamsNonStreaming & { thinking?: unknown }
        response = await ask({ ...shared, ...(davinciRoundModel(roundModel) as { model: string }) })
      }

      const usage = roundUsage(response.usage)
      timing.usage(usage)
      totalInputTokens += usage.inputTokens
      totalCacheReadTokens += usage.cacheReadTokens
      totalCacheWriteTokens += usage.cacheWriteTokens
      totalOutputTokens += usage.outputTokens

      // Collect text blocks
      for (const block of response.content) {
        if (block.type === "text") {
          textReply += block.text
        }
      }

      // Check for tool_use blocks
      const toolUseBlocks = response.content.filter((b): b is Anthropic.ToolUseBlock => b.type === "tool_use")

      if (toolUseBlocks.length === 0) {
        // No more tool calls, done
        break
      }

      // Execute tools and build tool_result messages
      const toolResults: Anthropic.ToolResultBlockParam[] = []

      for (const toolBlock of toolUseBlocks) {
        const isAnalyticsTool = isChatAnalyticsToolName(toolBlock.name)
        const isGuideTool = toolBlock.name === "explain_crm_section"
        // The evidence path accepts only the tool the server bound to the
        // message; with nothing bound, every analytics call is refused. That
        // refusal is guidance for the model, not the end of the turn.
        const unrequestedAnalytics = isAnalyticsTool && !requiredAnalyticsTool
        if (isAnalyticsTool) {
          // From here the answer is decided in `done`: the verified rendering,
          // or - after an unrequested call - prose only if it read real data.
          live?.stop()
          if (unrequestedAnalytics) unrequestedAnalyticsRefused = true
          else if (isGuideTool) guideAnalyticsAttempted = true
          else numericAnalyticsAttempted = true
        }
        const meta = isAnalyticsTool
          ? { riskLevel: "low" as const, category: "analytics", requiresApproval: false }
          : TOOL_META[toolBlock.name]
        toolsCalled.push(toolBlock.name)

        const analyticsInputMismatch = Boolean(
          isAnalyticsTool
          && (
            !requiredAnalyticsTool
            || requiredAnalyticsTool !== toolBlock.name
            || !chatAnalyticsInputMatchesRequest(
              String(message),
              toolBlock.name,
              toolBlock.input as Record<string, unknown>,
              localDate,
            )
          ),
        )
        if (unrequestedAnalytics) {
          toolResults.push({
            type: "tool_result",
            tool_use_id: toolBlock.id,
            content: JSON.stringify({ success: false, error: UNREQUESTED_ANALYTICS_GUIDANCE }),
            is_error: true,
          })
          continue
        }
        // Only a tool this caller was offered runs: a name the model produced
        // for a summary it was not given (a salesperson naming the pipeline)
        // falls through to the ordinary unknown-tool path.
        if (toolBlock.name === COUNT_RECORDS_TOOL.name) {
          const entity = String((toolBlock.input as { entity?: unknown } | null)?.entity ?? "")
          const entityModule = countEntityModule(entity as never)
          const counted = entityModule && !hasModule(orgCtx, entityModule)
            ? { success: false, error: `The ${entityModule} module is not enabled for this organization.` }
            : await executeCountRecords(toolBlock.input, { orgId, userId, role: session.role, timezone: analyticsTimezone, now: requestNow, locale })
          if (counted.success) {
            readEvidenceObserved = true
            // A count by the CRM's own rules is evidence for a question about the state of things too.
            if (stateGrounding) stateEvidenceObserved = true
            families.push(entity as SectionKey)
          }
          toolResults.push({ type: "tool_result", tool_use_id: toolBlock.id, content: piiMasker.mask(JSON.stringify(counted)), ...(counted.success ? {} : { is_error: true }) })
          continue
        }
        if (toolBlock.name === RECORD_HISTORY_TOOL.name || toolBlock.name === ACTIVITIES_TOOL.name) {
          const entity = (toolBlock.input as { entity?: unknown } | null)?.entity
          const entityModule = typeof entity === "string" ? historyEntityModule(entity as never) : undefined
          const ctx = { orgId, userId, role: session.role, timezone: analyticsTimezone, now: requestNow, locale }
          const read = entityModule && !hasModule(orgCtx, entityModule)
            ? { success: false, error: `The ${entityModule} module is not enabled for this organization.` }
            : toolBlock.name === RECORD_HISTORY_TOOL.name
              ? await executeRecordHistory(toolBlock.input, ctx)
              : await executeActivities(toolBlock.input, ctx)
          let shown: unknown = read
          if (read.success) {
            readEvidenceObserved = true
            // The model gets a mark for each page, never a path it could alter (RecordLinks).
            const data = read.data as { href?: string | null; activities?: Array<{ href: string | null }> }
            shown = { success: true, data: {
              ...data,
              ...(data.href ? { href: undefined, link: links.mark(data.href, recordName(data as Record<string, unknown>)) } : {}),
              ...(data.activities ? { activities: data.activities.map(({ href, ...rest }) => ({ ...rest, ...(href ? { link: links.mark(href) } : {}) })) } : {}),
            } }
          }
          toolResults.push({ type: "tool_result", tool_use_id: toolBlock.id, content: piiMasker.mask(JSON.stringify(shown)), ...(read.success ? {} : { is_error: true }) })
          continue
        }
        if (!isAnalyticsTool && meta?.category !== "read" && !voiceChatTools.some((tool) => tool.name === toolBlock.name)) {
          // A write the model named although none was offered: refused before any card or record.
          toolResults.push({ type: "tool_result", tool_use_id: toolBlock.id, content: JSON.stringify({ success: false, error: "Da Vinci only reads the CRM: changes are made on the CRM's own screens." }), is_error: true })
          continue
        }
        const isVoiceReadTool = voiceChatTools.some((tool) => tool.name === toolBlock.name)
        if (isVoiceReadTool) {
          const out = await executeVoiceReadTool({
            toolName: toolBlock.name as VoiceToolName,
            filter: toolBlock.input,
            locale,
            auth: {
              orgId,
              userId,
              role: session.role,
              hiddenModules: session.hiddenModules,
              principalType: session.principalType,
              hideCustomerPhoneForOperators: session.hideCustomerPhoneForOperators,
              hiddenChannelConfigIds: session.hiddenChannelConfigIds,
            },
          })
          if (stateForced && toolBlock.name === stateForced.tool) {
            // The read tools report a refused scope inside the payload rather
            // than by throwing, and a snapshot the model asked for with the
            // wrong arguments answers a different question. Either way the
            // turn has no evidence, and the answer must not be model prose.
            const payload = (out.body ?? {}) as { data?: unknown }
            const data = payload.data
            const refused = !data
              || (typeof data === "object" && data !== null && "error" in data)
            if (!refused && currentStateInputMatches(stateForced, toolBlock.input)) {
              stateEvidenceObserved = true
            }
          }
          {
            const data = ((out.body ?? {}) as { data?: unknown }).data
            if (data && !(typeof data === "object" && "error" in data)) {
              readEvidenceObserved = true
              const behind = recordFamilies(toolBlock.name, toolBlock.input)
              const byName = behind.length > 0 ? await namedRecords(reader, behind) : null
              families.push(...behind)
              if (byName) out.body = { ...out.body, byName }
              const search = data as { type?: string; matches?: Array<{ id: string }> }
              if (toolBlock.name === "find_record" && Array.isArray(search.matches)) {
                out.body = { ...out.body, data: { ...search, matches: search.matches.map((match) => {
                  const route = recordRoute(String(search.type), match.id)
                  return route ? { ...match, link: links.mark(route, recordName(match as Record<string, unknown>)) } : match
                }) } }
              }
            }
          }
          toolResults.push({
            type: "tool_result",
            tool_use_id: toolBlock.id,
            content: piiMasker.mask(JSON.stringify(out.body)),
          })
          continue
        }
        const result = analyticsInputMismatch
          ? {
              success: false,
              error: "Verified CRM analytics are unavailable because the requested scope could not be verified.",
            }
          : isAnalyticsTool
            ? await executeChatAnalyticsTool(
              toolBlock.name,
              toolBlock.input as Record<string, unknown>,
              {
                orgId,
                userId,
                role: session.role,
                timezone: analyticsTimezone,
                now: requestNow,
                org: orgCtx,
              },
              )
            : await executeTool(
              toolBlock.name,
              toolBlock.input as Record<string, unknown>,
              orgId,
              userId,
              false,
              session.role,
              analyticsTimezone,
              locale,
            )

        if (result.requiresApproval) {
          allActions.push({
            tool: toolBlock.name,
            input: toolBlock.input,
            status: "pending_approval",
            pendingActionId: result.pendingActionId,
            riskLevel: meta?.riskLevel || "high",
          })
          toolResults.push({
            type: "tool_result",
            tool_use_id: toolBlock.id,
            content: `Action "${toolBlock.name}" requires user approval. A pending action has been created. Tell the user they need to approve this action.`,
          })
        } else if (result.success) {
          if (isAnalyticsTool) {
            if (isGuideTool) {
              latestGuideEvidence = result.data as Record<string, unknown>
              latestGuideError = undefined
            } else {
              latestNumericEvidence = result.data as Record<string, unknown>
              latestNumericError = undefined
            }
            toolResults.push({
              type: "tool_result",
              tool_use_id: toolBlock.id,
              content: piiMasker.mask(JSON.stringify({ success: true, evidence: result.data })),
            })
          } else if (meta?.category === "read") {
            // Read-only Smart AI Search result → rendered as a results table,
            // NOT an action-approval card. Keep the last read of the turn. The
            // LLM gets the rows (PII-masked) so it can write a short summary.
            // queryResult / queryError are mutually exclusive — last read wins.
            queryResult = result.data as ReadResultData
            queryError = undefined
            readEvidenceObserved = true
            if (queryResult) families.push(queryResult.entityType)
            toolResults.push({
              type: "tool_result",
              tool_use_id: toolBlock.id,
              content: piiMasker.mask(
                JSON.stringify({
                  success: true,
                  entityType: queryResult?.entityType,
                  total: queryResult?.total,
                  returned: queryResult?.returned,
                  ...(queryResult?.amounts ? { amounts: queryResult.amounts } : {}),
                  // The table shows phones and e-mails to the person; the model does not need them to answer.
                  rows: queryResult?.rows.map(({ id, href, cells }) => {
                    const { phone: _phone, email: _email, ...said } = cells
                    return { id, ...said, ...(href ? { link: links.mark(href, recordName(said)) } : {}) }
                  }),
                }),
              ),
            })
          } else {
            allActions.push({
              tool: toolBlock.name,
              input: toolBlock.input,
              status: "executed",
              result: result.data,
              riskLevel: meta?.riskLevel || "low",
            })
            toolResults.push({
              type: "tool_result",
              tool_use_id: toolBlock.id,
              content: piiMasker.mask(JSON.stringify({ success: true, ...result.data })),
            })
          }
        } else if (isAnalyticsTool) {
          // The most recent attempt remains authoritative within its own
          // evidence class. A section-guide success must never erase or reopen
          // a numeric report/ranking failure, and a guide must never replace a
          // verified number with free-form model text.
          const analyticsError = result.error || "Verified CRM analytics are unavailable."
          if (isGuideTool) {
            latestGuideEvidence = undefined
            latestGuideError = analyticsError
          } else {
            latestNumericEvidence = undefined
            latestNumericError = analyticsError
          }
          toolResults.push({
            type: "tool_result",
            tool_use_id: toolBlock.id,
            content: piiMasker.mask(JSON.stringify({ success: false, error: analyticsError })),
            is_error: true,
          })
        } else if (meta?.category === "read") {
          // Read-tool failure (e.g. "Invalid filter") → surfaced as a query
          // error card, NOT a failed action card. The LLM still gets the error
          // so it can re-ask the user instead of inventing fields.
          queryError = result.error
          queryResult = undefined
          toolResults.push({
            type: "tool_result",
            tool_use_id: toolBlock.id,
            content: piiMasker.mask(JSON.stringify({ success: false, error: result.error })),
            is_error: true,
          })
        } else {
          allActions.push({
            tool: toolBlock.name,
            input: toolBlock.input,
            status: "failed",
            error: result.error,
            riskLevel: meta?.riskLevel || "low",
          })
          toolResults.push({
            type: "tool_result",
            tool_use_id: toolBlock.id,
            content: piiMasker.mask(JSON.stringify({ success: false, error: result.error })),
            is_error: true,
          })
        }
      }

      // Add assistant response and tool results for next round
      currentMessages = [
        ...currentMessages,
        { role: "assistant" as const, content: response.content },
        // The tool results are English JSON; the reminder keeps the answer in the question's language (live check
        // 2026-12-15: a Russian question about a deal's history was answered in English).
        { role: "user" as const, content: [...toolResults, { type: "text" as const, text: `(Answer in ${forceLang}; name stages and statuses as the CRM shows them.)` }] },
      ]
      for (const result of toolResults) if (typeof result.content === "string" && !result.is_error) evidence.push(piiMasker.unmask(result.content))

      // Reset text for final reply (we want Claude's summary after tool use)
      if (round < maxRounds - 1) {
        textReply = ""
      }
    }

    const latency = Date.now() - start

    const numericAnalyticsRequired = Boolean(
      requiredAnalyticsTool && requiredAnalyticsTool !== "explain_crm_section",
    )
    const guideAnalyticsRequired = requiredAnalyticsTool === "explain_crm_section"
    let analyticsEvidence: Record<string, unknown> | undefined

    if (numericAnalyticsAttempted || numericAnalyticsRequired) {
      if (latestNumericEvidence) {
        analyticsEvidence = latestNumericEvidence
        const verifiedReply = renderChatAnalyticsEvidence(latestNumericEvidence, locale)
        textReply = verifiedReply || analyticsUnavailableReply(locale)
        if (verifiedReply) {
          const family = analyticsFamily(latestNumericEvidence)
          if (family) families.push(family)
          // The figure stands without the names when they cannot be read.
          const named = await periodRecordLines(reader, latestNumericEvidence, locale).catch(() => "")
          if (named) textReply += `\n\n${named}`
        }
        queryError = verifiedReply
          ? undefined
          : "Verified CRM analytics are unavailable."
      } else {
        // A forced period report that the message never gave a period for is
        // not a data failure — it is a question this tool cannot bound. Ask
        // for the window instead of blaming the CRM data.
        const periodMissing = requiredAnalyticsTool === "get_crm_period_report"
          && !messageCarriesExplicitPeriod(String(message))
        textReply = periodMissing ? analyticsPeriodNeededReply(locale) : analyticsUnavailableReply(locale)
        queryError = periodMissing
          ? "This report needs a period."
          : latestNumericError || "Verified CRM analytics are unavailable."
      }
    } else if (guideAnalyticsAttempted || guideAnalyticsRequired) {
      if (latestGuideEvidence) {
        const verifiedReply = renderChatAnalyticsEvidence(latestGuideEvidence, locale)
        if (!verifiedReply) {
          textReply = analyticsUnavailableReply(locale)
          queryError = "Verified CRM section help is unavailable."
        } else {
          analyticsEvidence = locale === "ru"
            ? latestGuideEvidence
            : {
                kind: latestGuideEvidence.kind,
                section: latestGuideEvidence.section,
                availableGroups: latestGuideEvidence.availableGroups,
                source: latestGuideEvidence.source,
              }
          textReply = verifiedReply
          queryError = undefined
          const section = String(latestGuideEvidence.section ?? "")
          if (VOICE_SECTIONS[section]) guideLink = { href: VOICE_SECTIONS[section], label: localizedSectionTitle(section, locale) }
        }
      } else {
        textReply = analyticsUnavailableReply(locale)
        queryError = latestGuideError || "Verified CRM section help is unavailable."
      }
    } else if (requiredAnalyticsTool) {
      textReply = analyticsUnavailableReply(locale)
      queryError = "Verified CRM analytics are unavailable."
    } else if (stateGrounding && !stateEvidenceObserved) {
      // The snapshot was demanded and did not arrive — refused, mis-scoped, or
      // never exposed to this caller at all. Model prose here would be an
      // un-grounded number, which is the one thing this route promises never to
      // produce, so the state question fails closed exactly like the analytics
      // path it was routed away from.
      textReply = analyticsUnavailableReply(locale)
      queryError = "Verified CRM data is unavailable."
    } else if (unrequestedAnalyticsRefused && !readEvidenceObserved) {
      // The model wanted a verified figure, was refused, and then read
      // nothing: whatever it wrote has no data under it. Same promise as the
      // forced paths - no number without evidence.
      textReply = analyticsUnavailableReply(locale)
      queryError = "Verified CRM data is unavailable."
    } else if (!textReply) {
      textReply = "Action completed."
    }

    // PII unmask — restore original values in AI response
    // A verified report is already the server's own text, its addresses included.
    textReply = analyticsEvidence ? piiMasker.unmask(textReply) : links.resolve(textReply, (text) => piiMasker.unmask(text))
    // The model's own prose only: a verified report and a refusal are the server's text.
    // Today, yesterday and tomorrow on the reporting calendar are known to the model from the clock it is given.
    // Only the day and the year: a month number would let every small figure through.
    const calendar = [-1, 0, 1].map((days) => dateInputValueInTimezone(new Date(requestNow.getTime() + days * 86_400_000), analyticsTimezone))
      .map((day) => `${day.slice(0, 4)} ${day.slice(8, 10)}`)
    const earlier = earlierFigures(historyEntries.filter((h) => h.role === "assistant" && typeof h.content === "string").map((h) => h.content as string))
    const unchecked = analyticsEvidence || queryError ? [] : uncheckedNumbers(textReply, [...evidence, ...calendar], String(message), earlier)
    textReply = markUncheckedNumbers(textReply, unchecked, locale)
    const sections = queryError ? [] : [...(guideLink ? [guideLink] : []), ...await sectionLinks(reader, families, locale, textReply)]

    // Log interaction
    try {
      await prisma.aiInteractionLog.create({
        data: {
          organizationId: orgId,
          // No words: the question is its author's alone (src/lib/ai/interaction-log.ts).
          userMessage: "",
          aiResponse: "",
          model: roundModel,
          latencyMs: latency,
          // The whole prompt, cached or not, as before caching.
          promptTokens: totalInputTokens + totalCacheReadTokens + totalCacheWriteTokens,
          completionTokens: totalOutputTokens,
          costUsd: calculateAiCost(roundModel, totalInputTokens, totalOutputTokens, {
            readTokens: totalCacheReadTokens,
            writeTokens: totalCacheWriteTokens,
          }),
          toolsCalled,
          agentConfigId: agentConfig?.id,
          agentType: STAFF_CHAT_LOG,
        },
      })
    } catch (err) { console.error(err) }

    return NextResponse.json({
      success: true,
      data: {
        reply: textReply,
        actions: allActions.length > 0 ? allActions : undefined,
        queryResult,
        queryError,
        links: sections.length > 0 ? sections : undefined,
        analyticsEvidence,
        uncheckedNumbers: unchecked.length > 0 ? unchecked : undefined,
        agentId: agentConfig?.id,
        agentName: agentConfig?.configName,
        agentType: agentConfig?.agentType,
        intent,
      },
    })
  } catch (e) {
    if (isAiUnavailable(e)) return NextResponse.json({ error: aiUnavailableText(e, locale) }, { status: 503 })
    if (e instanceof ModelStreamStalledError) {
      // The model went silent twice: say so, rather than a connection error.
      return NextResponse.json({ error: "Da Vinci did not answer in time" }, { status: 504 })
    }
    console.error("Da Vinci chat error:", e)
    return NextResponse.json({ error: "Da Vinci request failed" }, { status: 500 })
  }
  }
})
