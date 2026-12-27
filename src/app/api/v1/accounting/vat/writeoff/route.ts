import { withRlsAuth } from "@/lib/with-rls"
import { answer, ok, refuse } from "@/lib/erp/http"
import { vatToTake } from "@/lib/erp/vat-offset-store"
import { writeoffSchema } from "@/lib/erp/vat-writeoff"
import { readNewWriteoff, readWriteoffChoice, writeWriteoff } from "@/lib/erp/vat-writeoff-store"
import { rightsOf } from "@/lib/erp/warehouse-rights"

/** «Списание НДС» as a receipt makes it (ERP card 040a, rules P-13, P-14a): nothing is written until a person says so. */
export const GET = withRlsAuth("accounting", "read", (req, auth) => answer(async () => {
  if (!rightsOf(auth).cost) return refuse("FORBIDDEN", 403)
  const source = req.nextUrl.searchParams.get("source") ?? ""
  if (!source || source.length > 64) return refuse("INVALID", 400)
  const document = await readNewWriteoff(auth.orgId, source)
  return ok({ document, choice: await readWriteoffChoice(auth.orgId), toTake: await vatToTake(auth.orgId, document.source.legalEntityId, document.date.slice(0, 7)), mayWrite: rightsOf(auth).operations })
}))

/** «Записать» or «Провести». */
export const POST = withRlsAuth("accounting", "write", (req, { orgId, userId }) => answer(async () => {
  const parsed = writeoffSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return refuse("INVALID", 400)
  return ok({ document: await writeWriteoff(orgId, userId, parsed.data) }, 201)
}))
