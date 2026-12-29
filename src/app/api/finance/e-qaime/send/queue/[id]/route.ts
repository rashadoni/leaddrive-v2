import { z } from "zod"
import { answerSend, badRequest } from "@/lib/finance/e-qaime-send/http"
import { portalSaid } from "@/lib/finance/e-qaime-send/store"
import { withRlsAuth } from "@/lib/with-rls"

type RouteContext = { params: Promise<{ id: string }> }
const word = z.discriminatedUnion("step", [
  z.object({ step: z.literal("number"), serial: z.string().trim().toUpperCase().regex(/^[A-Z]{2}[0-9A-Z]{6,20}$/) }),
  z.object({ step: z.literal("loaded"), portalId: z.string().trim().min(1).max(100) }),
  z.object({ step: z.literal("refused"), reason: z.string().trim().min(1).max(4000) }),
])
/** The portal gave a number, took the draft, or did not. */
export const POST = withRlsAuth<RouteContext>("finance", "write", async (req, { orgId }, { params }) => {
  const parsed = word.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return badRequest()
  const { id } = await params
  return answerSend(() => portalSaid(orgId, id, parsed.data))
})
