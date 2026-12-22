import { withRlsAuth } from "@/lib/with-rls"
import { vatRateSchema } from "@/lib/erp/nomenclature"
import { addVatRate } from "@/lib/erp/nomenclature-store"
import { answer, ok, refuse } from "@/lib/erp/http"

type Ctx = { params: Promise<{ id: string }> }

/** «История» of the item's «% НДС»: a rate from a day. */
export const POST = withRlsAuth<Ctx>("warehouse", "write", (req, { orgId, userId }, { params }) => answer(async () => {
  const parsed = vatRateSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return refuse("INVALID", 400)
  return ok({ vatHistory: await addVatRate(orgId, userId, (await params).id, parsed.data) }, 201)
}))
