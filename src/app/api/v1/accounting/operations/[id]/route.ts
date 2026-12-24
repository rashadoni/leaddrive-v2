import { withRlsAuth } from "@/lib/with-rls"
import { answer, ok, refuse } from "@/lib/erp/http"
import { operationPatchSchema } from "@/lib/erp/operations"
import { readOperation, writeOperation } from "@/lib/erp/operations-store"
import { rightsOf } from "@/lib/erp/warehouse-rights"

type Ctx = { params: Promise<{ id: string }> }

export const GET = withRlsAuth<Ctx>("accounting", "read", (_req, auth, { params }) => answer(async () =>
  ok({ operation: await readOperation(auth.orgId, (await params).id), mayWrite: rightsOf(auth).operations })))

/** «Записать» again: if no one wrote it since it was opened. */
export const PATCH = withRlsAuth<Ctx>("accounting", "write", (req, { orgId, userId }, { params }) => answer(async () => {
  const parsed = operationPatchSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return refuse("INVALID", 400)
  return ok({ operation: await writeOperation(orgId, userId, parsed.data, (await params).id) })
}))
