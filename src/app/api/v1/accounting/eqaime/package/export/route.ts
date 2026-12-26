import { z } from "zod"
import { withRlsAuth } from "@/lib/with-rls"
import { contentDispositionAttachment } from "@/lib/export/tabular"
import { PACKAGE_LIMIT } from "@/lib/erp/eqaime-package"
import { buildPackage } from "@/lib/erp/eqaime-package-store"
import { answer, refuse } from "@/lib/erp/http"
import { rightsOf } from "@/lib/erp/warehouse-rights"

const schema = z.object({ ids: z.array(z.string().min(1).max(64)).min(1).max(PACKAGE_LIMIT), onlyPackage: z.boolean().default(true) }).strict()

/** «Выгрузить»: the package of the chosen sales (ERP card 036, rule E-10). It sends nothing to the portal. */
export const POST = withRlsAuth("accounting", "read", (req, auth) => answer(async () => {
  if (!rightsOf(auth).salePrices) return refuse("FORBIDDEN", 403)
  const parsed = schema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return refuse("INVALID", 400)
  const bytes = await buildPackage(auth.orgId, auth.userId, parsed.data.ids, parsed.data.onlyPackage)
  return new Response(Buffer.from(bytes), { headers: { "Content-Type": "application/zip", "Content-Disposition": contentDispositionAttachment("qaimeler.zip"), "Cache-Control": "private, no-store" } })
}))
