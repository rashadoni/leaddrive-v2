import { withRlsAuth } from "@/lib/with-rls"
import { notePoints, recordSale } from "@/lib/pos/store"
import { POS_METHODS, toCents, type PosCartLine, type PosMethod } from "@/lib/pos/sale"
import { bodyOf, loyaltyAtTheTill, posOk, posRefuse } from "@/lib/pos/http"
import { commitTillPurchase } from "@/lib/loyalty/till-purchase-store"

export const dynamic = "force-dynamic"

/**
 * POST /api/v1/pos/sales
 *   body: { requestKey, lines: [{ productId, quantity }], payment: { method, cashGiven?, cardPart? }, contactId? }
 *
 * Ring up a sale in the cashier's open shift. The screen sends products and quantities; the money is
 * counted here from the catalog. The same `requestKey` again answers the same receipt.
 *
 * With a customer of the loyalty programme the sale earns points by the loyalty till's own rules
 * (`commitTillPurchase`, its daily limit included) — after the sale stands: a refusal there costs
 * the customer the points of this purchase, never the cashier the sale. `points` says what happened.
 */
export const POST = withRlsAuth("pos", "write", async (req, auth) => {
  const body = await bodyOf(req)
  const rows = Array.isArray(body.lines) ? body.lines.slice(0, 500) : []
  const cart: PosCartLine[] = rows.map((row) => {
    const line = (row ?? {}) as Record<string, unknown>
    return { productId: typeof line.productId === "string" ? line.productId : "", quantity: line.quantity as number }
  })
  const pay = (body.payment ?? {}) as Record<string, unknown>
  const method = POS_METHODS.includes(pay.method as PosMethod) ? (pay.method as PosMethod) : ("" as PosMethod)
  const contactId = typeof body.contactId === "string" && body.contactId ? body.contactId : null
  const loyalty = contactId ? await loyaltyAtTheTill(auth) : false
  // A customer stands on a receipt only through the loyalty till: the cash desk has no search of its own.
  if (contactId && !loyalty) return posRefuse("LOYALTY_OFF", 403)
  const now = new Date()

  const outcome = await recordSale({
    orgId: auth.orgId, userId: auth.userId, userName: auth.name || auth.email, requestKey: body.requestKey, cart,
    payment: { method, cashGiven: (pay.cashGiven ?? null) as number | string | null, cardPart: (pay.cardPart ?? null) as number | string | null },
    contactId, now,
  })
  if (outcome.kind === "no_shift") return posRefuse("NO_OPEN_SHIFT", 409)
  if (outcome.kind === "bad_key") return posRefuse("BAD_REQUEST_KEY", 400)
  if (outcome.kind === "unknown_customer") return posRefuse("UNKNOWN_CUSTOMER", 404)
  if (outcome.kind === "cart") return posRefuse(`CART_${outcome.problem.toUpperCase()}`, outcome.problem === "unknown_product" || outcome.problem === "no_price" ? 409 : 400, { productId: outcome.productId ?? null })
  if (outcome.kind === "payment") return posRefuse(`PAYMENT_${outcome.problem.toUpperCase()}`, 400)

  let receipt = outcome.receipt
  let points: { earned: number; balance: number } | { refused: string } | null = null
  if (contactId && receipt.pointsEarned === null) {
    try {
      const earned = await commitTillPurchase({
        orgId: auth.orgId, contactId, amountCents: toCents(receipt.total), promoText: null, pointsWanted: 0, now,
        userId: auth.userId, role: auth.role, requestKey: `pos:${receipt.id}`, confirmation: null, typedCode: null, codeSecret: null,
      })
      if (earned.done) {
        await notePoints(auth.orgId, receipt.id, earned.purchase.id, earned.purchase.pointsEarned)
        receipt = { ...receipt, pointsEarned: earned.purchase.pointsEarned }
        points = { earned: earned.purchase.pointsEarned, balance: earned.balance }
      } else {
        points = { refused: earned.refused }
      }
    } catch (error) {
      console.error("[pos] the sale stands, its points were not written:", error instanceof Error ? error.name : typeof error)
      points = { refused: "FAILED" }
    }
  } else if (contactId && receipt.pointsEarned !== null) {
    points = { earned: receipt.pointsEarned, balance: -1 }
  }
  return posOk({ receipt, repeated: outcome.repeated, points }, outcome.repeated ? 200 : 201)
})
