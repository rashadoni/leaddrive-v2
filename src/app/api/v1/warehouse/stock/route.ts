import { withRlsAuth } from "@/lib/with-rls"
import { searchStock } from "@/lib/erp/warehouse-work-store"
import { answer, ok } from "@/lib/erp/http"

/** «Mal axtar»: an item by name or article, with what each warehouse holds of it. */
export const GET = withRlsAuth("warehouse", "read", (req, { orgId }) => answer(async () => ok({ items: await searchStock(orgId, (req.nextUrl.searchParams.get("search") ?? "").slice(0, 100)) })))
