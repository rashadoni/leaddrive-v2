/** Receipt campaigns of the loyalty module: the list, and a new one (src/lib/loyalty/campaign). */
import { withRlsAuth } from "@/lib/with-rls"
import { createCampaign, listCampaigns } from "@/lib/loyalty/campaign/admin"
import { answer, readBody, saveAnswer, staffActor } from "@/lib/loyalty/campaign/staff-http"

export const GET = withRlsAuth("loyalty", "read", async (_req, auth) => {
  const actor = staffActor(auth)
  return answer({ campaigns: await listCampaigns(auth.orgId), mayManage: actor.mayManage })
})

export const POST = withRlsAuth("loyalty", "write", async (req, auth) => saveAnswer(await createCampaign(auth.orgId, staffActor(auth), await readBody(req))))
