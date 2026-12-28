import { withRlsAuth } from "@/lib/with-rls"
import { answer, ok, refuse } from "@/lib/erp/http"
import { seenFrame, seenProduction } from "@/lib/erp/hidden-production"
import { productionPatchSchema } from "@/lib/erp/production"
import { productionFrame, readProduction, writeProduction } from "@/lib/erp/production-store"
import { mayWriteProduction, rightsOf } from "@/lib/erp/warehouse-rights"
import { readerHasModule } from "@/lib/org-module-check"

type Ctx = { params: Promise<{ id: string }> }

/** The report with what stands around it: the warehouse without it, the composition, the lists. */
export const GET = withRlsAuth<Ctx>("warehouse", "read", (_req, auth, { params }) => answer(async () => {
  const { id } = await params
  const may = rightsOf(auth)
  const card = await readProduction(auth.orgId, id)
  const frame = await productionFrame(auth.orgId, card, await readerHasModule(auth, "procurement"))
  return ok({ document: seenProduction(card, may), frame: seenFrame(frame, may), mayWrite: mayWriteProduction(may), sums: may.cost })
}))

/** «Записать» again, if no one wrote it since it was opened; a posted one is corrected in place. */
export const PATCH = withRlsAuth<Ctx>("warehouse", "write", (req, auth, { params }) => answer(async () => {
  const { id } = await params
  const may = rightsOf(auth)
  if (!mayWriteProduction(may)) return refuse("FORBIDDEN", 403)
  const parsed = productionPatchSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return refuse("INVALID", 400)
  return ok({ document: seenProduction(await writeProduction(auth.orgId, auth.userId, parsed.data, id, may.cost), may) })
}))
