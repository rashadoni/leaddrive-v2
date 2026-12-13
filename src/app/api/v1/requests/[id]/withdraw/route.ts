/** The author takes the request back while nobody has finished deciding it. */
import { NextResponse } from "next/server"

import { withRlsAuth } from "@/lib/with-rls"
import { loadRequest } from "@/lib/requests/view"
import { refusal, requestReader } from "@/lib/requests/server"
import { withdrawRequest } from "@/lib/requests/store"
import { settleRequestCards } from "@/lib/requests/telegram"

export const POST = withRlsAuth("requests", "write", async (_req, auth, { params }: { params: Promise<{ id: string }> }) => {
  const { id } = await params

  // whoever does not see the request is told it is not there, not that it is somebody else's
  if (!(await loadRequest(requestReader(auth), id))) return NextResponse.json({ error: "Not found", code: "NOT_FOUND" }, { status: 404 })
  try {
    await withdrawRequest({ orgId: auth.orgId, userId: auth.userId, requestId: id })
    await settleRequestCards(auth.orgId, id)
    return NextResponse.json({ success: true, data: await loadRequest(requestReader(auth), id) })
  } catch (error) {
    return refusal(error, "requests withdraw")
  }
})
