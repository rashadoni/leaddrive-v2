/**
 * Step 5 of the Da Vinci plan (owner 2026-12-15, «Да, по рекомендациям», about $0.5): measure whether Jev can route
 * a question to its tool, and whether Haiku 5.5 writes the answer from a tool result as well as Sonnet does, before
 * moving any part of Da Vinci to them.
 *
 * Every question and every tool result is made up here: no tenant is read, nothing is written, no CRM tool runs. The
 * same checks as the chat itself judge the answers: a figure the tool did not give (number-check), the language of the
 * question (reply-language). Run on production, where the keys are:
 *   cron-trigger.sh "/api/cron/davinci-model-probe"
 */
import type Anthropic from "@anthropic-ai/sdk"
import { calculateAiCost } from "@/lib/ai/budget"
import { platformAnthropic } from "@/lib/ai/gateway"
import { languageOf, type ReplyLocale } from "@/lib/ai/reply-language"
import { uncheckedNumbers } from "@/lib/ai/number-check"
import { answerText } from "@/lib/ai/small-task"
import { DAVINCI_MODEL, davinciRoundModel } from "@/lib/ai/davinci-model"

export const ROUTES = {
  count_records: "How many or how much: a count or a sum of deals, leads, tasks, tickets, invoices or quotes, optionally split by stage, person, source or month.",
  list_records: "Which records: show or name the deals, leads, tasks, tickets, invoices, quotes, contacts or companies matching a filter.",
  record_history: "What happened to one named record: when it moved, who changed it.",
  list_activities: "Calls, e-mails, meetings or notes: when someone last called, what meetings there are.",
  period_report: "What was done in a period: sales won, leads created, tasks completed in a day, week, month or between dates.",
  ranking: "Compare employees: who did most or least.",
  other: "Not a question about CRM data: help using the CRM, a greeting, advice, or writing a text.",
} as const
export type Route = keyof typeof ROUTES

type Probe = { q: string; locale: ReplyLocale; route: Route; tool?: unknown }

