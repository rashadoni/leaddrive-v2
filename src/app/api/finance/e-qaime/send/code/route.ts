import { z } from "zod"
import { isTaxCode } from "@/lib/finance/e-qaime-send/draft"
import { answerSend, badRequest } from "@/lib/finance/e-qaime-send/http"
import { nameCode } from "@/lib/finance/e-qaime-send/store"
import { withRlsAuth } from "@/lib/with-rls"

const said = z.object({ name: z.string().trim().min(1).max(4000), code: z.string().trim().refine(isTaxCode), codeName: z.string().max(5000).nullish() })
/** The tax code of a good or a service, named once: the next invoice with it is not asked about. */
export const PUT = withRlsAuth("finance", "write", async (req, { orgId, userId }) => {
  const parsed = said.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return badRequest()
  return answerSend(() => nameCode(orgId, userId, parsed.data))
})
