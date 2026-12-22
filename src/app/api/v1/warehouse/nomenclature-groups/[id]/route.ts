import { withRlsAuth } from "@/lib/with-rls"
import { nameSchema } from "@/lib/erp/nomenclature"
import { removeGroup, saveGroup } from "@/lib/erp/nomenclature-store"
import { answer, ok, refuse } from "@/lib/erp/http"

type Ctx = { params: Promise<{ id: string }> }

export const PATCH = withRlsAuth<Ctx>("warehouse", "write", (req, { orgId, userId }, { params }) => answer(async () => {
  const parsed = nameSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success || parsed.data.parentId) return refuse("INVALID", 400)
  return ok({ group: await saveGroup(orgId, userId, parsed.data.name, (await params).id) })
}))

/** A group no item names. */
export const DELETE = withRlsAuth<Ctx>("warehouse", "write", (_req, { orgId, userId }, { params }) => answer(async () => {
  await removeGroup(orgId, userId, (await params).id)
  return ok({ removed: true })
}))
