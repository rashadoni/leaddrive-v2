import { checkPermission, type Role } from "@/lib/permissions"
import { orgRoleAccess } from "@/lib/role-access-server"
import { withRlsAuth } from "@/lib/with-rls"
import { answer, ok, refuse } from "@/lib/erp/http"
import { legalEntityCreateSchema, legalEntityProblems } from "@/lib/erp/legal-entity"
import { createLegalEntity, listLegalEntities } from "@/lib/erp/legal-entity-store"

/** The organizations the books are kept for (ERP card 008). */
export const GET = withRlsAuth("accounting", "read", (_req, { orgId, role }) => answer(async () => ok({
  organizations: await listLegalEntities(orgId),
  mayWrite: checkPermission(role as Role, "accounting", "write", orgRoleAccess(orgId)),
})))

export const POST = withRlsAuth("accounting", "write", (req, { orgId, userId }) => answer(async () => {
  const parsed = legalEntityCreateSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return refuse("INVALID", 400)
  const problems = legalEntityProblems(parsed.data)
  if (Object.keys(problems).length > 0) return refuse("INVALID", 400, { problems })
  return ok({ organization: await createLegalEntity(orgId, userId, parsed.data) }, 201)
}))
