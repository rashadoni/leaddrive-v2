import { withRlsAuth } from "@/lib/with-rls"
import { answer, ok, refuse } from "@/lib/erp/http"
import { vatToTake } from "@/lib/erp/vat-offset-store"
import { writeoffPatchSchema } from "@/lib/erp/vat-writeoff"
import { readWriteoff, readWriteoffChoice, writeWriteoff } from "@/lib/erp/vat-writeoff-store"
import { rightsOf } from "@/lib/erp/warehouse-rights"

type Ctx = { params: Promise<{ id: string }> }

export const GET = withRlsAuth<Ctx>("accounting", "read", (_req, auth, { params }) => answer(async () => {
  if (!rightsOf(auth).cost) return refuse("FORBIDDEN", 403)
  const document = await readWriteoff(auth.orgId, (await params).id)
  return ok({ document, choice: await readWriteoffChoice(auth.orgId), toTake: await vatToTake(auth.orgId, document.source.legalEntityId, document.date.slice(0, 7)), mayWrite: rightsOf(auth).operations })
}))

/** «Записать» again, if no one wrote it since it was opened; a posted one is posted anew as it is written (ERP card 040a). */
export const PATCH = withRlsAuth<Ctx>("accounting", "write", (req, { orgId, userId }, { params }) => answer(async () => {
  const parsed = writeoffPatchSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return refuse("INVALID", 400)
  return ok({ document: await writeWriteoff(orgId, userId, parsed.data, (await params).id) })
}))
