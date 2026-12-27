import { withRlsAuth } from "@/lib/with-rls"
import { isReturnKind } from "@/lib/erp/documents"
import { answer, ok, refuse } from "@/lib/erp/http"
import { returnPatchSchema } from "@/lib/erp/returns"
import { readReturn, writeReturn } from "@/lib/erp/returns-store"
import { mayWriteReturn, rightsOf, seesSums } from "@/lib/erp/warehouse-rights"
import { seenReturn } from "@/lib/erp/hidden-returns"

type Ctx = { params: Promise<{ kind: string; id: string }> }

export const GET = withRlsAuth<Ctx>("warehouse", "read", (_req, auth, { params }) => answer(async () => {
  const { kind, id } = await params
  if (!isReturnKind(kind)) return refuse("NOT_FOUND", 404)
  const may = rightsOf(auth)
  return ok({ document: seenReturn(await readReturn(auth.orgId, kind, id), may), mayWrite: mayWriteReturn(may, kind), seesSums: seesSums(may, kind) })
}))

/** «Записать» again, if no one wrote it since it was opened; a posted one is corrected in place. */
export const PATCH = withRlsAuth<Ctx>("warehouse", "write", (req, auth, { params }) => answer(async () => {
  const { kind, id } = await params
  if (!isReturnKind(kind)) return refuse("NOT_FOUND", 404)
  const may = rightsOf(auth)
  if (!mayWriteReturn(may, kind)) return refuse("FORBIDDEN", 403)
  const parsed = returnPatchSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return refuse("INVALID", 400)
  return ok({ document: seenReturn(await writeReturn(auth.orgId, auth.userId, kind, parsed.data, id), may) })
}))
