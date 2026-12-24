import { withRlsAuth } from "@/lib/with-rls"
import { answer, ok } from "@/lib/erp/http"
import { readNotReflected } from "@/lib/erp/reflection-store"
import { rightsOf } from "@/lib/erp/warehouse-rights"

/** «Не отражено: не настроены счета учета» (ERP card 024, rule D-3.3): the accounts that are missing and what waits for them. */
export const GET = withRlsAuth("accounting", "read", (_req, auth) => answer(async () => ok({ ...(await readNotReflected(auth.orgId)), mayWrite: rightsOf(auth).accounts })))
