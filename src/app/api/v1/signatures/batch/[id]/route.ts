/** GET /api/v1/signatures/batch/[id] — one sending «hərəyə öz nüsxəsi»: who has signed their copy. Its sender's and an administrator's. */
import { NextResponse } from "next/server"
import { withRlsAuth } from "@/lib/with-rls"
import { loadBatch } from "@/lib/sign-docs/batch"
import { readerOf } from "@/lib/sign-docs/server"

export const GET = withRlsAuth("signatures", "read", async (_req, auth, { params }: { params: Promise<{ id: string }> }) => {
  try {
    const batch = await loadBatch(readerOf(auth), (await params).id, new Date())
    if (!batch) return NextResponse.json({ error: "Not found" }, { status: 404 })
    return NextResponse.json({ success: true, data: batch })
  } catch (error) {
    console.error("[signatures batch GET]", error)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})
