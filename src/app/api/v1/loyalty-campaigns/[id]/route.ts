/** One receipt campaign: its state and figures, and its rules — a started one takes a change as a proposal. */
import { withRlsAuth } from "@/lib/with-rls"
import { campaignState, saveCampaign } from "@/lib/loyalty/campaign/admin"
import { answer, readBody, refuse, saveAnswer, staffActor } from "@/lib/loyalty/campaign/staff-http"

type Ctx = { params: Promise<{ id: string }> }

export const GET = withRlsAuth<Ctx>("loyalty", "read", async (_req, auth, { params }) => {
  const state = await campaignState(auth.orgId, (await params).id, staffActor(auth))
  return state ? answer(state) : refuse(404, "NOT_FOUND")
})

export const PUT = withRlsAuth<Ctx>("loyalty", "write", async (req, auth, { params }) =>
  saveAnswer(await saveCampaign(auth.orgId, (await params).id, staffActor(auth), await readBody(req))),
)
