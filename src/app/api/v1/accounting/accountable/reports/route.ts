import { withRlsAuth } from "@/lib/with-rls"
import { reportSchema } from "@/lib/erp/accountable"
import { writeReport } from "@/lib/erp/accountable-store"
import { answer, ok, refuse } from "@/lib/erp/http"

/** «Avans hesabatı» (ERP card 047i, rules D-12.3–D-12.7): written, or taken at once with what becomes of the rest. */
export const POST = withRlsAuth("accounting", "write", (req, { orgId, userId }) => answer(async () => {
  const parsed = reportSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return refuse("INVALID", 400, { field: parsed.error.issues[0]?.path.join(".") ?? "" })
  return ok({ report: await writeReport(orgId, userId, parsed.data) }, 201)
}))
