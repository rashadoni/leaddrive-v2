import { withRlsAuth } from "@/lib/with-rls"
import { nameSchema } from "@/lib/erp/nomenclature"
import { readFolders, saveFolder } from "@/lib/erp/nomenclature-store"
import { answer, ok, refuse } from "@/lib/erp/http"

/** The folders of «Номенклатура» («Создать группу» of the list). */
export const GET = withRlsAuth("warehouse", "read", (_req, { orgId }) => answer(async () => ok({ folders: await readFolders(orgId) })))

export const POST = withRlsAuth("warehouse", "write", (req, { orgId, userId }) => answer(async () => {
  const parsed = nameSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return refuse("INVALID", 400)
  return ok({ folder: await saveFolder(orgId, userId, parsed.data) }, 201)
}))
