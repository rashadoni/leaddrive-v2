/**
 * «Susan müştərilər» — what the reminders did (plan docs/module-plans/ai-agent-sales-gaps.md, step 3,
 * the fourth piece): how many customers a reminder went to, and how many of them wrote afterwards.
 *
 * Counted from the runs the pass itself wrote (`inbox_follow_up_runs`) and from the conversation's own
 * messages — nothing is kept for this. «Wrote afterwards» is a message of the customer's own within
 * 48 hours after a reminder, by the same definition of such a message the pass stops on
 * (follow-ups-sql). It says what happened after the reminder, not that the reminder caused it.
 */
import { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { LIVE_INBOUND, utc } from "@/lib/inbox/follow-ups-sql"
import type { FollowUpResults, RunReason } from "@/lib/inbox/follow-ups"
import { templatePriceUsd } from "@/lib/whatsapp-price"

export const RESULT_DAYS = 30
/** How long after a reminder the customer's message still counts as written after it. */
export const ANSWER_WINDOW_HOURS = 48

const FAILED: ReadonlySet<RunReason> = new Set(["send_failed", "send_unknown", "task_failed", "no_address"])

const HOUR_MS = 60 * 60 * 1000

export async function readFollowUpResults(organizationId: string, now: Date, days = RESULT_DAYS): Promise<FollowUpResults> {
  const since = new Date(now.getTime() - days * 24 * HOUR_MS)
  const stillOpen = new Date(now.getTime() - ANSWER_WINDOW_HOURS * HOUR_MS)

  // `prisma` is untyped here: the rows are named on the variable, not as a type argument.
  const counted: Array<{ reminded: number; messages: number; answered: number; waiting: number }> = await prisma.$queryRaw(Prisma.sql`
    WITH sent AS (
      SELECT r."conversationId", r."settledAt" AS at
      FROM inbox_follow_up_runs r
      WHERE r."organizationId" = ${organizationId}
        AND r.status = 'sent' AND r.kind <> 'task'
        AND r."settledAt" >= ${utc(since)} AND r."settledAt" <= ${utc(now)}
    ), per AS (
      SELECT s."conversationId", count(*) AS messages, max(s.at) AS last,
             bool_or(EXISTS (
               SELECT 1 FROM channel_messages m
               WHERE m."conversationId" = s."conversationId" AND ${LIVE_INBOUND}
                 AND m."createdAt" > s.at
                 AND m."createdAt" <= s.at + (${ANSWER_WINDOW_HOURS}::int * interval '1 hour')
             )) AS answered
      FROM sent s
      GROUP BY s."conversationId"
    )
    SELECT count(*)::int AS reminded,
           COALESCE(sum(messages), 0)::int AS messages,
           (count(*) FILTER (WHERE answered))::int AS answered,
           (count(*) FILTER (WHERE NOT answered AND last > ${utc(stillOpen)}))::int AS waiting
    FROM per
  `)

  const rows: Array<{ kind: string; status: string; reason: string | null; n: number }> = await prisma.$queryRaw(Prisma.sql`
    SELECT r.kind, r.status, r.reason, count(*)::int AS n
    FROM inbox_follow_up_runs r
    WHERE r."organizationId" = ${organizationId}
      AND r.status <> 'claimed'
      AND r."createdAt" >= ${utc(since)} AND r."createdAt" <= ${utc(now)}
    GROUP BY r.kind, r.status, r.reason
  `)

  // What Meta charges for the paid ones: by the category it gave the template of that number.
  const paid: Array<{ category: string | null; n: number }> = await prisma.$queryRaw(Prisma.sql`
    SELECT t.category, count(*)::int AS n
    FROM inbox_follow_up_runs r
    LEFT JOIN channel_messages m ON m.id = r."messageId"
    LEFT JOIN LATERAL (
      SELECT w.category FROM whatsapp_templates w
      WHERE w."organizationId" = r."organizationId" AND w."channelConfigId" = m."channelConfigId"
        AND w.name = m.metadata -> 'template' ->> 'name'
      ORDER BY (w.language = m.metadata -> 'template' ->> 'language') DESC, w.id
      LIMIT 1
    ) t ON true
    WHERE r."organizationId" = ${organizationId} AND r.kind = 'template' AND r.status = 'sent'
      AND r."settledAt" >= ${utc(since)} AND r."settledAt" <= ${utc(now)}
    GROUP BY t.category
  `)

  const people = counted[0]
  const results: FollowUpResults = {
    days,
    answerHours: ANSWER_WINDOW_HOURS,
    reminded: people?.reminded ?? 0,
    messages: people?.messages ?? 0,
    answered: people?.answered ?? 0,
    waiting: people?.waiting ?? 0,
    tasks: 0,
    paid: {
      messages: paid.reduce((sum, row) => sum + row.n, 0),
      usd: paid.reduce((sum, row) => sum + row.n * templatePriceUsd(row.category), 0),
    },
    notSent: { outsideWindow: 0, late: 0, noTemplate: 0, limit: 0, failed: 0 },
    stopped: 0,
  }
  for (const row of rows) {
    if (row.status === "sent") {
      if (row.kind === "task") results.tasks += row.n
      continue
    }
    const reason = row.reason as RunReason | null
    if (reason === "outside_window") results.notSent.outsideWindow += row.n
    else if (reason === "too_late") results.notSent.late += row.n
    else if (reason === "no_template") results.notSent.noTemplate += row.n
    else if (reason === "template_limit") results.notSent.limit += row.n
    else if (!reason || FAILED.has(reason)) results.notSent.failed += row.n
    else results.stopped += row.n
  }
  return results
}
