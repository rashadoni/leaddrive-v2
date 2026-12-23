/**
 * The summary «что было раньше» is written by itself: a few every five minutes, riding the
 * `commitment-escalation` tick of the jobs process (no crontab line of its own), after the answer and
 * under a lease of its own (ai-memory-summary-tick).
 *
 * Which conversations: of an organization whose AI remembers its customers (lib/inbox/ai-memory), quiet
 * for half an hour, alive within the last sixty days, holding more messages than the AI reads — and
 * with messages older than that window which no summary covers yet. One writing a quiet spell: the
 * earlier summary and the messages that have since slid out of the window go to the small model, and
 * what comes back replaces the summary.
 *
 * A scheduled job that pays for AI marks its failures too (CLAUDE.md, the inbox-learning lesson of
 * 2026-12-13: one unreadable dialogue was re-read 4 000 times). A part the model could not summarise
 * is tried again a quarter of an hour later, three times in all, and then left until the conversation
 * moves on. An organization whose AI is not available (no key it may use, the monthly limit spent) or
 * whose provider did not read at all (key refused, rate limit, outage) is passed over without a mark:
 * nothing was spent and nothing about the conversation failed.
 *
 * A conversation with nothing to summarise costs one cheap look and is then marked as seen
 * (`aiMemoryCheckedAt`), so the run does not look at it again until somebody writes in it.
 *
 * Call inside `runWithRlsBypass`: it reads the conversations of every organization.
 */
