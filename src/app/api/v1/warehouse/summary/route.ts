import { withRlsAuth } from "@/lib/with-rls"
import { readWarehouseSummary } from "@/lib/erp/warehouse-work-store"
import { answer, ok } from "@/lib/erp/http"
import { rightsOf } from "@/lib/erp/warehouse-rights"

/** «Panel» of «Склад»: what is there, what moved this week, what waits for a person. */
export const GET = withRlsAuth("warehouse", "read", (_req, { orgId, userId, role, erpProfile }) => answer(async () => ok(await readWarehouseSummary(orgId, userId, rightsOf({ orgId, role, erpProfile })))))
