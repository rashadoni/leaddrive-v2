import { z } from "zod"
import { withRlsAuth } from "@/lib/with-rls"
import { answer, ok, refuse } from "@/lib/erp/http"
import { VAT_DECISIONS } from "@/lib/erp/opening-check"
import { decideVat } from "@/lib/erp/opening-check-store"

const schema = z.object({ legalEntityId: z.string().min(1).max(64), key: z.string().min(1).max(64), amount: z.string().regex(/^-?\d{1,13}(\.\d{1,2})?$/), decision: z.enum(VAT_DECISIONS).nullable() }).strict()
/** «Включить в этот месяц» or «уже подано» of a sum of the old VAT; null takes the word back (ERP card 042a, rule I-09). */
export const POST = withRlsAuth("accounting", "write", (req, { orgId, userId }) => answer(async () => {
  const parsed = schema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return refuse("INVALID", 400)
  return ok({ check: await decideVat(orgId, userId, parsed.data.legalEntityId, parsed.data) })
}))
