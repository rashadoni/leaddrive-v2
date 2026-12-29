import { withRlsAuth } from "@/lib/with-rls"
import { formsActionSchema } from "@/lib/erp/forms"
import { formsAsked } from "@/lib/erp/forms-request"
import { readForms, writeForms } from "@/lib/erp/forms-store"
import { answer, ok, refuse } from "@/lib/erp/http"
import { listLegalEntities } from "@/lib/erp/legal-entity-store"
import { closerOf } from "@/lib/erp/month-close-store"
import { rightsOf } from "@/lib/erp/warehouse-rights"

/** The balance sheet and the profit report in the official form (ERP card 047o, rules D-16.1–D-16.7). */
export const GET = withRlsAuth("accounting", "read", (req, auth) => answer(async () => {
  if (!rightsOf(auth).cost) return refuse("FORBIDDEN", 403)
  const { today, month, entity, organizations } = await formsAsked(req, auth.orgId)
  return ok({ today, organizations, mayWrite: rightsOf(auth).operations, view: entity ? await readForms(auth.orgId, entity.id, month) : null })
}))

/** What the books do not have: the years before them, the capital of the first day, the head of the form. */
export const POST = withRlsAuth("accounting", "write", (req, auth) => answer(async () => {
  const { orgId, userId } = auth
  if (!rightsOf(auth).cost || !rightsOf(auth).operations) return refuse("FORBIDDEN", 403)
  const parsed = formsActionSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return refuse("INVALID", 400)
  if (!(await listLegalEntities(orgId)).some((one) => one.id === parsed.data.legalEntityId)) return refuse("LEGAL_ENTITY_NOT_FOUND", 404)
  await writeForms(orgId, await closerOf(orgId, userId), parsed.data)
  return ok({})
}))
