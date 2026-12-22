import { withRlsAuth } from "@/lib/with-rls"
import { openShift, openShiftOf, readShift, shiftFigures, shiftReceipts } from "@/lib/pos/store"
import { answersForDesk, bodyOf, posOk, posRefuse } from "@/lib/pos/http"

export const dynamic = "force-dynamic"

/**
 * GET /api/v1/pos/shift[?id=] — a shift with its figures and receipts: the cashier's open one, or
 * the one named (another cashier's — only for whoever answers for the desk).
 */
export const GET = withRlsAuth("pos", "read", async (req, auth) => {
  const id = req.nextUrl.searchParams.get("id")
  const shift = id ? await readShift(auth.orgId, id) : await openShiftOf(auth.orgId, auth.userId)
  if (!shift) return id ? posRefuse("NOT_FOUND", 404) : posOk({ shift: null })
  if (shift.openedById !== auth.userId && !answersForDesk(auth.role)) return posRefuse("NOT_FOUND", 404)
  const [figures, receipts] = await Promise.all([shiftFigures(auth.orgId, shift), shiftReceipts(auth.orgId, shift.id)])
  return posOk({ shift, figures, receipts })
})

/** POST /api/v1/pos/shift  body: { openingCash } — open the cashier's shift. */
export const POST = withRlsAuth("pos", "write", async (req, auth) => {
  const body = await bodyOf(req)
  const outcome = await openShift({ orgId: auth.orgId, userId: auth.userId, userName: auth.name || auth.email, openingCash: body.openingCash })
  if (outcome.kind === "bad_amount") return posRefuse("BAD_AMOUNT", 400)
  return posOk({ shift: outcome.shift, already: outcome.kind === "already" }, outcome.kind === "opened" ? 201 : 200)
})
