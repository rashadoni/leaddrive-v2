/**
 * GET /api/v1/conversation-insights/checklist — the company's quality checklist, whether this person may write
 *     it, and (for those who review) how often supervisors left the AI's answers as they were.
 * PUT /api/v1/conversation-insights/checklist  { questions: [{ readyKey } | { id?, text }] | null }
 *     The whole list, in its order; `null` returns the ready list. A manager or an administrator, in person.
 *
 * A call is answered against the list of the day it is analysed and keeps a copy of it: a save here changes
 * the calls analysed from now on, never an old one (src/lib/call-quality/checklist.ts).
 */
import { NextResponse } from "next/server"
import { z } from "zod"
import { withRlsAuth } from "@/lib/with-rls"
import { mayManageChecklist, readChecklistPage, saveChecklist } from "@/lib/call-quality/checklist-store"

const Body = z.object({ questions: z.array(z.unknown()).max(50).nullable() }).strict()

export const GET = withRlsAuth("voip", "read", async (_req, auth) => {
  try {
    const page = await readChecklistPage({ organizationId: auth.orgId, role: auth.role, userId: auth.userId })
    return NextResponse.json({ success: true, data: page })
  } catch (error) {
    console.error("[conversation-insights] checklist not read", error instanceof Error ? error.name : "unknown")
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})

export const PUT = withRlsAuth("voip", "write", async (req, auth) => {
  // The list decides how people's work is judged: a person writes it, under their own name.
  if (auth.principalType !== "session" || !mayManageChecklist(auth.role)) {
    return NextResponse.json({ error: "Only a manager writes the checklist", code: "CHECKLIST_MANAGER_ONLY" }, { status: 403 })
  }
  const body = Body.safeParse(await req.json().catch(() => null))
  if (!body.success) return NextResponse.json({ error: "Invalid body", code: "INVALID_BODY" }, { status: 400 })
  try {
    const saved = await saveChecklist({ organizationId: auth.orgId, role: auth.role, userId: auth.userId, questions: body.data.questions })
    if (!saved.ok) {
      return NextResponse.json({ error: "The checklist cannot be saved as written", code: `CHECKLIST_${saved.problem}`, index: saved.index }, { status: saved.problem === "FORBIDDEN" ? 403 : 400 })
    }
    return NextResponse.json({ success: true, data: { questions: saved.questions, own: saved.own } })
  } catch (error) {
    console.error("[conversation-insights] checklist not saved", error instanceof Error ? error.name : "unknown")
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})
