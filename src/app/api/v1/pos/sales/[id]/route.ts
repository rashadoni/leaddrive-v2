import { withRlsAuth } from "@/lib/with-rls"
import { readReceipt, readShift } from "@/lib/pos/store"
import { answersForDesk, posOk, posRefuse } from "@/lib/pos/http"

export const dynamic = "force-dynamic"

type ReceiptContext = { params: Promise<{ id: string }> }

/** GET /api/v1/pos/sales/[id] — one receipt: the cashier's own shift's, or any for whoever answers for the desk. */
export const GET = withRlsAuth<ReceiptContext>("pos", "read", async (_req, auth, ctx) => {
  const { id } = await ctx.params
  const receipt = await readReceipt(auth.orgId, id)
  if (!receipt) return posRefuse("NOT_FOUND", 404)
  if (receipt.cashierId !== auth.userId && !answersForDesk(auth.role)) {
    const shift = await readShift(auth.orgId, receipt.shiftId)
    if (shift?.openedById !== auth.userId) return posRefuse("NOT_FOUND", 404)
  }
  return posOk({ receipt })
})
