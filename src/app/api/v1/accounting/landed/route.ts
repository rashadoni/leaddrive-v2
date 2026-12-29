import { withRlsAuth } from "@/lib/with-rls"
import { answer, ok, refuse } from "@/lib/erp/http"
import { landedSchema } from "@/lib/erp/landed"
import { readLandedHome, writeLanded } from "@/lib/erp/landed-store"
import { rightsOf } from "@/lib/erp/warehouse-rights"

/** «Таможня и доставка» (ERP card 047k, rule D-14.8): what waits for its declaration, the last papers, what the goods cost with everything. */
export const GET = withRlsAuth("accounting", "read", (req, auth) => answer(async () => {
  const may = rightsOf(auth)
  if (!may.cost) return refuse("FORBIDDEN", 403)
  return ok(await readLandedHome(auth.orgId, { legalEntityId: req.nextUrl.searchParams.get("organization") || undefined }, may.operations))
}))
/** A declaration or a carrier's bill for the goods of an invoice: written, or put on the goods at once. */
export const POST = withRlsAuth("accounting", "write", (req, { orgId, userId }) => answer(async () => {
  const parsed = landedSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return refuse("INVALID", 400, { field: parsed.error.issues[0]?.path.join(".") ?? "" })
  return ok({ paper: await writeLanded(orgId, userId, parsed.data) }, 201)
}))
