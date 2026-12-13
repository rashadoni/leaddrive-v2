import { NextResponse } from "next/server"
import { z } from "zod"
import { refuse, withPlanograms } from "@/lib/mtm/planogram/access"
import { isDayKey, readInput } from "@/lib/mtm/planogram/inputs"
import { giveMissingTasks, weekResults } from "@/lib/mtm/planogram/results"

export const GET = withPlanograms("read", async (req, ctx) => {
  const week = new URL(req.url).searchParams.get("week")
  if (week && !isDayKey(week)) return refuse(400, "MTM_PLANOGRAM_INVALID")
  return NextResponse.json({ success: true, data: await weekResults(ctx, week) })
})

/** «Give a task» for a product missing on the shelves of that week. */
export const POST = withPlanograms("write", async (req, ctx) => {
  const input = await readInput(req, z.object({ productId: z.string().min(1).max(128), week: z.string().refine(isDayKey) }).strict())
  if (!input) return refuse(400, "MTM_PLANOGRAM_INVALID")
  const given = await giveMissingTasks(ctx, input)
  return given ? NextResponse.json({ success: true, data: given }) : refuse(404, "MTM_PLANOGRAM_NOTHING_MISSING")
})
