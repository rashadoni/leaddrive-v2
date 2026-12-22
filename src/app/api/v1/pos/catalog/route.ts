import { withRlsAuth } from "@/lib/with-rls"
import { productByBarcode, readCatalog } from "@/lib/pos/store"
import { posOk, posRefuse } from "@/lib/pos/http"

export const dynamic = "force-dynamic"

/**
 * GET /api/v1/pos/catalog?q=      — the goods the till shows (by name, article, a barcode's beginning)
 * GET /api/v1/pos/catalog?barcode= — the one product a scanned code stands for (404 `UNKNOWN_BARCODE`)
 */
export const GET = withRlsAuth("pos", "read", async (req, auth) => {
  const query = req.nextUrl.searchParams
  const barcode = query.get("barcode")
  if (barcode !== null) {
    const item = await productByBarcode(auth.orgId, barcode)
    return item ? posOk({ item }) : posRefuse("UNKNOWN_BARCODE", 404)
  }
  return posOk(await readCatalog(auth.orgId, query.get("q") ?? ""))
})
