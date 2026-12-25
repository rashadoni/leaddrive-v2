import { withRlsAuth } from "@/lib/with-rls"
import { answer, ok, refuse } from "@/lib/erp/http"
import { contractSchema } from "@/lib/erp/contracts"
import { createContract } from "@/lib/erp/contracts-store"

/** A contract written while paying (ERP card 032): whoever pays may have no right to the directories, and the payment needs one. */
export const POST = withRlsAuth("accounting", "write", (req, { orgId, userId }) => answer(async () => {
  const parsed = contractSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return refuse("INVALID", 400)
  return ok({ contract: await createContract(orgId, userId, parsed.data) }, 201)
}))
