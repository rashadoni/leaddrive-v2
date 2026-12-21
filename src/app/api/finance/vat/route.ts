/** GET — the «ƏDV» tab: the company's months and one of them in full (`own`, `month`). */
import { NextResponse } from "next/server"
import { withRlsAuth } from "@/lib/with-rls"
import { vatRoute } from "@/lib/finance/vat/http"
import { loadVat } from "@/lib/finance/vat/store"

export const GET = withRlsAuth("finance", "read", async (req, { orgId }) => vatRoute(orgId, async () => {
  const query = req.nextUrl.searchParams
  return NextResponse.json({ data: await loadVat(orgId, { own: query.get("own"), month: query.get("month") }) })
}))
