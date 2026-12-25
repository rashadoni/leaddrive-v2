import { z } from "zod"
import { withRlsAuth } from "@/lib/with-rls"
import { tieReceipt } from "@/lib/erp/eqaime-receipt-store"
import { answer, ok, refuse } from "@/lib/erp/http"

type Ctx = { params: Promise<{ id: string }> }
const schema = z.object({ documentId: z.string().trim().min(1).max(64) }).strict()

/** A receipt typed by hand with the invoice's number is this invoice's: no second one is written (rules E-12v, E-12g). */
export const POST = withRlsAuth<Ctx>("warehouse", "write", (req, auth, { params }) => answer(async () => {
  const { id } = await params
  const parsed = schema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return refuse("INVALID", 400)
  await tieReceipt(auth.orgId, auth.userId, id, parsed.data.documentId)
  return ok({ documentId: parsed.data.documentId })
}))
