import { withRlsAuth } from "@/lib/with-rls"
import { openShiftOf, posContext, shiftFigures } from "@/lib/pos/store"
import { answersForDesk, loyaltyAtTheTill, posOk } from "@/lib/pos/http"
import { checkPermission, type Role } from "@/lib/permissions"

export const dynamic = "force-dynamic"

/**
 * GET /api/v1/pos/till — what the till's screen starts from: the company's currency, tax and
 * receipt heading, the cashier's open shift (or none), and what this person may do here.
 */
export const GET = withRlsAuth("pos", "read", async (_req, auth) => {
  const [context, shift, loyalty] = await Promise.all([posContext(auth.orgId), openShiftOf(auth.orgId, auth.userId), loyaltyAtTheTill(auth)])
  return posOk({
    context,
    shift,
    figures: shift ? await shiftFigures(auth.orgId, shift) : null,
    cashier: auth.name || auth.email,
    maySell: checkPermission(auth.role as Role, "pos", "write"),
    answersForDesk: answersForDesk(auth.role),
    loyalty,
  })
})
