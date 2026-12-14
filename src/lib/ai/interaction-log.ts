import { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { CHAT_AGENT_TYPES } from "@/lib/ai/agent-router"

/**
 * The AI journal of the «Da Vinci Center», in three parts that used to be one list (owner, 2026-12-14: «в ИИ аналитике
 * это надо как-то отделить»): what AI said to customers, what staff asked Da Vinci, and the work AI does by itself.
 *
 * What a person asked Da Vinci is theirs alone (src/lib/ai/conversations.ts), so a staff row carries the time, the cost
 * and the tools, and never the words: new rows are written without them, and the words of rows written before are not
 * read out here. A row nobody labelled counts as staff: a mistake hides a text instead of showing it.
 */
export const STAFF_CHAT_LOG = "davinci_chat"
export const STAFF_TELEGRAM_LOG = "telegram_staff"
export const LOG_KINDS = ["customers", "staff", "system"] as const
export type LogKind = (typeof LOG_KINDS)[number]
export const isLogKind = (value: unknown): value is LogKind => LOG_KINDS.includes(value as LogKind)

const kindSql = () => Prisma.sql`CASE
  WHEN "agentType" IN (${STAFF_CHAT_LOG}, ${STAFF_TELEGRAM_LOG}) THEN 'staff'
  WHEN "agentType" IN ('inbox_assist', 'inbox_learning') THEN 'system'
  WHEN "sessionId" IS NOT NULL OR "agentType" IN ('social_monitoring', 'booking_whatsapp')
    OR "userMessage" LIKE 'social\\_reply:%' OR "userMessage" LIKE 'demo\\_whatsapp:%' THEN 'customers'
  WHEN "agentType" IN (${Prisma.join([...CHAT_AGENT_TYPES])}) THEN 'staff'
  WHEN "agentType" IS NOT NULL OR "userMessage" ~ '^(\\[contract-|agent_sandbox: |meeting_recap:|[a-z_]+:[A-Za-z0-9_-]+$)' OR "model" LIKE 'voyage%' THEN 'system'
  ELSE 'staff' END`

export interface InteractionLogRow {
  id: string; organizationId: string; sessionId: string | null; kind: LogKind
  userMessage: string; aiResponse: string
  latencyMs: number | null; promptTokens: number | null; completionTokens: number | null; costUsd: number | null
  model: string | null; toolsCalled: string[]; kbArticlesUsed: string[]; qualityScore: number | null
  isCopilot: boolean; agentConfigId: string | null; agentType: string | null; createdAt: Date
}

const rowsSql = (where: Prisma.Sql) => Prisma.sql`
  SELECT l.id, l."organizationId", l."sessionId", l.kind, l."latencyMs", l."promptTokens", l."completionTokens", l."costUsd", l.model,
         l."toolsCalled", l."kbArticlesUsed", l."qualityScore", l."isCopilot", l."agentConfigId", l."agentType", l."createdAt",
         CASE WHEN l.kind = 'staff' THEN '' ELSE l."userMessage" END AS "userMessage",
         CASE WHEN l.kind = 'staff' THEN '' ELSE l."aiResponse" END AS "aiResponse"
  FROM (SELECT *, ${kindSql()} AS kind FROM "ai_interaction_logs") l WHERE ${where}`

export async function listInteractionLogs(orgId: string, { kind, skip, take }: { kind: LogKind | null; skip: number; take: number }): Promise<{ logs: InteractionLogRow[]; counts: Record<LogKind, number> }> {
  const mine = Prisma.sql`l."organizationId" = ${orgId}${kind ? Prisma.sql` AND l.kind = ${kind}` : Prisma.empty}`
  const logs = await prisma.$queryRaw<InteractionLogRow[]>`${rowsSql(mine)} ORDER BY l."createdAt" DESC, l.id DESC LIMIT ${take} OFFSET ${skip}`
  const groups = await prisma.$queryRaw<Array<{ kind: LogKind; n: number }>>`
    SELECT kind, COUNT(*)::int AS n FROM (SELECT ${kindSql()} AS kind FROM "ai_interaction_logs" WHERE "organizationId" = ${orgId}) k GROUP BY kind`
  const counts: Record<LogKind, number> = { customers: 0, staff: 0, system: 0 }
  for (const group of groups) counts[group.kind] = group.n
  return { logs, counts }
}

/** One entry with its words; a staff question is nobody else's to open. */
export async function readInteractionLog(orgId: string, id: string): Promise<InteractionLogRow | null> {
  const [row] = await prisma.$queryRaw<InteractionLogRow[]>`${rowsSql(Prisma.sql`l."organizationId" = ${orgId} AND l.id = ${id}`)} LIMIT 1`
  return row && row.kind !== "staff" ? row : null
}
