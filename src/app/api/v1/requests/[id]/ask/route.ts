/** «Sual ver»: the decider asks the author; the step keeps waiting. */
import { NextResponse } from "next/server"
import { z } from "zod"
import { withRlsAuth } from "@/lib/with-rls"
import { loadRequest } from "@/lib/requests/view"
import { refusal, requestReader } from "@/lib/requests/server"
import { askAboutRequest } from "@/lib/requests/store"
import { notifyTalk } from "@/lib/requests/notify"

const schema = z.strictObject({ stepId: z.string().min(1).max(64), text: z.string().max(2000) })

export const POST = withRlsAuth("requests", "write", async (req, auth, { params }: { params: Promise<{ id: string }> }) => {
  const { id } = await params
  const parsed = schema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: "Invalid request", code: "INVALID" }, { status: 400 })
  // whoever does not see the request is told it is not there, not that it is somebody else's
  if (!(await loadRequest(requestReader(auth), id))) return NextResponse.json({ error: "Not found", code: "NOT_FOUND" }, { status: 404 })
  try {
    await askAboutRequest({ orgId: auth.orgId, person: { userId: auth.userId, role: auth.role }, requestId: id, stepId: parsed.data.stepId, text: parsed.data.text, via: "crm" })
    await notifyTalk(auth.orgId, id, "question", auth.userId, null, parsed.data.text.trim())
    return NextResponse.json({ success: true, data: await loadRequest(requestReader(auth), id) })
  } catch (error) {
    return refusal(error, "requests ask")
  }
})
