/**
 * «Клиент получает карту сам» — the company's join link (owner 2026-12-06,
 * mockup «Клиент получает карту сам» — «Давай»). One key in
 * organizations.settings, set in place: `loyaltyJoin = { enabled }`. Off until
 * an administrator turns it on: the link creates customers and sends them a
 * paid code.
 *
 *   GET → the switch, the link and its QR, the gift for joining, how many
 *         members joined themselves, whether a code can be sent from this host
 *   PUT { enabled } → administrator only
 */
import { NextRequest, NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { withRlsAuth } from "@/lib/with-rls"
import { isLoyaltyAdmin } from "@/lib/loyalty/till-guard"
import { joinAdminState } from "@/lib/loyalty/self-join-store"

async function state(orgId: string, role: string) {
  return { ...(await joinAdminState(orgId)), mayChange: isLoyaltyAdmin(role) }
}

export const GET = withRlsAuth("loyalty", "read", async (_req: NextRequest, auth) => {
  return NextResponse.json({ success: true, data: await state(auth.orgId, auth.role) })
})

export const PUT = withRlsAuth("loyalty", "write", async (req: NextRequest, auth) => {
  if (!isLoyaltyAdmin(auth.role)) {
    return NextResponse.json({ error: "Only an administrator opens or closes the join link", code: "ADMIN_ONLY" }, { status: 403 })
  }
  const body = (await req.json().catch(() => null)) as { enabled?: unknown } | null
  if (typeof body?.enabled !== "boolean") {
    return NextResponse.json({ error: "`enabled` must be a boolean" }, { status: 400 })
  }
  // Set in place: a settings form saved at the same moment keeps its own keys.
  const value = JSON.stringify({ enabled: body.enabled })
  await prisma.$executeRaw`
    UPDATE "organizations"
    SET "settings" = jsonb_set(COALESCE("settings", '{}'::jsonb), '{loyaltyJoin}', ${value}::jsonb, true)
    WHERE "id" = ${auth.orgId}
  `
  return NextResponse.json({ success: true, data: await state(auth.orgId, auth.role) })
})
