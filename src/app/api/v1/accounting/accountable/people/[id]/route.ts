import { withRlsAuth } from "@/lib/with-rls"
import { readPerson } from "@/lib/erp/accountable-store"
import { answer, ok, refuse } from "@/lib/erp/http"
import { rightsOf } from "@/lib/erp/warehouse-rights"

type Ctx = { params: Promise<{ id: string }> }

/** One employee: what he was given, what he spent it on, what he brought back, and what is with him (ERP card 047i). */
export const GET = withRlsAuth<Ctx>("accounting", "read", (req, auth, { params }) => answer(async () => {
  if (!rightsOf(auth).cost) return refuse("FORBIDDEN", 403)
  return ok({ person: await readPerson(auth.orgId, (await params).id, { legalEntityId: req.nextUrl.searchParams.get("organization") || undefined }), mayWrite: rightsOf(auth).money })
}))
