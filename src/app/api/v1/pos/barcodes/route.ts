import { withRlsAuth } from "@/lib/with-rls"
import { attachBarcode } from "@/lib/pos/store"
import { bodyOf, posOk, posRefuse } from "@/lib/pos/http"

export const dynamic = "force-dynamic"

/**
 * POST /api/v1/pos/barcodes  body: { productId, code } — give a product a barcode at the till.
 * One code stands for one product: a code another product carries is refused with that product's name.
 */
export const POST = withRlsAuth("pos", "write", async (req, auth) => {
  const body = await bodyOf(req)
  if (typeof body.productId !== "string" || !body.productId) return posRefuse("UNKNOWN_PRODUCT", 404)
  const outcome = await attachBarcode(auth.orgId, body.productId, body.code)
  if (outcome.kind === "bad_code") return posRefuse("BAD_BARCODE", 400)
  if (outcome.kind === "unknown_product") return posRefuse("UNKNOWN_PRODUCT", 404)
  if (outcome.kind === "taken") return posRefuse("BARCODE_TAKEN", 409, { productName: outcome.productName })
  return posOk({ item: outcome.item })
})
