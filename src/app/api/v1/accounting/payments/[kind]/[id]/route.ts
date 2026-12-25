import { withRlsAuth } from "@/lib/with-rls"
import { answer, ok, refuse } from "@/lib/erp/http"
import { isMoneyKind } from "@/lib/erp/money-documents"
import { paymentPatchSchema } from "@/lib/erp/payments"
import { readPayment, writePayment } from "@/lib/erp/payments-store"
import { rightsOf } from "@/lib/erp/warehouse-rights"

type Ctx = { params: Promise<{ kind: string; id: string }> }

export const GET = withRlsAuth<Ctx>("accounting", "read", (_req, auth, { params }) => answer(async () => {
  const { kind, id } = await params
  if (!isMoneyKind(kind)) return refuse("DOCUMENT_KIND_UNKNOWN", 404)
  if (!rightsOf(auth).cost) return refuse("FORBIDDEN", 403)
  return ok({ payment: await readPayment(auth.orgId, kind, id), mayWrite: rightsOf(auth).money })
}))

/** «Записать» again, if no one wrote it since it was opened; a posted one is corrected in place (rule D-1.3). */
export const PATCH = withRlsAuth<Ctx>("accounting", "write", (req, { orgId, userId }, { params }) => answer(async () => {
  const { kind, id } = await params
  if (!isMoneyKind(kind)) return refuse("DOCUMENT_KIND_UNKNOWN", 404)
  const parsed = paymentPatchSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return refuse("INVALID", 400)
  return ok({ payment: await writePayment(orgId, userId, kind, parsed.data, id) })
}))
