/**
 * GET /api/v1/loyalty-accounts/till/operations?days=1|7|30
 *
 * What happened at the till (owner 2026-12-07, mockup «Касса делает всё» —
 * «Давай»): purchases — cancelled ones too — and rewards handed over, who, when,
 * on what sum. `days=1` is the company's today: «Сегодня на кассе» on the till;
 * the program's «Операции» reads the longer periods.
 */
import { NextRequest, NextResponse } from "next/server"
import { withRlsAuth } from "@/lib/with-rls"
import { mayOperateTill } from "@/lib/loyalty/till-purchase"
import { TILL_OPERATION_PERIODS, tillOperations } from "@/lib/loyalty/till-purchase-store"

export const GET = withRlsAuth("loyalty", "read", async (req: NextRequest, auth) => {
  const asked = Number(new URL(req.url).searchParams.get("days") ?? "1")
  const days = (TILL_OPERATION_PERIODS as readonly number[]).includes(asked) ? asked : 1
  const { since, operations } = await tillOperations(auth.orgId, days, new Date())
  return NextResponse.json({
    success: true,
    days,
    since,
    /** The one who asks may cancel their own purchases still within the window (or any, an administrator). */
    me: auth.userId,
    mayOperate: mayOperateTill(auth.role),
    admin: auth.role === "admin" || auth.role === "superadmin",
    operations,
  })
})
