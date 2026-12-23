import { withRlsAuth } from "@/lib/with-rls"
import { recordReturn } from "@/lib/pos/store"
import type { ReturnedLine } from "@/lib/pos/sale"
import { answersForDesk, bodyOf, posOk, posRefuse } from "@/lib/pos/http"
import { cancelTillPurchase } from "@/lib/loyalty/till-purchase-store"

export const dynamic = "force-dynamic"

type ReceiptContext = { params: Promise<{ id: string }> }

/**
 * POST /api/v1/pos/sales/[id]/refund
 *   body: { requestKey, reason, lines?: [{ productId, quantity }] }   — no `lines`: everything left of the receipt
 *
 * A return by a receipt, into the open shift of the one who takes it. A cashier returns a receipt of
 * their own open shift; whoever answers for the desk — any receipt. A whole return also takes back
 * the points the sale earned, by the loyalty till's rules (`cancelTillPurchase`): `points` says
 * whether it did.
 */
export const POST = withRlsAuth<ReceiptContext>("pos", "write", async (req, auth, ctx) => {
  const { id } = await ctx.params
  const body = await bodyOf(req)
  const lines: ReturnedLine[] | null = Array.isArray(body.lines)
    ? body.lines.slice(0, 500).map((row) => {
        const line = (row ?? {}) as Record<string, unknown>
        return { productId: typeof line.productId === "string" ? line.productId : "", quantity: line.quantity as number }
      })
    : null
  const now = new Date()
  const outcome = await recordReturn({
    orgId: auth.orgId, userId: auth.userId, userName: auth.name || auth.email, anyReceipt: answersForDesk(auth.role),
    saleId: id, requestKey: body.requestKey, lines, reason: body.reason, now,
  })
  if (outcome.kind === "bad_key") return posRefuse("BAD_REQUEST_KEY", 400)
  if (outcome.kind === "reason_required") return posRefuse("REASON_REQUIRED", 400)
  if (outcome.kind === "not_found") return posRefuse("NOT_FOUND", 404)
  if (outcome.kind === "not_a_sale") return posRefuse("NOT_A_SALE", 409)
  if (outcome.kind === "no_shift") return posRefuse("NO_OPEN_SHIFT", 409)
  if (outcome.kind === "not_yours") return posRefuse("NOT_YOUR_SHIFT", 403)
  if (outcome.kind === "lines") return posRefuse(`RETURN_${outcome.problem.toUpperCase()}`, outcome.problem === "more_than_sold" ? 409 : 400, { productId: outcome.productId ?? null })

  let points: "taken_back" | "kept" | null = null
  if (!outcome.repeated && outcome.whole && outcome.loyaltyPurchaseId) {
    try {
      const cancelled = await cancelTillPurchase({ orgId: auth.orgId, userId: auth.userId, role: auth.role, purchaseId: outcome.loyaltyPurchaseId, now })
      points = cancelled.done ? "taken_back" : "kept"
    } catch (error) {
      console.error("[pos] the return stands, its points were not taken back:", error instanceof Error ? error.name : typeof error)
      points = "kept"
    }
  }
  return posOk({ receipt: outcome.receipt, repeated: outcome.repeated, points }, outcome.repeated ? 200 : 201)
})
