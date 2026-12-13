"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { useShellRefresh } from "@/components/shell-events-provider"
import { shrinkPicture } from "@/lib/client/shrink-picture"
import {
  discussionApi,
  fileRefusal,
  PICTURE_MAX_SIDE,
  type DiscussionFile,
  type DiscussionMessage,
  type DiscussionPerson,
  type DiscussionRecord,
  type DiscussionSummary,
  type DiscussionView,
  type FileRefusal,
} from "@/lib/discussions/model"

export type SendProblem = { code: FileRefusal | "network" | "too_fast" | "gone" | "server"; fileName?: string }

/** A message on its way: on the screen at once, and still there with «Yenidən göndər» when it did not go. */
export interface OutgoingMessage {
  clientMessageId: string
  text: string
  mentions: DiscussionPerson[]
  files: Array<{ file: File; stored?: DiscussionFile }>
  replyTo: DiscussionMessage | null
  at: string
  state: "sending" | "failed"
  problem?: SendProblem
}

const json = { "Content-Type": "application/json" }
const newId = () => (typeof crypto !== "undefined" && crypto.randomUUID ? crypto.randomUUID() : `m-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`)

/**
 * The discussion of one record as the card holds it: the button's number while the panel is closed, the messages
 * while it is open, and what is being sent. A read answers for the moment it began: a later one wins.
 */
