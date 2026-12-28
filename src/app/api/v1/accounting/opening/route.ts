import { withRlsAuth } from "@/lib/with-rls"
import { answer, ok, refuse } from "@/lib/erp/http"
import { listLegalEntities } from "@/lib/erp/legal-entity-store"
import { openingDaySchema } from "@/lib/erp/opening-balances"
import { readOpeningHome, writeOpeningDay } from "@/lib/erp/opening-balances-store"
import { readTrialState } from "@/lib/erp/opening-check-store"
import { rightsOf } from "@/lib/erp/warehouse-rights"

/** «Помощник ввода остатков» of an organization (ERP card 042, rules A-77, A-78): its day, what each section has, the table by the chart. */
export const GET = withRlsAuth("accounting", "read", (req, auth) => answer(async () => {
  const may = rightsOf(auth)
  if (!may.cost) return refuse("FORBIDDEN", 403)
  const entities = await listLegalEntities(auth.orgId)
  const asked = req.nextUrl.searchParams.get("organization") ?? ""
  const legalEntityId = asked || entities[0]?.id
  if (!legalEntityId) return ok({ entities, home: null, trial: null, mayWrite: may.operations })
  const home = await readOpeningHome(auth.orgId, legalEntityId)
  return ok({ entities, home, trial: home.openingOn ? await readTrialState(auth.orgId, legalEntityId, home.openingOn) : null, mayWrite: may.operations })
}))

/** «Дата ввода остатков»: set, or changed together with every document of the balances (rules A-77a, A-78). */
export const PUT = withRlsAuth("accounting", "write", (req, { orgId, userId }) => answer(async () => {
  const parsed = openingDaySchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return refuse("INVALID", 400, { field: "openingOn" })
  const home = await writeOpeningDay(orgId, userId, parsed.data.legalEntityId, parsed.data.openingOn)
  return ok({ home, trial: await readTrialState(orgId, home.legalEntityId, parsed.data.openingOn) })
}))
