import { checkPermission, type Role } from "@/lib/permissions"
import { orgRoleAccess } from "@/lib/role-access-server"
import { withRlsAuth } from "@/lib/with-rls"
import { taxWriteSchema } from "@/lib/erp/accounting-settings"
import { readTaxes, writeTaxes } from "@/lib/erp/accounting-settings-store"
import { answer, ok, refuse } from "@/lib/erp/http"

type Ctx = { params: Promise<{ id: string }> }

/** «Налоги и отчёты» of one organization: two pages, each with its history (ERP card 010). */
export const GET = withRlsAuth<Ctx>("accounting", "read", (_req, { orgId, role }, { params }) => answer(async () => ok({
  ...(await readTaxes(orgId, (await params).id)),
  mayWrite: checkPermission(role as Role, "accounting", "write", orgRoleAccess(orgId)),
})))

export const POST = withRlsAuth<Ctx>("accounting", "write", (req, { orgId, userId }, { params }) => answer(async () => {
  const parsed = taxWriteSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return refuse("INVALID", 400)
  return ok(await writeTaxes(orgId, userId, (await params).id, parsed.data))
}))
