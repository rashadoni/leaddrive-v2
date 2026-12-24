import { withRlsAuth } from "@/lib/with-rls"
import { unitSchema } from "@/lib/erp/nomenclature"
import { addUnit, readUnits } from "@/lib/erp/nomenclature-store"
import { answer, ok, refuse } from "@/lib/erp/http"
import { rights } from "@/lib/erp/warehouse-rights"

/** «Классификатор единиц измерения» (ERP card 012): the units that come with the program and the company's own. */
export const GET = withRlsAuth("warehouse", "read", (_req, { orgId, role, erpProfile }) => answer(async () => ok({ units: await readUnits(orgId), ...rights({ orgId, role, erpProfile }) })))

export const POST = withRlsAuth("warehouse", "write", (req, { orgId, userId }) => answer(async () => {
  const parsed = unitSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return refuse("INVALID", 400)
  return ok({ unit: await addUnit(orgId, userId, parsed.data) }, 201)
}))
