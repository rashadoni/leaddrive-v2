import { withRlsAuth } from "@/lib/with-rls"
import { readIncoming } from "@/lib/erp/eqaime-receipt-store"
import { answer, ok } from "@/lib/erp/http"
import { counterpartyRights, mayWriteKind, rightsOf, seesSums } from "@/lib/erp/warehouse-rights"

type Ctx = { params: Promise<{ id: string }> }

/** One incoming e-qaimə with what each of its lines is in «Номенклатура» (ERP card 024a, rules E-12a, E-12b). */
export const GET = withRlsAuth<Ctx>("warehouse", "read", (_req, auth, { params }) => answer(async () => {
  const { id } = await params
  const may = rightsOf(auth)
  const sums = seesSums(may, "receipt")
  return ok({ invoice: await readIncoming(auth.orgId, id, sums), sums, mayWrite: mayWriteKind(may, "receipt"), mayAddSupplier: counterpartyRights(auth).mayWrite, mayAddItem: may.directories })
}))
