import { withRlsAuth } from "@/lib/with-rls"
import { isReturnKind } from "@/lib/erp/documents"
import { answer, ok, refuse } from "@/lib/erp/http"
import { readReturnSource } from "@/lib/erp/returns-store"
import { mayWriteReturn, rightsOf, seesSums } from "@/lib/erp/warehouse-rights"
import { seenSource } from "@/lib/erp/hidden-returns"

type Ctx = { params: Promise<{ kind: string }> }

/** «Заполнить по реализации», «Заполнить по поступлению»: the invoice as it stands today. */
export const GET = withRlsAuth<Ctx>("warehouse", "read", (req, auth, { params }) => answer(async () => {
  const { kind } = await params
  const id = req.nextUrl.searchParams.get("id") ?? ""
  if (!isReturnKind(kind)) return refuse("NOT_FOUND", 404)
  if (!id || id.length > 64) return refuse("INVALID", 400)
  const may = rightsOf(auth)
  return ok({ source: seenSource(await readReturnSource(auth.orgId, kind, id), may), mayWrite: mayWriteReturn(may, kind), seesSums: seesSums(may, kind) })
}))
