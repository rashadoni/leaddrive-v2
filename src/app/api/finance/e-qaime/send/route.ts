import { z } from "zod"
import { SEND_MAX } from "@/lib/finance/e-qaime-send/draft"
import { answerSend, badRequest } from "@/lib/finance/e-qaime-send/http"
import { askToLoad, dropSend, listToSend, loadToSend } from "@/lib/finance/e-qaime-send/store"
import { withRlsAuth } from "@/lib/with-rls"

/** «Göndəriləcək»: the sales without an e-qaimə; with `ids` — the invoices picked, with what each will say. */
export const GET = withRlsAuth("finance", "read", async (req, { orgId }) => {
  const ids = (new URL(req.url).searchParams.get("ids") ?? "").split(",").map((id) => id.trim()).filter(Boolean)
  return answerSend(() => (ids.length ? loadToSend(orgId, ids) : listToSend(orgId)))
})

const asked = z.object({ invoiceIds: z.array(z.string().min(1).max(100)).min(1).max(SEND_MAX) })
/** «Portala yüklə»: the extension will write their drafts on the portal. Nothing is sent by this. */
export const POST = withRlsAuth("finance", "write", async (req, { orgId, userId }) => {
  const parsed = asked.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return badRequest()
  return answerSend(() => askToLoad(orgId, userId, parsed.data.invoiceIds))
})

const dropped = z.object({ invoiceId: z.string().min(1).max(100) })
export const PUT = withRlsAuth("finance", "write", async (req, { orgId, userId }) => {
  const parsed = dropped.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return badRequest()
  return answerSend(() => dropSend(orgId, userId, parsed.data.invoiceId))
})