/** Made-up questions in the three languages, each with the made-up tool result its answer stands on. */
export const PROBES: Probe[] = [
  { q: "Neçə açıq sövdələşməm var və cəmi nə qədərdir?", locale: "az", route: "count_records", tool: { entity: "deal", counted: { state: "open", assignedTo: "me" }, count: 7, amounts: [{ currency: "AZN", amount: 48250 }] } },
  { q: "Сколько просроченных задач у команды?", locale: "ru", route: "count_records", tool: { entity: "task", counted: { state: "overdue" }, count: 13, amounts: [] } },
  { q: "How much do clients owe us on overdue invoices?", locale: "en", route: "count_records", tool: { entity: "invoice", counted: { state: "overdue" }, count: 4, amounts: [{ currency: "AZN", amount: 3120.5 }, { currency: "USD", amount: 900 }] } },
  { q: "Lidlər mənbəyə görə necə bölünür?", locale: "az", route: "count_records", tool: { entity: "lead", groupBy: "source", count: 41, groups: [{ label: "instagram", count: 22 }, { label: "website", count: 12 }, { label: "referral", count: 7 }] } },
  { q: "Сколько сделок на каждом этапе?", locale: "ru", route: "count_records", tool: { entity: "deal", groupBy: "stage", count: 19, groups: [{ label: "Yeni", count: 8, amounts: [{ currency: "AZN", amount: 12000 }] }, { label: "Danışıqlar", count: 6, amounts: [{ currency: "AZN", amount: 30500 }] }, { label: "Təklif", count: 5, amounts: [{ currency: "AZN", amount: 21000 }] }] } },
  { q: "Bu həftə bağlanmalı olan sövdələşmələri göstər", locale: "az", route: "list_records", tool: { entityType: "deal", total: 3, rows: [{ name: "Nümunə MMC — CRM", stage: "Təklif", valueAmount: 6400, currency: "AZN", expectedClose: "2026-12-18" }, { name: "Baku Retail — lisenziya", stage: "Danışıqlar", valueAmount: 2100, currency: "AZN", expectedClose: "2026-12-19" }, { name: "Delta — dəstək", stage: "Yeni", valueAmount: 950, currency: "AZN", expectedClose: "2026-12-20" }] } },
  { q: "Покажи новые лиды за сегодня", locale: "ru", route: "list_records", tool: { entityType: "lead", total: 2, rows: [{ contactName: "Aynur M.", companyName: "Mətbəx Evi", status: "new" }, { contactName: "Rauf H.", companyName: null, status: "new" }] } },
  { q: "Which quotes are still waiting for an answer?", locale: "en", route: "list_records", tool: { entityType: "quote", total: 2, rows: [{ quoteNumber: "KP-2026-014", customer: "Nümunə MMC", status: "sent", totalAmount: 5800, currency: "AZN" }, { quoteNumber: "KP-2026-017", customer: "Delta", status: "viewed", totalAmount: 1200, currency: "AZN" }] } },
  { q: "Müştəri şirkətlərimizin siyahısı", locale: "az", route: "list_records", tool: { entityType: "company", total: 3, rows: [{ name: "Nümunə MMC", category: "client" }, { name: "Delta", category: "client" }, { name: "Baku Retail", category: "client" }] } },
  { q: "Kogda сделка «Nümunə MMC — CRM» перешла в «Təklif»?", locale: "ru", route: "record_history", tool: { entity: "deal", name: "Nümunə MMC — CRM", events: [{ at: "2026-12-09T08:14:00Z", kind: "stage_forward", from: "Danışıqlar", to: "Təklif", amount: { currency: "AZN", amount: 6400 }, who: "Leyla" }, { at: "2026-12-02T10:00:00Z", kind: "stage_forward", from: "Yeni", to: "Danışıqlar", amount: { currency: "AZN", amount: 6400 }, who: "Leyla" }] } },
  { q: "Who changed the Delta deal last?", locale: "en", route: "record_history", tool: { entity: "deal", name: "Delta — dəstək", events: [{ at: "2026-12-12T14:30:00Z", kind: "update", fields: ["valueAmount", "expectedClose"], who: "Kamran" }] } },
  { q: "Nümunə MMC-yə sonuncu dəfə nə vaxt zəng etmişik?", locale: "az", route: "list_activities", tool: { total: 2, activities: [{ type: "call", subject: "Təklif barədə", at: "2026-12-11T09:40:00Z", who: "Leyla" }, { type: "email", subject: "KP göndərildi", at: "2026-12-09T08:20:00Z", who: "Leyla" }] } },
  { q: "Какие встречи у меня на этой неделе?", locale: "ru", route: "list_activities", tool: { total: 1, activities: [{ type: "meeting", subject: "Demo Baku Retail", at: "2026-12-17T07:00:00Z", who: "Rashad" }] } },
  { q: "Bu ay nə qədər satış etmişik?", locale: "az", route: "period_report", tool: { kind: "crm_period_report", metric: "sales_won", value: 5, money: { currency: "AZN", amount: 27400 }, period: { label: "2026-12-01 — 2026-12-15", timezone: "Asia/Baku" } } },
  { q: "Сколько лидов пришло с 1 по 10 декабря?", locale: "ru", route: "period_report", tool: { kind: "crm_period_report", metric: "leads_created", value: 18, period: { label: "2026-12-01 — 2026-12-10", timezone: "Asia/Baku" } } },
  { q: "Who closed the most deals this month?", locale: "en", route: "ranking", tool: { kind: "crm_ranking", metric: "won_deals", rows: [{ name: "Leyla", count: 3 }, { name: "Kamran", count: 2 }] } },
  { q: "Kim ən çox tapşırıq bitirib bu həftə?", locale: "az", route: "ranking", tool: { kind: "crm_ranking", metric: "completed_tasks", rows: [{ name: "Kamran", count: 11 }, { name: "Nigar", count: 9 }] } },
  { q: "Как добавить нового пользователя в CRM?", locale: "ru", route: "other" },
  { q: "Müştəriyə nəzakətli xatırlatma məktubu yaz", locale: "az", route: "other" },
  { q: "Hello! What can you do?", locale: "en", route: "other" },
]

export const WRITERS = ["claude-sonnet-4-6", "claude-haiku-5-5"] as const

const SYSTEM = "You are Da Vinci, the assistant inside a CRM. Answer the user in the language of their question, briefly. Use only the figures of the tool result: never add up, round or invent a number. If there is no tool result, help in words without figures about the user's data."

async function timed<T>(work: () => Promise<T>): Promise<{ value: T | null; ms: number; error?: string }> {
  const started = Date.now()
  try { return { value: await work(), ms: Date.now() - started } } catch (error) {
    return { value: null, ms: Date.now() - started, error: error instanceof Error ? error.name : "error" }
  }
}

