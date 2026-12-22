import { withRlsAuth } from "@/lib/with-rls"
import { closeShift } from "@/lib/pos/store"
import { bodyOf, posOk, posRefuse } from "@/lib/pos/http"

export const dynamic = "force-dynamic"

/**
 * POST /api/v1/pos/shift/close  body: { countedCash, note? } — close the cashier's own shift. The
 * counted money is written beside what the drawer should hold; a difference does not stop the close.
 */
export const POST = withRlsAuth("pos", "write", async (req, auth) => {
  const body = await bodyOf(req)
  const outcome = await closeShift({ orgId: auth.orgId, userId: auth.userId, userName: auth.name || auth.email, countedCash: body.countedCash, note: body.note, now: new Date() })
  if (outcome.kind === "bad_amount") return posRefuse("BAD_AMOUNT", 400)
  if (outcome.kind === "no_shift") return posRefuse("NO_OPEN_SHIFT", 409)
  return posOk({ shift: outcome.shift, figures: outcome.figures })
})