export function useDiscussion(record: DiscussionRecord, recordId: string, open: boolean, enabled: boolean) {
  const api = discussionApi(record, recordId)
  const [summary, setSummary] = useState<DiscussionSummary | null>(null)
  const [view, setView] = useState<DiscussionView | null>(null)
  const [failed, setFailed] = useState(false)
  /** Where «Yeni mesajlar» stands since the panel was opened; reading does not move it. */
  const [divider, setDivider] = useState<string | null>(null)
  const [outbox, setOutbox] = useState<OutgoingMessage[]>([])
  const [people, setPeople] = useState<DiscussionPerson[] | null>(null)
  const reads = useRef(0)
  const firstShown = useRef<string | null>(null)
  const marked = useRef<string | null>(null)
  const dividerSet = useRef(false)

  const readSummary = useCallback(async () => {
    const mine = ++reads.current
    const res = await fetch(`${api}?summary=1`, { credentials: "include" }).catch(() => null)
    if (!res?.ok) return
    const body = await res.json().catch(() => null)
    if (mine === reads.current && body?.data) setSummary(body.data as DiscussionSummary)
  }, [api])

  const load = useCallback(async (from?: string | null) => {
    const mine = ++reads.current
    const start = from ?? firstShown.current
    const res = await fetch(`${api}${start ? `?from=${encodeURIComponent(start)}` : ""}`, { credentials: "include" }).catch(() => null)
    const body = res?.ok ? await res.json().catch(() => null) : null
    if (mine !== reads.current) return
    if (!body?.data) { setFailed(true); return }
    const next = body.data as DiscussionView
    setFailed(false)
    firstShown.current = next.messages[0]?.id ?? null
    if (!dividerSet.current) { dividerSet.current = true; setDivider(next.firstUnreadId) }
    setView(next)
    // Everything up to the last message is on the screen now.
    const last = next.messages.at(-1)?.id
    if (last && last !== marked.current) {
      marked.current = last
      void fetch(api, { method: "PATCH", credentials: "include", headers: json, body: JSON.stringify({ readUpTo: last }) })
        .then((sent) => { if (!sent.ok) marked.current = null })
        .catch(() => { marked.current = null })
    }
    setSummary({ total: next.total, unread: 0 })
  }, [api])

  const loadOlder = useCallback(async () => {
    const first = firstShown.current
    if (!first) return
    const res = await fetch(`${api}?before=${encodeURIComponent(first)}`, { credentials: "include" }).catch(() => null)
    const body = res?.ok ? await res.json().catch(() => null) : null
    if (!body?.data || firstShown.current !== first) return
    const page = body.data as DiscussionView
    firstShown.current = page.messages[0]?.id ?? first
    setView((now) => (now ? { ...now, messages: [...page.messages, ...now.messages], older: page.older } : now))
  }, [api])

  // Closed, the panel forgets where «new» began: opened again, it asks anew.
  useEffect(() => {
    if (open) return
    dividerSet.current = false
    firstShown.current = null
  }, [open])

  // Told by the stream that some discussion moved; without a stream — once a minute, and only a tab on screen.
  useShellRefresh("teamchat", () => { if (open) { if (dividerSet.current) void load() } else void readSummary() }, 60_000, enabled)

  const readPeople = useCallback(async () => {
    const res = await fetch(`${api}/people`, { credentials: "include" }).catch(() => null)
    const body = res?.ok ? await res.json().catch(() => null) : null
    if (body?.data) setPeople(body.data as DiscussionPerson[])
  }, [api])

  const deliver = useCallback(async (message: OutgoingMessage) => {
    const change = (patch: Partial<OutgoingMessage>) =>
      setOutbox((list) => list.map((one) => (one.clientMessageId === message.clientMessageId ? { ...one, ...patch } : one)))
    const fail = (problem: SendProblem) => change({ state: "failed", problem })
    change({ state: "sending", problem: undefined })
    const files = [...message.files]
    for (let index = 0; index < files.length; index += 1) {
      const entry = files[index]
      if (entry.stored) continue // a retry sends only what did not get there
      const file = await shrinkPicture(entry.file, PICTURE_MAX_SIDE)
      const refusal = fileRefusal(file)
      if (refusal) return fail({ code: refusal, fileName: entry.file.name })
      const form = new FormData()
      form.append("file", file, file.name)
      const res = await fetch(`${api}/files`, { method: "POST", credentials: "include", body: form }).catch(() => null)
      const body = await res?.json().catch(() => null)
      if (!res?.ok || !body?.data) {
        return fail({ code: !res ? "network" : (body?.refusal as FileRefusal | undefined) ?? (res.status === 429 ? "too_fast" : "server"), fileName: entry.file.name })
      }
      files[index] = { ...entry, stored: body.data as DiscussionFile }
      change({ files: [...files] })
    }
    const res = await fetch(api, {
      method: "POST", credentials: "include", headers: json,
      body: JSON.stringify({
        text: message.text, clientMessageId: message.clientMessageId, mentions: message.mentions.map((person) => person.id),
        fileIds: files.flatMap((entry) => (entry.stored ? [entry.stored.id] : [])), replyToId: message.replyTo?.id ?? null,
      }),
    }).catch(() => null)
    if (!res?.ok) return fail({ code: !res ? "network" : res.status === 429 ? "too_fast" : res.status === 409 ? "gone" : "server" })
    await load()
    setOutbox((list) => list.filter((one) => one.clientMessageId !== message.clientMessageId))
  }, [api, load])

  const send = useCallback((input: { text: string; mentions: DiscussionPerson[]; files: File[]; replyTo: DiscussionMessage | null }) => {
    const message: OutgoingMessage = {
      ...input, files: input.files.map((file) => ({ file })), clientMessageId: newId(), at: new Date().toISOString(), state: "sending",
    }
    setOutbox((list) => [...list, message])
    void deliver(message)
  }, [deliver])
  const discard = useCallback((id: string) => setOutbox((list) => list.filter((one) => one.clientMessageId !== id)), [])

  const change = useCallback(async (messageId: string, body: { text: string; mentions: DiscussionPerson[] } | null): Promise<boolean> => {
    const res = await fetch(`${api}/messages/${encodeURIComponent(messageId)}`, {
      method: body ? "PATCH" : "DELETE", credentials: "include",
      ...(body ? { headers: json, body: JSON.stringify({ text: body.text, mentions: body.mentions.map((person) => person.id) }) } : {}),
    }).catch(() => null)
    if (res?.ok) await load()
    return Boolean(res?.ok)
  }, [api, load])

  const follow = useCallback(async (following: boolean): Promise<boolean> => {
    const res = await fetch(api, { method: "PATCH", credentials: "include", headers: json, body: JSON.stringify({ following }) }).catch(() => null)
    if (res?.ok) await load()
    return Boolean(res?.ok)
  }, [api, load])

  return { summary, view, failed, divider, outbox, people, load, loadOlder, readPeople, send, deliver, discard, change, follow }
}
export type Discussion = ReturnType<typeof useDiscussion>
