import { withRlsAuth } from "@/lib/with-rls"
import { answer, ok, refuse } from "@/lib/erp/http"
import { rightsOf } from "@/lib/erp/warehouse-rights"
import { legalEntityPatchSchema, legalEntityProblems } from "@/lib/erp/legal-entity"
import { readLegalEntity, updateLegalEntity } from "@/lib/erp/legal-entity-store"

type Ctx = { params: Promise<{ id: string }> }

export const GET = withRlsAuth<Ctx>("accounting", "read", (_req, { orgId, role, erpProfile }, { params }) => answer(async () => {
  const card = await readLegalEntity(orgId, (await params).id)
  if (!card) return refuse("NOT_FOUND", 404)
  return ok({
    organization: card.entity, signers: card.signers,
    mayWrite: rightsOf({ orgId, role, erpProfile }).settings,
  })
}))

export const PATCH = withRlsAuth<Ctx>("accounting", "write", (req, { orgId, userId }, { params }) => answer(async () => {
  const parsed = legalEntityPatchSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return refuse("INVALID", 400)
  const { updatedAt, ...fields } = parsed.data
  const problems = legalEntityProblems(fields)
  if (Object.keys(problems).length > 0) return refuse("INVALID", 400, { problems })
  return ok({ organization: await updateLegalEntity(orgId, userId, (await params).id, fields, updatedAt) })
}))
