import { z } from "zod"
import { withRlsAuth } from "@/lib/with-rls"
import { answer, ok, refuse } from "@/lib/erp/http"
import { signBalances } from "@/lib/erp/opening-check-store"

const schema = z.object({ legalEntityId: z.string().min(1).max(64), fingerprint: z.string().length(64), reason: z.string().trim().max(500).default("") }).strict()
/** «Остатки сверены» (ERP card 042a, rule A-76). */
export const POST = withRlsAuth("accounting", "write", (req, { orgId, userId }) => answer(async () => {
  const parsed = schema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return refuse("INVALID", 400)
  return ok({ check: await signBalances(orgId, userId, parsed.data.legalEntityId, parsed.data) })
}))
