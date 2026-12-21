import { NextResponse } from "next/server"
import { z } from "zod"
import type { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { withRlsAuth } from "@/lib/with-rls"
import { openTaskFor } from "@/lib/tasks/task-access"
import { MAX_ENTRY_MINUTES, isDay } from "@/lib/tasks/time-entries"
import { closeTimer, dayOf, momentOfDay, timeZoneOf } from "@/lib/tasks/time-store"
import { createRestActorContext } from "@/lib/crm-commands/actor-context"
import { logTaskTimeCommand } from "@/lib/crm-commands/task/task-work"
import { crmCommandErrorResponse } from "@/lib/crm-commands/rest-response"

/**
 * Time on a task — Bordio's «Start timer» and «Log time» (owner, 2026-11-07).
 *
 *   GET                         entries, total minutes, and the caller's running timer
 *   POST {action:"start"}       start a timer here; a timer running on another task stops first
 *   POST {action:"stop"}        stop the caller's timer on this task
 *   POST {action:"log", minutes, day?, note?}    write time by hand, for a calendar day
 *   PATCH {entryId, minutes?, day?, note?}       correct one's own entry (an admin: anyone's)
 *   DELETE ?entryId=            remove one's own entry (an admin: anyone's)
 *
 * A day is the organization's (time-store.ts); time is not written ahead of it.
 *
 * One running timer per person across the organization — a partial unique
 * index in the migration, not only this code.
 */
type Ctx = { params: Promise<{ id: string }> }

const postSchema = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("start") }),
  z.strictObject({ action: z.literal("stop") }),
  z.strictObject({
    action: z.literal("log"),
    minutes: z.number().int().min(1).max(MAX_ENTRY_MINUTES),
    day: z.string().refine(isDay, "Invalid day").optional(),
    date: z.string().refine((value) => !Number.isNaN(Date.parse(value)), "Invalid date").optional(),
    note: z.string().trim().max(500).optional(),
  }),
])

const patchSchema = z.strictObject({
  entryId: z.string().min(1),
  minutes: z.number().int().min(1).max(MAX_ENTRY_MINUTES).optional(),
  day: z.string().refine(isDay, "Invalid day").optional(),
  note: z.string().trim().max(500).nullable().optional(),
})

const isAdmin = (role: string) => role === "admin" || role === "superadmin"
const aheadOfToday = () => NextResponse.json({ error: "Time is not written ahead", code: "DAY_AHEAD" }, { status: 400 })

const entrySelect = {
  id: true, source: true, startedAt: true, endedAt: true, minutes: true, note: true,
  user: { select: { id: true, name: true } },
} satisfies Prisma.TaskTimeEntrySelect

async function summary(organizationId: string, taskId: string, reader: { userId?: string | null; role: string }) {
  const [rows, zone] = await Promise.all([
    prisma.taskTimeEntry.findMany({ where: { organizationId, taskId }, orderBy: [{ startedAt: "desc" }, { createdAt: "desc" }], select: entrySelect }),
    timeZoneOf(organizationId),
  ])
  const entries = rows.map((entry) => ({
    ...entry,
    day: dayOf(entry.startedAt, zone),
    mayEdit: isAdmin(reader.role) || (!!reader.userId && entry.user?.id === reader.userId),
  }))
  const totalMinutes = entries.reduce((sum, entry) => sum + (entry.minutes ?? 0), 0)
  const running = entries.find((entry) => entry.endedAt === null && entry.user?.id === reader.userId) ?? null
  return { entries, totalMinutes, running, today: dayOf(new Date(), zone) }
}

export const GET = withRlsAuth("tasks", "read", async (_req, auth, { params }: Ctx) => {
  const { id } = await params
  const task = await openTaskFor(prisma, { organizationId: auth.orgId, userId: auth.userId, role: auth.role, taskId: id })
  if (!task) return NextResponse.json({ error: "Not found" }, { status: 404 })
  return NextResponse.json({ success: true, data: await summary(auth.orgId, id, auth) })
})

