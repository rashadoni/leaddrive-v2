import { withRlsAuth } from "@/lib/with-rls"
import { contractPatchSchema } from "@/lib/erp/contracts"
import { readContract, updateContract } from "@/lib/erp/contracts-store"
import { answer, ok, refuse } from "@/lib/erp/http"

type Ctx = { params: Promise<{ id: string }> }

export const GET = withRlsAuth<Ctx>("warehouse", "read", (_req, { orgId }, { params }) => answer(async () => ok({ contract: await readContract(orgId, (await params).id) })))

export const PATCH = withRlsAuth<Ctx>("warehouse", "write", (req, { orgId, userId }, { params }) => answer(async () => {
  const parsed = contractPatchSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return refuse("INVALID", 400)
  return ok({ contract: await updateContract(orgId, userId, (await params).id, parsed.data) })
}))
