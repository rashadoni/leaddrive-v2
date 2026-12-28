import { NextResponse } from "next/server"
import { actPdf, currentPdf } from "@/lib/invoices/reconcile/acts"
import { keyFromAddress } from "@/lib/invoices/reconcile/rules"
import { resolveOrgDefaultCurrency } from "@/lib/org-default-currency"
import { withRlsAuth } from "@/lib/with-rls"

/** The act on paper with places for signatures: `?act=<id>` — as the customer has it; `?key=&period=&currency=` — as it stands now. */
export const GET = withRlsAuth("invoices", "read", async (req, { orgId }) => {
  const query = req.nextUrl.searchParams, act = query.get("act"), key = keyFromAddress(query.get("key") ?? "")
  try {
    const file = act ? await actPdf(orgId, act) : key ? await currentPdf(orgId, { key, currency: query.get("currency")?.toUpperCase() || await resolveOrgDefaultCurrency(orgId), period: query.get("period") }) : null
    if (!file) return NextResponse.json({ error: "Not found" }, { status: 404 })
    return new NextResponse(new Uint8Array(file.bytes), { headers: { "Content-Type": "application/pdf", "Content-Disposition": `attachment; filename="${file.name}"`, "Cache-Control": "private, no-store" } })
  } catch (error) {
    console.error("[invoices/reconcile/pdf]", error)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})
