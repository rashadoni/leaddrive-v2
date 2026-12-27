import { NextResponse } from "next/server"
import { listMonthly } from "@/lib/finance/pay/monthly"
import { withRlsAuth } from "@/lib/with-rls"

/** GET — «Hər ay»: the payments that come by themselves. One is started from a payment's own form. */
export const GET = withRlsAuth("finance", "read", async (_req, { orgId }) => NextResponse.json({ data: await listMonthly(orgId) }))
