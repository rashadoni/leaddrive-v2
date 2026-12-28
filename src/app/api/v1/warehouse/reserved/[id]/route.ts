import { z } from "zod"
import { withRlsAuth } from "@/lib/with-rls"
import { answer, ok, refuse } from "@/lib/erp/http"
import { mayKeep } from "@/lib/erp/reserve-source"
import { tellReleased } from "@/lib/erp/reserve-notice"
import { prolong, release } from "@/lib/erp/reserve-store"

type Ctx = { params: Promise<{ id: string }> }
const asked = z.object({ until: z.string().max(10) }).strict()

/** «Продлить» (ERP card 047f, rule B-626). */
export const PUT = withRlsAuth<Ctx>("warehouse", "write", (req, auth, { params }) => answer(async () => {
  if (!mayKeep(auth)) return refuse("FORBIDDEN", 403)
  const body = asked.safeParse(await req.json().catch(() => null))
  if (!body.success) return refuse("INVALID", 400)
  await prolong(auth.orgId, auth.userId, (await params).id, body.data.until)
  return ok({ until: body.data.until })
}))

/** «Отпустить»: the goods are free again, and whoever promised them hears who did it. */
export const DELETE = withRlsAuth<Ctx>("warehouse", "write", (_req, auth, { params }) => answer(async () => {
  if (!mayKeep(auth)) return refuse("FORBIDDEN", 403)
  const { id } = await params
  await tellReleased(auth.orgId, auth.userId, id, await release(auth.orgId, auth.userId, id))
  return ok({ released: true })
}))
