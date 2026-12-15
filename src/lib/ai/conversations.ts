import type { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { encryptForTenantBound, softDecryptForTenantBound } from "@/lib/crypto/tenant-pii-encryption"

/**
 * Da Vinci's past conversations: the list on the left of its window (owner, 2026-12-14: «Да, сделай»).
 *
 * A conversation belongs to the person who asked and to nobody else: every read and write here names both the
 * organization and the person, and no screen shows one person's questions to another — an administrator neither.
 * Titles, questions and answers lie sealed with the organization's key. Nothing is removed by itself: the person
 * removes a conversation, and a deleted person's go with them (DELETE /api/v1/users/[id]).
 */
export interface Owner { orgId: string; userId: string }
export interface ConversationHead { id: string; title: string; lastAt: string }

interface StoredAction { tool: string; input: unknown; status: string; pendingActionId?: string; riskLevel?: string; error?: string }
/** What stood on the screen as the answer. */
export interface StoredAnswer { reply: string; actions?: StoredAction[]; queryResult?: unknown; queryError?: string; links?: Array<{ href: string; label: string }> }
export interface ConversationTurn extends StoredAnswer { id: string; question: string; askedAt: string; answeredAt: string }

export const CONVERSATIONS_PAGE = 40
/** The newest turns a conversation opens with. */
export const TURNS_SHOWN = 100
const TITLE_MAX = 80
/** A table larger than this is not kept with its answer; the words are. */
const ANSWER_MAX = 200_000

/** Conversation ids are made by the browser (`crypto.randomUUID`). */
export const isConversationId = (value: unknown): value is string =>
  typeof value === "string" && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(value)

const CONVERSATIONS = "davinci_conversations"
const TURNS = "davinci_turns"

export function conversationTitle(question: string): string {
  const line = question.replace(/\s+/g, " ").trim()
  if (line.length <= TITLE_MAX) return line
  const cut = line.slice(0, TITLE_MAX - 1)
  const word = cut.lastIndexOf(" ")
  return `${(word > TITLE_MAX / 2 ? cut.slice(0, word) : cut).trimEnd()}…`
}

function sealedAnswer(orgId: string, answer: StoredAnswer): string {
  const { reply, actions, queryResult, queryError, links } = answer
  let json = JSON.stringify({ reply, actions: actions?.length ? actions : undefined, queryResult, queryError, links })
  if (json.length > ANSWER_MAX) json = JSON.stringify({ reply: reply.slice(0, ANSWER_MAX / 2), actions: actions?.length ? actions : undefined, queryError, links })
  return encryptForTenantBound(orgId, TURNS, "answer", json)
}

const headOf = (orgId: string, row: { id: string; title: string; lastAt: Date }): ConversationHead =>
  ({ id: row.id, title: softDecryptForTenantBound(orgId, CONVERSATIONS, "title", row.title) ?? "", lastAt: row.lastAt.toISOString() })

/** Writes a question with its answer; the first one opens the conversation. Null — the id is somebody else's. */
export async function keepTurn(owner: Owner, turn: { conversationId: string; question: string; askedAt: Date; answer: StoredAnswer }): Promise<ConversationHead | null> {
  const { orgId, userId } = owner
  const question = turn.question.trim()
  if (!question) return null
  const mine = { id: turn.conversationId, organizationId: orgId, userId }
  return prisma.$transaction(async (tx: Prisma.TransactionClient) => {
    const lastAt = new Date()
    const known = await tx.davinciConversation.updateMany({ where: mine, data: { lastAt } })
    if (known.count === 0) {
      const made = await tx.davinciConversation.createMany({
        data: [{ ...mine, title: encryptForTenantBound(orgId, CONVERSATIONS, "title", conversationTitle(question)), lastAt }],
        skipDuplicates: true,
      })
      if (made.count === 0) return null
    }
    await tx.davinciTurn.create({
      data: {
        organizationId: orgId, conversationId: turn.conversationId, askedAt: turn.askedAt, createdAt: lastAt,
        question: encryptForTenantBound(orgId, TURNS, "question", question),
        answer: sealedAnswer(orgId, turn.answer),
      },
    })
    const row = await tx.davinciConversation.findFirst({ where: mine, select: { id: true, title: true, lastAt: true } })
    return row ? headOf(orgId, row) : null
  })
}

/** The newest first; `before` — the last one already on the screen. */
export async function listConversations({ orgId, userId }: Owner, before?: string | null): Promise<{ conversations: ConversationHead[]; more: boolean }> {
  const mine = { organizationId: orgId, userId }
  const edge = before ? await prisma.davinciConversation.findFirst({ where: { ...mine, id: before }, select: { id: true, lastAt: true } }) : null
  const rows: Array<{ id: string; title: string; lastAt: Date }> = await prisma.davinciConversation.findMany({
    where: { ...mine, ...(edge ? { OR: [{ lastAt: { lt: edge.lastAt } }, { lastAt: edge.lastAt, id: { lt: edge.id } }] } : {}) },
    orderBy: [{ lastAt: "desc" }, { id: "desc" }],
    take: CONVERSATIONS_PAGE + 1,
    select: { id: true, title: true, lastAt: true },
  })
  return { conversations: rows.slice(0, CONVERSATIONS_PAGE).map((row) => headOf(orgId, row)), more: rows.length > CONVERSATIONS_PAGE }
}

/** An action card tells how it ended, not how it stood when it was written. */
async function currentActions(orgId: string, turns: ConversationTurn[]): Promise<void> {
  const waiting = turns.flatMap((turn) => turn.actions ?? []).filter((action) => action.status === "pending_approval")
  if (waiting.length === 0) return
  const ids = waiting.flatMap((action) => action.pendingActionId ?? [])
  const rows: Array<{ id: string; status: string; expiresAt: Date }> = await prisma.aiPendingAction.findMany({
    where: { organizationId: orgId, id: { in: ids } }, select: { id: true, status: true, expiresAt: true },
  })
  const byId = new Map(rows.map((row) => [row.id, row]))
  for (const action of waiting) {
    const row = action.pendingActionId ? byId.get(action.pendingActionId) : undefined
    if (row?.status === "approved" || row?.status === "executing") action.status = "executed"
    else if (row?.status !== "pending" || row.expiresAt < new Date()) action.status = "failed"
  }
}

export async function readConversation({ orgId, userId }: Owner, id: string): Promise<(ConversationHead & { turns: ConversationTurn[] }) | null> {
  const row = await prisma.davinciConversation.findFirst({
    where: { id, organizationId: orgId, userId },
    select: {
      id: true, title: true, lastAt: true,
      turns: { orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: TURNS_SHOWN, select: { id: true, question: true, answer: true, askedAt: true, createdAt: true } },
    },
  })
  if (!row) return null
  const turns: ConversationTurn[] = [...row.turns].reverse().map((turn) => {
    const json = softDecryptForTenantBound(orgId, TURNS, "answer", turn.answer) ?? ""
    let answer: StoredAnswer
    try { answer = JSON.parse(json) as StoredAnswer } catch { answer = { reply: "" } }
    return {
      ...answer,
      id: turn.id,
      question: softDecryptForTenantBound(orgId, TURNS, "question", turn.question) ?? "",
      askedAt: turn.askedAt.toISOString(),
      answeredAt: turn.createdAt.toISOString(),
    }
  })
  await currentActions(orgId, turns)
  return { ...headOf(orgId, row), turns }
}

export async function removeConversation({ orgId, userId }: Owner, id: string): Promise<boolean> {
  return (await prisma.davinciConversation.deleteMany({ where: { id, organizationId: orgId, userId } })).count > 0
}
