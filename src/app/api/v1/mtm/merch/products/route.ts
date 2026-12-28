import { NextResponse } from "next/server"
import { merchDesk, refuse, runsWholeField } from "@/lib/mtm/merch/access"
import { addMerchProducts } from "@/lib/mtm/merch/edit"
import { ProductsAdd } from "@/lib/mtm/merch/inputs"
import { readInput } from "@/lib/mtm/planogram/inputs"
import { withRouteFieldWebRlsAuth } from "@/lib/with-mtm-rls-auth"

/** Products to count: ticked in the catalog, or one typed by hand. */
export const POST = withRouteFieldWebRlsAuth("write", merchDesk(async (req, ctx) => {
  if (!runsWholeField(ctx)) return refuse(403, "MTM_MERCH_WHOLE_FIELD_REQUIRED")
  const input = await readInput(req, ProductsAdd)
  if (!input) return refuse(400, "MTM_MERCH_INVALID")
  const result = await addMerchProducts(ctx, input)
  return result.ok ? NextResponse.json({ success: true, data: { added: result.added } }, { status: 201 }) : refuse(result.status, result.code)
}))
