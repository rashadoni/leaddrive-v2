import { NextResponse } from "next/server"
import { withRlsAuth } from "@/lib/with-rls"
import { isDay } from "@/lib/tasks/time-entries"
import { loadMyWeek } from "@/lib/tasks/time-store"

/** «Mənim işlərim → Vaxtım»: the caller's own week, Monday to Sunday, around `?day=` (today without it). */
export const GET = withRlsAuth("tasks", "read", async (req, auth) => {
  if (!auth.userId) return NextResponse.json({ error: "Time is written by a person" }, { status: 400 })
  const day = new URL(req.url).searchParams.get("day")
  if (day !== null && !isDay(day)) return NextResponse.json({ error: "Invalid day" }, { status: 400 })
  return NextResponse.json({ success: true, data: await loadMyWeek(auth.orgId, auth.userId, day) })
})
