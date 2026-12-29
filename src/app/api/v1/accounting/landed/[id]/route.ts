import { withRlsAuth } from "@/lib/with-rls"
import { closedFor } from "@/lib/erp/change-ban-store"
import { LANDED_KIND } from "@/lib/erp/documents"
import { answer, ok, refuse } from "@/lib/erp/http"
import { landedSchema } from "@/lib/erp/landed"
import { isLandedAction, pressLanded, readLanded, writeLanded } from "@/lib/erp/landed-store"
import { rightsOf } from "@/lib/erp/warehouse-rights"

type Ctx = { params: Promise<{ id: string }> }

/** A paper as it is written; `closed` — the last closed day, when its own is one (ERP card 047k). */
export const GET = withRlsAuth<Ctx>("accounting", "read", (_req, auth, { params }) => answer(async () => {
  const may = rightsOf(auth)
  if (!may.cost) return refuse("FORBIDDEN", 403)
  const paper = await readLanded(auth.orgId, (await params).id)
  return ok({ paper, closed: await closedFor(auth.orgId, { legalEntityId: paper.legalEntityId, kind: LANDED_KIND, date: paper.date }, { userId: auth.userId, closes: may.settings }), mayWrite: may.operations, mayPay: may.money })
}))
export const PATCH = withRlsAuth<Ctx>("accounting", "write", (req, { orgId, userId }, { params }) => answer(async () => {
  const parsed = landedSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return refuse("INVALID", 400, { field: parsed.error.issues[0]?.path.join(".") ?? "" })
  return ok({ paper: await writeLanded(orgId, userId, parsed.data, (await params).id) })
}))
/** «Провести», «Отменить проведение», «Пометить на удаление», «Снять пометку». */
export const POST = withRlsAuth<Ctx>("accounting", "write", (req, { orgId, userId }, { params }) => answer(async () => {
  const body = await req.json().catch(() => null)
  if (!isLandedAction(body?.action)) return refuse("INVALID", 400, { field: "action" })
  return ok({ paper: await pressLanded(orgId, userId, (await params).id, body.action, typeof body.key === "string" && body.key.length >= 8 ? body.key.slice(0, 80) : undefined) })
}))
