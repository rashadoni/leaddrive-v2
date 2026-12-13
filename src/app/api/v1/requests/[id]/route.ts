/** One request: what is asked, who decides, what happened — for those who see it (lib/requests/view.ts). */
import { NextResponse } from "next/server"
import { withRlsAuth } from "@/lib/with-rls"
import { loadRequest } from "@/lib/requests/view"
import { requestReader } from "@/lib/requests/server"

export const GET = withRlsAuth("requests", "read", async (_req, auth, { params }: { params: Promise<{ id: string }> }) => {
  const request = await loadRequest(requestReader(auth), (await params).id)
  return request ? NextResponse.json({ success: true, data: request }) : NextResponse.json({ error: "Not found", code: "NOT_FOUND" }, { status: 404 })
})