import { randomBytes } from "node:crypto"
import { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { anthropicFor, isAiUnavailable } from "@/lib/ai/gateway"
import { screenInboundCustomerTexts } from "@/lib/ai/inbound-screen"
import { PiiMasker } from "@/lib/ai/pii-masker"
import { answerText, smallTask } from "@/lib/ai/small-task"
import { AI_MEMORY_SETTINGS_KEY, MEMORY_ROWS, type MemoryRow } from "@/lib/inbox/ai-memory"
import {
  FOLD_ROWS,
  SUMMARY_CHARS,
  acceptSummary,
  foldLines,
  mayTryPart,
  readStoredMemory,
  summaryPrompt,
  type StoredMemory,
} from "@/lib/inbox/ai-memory-summary"
import { messageForModel } from "@/lib/inbox/message-for-model"

export const MEMORY_QUIET_MS = 30 * 60_000
export const MEMORY_HORIZON_DAYS = 60
export const SUMMARIES_PER_RUN = 8
export const SUMMARIES_PER_ORG = 2
const CONVERSATIONS_PER_ORG = 25
const ORGS_PER_RUN = 60
const RUN_BUDGET_MS = 4 * 60_000
/** Six hundred characters of Azerbaijani or Russian, with room to spare. */
const ANSWER_TOKENS = 500

export interface InboxMemoryRun {
  written: number
  /** Conversations looked at that had nothing to summarise, or whose part says nothing worth keeping. */
  nothing: number
  failed: number
  /** Organizations whose AI was not available, or whose provider did not answer, this run. */
  unavailable: number
}

/** Writes the summary: the earlier one (or null) and the older messages as lines. Throws when it could not. */
export type SummaryWriter = (organizationId: string, previous: string | null, lines: readonly string[]) => Promise<string>

/**
 * The small-task model through the AI gateway: the organization's key or the platform's, its monthly
 * limit, the «Переписка — память ИИ» line of the spend report. The conversation is data between tags
 * nobody can guess, and what looks like personal data is masked before it leaves.
 */
export const writeSummaryWithModel: SummaryWriter = async (organizationId, previous, lines) => {
  const anthropic = await anthropicFor(organizationId, "inbox-memory", { timeout: 60_000, maxRetries: 1 })
  const masker = new PiiMasker()
  const nonce = randomBytes(6).toString("hex")
  const { system, content } = summaryPrompt(
    previous ? masker.mask(previous) : null,
    lines.map((line) => masker.mask(line)),
    { memory: `memory_${nonce}`, part: `part_${nonce}` },
  )
  const response = await anthropic.messages.create({
    ...smallTask(ANSWER_TOKENS),
    system,
    messages: [{ role: "user", content }],
  })
  return masker.unmask(answerText(response.content))
}

/** The provider never read it (lib/call-quality/run says why this keeps the attempts). */
function providerDidNotRead(error: unknown): boolean {
  if (!error || typeof error !== "object") return false
  const { status, name } = error as { status?: unknown; name?: unknown }
  if (typeof status === "number") return status === 401 || status === 403 || status === 429 || status >= 500
  return name === "APIConnectionError"
}

/** A short name for what went wrong — never the model's text or the customer's words. */
function failureCode(error: unknown): string {
  if (error instanceof Error && error.name) return error.name.slice(0, 60)
  return "unknown"
}

type Part = { upTo: { id: string; at: Date }; rows: MemoryRow[] }

/**
 * The messages older than the window the AI reads that no summary covers yet — or null: the window
 * holds the whole conversation, or everything older is summarised. Nothing before «Yaddaşı sil» is read.
 */
export async function pendingPart(organizationId: string, conversationId: string, stored: StoredMemory): Promise<Part | null> {
  const after = stored.forgetBefore ? new Date(stored.forgetBefore) : null
  // The oldest message of the window: the thirtieth from the end.
  const edge: Array<{ id: string; createdAt: Date }> = await prisma.channelMessage.findMany({
    where: { organizationId, conversationId, ...(after ? { createdAt: { gt: after } } : {}) },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    skip: MEMORY_ROWS - 1,
    take: 1,
    select: { id: true, createdAt: true },
  })
  if (edge.length === 0) return null
  const covered = stored.through ? new Date(stored.through.at) : null
  const from = covered && after ? (covered > after ? covered : after) : covered ?? after
  const older: Array<MemoryRow & { id: string }> = await prisma.channelMessage.findMany({
    where: {
      organizationId,
      conversationId,
      id: { not: edge[0].id },
      createdAt: { lte: edge[0].createdAt, ...(from ? { gt: from } : {}) },
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: FOLD_ROWS,
    select: { id: true, direction: true, body: true, status: true, metadata: true, createdAt: true },
  })
  if (older.length === 0) return null
  return { upTo: { id: older[0].id, at: older[0].createdAt }, rows: [...older].reverse() }
}

/** `forgetBefore` exactly as it was read: «Yaddaşı sil» pressed while the model wrote must win. */
function untouchedSince(stored: StoredMemory): Prisma.SocialConversationWhereInput {
  return stored.forgetBefore
    ? { aiMemory: { path: ["forgetBefore"], equals: stored.forgetBefore } }
    : { OR: [{ aiMemory: { equals: Prisma.AnyNull } }, { aiMemory: { path: ["forgetBefore"], equals: Prisma.AnyNull } }] }
}

async function store(conversation: { id: string; organizationId: string; lastMessageAt: Date }, before: StoredMemory, next: StoredMemory, seen: boolean) {
  await prisma.socialConversation.updateMany({
    where: { id: conversation.id, organizationId: conversation.organizationId, ...untouchedSince(before) },
    data: {
      aiMemory: next as unknown as Prisma.InputJsonValue,
      ...(seen ? { aiMemoryCheckedAt: conversation.lastMessageAt } : {}),
    },
  })
}

async function markSeen(conversation: { id: string; organizationId: string; lastMessageAt: Date }) {
  await prisma.socialConversation.updateMany({
    where: { id: conversation.id, organizationId: conversation.organizationId },
    data: { aiMemoryCheckedAt: conversation.lastMessageAt },
  })
}

export async function runInboxMemory(now: Date = new Date(), writer: SummaryWriter = writeSummaryWithModel): Promise<InboxMemoryRun> {
  const run: InboxMemoryRun = { written: 0, nothing: 0, failed: 0, unavailable: 0 }
  const deadline = Date.now() + RUN_BUDGET_MS
  const organizations: Array<{ id: string }> = await prisma.organization.findMany({
    where: { settings: { path: [AI_MEMORY_SETTINGS_KEY, "enabled"], equals: true } },
    orderBy: { id: "asc" },
    take: ORGS_PER_RUN,
    select: { id: true },
  })
  // The moments as text, turned into the column's own clock in the query: the columns keep UTC without a zone.
  const quiet = new Date(now.getTime() - MEMORY_QUIET_MS).toISOString()
  const horizon = new Date(now.getTime() - MEMORY_HORIZON_DAYS * 86_400_000).toISOString()

  let asked = 0
  for (const { id: organizationId } of organizations) {
    if (asked >= SUMMARIES_PER_RUN || Date.now() > deadline) break
    const waiting: Array<{ id: string }> = await prisma.$queryRaw`
      SELECT "id" FROM "social_conversations"
      WHERE "organizationId" = ${organizationId} AND "deletedAt" IS NULL
        AND "lastMessageAt" <= (${quiet}::timestamptz AT TIME ZONE 'UTC')
        AND "lastMessageAt" >= (${horizon}::timestamptz AT TIME ZONE 'UTC')
        AND ("aiMemoryCheckedAt" IS NULL OR "aiMemoryCheckedAt" < "lastMessageAt")
      ORDER BY "lastMessageAt" DESC, "id" DESC
      LIMIT ${CONVERSATIONS_PER_ORG}`
    if (waiting.length === 0) continue
    const conversations: Array<{ id: string; organizationId: string; lastMessageAt: Date; aiMemory: unknown }> = await prisma.socialConversation.findMany({
      where: { organizationId, id: { in: waiting.map((row) => row.id) } },
      orderBy: [{ lastMessageAt: "desc" }, { id: "desc" }],
      select: { id: true, organizationId: true, lastMessageAt: true, aiMemory: true },
    })

    let ofOrganization = 0
    for (const conversation of conversations) {
      if (asked >= SUMMARIES_PER_RUN || ofOrganization >= SUMMARIES_PER_ORG || Date.now() > deadline) break
      const stored = readStoredMemory(conversation.aiMemory)
      const part = await pendingPart(organizationId, conversation.id, stored)
      if (!part) {
        await markSeen(conversation)
        run.nothing += 1
        continue
      }
      const may = mayTryPart(stored, part.upTo.id, now)
      if (may === "given_up") { await markSeen(conversation); continue }
      if (may === "wait") continue

      const lines = foldLines(part.rows, {
        render: (row) => messageForModel(row.body ?? "", row.metadata),
        withheld: (text) => !screenInboundCustomerTexts([text]).allowed,
      })
      const through = { id: part.upTo.id, at: part.upTo.at.toISOString() }
      if (lines.length === 0) {
        // Nothing readable in the part (failed sends, hidden lines): the summary stands, and now covers it.
        await store(conversation, stored, { ...stored, through, failing: null }, true)
        run.nothing += 1
        continue
      }

      asked += 1
      ofOrganization += 1
      let answer: string
      try {
        answer = await writer(organizationId, stored.text, lines)
      } catch (error) {
        if (isAiUnavailable(error) || providerDidNotRead(error)) {
          run.unavailable += 1
          break
        }
        const attempts = (stored.failing?.upTo === part.upTo.id ? stored.failing.attempts : 0) + 1
        await store(conversation, stored, { ...stored, failing: { upTo: part.upTo.id, attempts, at: now.toISOString(), code: failureCode(error) } }, false)
        run.failed += 1
        continue
      }
      const text = acceptSummary(answer)
      if (text && !screenInboundCustomerTexts([text]).allowed) {
        // The summary itself reads as an attack on the assistant: it is not kept, and the part counts as tried.
        const attempts = (stored.failing?.upTo === part.upTo.id ? stored.failing.attempts : 0) + 1
        await store(conversation, stored, { ...stored, failing: { upTo: part.upTo.id, attempts, at: now.toISOString(), code: "withheld" } }, false)
        run.failed += 1
        continue
      }
      // Nothing worth keeping in the part: the earlier summary stands, and the part is not read again.
      const next: StoredMemory = text
        ? { ...stored, text: text.slice(0, SUMMARY_CHARS), through, writtenAt: now.toISOString(), failing: null }
        : { ...stored, through, failing: null }
      await store(conversation, stored, next, true)
      if (text) run.written += 1
      else run.nothing += 1
    }
  }
  return run
}
