import { withRlsAuth } from "@/lib/with-rls"
import { contactPersonSchema } from "@/lib/erp/warehouses"
import { addContactPerson } from "@/lib/erp/counterparties-store"
import { answer, ok, refuse } from "@/lib/erp/http"
import { counterpartyRights } from "@/lib/erp/warehouse-rights"

type Ctx = { params: Promise<{ id: string }> }

/** A contact person who is not in the CRM yet: a new contact of the company, by the CRM's own command. */
export const POST = withRlsAuth<Ctx>("warehouse", "write", (req, { orgId, userId, role, erpProfile }, { params }) => answer(async () => {
  const may = counterpartyRights({ orgId, role, erpProfile })
  if (!may.mayWrite) return refuse("COMPANY_WRITE_DENIED", 403)
  if (!may.mayAddContacts) return refuse("CONTACT_WRITE_DENIED", 403)
  const parsed = contactPersonSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return refuse("INVALID", 400)
  return ok({ contact: await addContactPerson(orgId, userId, role, (await params).id, parsed.data) }, 201)
}))
