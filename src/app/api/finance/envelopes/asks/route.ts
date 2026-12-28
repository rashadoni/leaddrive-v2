import { NextResponse } from "next/server"
import { loadAsksNow } from "@/lib/finance/envelopes/store"
import { withRlsAuth } from "@/lib/with-rls"

/** The money the bank sent and an envelope was kept for: «Bank» asks the same as «Ayrılmış pul». */
export const GET = withRlsAuth("finance", "read", async (_req, auth) => NextResponse.json({ data: await loadAsksNow(auth.orgId) }))
