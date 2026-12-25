import { withRlsAuth } from "@/lib/with-rls"
import { isWarehouseKind } from "@/lib/erp/documents"
import { linkedDocuments } from "@/lib/erp/linked-documents-store"
import { invoicesOpen } from "@/lib/erp/sale-invoice-store"
import { answer, ok, refuse } from "@/lib/erp/http"
import { rightsOf, seesSums } from "@/lib/erp/warehouse-rights"

type Ctx = { params: Promise<{ kind: string; id: string }> }

/** «Связанные документы» (rule D-1.1, ERP card 016): the tree the document stands in, with the CRM invoice for who sees invoices. */
export const GET = withRlsAuth<Ctx>("warehouse", "read", (_req, auth, { params }) => answer(async () => {
  const { kind, id } = await params
  if (!isWarehouseKind(kind)) return refuse("DOCUMENT_KIND_UNKNOWN", 404)
  return ok({ linked: await linkedDocuments(auth.orgId, kind, id, { invoices: await invoicesOpen(auth), sees: (one) => seesSums(rightsOf(auth), one) }) })
}))
