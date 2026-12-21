import { checkPermission, type Role } from "@/lib/permissions"
import { orgRoleAccess } from "@/lib/role-access-server"
import { withRlsAuth } from "@/lib/with-rls"
import { policyWriteSchema } from "@/lib/erp/accounting-settings"
import { readPolicy, writePolicy } from "@/lib/erp/accounting-settings-store"
import { answer, ok, refuse } from "@/lib/erp/http"

type Ctx = { params: Promise<{ id: string }> }

/** «Учётная политика» of one organization, with its history (ERP card 010). */
export const GET = withRlsAuth<Ctx>("accounting", "read", (_req, { orgId, role }, { params }) => answer(async () => ok({
  policy: await readPolicy(orgId, (await params).id),
  mayWrite: checkPermission(role as Role, "accounting", "write", orgRoleAccess(orgId)),
})))

export const POST = withRlsAuth<Ctx>("accounting", "write", (req, { orgId, userId }, { params }) => answer(async () => {
  const parsed = policyWriteSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return refuse("INVALID", 400)
  return ok(await writePolicy(orgId, userId, (await params).id, parsed.data))
}))
