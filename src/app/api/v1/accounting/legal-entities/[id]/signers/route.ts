import { withRlsAuth } from "@/lib/with-rls"
import { answer, ok, refuse } from "@/lib/erp/http"
import { signerSchema } from "@/lib/erp/legal-entity"
import { saveSigner } from "@/lib/erp/legal-entity-store"

type Ctx = { params: Promise<{ id: string }> }

/** Who signs from a day: a new entry of the history, or a correction of that day's one. */
export const POST = withRlsAuth<Ctx>("accounting", "write", (req, { orgId, userId }, { params }) => answer(async () => {
  const parsed = signerSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return refuse("INVALID", 400)
  return ok({ signers: await saveSigner(orgId, userId, (await params).id, parsed.data) })
}))
