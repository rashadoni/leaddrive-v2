import { withRlsAuth } from "@/lib/with-rls"
import { readWarehouseSummary } from "@/lib/erp/warehouse-work-store"
import { answer, ok } from "@/lib/erp/http"
import { rights } from "@/lib/erp/warehouse-rights"

/** «Panel» of «Склад»: what is there, what moved this week, what waits for a person. */
export const GET = withRlsAuth("warehouse", "read", (_req, { orgId, userId, role }) => answer(async () => ok(await readWarehouseSummary(orgId, userId, rights(orgId, role).mayWrite))))
