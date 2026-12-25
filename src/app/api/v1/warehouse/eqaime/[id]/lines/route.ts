import { z } from "zod"
import { withRlsAuth } from "@/lib/with-rls"
import { readNumber, toUnits } from "@/lib/erp/document-math"
import { readIncoming, rememberLine } from "@/lib/erp/eqaime-receipt-store"
import { answer, ok, refuse } from "@/lib/erp/http"
import { rightsOf, seesSums } from "@/lib/erp/warehouse-rights"

type Ctx = { params: Promise<{ id: string }> }
/** At most this many units of storage in one unit of the supplier's. */
const MOST = 1_000_000

const schema = z.object({
  line: z.number().int().min(1).max(1000),
  /** null — «Bu, mal deyil»: the line is not put on a shelf. */
  itemId: z.string().trim().min(1).max(64).nullable(),
  factor: z.union([z.string().trim().min(1).max(20), z.number()]).default("1"),
}).strict()

/** «Yadda saxla, davam et»: what the supplier's line is, kept for the next invoices (rule E-12a). */
export const PUT = withRlsAuth<Ctx>("warehouse", "write", (req, auth, { params }) => answer(async () => {
  const { id } = await params
  const parsed = schema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return refuse("INVALID", 400)
  const factor = readNumber(parsed.data.factor)
  if (!factor || factor.startsWith("-") || toUnits(factor, 6) === 0n || Number(factor) > MOST) return refuse("EQAIME_FACTOR", 400)
  await rememberLine(auth.orgId, auth.userId, id, { line: parsed.data.line, itemId: parsed.data.itemId, factor })
  return ok({ invoice: await readIncoming(auth.orgId, id, seesSums(rightsOf(auth), "receipt")) })
}))
