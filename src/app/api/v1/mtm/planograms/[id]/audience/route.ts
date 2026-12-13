import { NextResponse } from "next/server"
import { refuse, withPlanograms } from "@/lib/mtm/planogram/access"
import { ChoiceInput, readInput } from "@/lib/mtm/planogram/inputs"
import { audience } from "@/lib/mtm/planogram/publish"

/** How many stores and agents a choice reaches, before anything is published. */
export const POST = withPlanograms("read", async (req, ctx) => {
  const choice = await readInput(req, ChoiceInput)
  if (!choice) return refuse(400, "MTM_PLANOGRAM_INVALID")
  const reach = await audience(ctx, choice)
  return reach ? NextResponse.json({ success: true, data: reach }) : refuse(403, "MTM_PLANOGRAM_STORE_OUT_OF_REACH")
})