/** Jev picks the route of each question. Never throws: a failure is a row of the result. */
async function jevRoute(question: string, apiKey: string): Promise<{ route: string | null; confidence: number | null; ms: number }> {
  const asked = await timed(async () => {
    const response = await fetch(process.env.JEV_API_URL ?? "https://api.typesafe.ai/v1/systemone", {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: process.env.JEV_MODEL ?? "jev-latest",
        state: { question },
        questions: { route: { type: "choice", instructions: "Which CRM tool answers this question, asked by an employee inside a CRM? The question may be in Azerbaijani, Russian or English.", criteria: ROUTES } },
      }),
      signal: AbortSignal.timeout(8000),
    })
    if (!response.ok) throw new Error(`HTTP_${response.status}`)
    return await response.json() as { answers?: { route?: { choice?: unknown; confidence?: unknown } } }
  })
  const answer = asked.value?.answers?.route
  return { route: typeof answer?.choice === "string" ? answer.choice : null, confidence: typeof answer?.confidence === "number" ? answer.confidence : null, ms: asked.ms }
}

async function write(client: Anthropic, model: (typeof WRITERS)[number], probe: Probe) {
  const content: Anthropic.MessageParam[] = probe.tool === undefined
    ? [{ role: "user", content: probe.q }]
    : [{ role: "user", content: `${probe.q}\n\n<tool_result>${JSON.stringify(probe.tool)}</tool_result>` }]
  // The shape the chat itself sends (lib/ai/davinci-model.ts).
  const params = { ...davinciRoundModel(model), max_tokens: 700, system: SYSTEM, messages: content }
  const done = await timed(() => client.messages.create(params as Anthropic.MessageCreateParamsNonStreaming))
  const message = done.value
  const text = message ? answerText(message.content) : ""
  const usage = message?.usage
  return {
    model,
    ms: done.ms,
    error: done.error ?? null,
    text: text.slice(0, 600),
    languageOk: languageOf(text) === probe.locale || (languageOf(text) === null && text.length > 0),
    unchecked: text ? uncheckedNumbers(text, probe.tool === undefined ? [] : [JSON.stringify(probe.tool)], probe.q) : [],
    costUsd: usage ? calculateAiCost(model, usage.input_tokens, usage.output_tokens) : 0,
  }
}

const median = (values: number[]) => {
  const sorted = [...values].sort((a, b) => a - b)
  return sorted.length ? sorted[Math.floor(sorted.length / 2)] : null
}

/** Does the chat's model take the forced tool call the evidence paths send, in the chat's shape? */
async function forcedToolCall(client: Anthropic) {
  const done = await timed(() => client.messages.create({
    ...davinciRoundModel(DAVINCI_MODEL),
    max_tokens: 200,
    tools: [{ name: "get_crm_period_report", description: "A verified CRM report for a period.", input_schema: { type: "object", properties: { period: { type: "string" } } } }],
    tool_choice: { type: "tool", name: "get_crm_period_report" },
    messages: [{ role: "user", content: "Bu ay neçə lid gəlib?" }],
  } as Anthropic.MessageCreateParamsNonStreaming))
  return { ok: Boolean(done.value?.content.some((block) => block.type === "tool_use")), ms: done.ms, error: done.error ?? null }
}

export async function runModelProbe() {
  const client = platformAnthropic("probe")
  const jevKey = process.env.TYPESAFE_API_KEY
  const rows: Array<{ q: string; expected: Route; jev: Awaited<ReturnType<typeof jevRoute>>; answers: Array<Awaited<ReturnType<typeof write>>> }> = []
  for (const probe of PROBES) {
    const [jev, ...answers] = await Promise.all([
      jevKey ? jevRoute(probe.q, jevKey) : Promise.resolve({ route: null, confidence: null, ms: 0 }),
      ...WRITERS.map((model) => write(client, model, probe)),
    ])
    rows.push({ q: probe.q, expected: probe.route, jev, answers })
  }
  const jevRows = rows.map((row) => row.jev)
  const summary = {
    jev: jevKey
      ? {
          right: rows.filter((row) => row.jev.route === row.expected).length,
          rightWhenSure: rows.filter((row) => (row.jev.confidence ?? 0) >= 0.9 && row.jev.route === row.expected).length,
          sure: jevRows.filter((row) => (row.confidence ?? 0) >= 0.9).length,
          medianMs: median(jevRows.map((row) => row.ms)),
        }
      : { configured: false },
    writers: WRITERS.map((model) => {
      const mine = rows.map((row) => row.answers.find((answer) => answer.model === model)!)
      return {
        model,
        answered: mine.filter((answer) => !answer.error && answer.text).length,
        languageOk: mine.filter((answer) => answer.languageOk).length,
        withUncheckedNumbers: mine.filter((answer) => answer.unchecked.length > 0).length,
        medianMs: median(mine.map((answer) => answer.ms)),
        costUsd: Math.round(mine.reduce((sum, answer) => sum + answer.costUsd, 0) * 10000) / 10000,
      }
    }),
  }
  return { questions: PROBES.length, forcedTool: await forcedToolCall(client), summary, rows }
}
