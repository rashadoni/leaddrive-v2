import { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { encryptForTenantBoundOrNull, softDecryptForTenantBound } from "@/lib/crypto/tenant-pii-encryption"
import { discussionFileView, removeDiscussionFiles } from "./files"
import { discussionPeople } from "./people"
import {
  discussionNoticeEntity,
  excerpt,
  FILES_PER_MESSAGE,
  MAX_MESSAGES,
  MESSAGE_MAX,
  PAGE_MESSAGES,
  type DiscussionMessage,
  type DiscussionPerson,
  type DiscussionRecord,
  type DiscussionSummary,
  type DiscussionView,
} from "./model"

/**
 * The staff's conversation about one record. Every function runs inside the caller's tenant context and names the
 * organization in its `where`; whether the reader may open the record at all is decided before (routes.ts).
 */
export interface RecordRef { orgId: string; record: DiscussionRecord; recordId: string }
export interface RecordHead { title: string; ownerId: string | null }

/** The record itself, or null when this organization has none by that id. */
export async function discussionRecord({ orgId, record, recordId }: RecordRef): Promise<RecordHead | null> {
  if (record === "deal") {
    const deal = await prisma.deal.findFirst({ where: { id: recordId, organizationId: orgId }, select: { name: true, assignedTo: true } })
    return deal ? { title: deal.name, ownerId: deal.assignedTo ?? null } : null
  }
  const contract = await prisma.contract.findFirst({ where: { id: recordId, organizationId: orgId }, select: { title: true, contractNumber: true, createdBy: true } })
  return contract ? { title: [contract.contractNumber, contract.title].filter(Boolean).join(" · "), ownerId: contract.createdBy ?? null } : null
}

const threadKey = ({ record, recordId }: RecordRef) => (record === "deal" ? { dealId: recordId } : { contractId: recordId })

async function threadOf(ref: RecordRef, db: Prisma.TransactionClient | typeof prisma = prisma): Promise<{ id: string; lastMessageAt: Date | null } | null> {
  return db.teamThread.findFirst({ where: { organizationId: ref.orgId, ...threadKey(ref) }, select: { id: true, lastMessageAt: true } })
}

/** The record's thread, made on the first need; two people starting it at once get the same one. */
export async function openThread(ref: RecordRef): Promise<string> {
  const known = await threadOf(ref)
  if (known) return known.id
  await prisma.teamThread.createMany({ data: [{ organizationId: ref.orgId, ...threadKey(ref) }], skipDuplicates: true })
  const made = await threadOf(ref)
  if (!made) throw new Error("The record is gone")
  return made.id
}

const seal = (orgId: string, text: string) => encryptForTenantBoundOrNull(orgId, "team_messages", "body", text || null)
const unseal = (orgId: string, body: string | null) => softDecryptForTenantBound(orgId, "team_messages", "body", body)

const PERSON = { select: { id: true, name: true } } as const
const MESSAGE_SELECT = {
  id: true, body: true, mentions: true, createdAt: true, editedAt: true, deletedAt: true, author: PERSON,
  files: { select: { id: true, fileName: true, originalName: true, fileSize: true, mimeType: true }, orderBy: { createdAt: "asc" } },
  replyTo: { select: { id: true, body: true, deletedAt: true, author: PERSON, _count: { select: { files: true } } } },
} satisfies Prisma.TeamMessageSelect
type MessageRow = Prisma.TeamMessageGetPayload<{ select: typeof MESSAGE_SELECT }>

async function messageViews(orgId: string, rows: MessageRow[]): Promise<DiscussionMessage[]> {
  const called = [...new Set(rows.flatMap((row) => row.mentions))]
  const people: DiscussionPerson[] = called.length === 0 ? [] : await prisma.user.findMany({ where: { organizationId: orgId, id: { in: called } }, select: { id: true, name: true } })
  const byId = new Map(people.map((person) => [person.id, person]))
  return rows.map((row) => {
    const quoted = row.replyTo
    const quotedText = quoted ? unseal(orgId, quoted.body) : null
    return {
      id: row.id,
      author: row.author,
      text: unseal(orgId, row.body),
      mentions: row.mentions.flatMap((id) => byId.get(id) ?? []),
      replyTo: quoted
        ? { id: quoted.id, author: quoted.author, text: quotedText ? excerpt(quotedText) : null, removed: Boolean(quoted.deletedAt), files: quoted._count.files }
        : null,
      files: row.files.map(discussionFileView),
      createdAt: row.createdAt.toISOString(),
      edited: Boolean(row.editedAt) && !row.deletedAt,
      removed: Boolean(row.deletedAt),
    }
  })
}

type Member = { lastReadAt: Date | null; following: boolean } | null

/** Colleagues' messages after the place the reader stopped at. Somebody who never took part has nothing «new». */
function unreadWhere(orgId: string, threadId: string, userId: string, member: Member): Prisma.TeamMessageWhereInput | null {
  if (!member) return null
  return {
    organizationId: orgId, threadId, deletedAt: null,
    OR: [{ authorId: null }, { authorId: { not: userId } }],
    ...(member.lastReadAt ? { createdAt: { gt: member.lastReadAt } } : {}),
  }
}

const memberOf = (orgId: string, threadId: string, userId: string): Promise<Member> =>
  prisma.teamThreadMember.findFirst({ where: { organizationId: orgId, threadId, userId }, select: { lastReadAt: true, following: true } })

export async function discussionSummary(ref: RecordRef, userId: string): Promise<DiscussionSummary> {
  const thread = await threadOf(ref)
  if (!thread) return { total: 0, unread: 0 }
  const unread = unreadWhere(ref.orgId, thread.id, userId, await memberOf(ref.orgId, thread.id, userId))
  const [total, fresh] = await Promise.all([
    prisma.teamMessage.count({ where: { organizationId: ref.orgId, threadId: thread.id, deletedAt: null } }),
    unread ? prisma.teamMessage.count({ where: unread }) : 0,
  ])
  return { total, unread: fresh }
}

/**
 * What the panel shows. Without a place: the newest, and everything the reader has not seen yet. `from` — that
 * message and all after it (an open panel reads again what it shows, so a changed or removed message changes on
 * the screen too). `before` — the page above.
 */
export async function readDiscussion(ref: RecordRef, me: DiscussionPerson, place: { from?: string | null; before?: string | null } = {}): Promise<DiscussionView> {
  const thread = await threadOf(ref)
  if (!thread) return { me, total: 0, unread: 0, messages: [], older: false, firstUnreadId: null, following: false, followers: [] }
  const { orgId } = ref
  const here = { organizationId: orgId, threadId: thread.id }
  const member = await memberOf(orgId, thread.id, me.id)
  const unreadIn = unreadWhere(orgId, thread.id, me.id, member)
  const anchorId = place.before ?? place.from
  const [total, unread, firstUnread, anchor, followers] = await Promise.all([
    prisma.teamMessage.count({ where: { ...here, deletedAt: null } }),
    unreadIn ? prisma.teamMessage.count({ where: unreadIn }) : 0,
    unreadIn ? prisma.teamMessage.findFirst({ where: unreadIn, orderBy: { createdAt: "asc" }, select: { id: true, createdAt: true } }) : null,
    anchorId ? prisma.teamMessage.findFirst({ where: { ...here, id: anchorId }, select: { createdAt: true } }) : null,
    prisma.teamThreadMember.findMany({ where: { ...here, following: true, user: { isActive: true } }, select: { user: PERSON }, orderBy: { createdAt: "asc" } }),
  ])

  // Read from the end: whatever the ceiling cuts off is the oldest, and `older` says it is there.
  const newest = (where: Prisma.TeamMessageWhereInput, take: number): Promise<MessageRow[]> =>
    prisma.teamMessage.findMany({ where: { ...here, ...where }, orderBy: { createdAt: "desc" }, take, select: MESSAGE_SELECT })
  let rows: MessageRow[]
  if (place.before) {
    rows = anchor ? await newest({ createdAt: { lt: anchor.createdAt } }, PAGE_MESSAGES) : []
  } else {
    rows = await newest({}, PAGE_MESSAGES)
    const since = [anchor?.createdAt, firstUnread?.createdAt].filter((at): at is Date => Boolean(at)).sort((a, b) => a.getTime() - b.getTime())[0]
    const last = rows.at(-1)
    if (since && last && since < last.createdAt) rows = await newest({ createdAt: { gte: since } }, MAX_MESSAGES)
  }
  rows.reverse()
  const first = rows[0]
  const older = first ? (await prisma.teamMessage.count({ where: { ...here, createdAt: { lt: first.createdAt } }, take: 1 })) > 0 : false
  return {
    me, total, unread, older,
    messages: await messageViews(orgId, rows),
    firstUnreadId: firstUnread?.id ?? null,
    following: member?.following ?? false,
    followers: followers.map((row: { user: DiscussionPerson }) => row.user),
  }
}

/** «Seen up to here» — never backwards; the discussion's bell rows are read with it. */
export async function markDiscussionRead(ref: RecordRef, userId: string, messageId: string): Promise<boolean> {
  const { orgId } = ref
  const message = await prisma.teamMessage.findFirst({ where: { id: messageId, organizationId: orgId, thread: threadKey(ref) }, select: { threadId: true, createdAt: true } })
  if (!message) return false
  // Only for somebody the discussion already knows: reading does not make a follower.
  await prisma.teamThreadMember.updateMany({
    where: { organizationId: orgId, threadId: message.threadId, userId, OR: [{ lastReadAt: null }, { lastReadAt: { lt: message.createdAt } }] },
    data: { lastReadAt: message.createdAt },
  })
  await prisma.notification.updateMany({
    where: {
      organizationId: orgId, userId, isRead: false, entityType: discussionNoticeEntity(ref.record),
      OR: [{ entityId: ref.recordId }, { entityId: { startsWith: `${ref.recordId}:` } }],
    },
    data: { isRead: true },
  })
  return true
}

export async function followDiscussion(ref: RecordRef, userId: string, following: boolean): Promise<void> {
  const threadId = await openThread(ref)
  const thread = await threadOf(ref)
  // Whoever starts following now is not told about everything said before.
  await prisma.teamThreadMember.upsert({
    where: { threadId_userId: { threadId, userId } },
    create: { organizationId: ref.orgId, threadId, userId, following, lastReadAt: thread?.lastMessageAt ?? new Date() },
    update: { following },
  })
}

export type SendRefusal = "EMPTY" | "TOO_LONG" | "TOO_MANY_FILES" | "FILES_GONE" | "REPLY_GONE"

export interface SentMessage {
  messageId: string
  /** The same message arrived again (a retry after a lost answer): nothing was written, nobody is told twice. */
  repeated: boolean
  mentioned: DiscussionPerson[]
  /** Followers to tell there is something new, without the author and the mentioned. */
  followers: string[]
}

export async function sendMessage(ref: RecordRef, head: RecordHead, authorId: string, input: {
  text: string
  clientMessageId: string
  mentions: readonly string[]
  fileIds: readonly string[]
  replyToId?: string | null
}): Promise<{ ok: true; sent: SentMessage } | { ok: false; code: SendRefusal }> {
  const { orgId } = ref
  const text = input.text.trim()
  const fileIds = [...new Set(input.fileIds)]
  if (!text && fileIds.length === 0) return { ok: false, code: "EMPTY" }
  if (text.length > MESSAGE_MAX) return { ok: false, code: "TOO_LONG" }
  if (fileIds.length > FILES_PER_MESSAGE) return { ok: false, code: "TOO_MANY_FILES" }

  const people = await discussionPeople(orgId, ref.record)
  const mentioned = calledIn(text, input.mentions, people)
  const threadId = await openThread(ref)

  class Refused extends Error { constructor(readonly code: SendRefusal) { super(code) } }
  try {
    const sent = await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
      // One at a time in a thread: each message is stamped later than the one before, so «read up to here» never
      // jumps over a message that was still being written.
      await tx.$queryRaw`SELECT "id" FROM "team_threads" WHERE "id" = ${threadId} AND "organizationId" = ${orgId} FOR UPDATE`
      const thread = await threadOf(ref, tx)
      const at = new Date(Math.max(Date.now(), (thread?.lastMessageAt?.getTime() ?? 0) + 1))
      if (input.replyToId && !(await tx.teamMessage.findFirst({ where: { id: input.replyToId, organizationId: orgId, threadId }, select: { id: true } }))) throw new Refused("REPLY_GONE")
      const written = await tx.teamMessage.createMany({
        data: [{
          organizationId: orgId, threadId, authorId, clientMessageId: input.clientMessageId, createdAt: at,
          body: seal(orgId, text), mentions: mentioned.map((person) => person.id), replyToId: input.replyToId ?? null,
        }],
        skipDuplicates: true,
      })
      const message = await tx.teamMessage.findUniqueOrThrow({
        where: { threadId_authorId_clientMessageId: { threadId, authorId, clientMessageId: input.clientMessageId } }, select: { id: true },
      })
      if (written.count === 0) return { messageId: message.id, repeated: true, mentioned: [], followers: [] } satisfies SentMessage

      if (fileIds.length > 0) {
        const named = await tx.teamMessageFile.updateMany({
          where: { organizationId: orgId, threadId, id: { in: fileIds }, uploadedById: authorId, messageId: null }, data: { messageId: message.id },
        })
        if (named.count !== fileIds.length) throw new Refused("FILES_GONE")
      }
      await tx.teamThread.update({ where: { id: threadId }, data: { lastMessageAt: at, changedAt: at } })

      // Who writes, who is called and whose record it is follow from now on — unless they said «no» before: their
      // row exists and stays as it is. Somebody added now has this message as the first new one.
      const open = new Set(people.map((person) => person.id))
      const before = new Date(at.getTime() - 1)
      const joining = [authorId, ...mentioned.map((person) => person.id), ...(head.ownerId && open.has(head.ownerId) ? [head.ownerId] : [])]
      await tx.teamThreadMember.createMany({
        data: [...new Set(joining)].map((userId) => ({ organizationId: orgId, threadId, userId, following: true, lastReadAt: before })),
        skipDuplicates: true,
      })
      await tx.teamThreadMember.updateMany({ where: { organizationId: orgId, threadId, userId: authorId }, data: { lastReadAt: at } })

      const told = new Set([authorId, ...mentioned.map((person) => person.id)])
      const followers: Array<{ userId: string }> = await tx.teamThreadMember.findMany({ where: { organizationId: orgId, threadId, following: true }, select: { userId: true } })
      return {
        messageId: message.id, repeated: false, mentioned: mentioned.filter((person) => person.id !== authorId),
        followers: followers.map((row) => row.userId).filter((id) => open.has(id) && !told.has(id)),
      } satisfies SentMessage
    })
    return { ok: true, sent }
  } catch (error) {
    if (error instanceof Refused) return { ok: false, code: error.code }
    throw error
  }
}

