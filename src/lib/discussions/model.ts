/**
 * «Müzakirə» — colleagues talk about a deal or a contract inside its card (owner 2026-12-13, mock «Обсуждение в
 * карточке» — «начинай»; plan docs/module-plans/team-chat.md). What the server and the panel agree on; no
 * database and no React here, both import it.
 */

export const DISCUSSION_RECORDS = ["deal", "contract"] as const
export type DiscussionRecord = (typeof DISCUSSION_RECORDS)[number]

/** The right that opens the record opens its discussion (permissions.ts vocabulary). */
export const DISCUSSION_SCOPE: Record<DiscussionRecord, "deals" | "contracts"> = { deal: "deals", contract: "contracts" }

/** Where the panel of a record reads and writes: `/api/v1/deals/<id>/discussion`. */
export function discussionApi(record: DiscussionRecord, recordId: string): string {
  return `/api/v1/${DISCUSSION_SCOPE[record]}/${encodeURIComponent(recordId)}/discussion`
}

export const MESSAGE_MAX = 4000
export const FILES_PER_MESSAGE = 10
/** The Next proxy cuts a request body at 10 MB; the form around the file needs a little of it. */
export const DISCUSSION_FILE_MAX = 10 * 1024 * 1024
/** A picture is made smaller in the browser before it is sent. */
export const PICTURE_MAX_SIDE = 1920
export const MESSAGES_PER_MINUTE = 30
/** One read of the list: the newest, or everything from a named message on, up to the ceiling. */
export const PAGE_MESSAGES = 50
export const MAX_MESSAGES = 300

export const DISCUSSION_FILE_SUBDIR = "discussion-files"
const FILE_TYPES: Record<string, string> = {
  pdf: "application/pdf",
  doc: "application/msword",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xls: "application/vnd.ms-excel",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ppt: "application/vnd.ms-powerpoint",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
  txt: "text/plain",
  csv: "text/csv",
}
export const DISCUSSION_FILE_ACCEPT = Object.keys(FILE_TYPES).map((ext) => `.${ext}`).join(",")

/** The extension and the type a file is stored under — by its name; null for one that is not taken. */
export function discussionFileType(name: string): { extension: string; mimeType: string } | null {
  const extension = name.includes(".") ? name.slice(name.lastIndexOf(".") + 1).toLowerCase() : ""
  const mimeType = FILE_TYPES[extension]
  return mimeType ? { extension, mimeType } : null
}
export const isPicture = (mimeType: string) => mimeType.startsWith("image/")

export type FileRefusal = "too_big" | "type" | "content" | "empty"

/** What can be said about a file before a byte leaves the computer. */
export function fileRefusal(file: { name: string; size: number }): FileRefusal | null {
  if (!discussionFileType(file.name)) return "type"
  if (file.size <= 0) return "empty"
  if (file.size > DISCUSSION_FILE_MAX) return "too_big"
  return null
}

export interface DiscussionPerson { id: string; name: string }

export interface DiscussionFile {
  id: string
  name: string
  size: number
  mimeType: string
  url: string
}

export interface DiscussionMessage {
  id: string
  /** Null — somebody whose account is gone. */
  author: DiscussionPerson | null
  /** Null in a removed message and in one of files alone. */
  text: string | null
  mentions: DiscussionPerson[]
  replyTo: { id: string; author: DiscussionPerson | null; text: string | null; removed: boolean; files: number } | null
  files: DiscussionFile[]
  createdAt: string
  edited: boolean
  removed: boolean
}

export interface DiscussionSummary {
  /** Messages that can still be read. */
  total: number
  /** Colleagues' messages since the reader last looked; 0 for somebody who never took part. */
  unread: number
}

export interface DiscussionView extends DiscussionSummary {
  me: DiscussionPerson
  messages: DiscussionMessage[]
  /** There are messages before the first one given. */
  older: boolean
  /** Where «Yeni mesajlar» stands. */
  firstUnreadId: string | null
  following: boolean
  followers: DiscussionPerson[]
}

/** The entity type of a discussion's bell row: the record's module decides who sees it (taxonomy.ts). */
export const discussionNoticeEntity = (record: DiscussionRecord) => `${record}_discussion`

/** The bell row of one mention names the message; the row «there is something new» — the record alone. */
export const discussionNoticeId = (recordId: string, messageId?: string) => (messageId ? `${recordId}:${messageId}` : recordId)

/** The kind a person switches off in their notification settings: «called in a discussion». */
export const discussionMentionKind = (record: DiscussionRecord) => `${record}.discussion_mention`

/** The kind of a bell row that calls this very person; null for any other row (a follower's names no message). */
export function calledInDiscussion(entityType: string | null | undefined, entityId: string | null | undefined): string | null {
  const record = DISCUSSION_RECORDS.find((one) => discussionNoticeEntity(one) === entityType)
  return record && entityId?.includes(":") ? discussionMentionKind(record) : null
}

const RECORD_PAGE: Record<DiscussionRecord, string> = { deal: "/deals", contract: "/contracts" }
export const DISCUSSION_PARAM = "talk"

/** `/deals/<id>?talk=<message>` — the card with the panel open on that message; `talk=open` — on what is new. */
export function discussionUrl(record: DiscussionRecord, recordId: string, messageId?: string | null): string {
  return `${RECORD_PAGE[record]}/${recordId}?${DISCUSSION_PARAM}=${messageId || "open"}`
}

/** The address a bell row or a push of a discussion opens; null — not a discussion's. */
export function discussionNoticeUrl(entityType: string | null | undefined, entityId: string | null | undefined): string | null {
  const record = DISCUSSION_RECORDS.find((one) => discussionNoticeEntity(one) === entityType)
  if (!record) return null
  const [recordId, messageId] = (entityId ?? "").split(":")
  return recordId ? discussionUrl(record, recordId, messageId) : RECORD_PAGE[record]
}

/** One line of a message for the quote above an answer. */
export function excerpt(text: string, limit = 140): string {
  const line = text.replace(/\s+/g, " ").trim()
  return line.length > limit ? `${line.slice(0, limit - 1).trimEnd()}…` : line
}

/** The text cut into plain pieces and names called with @ — the names only of people the message really called. */
export function mentionPieces(text: string, people: readonly DiscussionPerson[]): Array<{ text: string; mention: boolean }> {
  const names = [...new Set(people.map((person) => `@${person.name}`))].filter((name) => name.length > 1).sort((a, b) => b.length - a.length)
  if (names.length === 0) return [{ text, mention: false }]
  const pieces: Array<{ text: string; mention: boolean }> = []
  let rest = text
  while (rest) {
    let at = -1
    let found = ""
    for (const name of names) {
      const index = rest.indexOf(name)
      if (index >= 0 && (at < 0 || index < at)) { at = index; found = name }
    }
    if (at < 0) { pieces.push({ text: rest, mention: false }); break }
    if (at > 0) pieces.push({ text: rest.slice(0, at), mention: false })
    pieces.push({ text: found, mention: true })
    rest = rest.slice(at + found.length)
  }
  return pieces
}
