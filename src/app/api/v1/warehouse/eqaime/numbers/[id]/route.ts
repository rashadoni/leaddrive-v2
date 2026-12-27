import { withRlsAuth } from "@/lib/with-rls"
import { writeEqaimeNumber } from "@/lib/erp/eqaime-numbers-store"
import { answer, ok, refuse } from "@/lib/erp/http"
import { returnEqaimeSchema } from "@/lib/erp/returns"

type Ctx = { params: Promise<{ id: string }> }

/** «Накладная №», «от» and the day it was confirmed, of a return, a correction or an invoice of an advance (ERP card 040, rules E-04, E-09). */
export const PATCH = withRlsAuth<Ctx>("warehouse", "write", (req, { orgId, userId }, { params }) => answer(async () => {
  const parsed = returnEqaimeSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return refuse("INVALID", 400)
  return ok({ eqaime: await writeEqaimeNumber(orgId, userId, (await params).id, parsed.data) })
}))
