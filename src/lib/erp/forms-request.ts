import type { NextRequest } from "next/server"
import { usualMonth } from "@/lib/erp/forms"
import { ErpRefusal, listLegalEntities } from "@/lib/erp/legal-entity-store"
import { organizationNow } from "@/lib/erp/organization-clock"
import { MONTH } from "@/lib/erp/vat-offset"

/** Of which organization and up to which month the reports are asked (ERP card 047o); without a month — the one that is to be reported now. */
export async function formsAsked(req: NextRequest, orgId: string) {
  const query = req.nextUrl.searchParams, asked = query.get("organization")
  const [all, now] = [await listLegalEntities(orgId), await organizationNow(orgId)]
  const month = query.get("month") || usualMonth(now)
  if (!MONTH.test(month) || month > now.slice(0, 7)) throw new ErpRefusal("INVALID", 400, { field: "month" })
  const entity = asked ? all.find((one) => one.id === asked) : all[0]
  if (asked && !entity) throw new ErpRefusal("LEGAL_ENTITY_NOT_FOUND", 404)
  return { today: now.slice(0, 10), month, entity: entity ?? null, organizations: all.map(({ id, name }) => ({ id, name })) }
}