/** People the message calls: named by the browser, still standing in the text as «@Name», and able to open the record. */
function calledIn(text: string, ids: readonly string[], people: readonly DiscussionPerson[]): DiscussionPerson[] {
  const asked = new Set(ids)
  return people.filter((person) => asked.has(person.id) && text.includes(`@${person.name}`))
}

export type ChangeRefusal = "NOT_FOUND" | "NOT_YOURS" | "REMOVED" | "EMPTY" | "TOO_LONG"

async function ownMessage(ref: RecordRef, userId: string, messageId: string) {
  const message = await prisma.teamMessage.findFirst({
    where: { id: messageId, organizationId: ref.orgId, thread: threadKey(ref) },
    select: { id: true, threadId: true, authorId: true, createdAt: true, deletedAt: true, mentions: true, files: { select: { id: true, fileName: true } } },
  })
  if (!message) return { ok: false as const, code: "NOT_FOUND" as const }
  if (message.authorId !== userId) return { ok: false as const, code: "NOT_YOURS" as const }
  if (message.deletedAt) return { ok: false as const, code: "REMOVED" as const }
  return { ok: true as const, message }
}

/** The author changes the words; only somebody called for the first time is told. */
export async function editMessage(ref: RecordRef, userId: string, messageId: string, input: { text: string; mentions: readonly string[] }): Promise<
  { ok: true; mentioned: DiscussionPerson[] } | { ok: false; code: ChangeRefusal }
