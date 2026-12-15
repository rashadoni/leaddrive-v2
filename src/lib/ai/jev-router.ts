import { PiiMasker } from "@/lib/ai/pii-masker"
import { ROUTES, type Route } from "@/lib/ai/model-probe"

/**
 * Jev picks which kind of tool answers a Da Vinci question (owner 2026-12-15, «Да, переводи»; probe: 19 of 20 right,
 * 17 of 17 when sure, 0.15 s). When it is sure, the chat offers the model only that kind of tool, so the model has
 * fewer to choose from; when it is unsure, slow, unreachable or not configured, nothing changes — every tool is offered.
 * Jev never decides what is allowed: the tools still check role, module and visibility themselves.
 *
 * The question goes to Jev masked (names, phones, e-mails replaced), as the social relevance judge sends its records.
 */
const SURE = 0.9
const TIMEOUT_MS = 1500

/** The tools a sure route keeps. Every list, the counter, the record finder and section help stay with each. */
const KEEP_ALWAYS = ["count_records", "find_record", "read_record", "explain_crm_section"]
const ROUTE_TOOLS: Partial<Record<Route, string[]>> = {
  count_records: [],
  list_records: [],
  record_history: ["record_history", "list_activities"],
  list_activities: ["list_activities", "record_history"],
}

export async function jevRoute(question: string, apiKey = process.env.TYPESAFE_API_KEY): Promise<{ route: Route; confidence: number } | null> {
  if (!apiKey || !question.trim()) return null
  try {
    const response = await fetch(process.env.JEV_API_URL ?? "https://api.typesafe.ai/v1/systemone", {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: process.env.JEV_MODEL ?? "jev-latest",
        state: { question: new PiiMasker().mask(question.slice(0, 600)) },
        questions: { route: { type: "choice", instructions: "Which CRM tool answers this question, asked by an employee inside a CRM? The question may be in Azerbaijani, Russian or English.", criteria: ROUTES } },
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
    if (!response.ok) return null
    const answer = ((await response.json()) as { answers?: { route?: { choice?: unknown; confidence?: unknown } } }).answers?.route
    if (typeof answer?.choice !== "string" || !(answer.choice in ROUTES) || typeof answer.confidence !== "number") return null
    return { route: answer.choice as Route, confidence: answer.confidence }
  } catch {
    return null
  }
}

/** The tools to offer: narrowed only for a sure route that has a narrowing, and never to nothing. */
export function toolsForRoute<T extends { name: string }>(tools: T[], routed: { route: Route; confidence: number } | null): T[] {
  if (!routed || routed.confidence < SURE) return tools
  const extra = ROUTE_TOOLS[routed.route]
  if (!extra) return tools
  const keep = new Set([...KEEP_ALWAYS, ...extra])
  const narrowed = tools.filter((tool) => tool.name.startsWith("list_") || keep.has(tool.name))
  return narrowed.length > 0 ? narrowed : tools
}
