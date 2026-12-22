import { withRlsAuth } from "@/lib/with-rls"
import { lastShifts } from "@/lib/pos/store"
import { answersForDesk, posOk } from "@/lib/pos/http"

export const dynamic = "force-dynamic"

/** GET /api/v1/pos/shifts — the last shifts: the cashier's own, or everybody's for whoever answers for the desk. */
export const GET = withRlsAuth("pos", "read", async (_req, auth) => {
  const everybody = answersForDesk(auth.role)
  return posOk({ shifts: await lastShifts(auth.orgId, { userId: auth.userId, everybody }), everybody })
})
