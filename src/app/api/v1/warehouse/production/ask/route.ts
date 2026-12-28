import { z } from "zod"
import { withRlsAuth } from "@/lib/with-rls"
import { answer, ok, refuse } from "@/lib/erp/http"
import { askPurchasing } from "@/lib/erp/production-ask"
import { readerHasModule } from "@/lib/org-module-check"
import { checkPermission } from "@/lib/permissions"

const id = z.string().trim().min(1).max(64)
const asked = z.object({ orderId: id.optional(), title: z.string().trim().min(1).max(200), lines: z.array(z.object({ itemId: id, quantity: z.string().regex(/^\d{1,12}(\.\d{1,3})?$/).refine((text) => /[1-9]/.test(text)) }).strict()).min(1).max(200) }).strict()

/** «Заявка в закупки» for what is short (ERP card 047a, rule B-499b). */
export const POST = withRlsAuth("warehouse", "write", (req, auth) => answer(async () => {
  if (!checkPermission(auth.role, "purchase-requests", "write")) return refuse("FORBIDDEN", 403)
  if (!(await readerHasModule(auth, "procurement"))) return refuse("PROCUREMENT_OFF", 403)
  const parsed = asked.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return refuse("INVALID", 400)
  return ok({ request: await askPurchasing(auth.orgId, auth.userId, parsed.data) }, 201)
}))
