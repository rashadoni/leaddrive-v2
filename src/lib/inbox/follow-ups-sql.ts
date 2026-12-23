/**
 * Two pieces of SQL the pass of «Susan müştərilər» (follow-ups-run) and its results (follow-ups-results)
 * must agree on: how a moment is written into a `timestamp` column, and which inbound message is the
 * customer's own. One definition — a reminder is stopped by exactly the messages that count as its answer.
 */
import { Prisma } from "@prisma/client"

/** The columns are `timestamp` kept in UTC; a parameter has to say so. */
export const utc = (at: Date) => Prisma.sql`(${at.toISOString()}::timestamptz AT TIME ZONE 'UTC')`

/** A message of the customer's own: not imported history, not a stale re-read of an old one. Alias `m`. */
export const LIVE_INBOUND = Prisma.sql`m.direction = 'inbound' AND m."historyImportedAt" IS NULL
  AND NOT (m.metadata @> '{"historyImport": true}'::jsonb)
  AND NOT (m.metadata @> '{"chatwootPollingAutomationSuppressed": "source-too-old"}'::jsonb)`
