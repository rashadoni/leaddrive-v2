import { withRlsAuth } from "@/lib/with-rls"
import { CONTRACT_KINDS, contractSchema, type ContractKind } from "@/lib/erp/contracts"
import { createContract, readContracts } from "@/lib/erp/contracts-store"
import { answer, ok, refuse } from "@/lib/erp/http"
import { rights } from "@/lib/erp/warehouse-rights"

const kindOf = (text: string | null): ContractKind | undefined => CONTRACT_KINDS.find((one) => one === text)

/**
 * «Договоры» (ERP card 024, rules A-58, A-59): of a counterparty, as a document asks for them, or all. Kept with the
 * directories: whoever writes a receipt adds the contract, the accountant does it here too.
 */
export const GET = withRlsAuth("warehouse", "read", (req, { orgId, role, erpProfile }) => answer(async () => {
  const query = req.nextUrl.searchParams
  return ok({
    contracts: await readContracts(orgId, { kind: kindOf(query.get("kind")), counterpartyId: query.get("counterparty") || undefined, legalEntityId: query.get("organization") || undefined }),
    mayWrite: rights({ orgId, role, erpProfile }).mayWrite,
  })
}))

export const POST = withRlsAuth("warehouse", "write", (req, { orgId, userId }) => answer(async () => {
  const parsed = contractSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return refuse("INVALID", 400)
  return ok({ contract: await createContract(orgId, userId, parsed.data) }, 201)
}))
