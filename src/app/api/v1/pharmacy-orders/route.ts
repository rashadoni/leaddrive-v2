import { NextResponse, type NextRequest } from "next/server"

import { listPhoneOrders, phoneOrdersEnabled } from "@/lib/pharmacy-orders/orders"
import { withRlsAuth } from "@/lib/with-rls"

const STATUSES = new Set(["pending_review", "confirmed", "rejected"])
const SOURCES = new Set(["phone", "whatsapp"])

/** Orders the AI took on a call or in WhatsApp, newest first; `source` keeps one of the two. */
export const GET = withRlsAuth("deals", "read", async (req: NextRequest, auth) => {
  if (!(await phoneOrdersEnabled(auth.orgId))) return NextResponse.json({ error: "Not found" }, { status: 404 })
  const status = req.nextUrl.searchParams.get("status"), source = req.nextUrl.searchParams.get("source")
  return NextResponse.json({ data: await listPhoneOrders(auth.orgId, status && STATUSES.has(status) ? status : undefined,
    source && SOURCES.has(source) ? source : undefined) })
})
