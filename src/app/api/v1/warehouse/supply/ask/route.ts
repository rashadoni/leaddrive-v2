import { z } from "zod"
import { withRlsAuth } from "@/lib/with-rls"
import { answer, ok, refuse } from "@/lib/erp/http"
import { askPurchasing } from "@/lib/erp/production-ask"
import { rightsOf } from "@/lib/erp/warehouse-rights"
import { readerHasModule } from "@/lib/org-module-check"
import { checkPermission } from "@/lib/permissions"

const id = z.string().trim().min(1).max(64)
const asked = z.object({
  title: z.string().trim().min(1).max(200), neededBy: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((day) => !Number.isNaN(Date.parse(`${day}T00:00:00Z`))).optional(),
  lines: z.array(z.object({ itemId: id, quantity: z.string().regex(/^\d{1,12}(\.\d{1,3})?$/).refine((text) => /[1-9]/.test(text)), note: z.string().trim().max(300).optional() }).strict()).min(1).max(200)
    .refine((lines) => new Set(lines.map((one) => one.itemId)).size === lines.length),
}).strict()

/** «Отправить в закупки» what is about to run out (ERP card 047c, rule B-607): one request, whoever the suppliers are. */
export const POST = withRlsAuth("warehouse", "write", (req, auth) => answer(async () => {
  if (!rightsOf(auth).stock || !checkPermission(auth.role, "purchase-requests", "write")) return refuse("FORBIDDEN", 403)
  if (!(await readerHasModule(auth, "procurement"))) return refuse("PROCUREMENT_OFF", 403)
  const parsed = asked.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return refuse("INVALID", 400)
  return ok({ request: await askPurchasing(auth.orgId, auth.userId, parsed.data) }, 201)
}))
