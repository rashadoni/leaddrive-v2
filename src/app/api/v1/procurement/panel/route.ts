import { NextResponse } from "next/server"
import { withRlsAuth } from "@/lib/with-rls"
import { checkPermission, type Role } from "@/lib/permissions"
import { canSeeProcurementCosts, canWriteProcurement } from "@/lib/procurement/access"
import { PANEL_DAYS, type PanelDays } from "@/lib/procurement/panel/rules"
import { readPanel } from "@/lib/procurement/panel/store"

/** «Panel»: what waits for whoever asks, what is on its way, what the buying costs. Reads only. */
export const GET = withRlsAuth("procurement", "read", async (req, { orgId, userId, role }) => {
  const asked = Number(new URL(req.url).searchParams.get("days")), days: PanelDays = (PANEL_DAYS as readonly number[]).includes(asked) ? (asked as PanelDays) : 90
  return NextResponse.json({ success: true, data: await readPanel(orgId, { userId, role, write: canWriteProcurement(role), sums: canSeeProcurementCosts(role), asks: checkPermission(role as Role, "purchase-requests", "write") }, days) })
})
