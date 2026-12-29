import { z } from "zod"
import { withRlsAuth } from "@/lib/with-rls"
import { answer, ok, refuse } from "@/lib/erp/http"
import { RESERVE_DAYS_MOST } from "@/lib/erp/reserve"
import { writeReserveSettings } from "@/lib/erp/reserve-store"
import { rightsOf } from "@/lib/erp/warehouse-rights"

const asked = z.object({ days: z.number().int().min(1).max(RESERVE_DAYS_MOST), paid: z.boolean() }).strict()

/** «Сколько дней держать» and «Счёт оплачен — отложить самому» (ERP card 047f, rules B-623, B-627). */
export const PUT = withRlsAuth("warehouse", "write", (req, auth) => answer(async () => {
  if (!rightsOf(auth).settings) return refuse("FORBIDDEN", 403)
  const body = asked.safeParse(await req.json().catch(() => null))
  if (!body.success) return refuse("INVALID", 400)
  return ok(await writeReserveSettings(auth.orgId, auth.userId, body.data))
}))
