import { Prisma } from "@prisma/client"
import { SANE_MIN_DATE } from "@/lib/inbox-analytics-filters"

/**
 * How long a customer waited for the first reply — one reading for «Gələnlər analitikası» and for «Analytics».
 * The head of a query: `j(frt_min)` holds a row per conversation (NULL — nobody has replied). `convWhere` narrows
 * social_conversations, `webWhere` the website chat's sessions.
 */
export const firstReplySql = (convWhere: Prisma.Sql, webWhere: Prisma.Sql) => Prisma.sql`
    WITH convs AS (
      SELECT id FROM social_conversations WHERE ${convWhere}
    ),
    fi AS (
      SELECT m."conversationId" AS cid, MIN(m."createdAt") AS first_in
      FROM channel_messages m
      JOIN convs c ON c.id = m."conversationId"
      WHERE m.direction = 'inbound' AND m."createdAt" >= ${SANE_MIN_DATE}
      GROUP BY m."conversationId"
    ),
    fr AS (
      SELECT m."conversationId" AS cid, MIN(m."createdAt") AS first_reply
      FROM channel_messages m
      JOIN fi ON fi.cid = m."conversationId"
      WHERE m.direction = 'outbound' AND m."createdAt" >= fi.first_in
      GROUP BY m."conversationId"
    ),
    web_sessions AS (
      SELECT id FROM web_chat_sessions WHERE ${webWhere}
    ),
    web_fi AS (
      SELECT m."sessionId" AS sid, MIN(m."createdAt") AS first_in
      FROM web_chat_messages m
      JOIN web_sessions s ON s.id = m."sessionId"
      WHERE m."fromRole" = 'visitor' AND m."createdAt" >= ${SANE_MIN_DATE}
      GROUP BY m."sessionId"
    ),
    web_fr AS (
      SELECT m."sessionId" AS sid, MIN(m."createdAt") AS first_reply
      FROM web_chat_messages m
      JOIN web_fi ON web_fi.sid = m."sessionId"
      WHERE m."fromRole" IN ('bot', 'agent') AND m."createdAt" >= web_fi.first_in
      GROUP BY m."sessionId"
    ),
    j AS (
      SELECT EXTRACT(EPOCH FROM (fr.first_reply - fi.first_in)) / 60.0 AS frt_min
      FROM fi LEFT JOIN fr ON fr.cid = fi.cid
      UNION ALL
      SELECT EXTRACT(EPOCH FROM (web_fr.first_reply - web_fi.first_in)) / 60.0
      FROM web_fi LEFT JOIN web_fr ON web_fr.sid = web_fi.sid
    )`
