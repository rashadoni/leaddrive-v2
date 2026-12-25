import { withRlsAuth } from "@/lib/with-rls"
import { answer, ok, refuse } from "@/lib/erp/http"
import { legalEntityFilter } from "@/lib/erp/legal-entity"
import { operationSchema } from "@/lib/erp/operations"
import { listOperations, writeOperation } from "@/lib/erp/operations-store"
import { rightsOf } from "@/lib/erp/warehouse-rights"

/** «Операции, введенные вручную» (ERP card 027, rule D-4.1): the journal of one organization or of all. */
export const GET = withRlsAuth("accounting", "read", (req, auth) => answer(async () =>
  ok({ ...(await listOperations(auth.orgId, legalEntityFilter(req.nextUrl.searchParams))), mayWrite: rightsOf(auth).operations })))

/** «Записать»: an «Операция», or — with `reversedId` — the storno of a document (rules D-4.2, D-4.4). */
export const POST = withRlsAuth("accounting", "write", (req, { orgId, userId }) => answer(async () => {
  const parsed = operationSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return refuse("INVALID", 400)
  return ok({ operation: await writeOperation(orgId, userId, parsed.data) }, 201)
}))
