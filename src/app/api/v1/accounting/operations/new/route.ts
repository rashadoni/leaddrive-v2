import { withRlsAuth } from "@/lib/with-rls"
import { answer, ok } from "@/lib/erp/http"
import { newOperation } from "@/lib/erp/operations-store"
import { rightsOf } from "@/lib/erp/warehouse-rights"

/** What the form of an «Операция» needs (ERP card 027): the organizations, the clock, the chart of accounts. */
export const GET = withRlsAuth("accounting", "read", (_req, auth) => answer(async () => ok({ ...(await newOperation(auth.orgId)), mayWrite: rightsOf(auth).operations })))
