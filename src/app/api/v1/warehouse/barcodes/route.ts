import { z } from "zod"
import { withRlsAuth } from "@/lib/with-rls"
import { giveCode, giveOwnCodes, readItemCodes, takeCodeOff } from "@/lib/erp/barcodes-store"
import { answer, ok, refuse } from "@/lib/erp/http"
import { rightsOf } from "@/lib/erp/warehouse-rights"
import { productOfBarcode } from "@/lib/pos/barcodes-store"

const said = z.union([z.object({ itemId: z.string().min(1).max(64), code: z.string().max(80) }).strict(), z.object({ itemId: z.string().min(1).max(64), own: z.literal(true) }).strict()])

/** The codes of an item, or — by `code` — the item a code stands for (ERP card 047e, rule B-611). */
export const GET = withRlsAuth("warehouse", "read", (req, auth) => answer(async () => {
  const code = req.nextUrl.searchParams.get("code")
  if (code !== null) return ok({ item: await productOfBarcode(auth.orgId, code) })
  const itemId = req.nextUrl.searchParams.get("item") ?? ""
  if (!itemId) return refuse("INVALID", 400)
  return ok({ codes: await readItemCodes(auth.orgId, itemId), mayWrite: rightsOf(auth).stock })
}))

/** A code given to an item, or one of the company's own made for it (rules B-611, B-615, B-618). */
export const POST = withRlsAuth("warehouse", "write", (req, auth) => answer(async () => {
  if (!rightsOf(auth).stock) return refuse("FORBIDDEN", 403)
  const body = said.safeParse(await req.json().catch(() => null))
  if (!body.success) return refuse("INVALID", 400)
  if ("code" in body.data) return ok({ codes: await giveCode(auth.orgId, body.data.itemId, body.data.code), mayWrite: true })
  const own = (await giveOwnCodes(auth.orgId, [body.data.itemId])).get(body.data.itemId)
  return ok({ codes: await readItemCodes(auth.orgId, body.data.itemId), made: own, mayWrite: true })
}))

export const DELETE = withRlsAuth("warehouse", "write", (req, auth) => answer(async () => {
  if (!rightsOf(auth).stock) return refuse("FORBIDDEN", 403)
  const itemId = req.nextUrl.searchParams.get("item") ?? "", code = req.nextUrl.searchParams.get("code") ?? ""
  if (!itemId || !code) return refuse("INVALID", 400)
  return ok({ codes: await takeCodeOff(auth.orgId, itemId, code), mayWrite: true })
}))
