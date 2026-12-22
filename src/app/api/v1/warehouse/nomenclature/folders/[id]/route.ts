import { withRlsAuth } from "@/lib/with-rls"
import { nameSchema } from "@/lib/erp/nomenclature"
import { removeFolder, saveFolder } from "@/lib/erp/nomenclature-store"
import { answer, ok, refuse } from "@/lib/erp/http"

type Ctx = { params: Promise<{ id: string }> }

export const PATCH = withRlsAuth<Ctx>("warehouse", "write", (req, { orgId, userId }, { params }) => answer(async () => {
  const parsed = nameSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return refuse("INVALID", 400)
  return ok({ folder: await saveFolder(orgId, userId, parsed.data, (await params).id) })
}))

/** Only an empty folder goes. */
export const DELETE = withRlsAuth<Ctx>("warehouse", "write", (_req, { orgId, userId }, { params }) => answer(async () => {
  await removeFolder(orgId, userId, (await params).id)
  return ok({ removed: true })
}))
