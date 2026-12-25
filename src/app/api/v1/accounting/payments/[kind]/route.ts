import { withRlsAuth } from "@/lib/with-rls"
import { answer, ok, refuse } from "@/lib/erp/http"
import { isMoneyKind } from "@/lib/erp/money-documents"
import { paymentSchema } from "@/lib/erp/payments"
import { writePayment } from "@/lib/erp/payments-store"

type Ctx = { params: Promise<{ kind: string }> }

/** «Записать» or «Провести» a new document of money (ERP card 032): it gets its number now. */
export const POST = withRlsAuth<Ctx>("accounting", "write", (req, { orgId, userId }, { params }) => answer(async () => {
  const { kind } = await params
  if (!isMoneyKind(kind)) return refuse("DOCUMENT_KIND_UNKNOWN", 404)
  const parsed = paymentSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return refuse("INVALID", 400)
  return ok({ payment: await writePayment(orgId, userId, kind, parsed.data) }, 201)
}))