> {
  const found = await ownMessage(ref, userId, messageId)
  if (!found.ok) return found
  const { message } = found
  const text = input.text.trim()
  if (!text && message.files.length === 0) return { ok: false, code: "EMPTY" }
  if (text.length > MESSAGE_MAX) return { ok: false, code: "TOO_LONG" }
  const mentioned = calledIn(text, [...input.mentions, ...message.mentions], await discussionPeople(ref.orgId, ref.record))
  const now = new Date()
  const changed = await prisma.teamMessage.updateMany({
    where: { id: message.id, organizationId: ref.orgId, authorId: userId, deletedAt: null },
    data: { body: seal(ref.orgId, text), mentions: mentioned.map((person) => person.id), editedAt: now },
  })
  if (changed.count === 0) return { ok: false, code: "REMOVED" }
  await prisma.teamThread.updateMany({ where: { id: message.threadId, organizationId: ref.orgId }, data: { changedAt: now } })
  const fresh = mentioned.filter((person) => person.id !== userId && !message.mentions.includes(person.id))
  if (fresh.length > 0) {
    await prisma.teamThreadMember.createMany({
      data: fresh.map((person) => ({ organizationId: ref.orgId, threadId: message.threadId, userId: person.id, following: true, lastReadAt: new Date(message.createdAt.getTime() - 1) })),
      skipDuplicates: true,
    })
  }
  return { ok: true, mentioned: fresh }
}

/** The author takes the message back: the words and the files are erased, «Mesaj silinib» stays in its place. */
export async function removeMessage(ref: RecordRef, userId: string, messageId: string): Promise<{ ok: true } | { ok: false; code: ChangeRefusal }> {
  const found = await ownMessage(ref, userId, messageId)
  if (!found.ok) return found
  const { message } = found
  const now = new Date()
  await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
    await tx.teamMessage.updateMany({ where: { id: message.id, organizationId: ref.orgId, authorId: userId }, data: { body: null, mentions: [], deletedAt: now } })
    await tx.teamMessageFile.deleteMany({ where: { organizationId: ref.orgId, messageId: message.id } })
    await tx.teamThread.updateMany({ where: { id: message.threadId, organizationId: ref.orgId }, data: { changedAt: now } })
  })
  await removeDiscussionFiles(message.files.map((file: { fileName: string }) => file.fileName))
  return { ok: true }
}