export const POST = withRlsAuth("tasks", "write", async (req, auth, { params }: Ctx) => {
  const { id } = await params
  if (!auth.userId) return NextResponse.json({ error: "Time is written by a person" }, { status: 400 })
  const task = await openTaskFor(prisma, { organizationId: auth.orgId, userId: auth.userId, role: auth.role, taskId: id })
  if (!task) return NextResponse.json({ error: "Not found" }, { status: 404 })
  const parsed = postSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 })
  const userId = auth.userId
  const now = new Date()

  // Time written by hand — the same command the voice assistant uses.
  if (parsed.data.action === "log") {
    const { minutes, day, note } = parsed.data
    let { date } = parsed.data
    if (day) {
      const zone = await timeZoneOf(auth.orgId)
      if (day > dayOf(now, zone)) return aheadOfToday()
      date = momentOfDay(day, zone, now).toISOString()
    }
    try {
      await logTaskTimeCommand(
        createRestActorContext({ organizationId: auth.orgId, userId, role: auth.role }),
        id,
        { minutes, ...(date !== undefined ? { date } : {}), ...(note !== undefined ? { note } : {}) },
      )
    } catch (error) {
      return crmCommandErrorResponse(error)
    }
    return NextResponse.json({ success: true, data: await summary(auth.orgId, id, auth) })
  }

  await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
    const running = await tx.taskTimeEntry.findFirst({ where: { organizationId: auth.orgId, userId, endedAt: null } })
    const close = async () => {
      if (running) await closeTimer(tx, running, now)
    }
    if (parsed.data.action === "start") {
      if (running?.taskId === id) return
      await close()
      await tx.taskTimeEntry.create({ data: { organizationId: auth.orgId, taskId: id, userId, source: "timer", startedAt: now } })
    } else if (parsed.data.action === "stop") {
      if (running?.taskId === id) await close()
    }
  })
  return NextResponse.json({ success: true, data: await summary(auth.orgId, id, auth) })
})

export const PATCH = withRlsAuth("tasks", "write", async (req, auth, { params }: Ctx) => {
  const { id } = await params
  const task = await openTaskFor(prisma, { organizationId: auth.orgId, userId: auth.userId, role: auth.role, taskId: id })
  if (!task) return NextResponse.json({ error: "Not found" }, { status: 404 })
  const parsed = patchSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 })
  const { entryId, minutes, day, note } = parsed.data
  // Somebody else's entry does not exist for a person who may not correct it.
  const entry = await prisma.taskTimeEntry.findFirst({
    where: { id: entryId, organizationId: auth.orgId, taskId: id, ...(isAdmin(auth.role) ? {} : { userId: auth.userId ?? "-" }) },
    select: { startedAt: true, endedAt: true, minutes: true },
  })
  if (!entry) return NextResponse.json({ error: "Not found" }, { status: 404 })
  if (!entry.endedAt) return NextResponse.json({ error: "The timer is still running", code: "TIMER_RUNNING" }, { status: 409 })
  const now = new Date()
  const zone = await timeZoneOf(auth.orgId)
  if (day && day > dayOf(now, zone)) return aheadOfToday()
  // The same day keeps its moment, so correcting a note does not reorder the list.
  const startedAt = day && day !== dayOf(entry.startedAt, zone) ? momentOfDay(day, zone, now) : entry.startedAt
  const spent = minutes ?? entry.minutes ?? 0
  await prisma.taskTimeEntry.updateMany({
    where: { id: entryId, organizationId: auth.orgId, endedAt: { not: null } },
    data: {
      minutes: spent, startedAt, endedAt: new Date(startedAt.getTime() + spent * 60_000),
      ...(note === undefined ? {} : { note: note || null }),
      editedAt: now, editedBy: auth.userId ?? null,
    },
  })
  return NextResponse.json({ success: true, data: await summary(auth.orgId, id, auth) })
})

export const DELETE = withRlsAuth("tasks", "write", async (req, auth, { params }: Ctx) => {
  const { id } = await params
  const task = await openTaskFor(prisma, { organizationId: auth.orgId, userId: auth.userId, role: auth.role, taskId: id })
  if (!task) return NextResponse.json({ error: "Not found" }, { status: 404 })
  const entryId = new URL(req.url).searchParams.get("entryId")
  if (!entryId) return NextResponse.json({ error: "entryId is required" }, { status: 400 })
  const removed = await prisma.taskTimeEntry.deleteMany({
    where: { id: entryId, organizationId: auth.orgId, taskId: id, ...(isAdmin(auth.role) ? {} : { userId: auth.userId ?? "-" }) },
  })
  if (removed.count === 0) return NextResponse.json({ error: "Not found" }, { status: 404 })
  return NextResponse.json({ success: true, data: await summary(auth.orgId, id, auth) })
})
