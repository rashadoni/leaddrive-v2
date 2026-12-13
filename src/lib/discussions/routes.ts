import { after, NextResponse, type NextRequest } from "next/server"
import { z } from "zod"
import type { AuthResult } from "@/lib/api-auth"
import { checkRateLimit } from "@/lib/rate-limit"
import { runWithTenant } from "@/lib/rls-context"
import { withRlsAuth } from "@/lib/with-rls"
import { storeDiscussionFile } from "./files"
import { DISCUSSION_FILE_MAX, DISCUSSION_SCOPE, FILES_PER_MESSAGE, MESSAGES_PER_MINUTE, type DiscussionPerson, type DiscussionRecord } from "./model"
import { tellAboutMessage } from "./notify"
import { discussionPeople } from "./people"
import {
  discussionRecord,
  discussionSummary,
  editMessage,
  followDiscussion,
  markDiscussionRead,
  openThread,
  readDiscussion,
  removeMessage,
  sendMessage,
  type RecordHead,
  type RecordRef,
} from "./store"

/**
 * The same five routes under a deal and under a contract. The right to READ the record is the whole right: whoever
 * opens the card may take part in its discussion, including a role that cannot change the card. A reviewer under
 * an NDA and an API key may not: this is people talking to each other.
 */
type Ctx<P> = { params: Promise<P> }
type Entry = { ref: RecordRef; head: RecordHead; me: DiscussionPerson; auth: AuthResult }

const refuse = (code: string, status: number, extra: Record<string, unknown> = {}) => NextResponse.json({ error: code, code, ...extra }, { status })
const CHANGE_STATUS: Record<string, number> = { NOT_FOUND: 404, NOT_YOURS: 403, REMOVED: 409 }

const textField = z.string().max(20_000)
const idsField = z.array(z.string().min(1).max(64)).max(100).default([])
const sendBody = z.object({
  text: textField,
  clientMessageId: z.string().regex(/^[A-Za-z0-9-]{8,64}$/),
  mentions: idsField,
  fileIds: z.array(z.string().min(1).max(64)).max(FILES_PER_MESSAGE).default([]),
  replyToId: z.string().min(1).max(64).nullish(),
}).strict()
const stateBody = z.union([z.object({ following: z.boolean() }).strict(), z.object({ readUpTo: z.string().min(1).max(64) }).strict()])
const editBody = z.object({ text: textField, mentions: idsField }).strict()

export function discussionRoutes(record: DiscussionRecord) {
  const scope = DISCUSSION_SCOPE[record]

  function entry<P extends { id: string }>(handler: (req: NextRequest, entry: Entry, params: P) => Promise<Response>) {
    return withRlsAuth(scope, "read", async (req: NextRequest, auth: AuthResult, { params }: Ctx<P>) => {
      if (auth.principalType !== "session" || (auth.role as string) === "reviewer") return refuse("STAFF_ONLY", 403)
      const values = await params
      const ref: RecordRef = { orgId: auth.orgId, record, recordId: values.id }
      const head = await discussionRecord(ref)
      if (!head) return refuse("NOT_FOUND", 404)
      return handler(req, { ref, head, me: { id: auth.userId, name: auth.name ?? "" }, auth }, values)
    })
  }

  /** After the answer: a colleague's phone must not hold the sender's message. */
  const tell = (entry: Entry, sent: Parameters<typeof tellAboutMessage>[3]) =>
    after(() => runWithTenant(entry.ref.orgId, () => tellAboutMessage(entry.ref, entry.head, entry.me, sent)).catch(() => undefined))

  return {
    /** GET …/discussion (?summary=1 — the button's number; ?from= / ?before= — a place), POST — a message, PATCH — follow or «read up to». */
    discussion: {
      GET: entry<{ id: string }>(async (req, { ref, me }) => {
        const query = new URL(req.url).searchParams
        if (query.get("summary")) return NextResponse.json({ success: true, data: await discussionSummary(ref, me.id) })
        return NextResponse.json({ success: true, data: await readDiscussion(ref, me, { from: query.get("from"), before: query.get("before") }) })
      }),
      POST: entry<{ id: string }>(async (req, entry) => {
        if (!checkRateLimit(`discussion:${entry.me.id}`, { maxRequests: MESSAGES_PER_MINUTE, windowMs: 60_000 })) return refuse("TOO_FAST", 429)
        const body = sendBody.safeParse(await req.json().catch(() => null))
        if (!body.success) return refuse("INVALID", 400)
        const result = await sendMessage(entry.ref, entry.head, entry.me.id, body.data)
        if (!result.ok) return refuse(result.code, result.code === "FILES_GONE" || result.code === "REPLY_GONE" ? 409 : 400)
        if (!result.sent.repeated) tell(entry, result.sent)
        return NextResponse.json({ success: true, data: { id: result.sent.messageId, repeated: result.sent.repeated } }, { status: result.sent.repeated ? 200 : 201 })
      }),
      PATCH: entry<{ id: string }>(async (req, { ref, me }) => {
        const body = stateBody.safeParse(await req.json().catch(() => null))
        if (!body.success) return refuse("INVALID", 400)
        if ("following" in body.data) await followDiscussion(ref, me.id, body.data.following)
        else if (!(await markDiscussionRead(ref, me.id, body.data.readUpTo))) return refuse("NOT_FOUND", 404)
        return NextResponse.json({ success: true })
      }),
    },
    /** …/discussion/messages/[messageId] — the author changes or removes their own. */
    message: {
      PATCH: entry<{ id: string; messageId: string }>(async (req, entry, { messageId }) => {
        const body = editBody.safeParse(await req.json().catch(() => null))
        if (!body.success) return refuse("INVALID", 400)
        const result = await editMessage(entry.ref, entry.me.id, messageId, body.data)
        if (!result.ok) return refuse(result.code, CHANGE_STATUS[result.code] ?? 400)
        if (result.mentioned.length > 0) tell(entry, { messageId, mentioned: result.mentioned, followers: [] })
        return NextResponse.json({ success: true })
      }),
      DELETE: entry<{ id: string; messageId: string }>(async (_req, { ref, me }, { messageId }) => {
        const result = await removeMessage(ref, me.id, messageId)
        return result.ok ? NextResponse.json({ success: true }) : refuse(result.code, CHANGE_STATUS[result.code] ?? 400)
      }),
    },
    /** …/discussion/files — one file, before the message that names it. */
    files: {
      POST: entry<{ id: string }>(async (req, { ref, me }) => {
        if (!checkRateLimit(`discussion-file:${me.id}`, { maxRequests: 60, windowMs: 60_000 })) return refuse("TOO_FAST", 429)
        if (Number(req.headers.get("content-length") ?? 0) > DISCUSSION_FILE_MAX + 64 * 1024) return refuse("FILE", 413, { refusal: "too_big" })
        const file = (await req.formData().catch(() => null))?.get("file")
        if (!file || typeof file === "string") return refuse("INVALID", 400)
        const stored = await storeDiscussionFile({ orgId: ref.orgId, threadId: await openThread(ref), userId: me.id, file })
        return stored.ok ? NextResponse.json({ success: true, data: stored.file }, { status: 201 }) : refuse("FILE", 400, { refusal: stored.refusal })
      }),
    },
    /** …/discussion/people — who can be called with @. */
    people: {
      GET: entry<{ id: string }>(async (_req, { ref, me }) => {
        const people = await discussionPeople(ref.orgId, record)
        return NextResponse.json({ success: true, data: people.filter((person) => person.id !== me.id) })
      }),
    },
  }
}
