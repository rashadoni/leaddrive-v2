import { NextResponse } from "next/server"
import { withRlsAuth } from "@/lib/with-rls"
import { loadEQaimeRisks } from "@/lib/finance/e-qaime-insight-store"

/** GET ?own=<VÖEN> — «Tax risks»: the parties of the last twelve months with the checks kept of them. Asks nobody. */
export const GET = withRlsAuth("finance", "read", async (req, { orgId }) => {
  const own = req.nextUrl.searchParams.get("own")
  return NextResponse.json({ data: await loadEQaimeRisks(orgId, { own: own && /^\d{10}$/.test(own) ? own : null }) })
})
