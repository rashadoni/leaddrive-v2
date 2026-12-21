import { checkPermission, type Role } from "@/lib/permissions"
import { orgRoleAccess } from "@/lib/role-access-server"
import { withRlsAuth } from "@/lib/with-rls"
import { accountCreateSchema } from "@/lib/erp/chart"
import { addAccount, readChart } from "@/lib/erp/chart-store"
import { answer, ok, refuse } from "@/lib/erp/http"

/** The chart of accounts (ERP card 009): one for every organization of the tenant. */
export const GET = withRlsAuth("accounting", "read", (_req, { orgId, role }) => answer(async () => ok({
  accounts: await readChart(orgId),
  mayWrite: checkPermission(role as Role, "accounting", "write", orgRoleAccess(orgId)),
})))

export const POST = withRlsAuth("accounting", "write", (req, { orgId, userId }) => answer(async () => {
  const parsed = accountCreateSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return refuse("INVALID", 400)
  return ok({ account: await addAccount(orgId, userId, parsed.data) }, 201)
}))
