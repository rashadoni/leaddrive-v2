import { NextResponse } from "next/server"
import { z } from "zod"
import { prisma } from "@/lib/prisma"
import { withRlsAuth } from "@/lib/with-rls"
import { MAX_ENTRY_MINUTES } from "@/lib/tasks/time-entries"
import { closeTimer, runningTimerOf } from "@/lib/tasks/time-store"

/**
 * One's own running timer, whatever task it runs on — the strip above «Mənim
 * işlərim» and the boards (owner, 2026-12-13).
 *
 *   GET                                   { running: { task, startedAt } | null }
 *   POST {entryId, action:"stop", minutes?}   stops it; `minutes` is how long a forgotten one really was
 *
 * It stops from here even when the task has since left the person's boards:
 * the time is theirs.
 */
const stopSchema = z.strictObject({
  action: z.literal("stop"),
  entryId: z.string().min(1),
  minutes: z.number().int().min(1).max(MAX_ENTRY_MINUTES).optional(),
})

export const GET = withRlsAuth("tasks", "read", async (_req, auth) => {
  return NextResponse.json({ success: true, data: { running: auth.userId ? await runningTimerOf(auth.orgId, auth.userId) : null } })
})

export const POST = withRlsAuth("tasks", "write", async (req, auth) => {
  if (!auth.userId) return NextResponse.json({ error: "Time is written by a person" }, { status: 400 })
  const parsed = stopSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 })
  const running = await runningTimerOf(auth.orgId, auth.userId)
  // Another tab stopped it, or started one elsewhere: that timer is not this button's to stop.
  if (running?.id === parsed.data.entryId) await closeTimer(prisma, running, new Date(), parsed.data.minutes)
  return NextResponse.json({ success: true, data: { running: await runningTimerOf(auth.orgId, auth.userId) } })
})
