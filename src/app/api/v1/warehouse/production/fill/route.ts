import { z } from "zod"
import { withRlsAuth } from "@/lib/with-rls"
import { DOCUMENT_DATE } from "@/lib/erp/documents"
import { answer, ok, refuse } from "@/lib/erp/http"
import { fillByComposition } from "@/lib/erp/production-store"

const id = z.string().trim().min(1).max(64)
const asked = z.object({
  legalEntityId: id, date: z.string().regex(DOCUMENT_DATE), documentId: id.optional(), orderId: id.optional(), products: z.array(z.object({ itemId: id, quantity: z.string().regex(/^\d{1,12}(\.\d{1,3})?$/) }).strict()).min(1).max(100),
}).strict()

/** «Заполнить» («Doldurmaq», rule B-493): the materials of the products by their compositions. Nothing is written. */
export const POST = withRlsAuth("warehouse", "read", (req, auth) => answer(async () => {
  const parsed = asked.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return refuse("INVALID", 400)
  const { legalEntityId, date, documentId, orderId, products } = parsed.data
  return ok(await fillByComposition(auth.orgId, products, { legalEntityId, date, without: documentId ?? "", orderId }))
}))
