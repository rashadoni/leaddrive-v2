/** Start, pause, resume, finish; approve or withdraw a proposed change; delete a draft. */
import { withRlsAuth } from "@/lib/with-rls"
import { CAMPAIGN_ACTIONS, actOnCampaign, type CampaignAction } from "@/lib/loyalty/campaign/admin"
import { answer, readBody, refuse, staffActor } from "@/lib/loyalty/campaign/staff-http"

type Ctx = { params: Promise<{ id: string }> }

export const POST = withRlsAuth<Ctx>("loyalty", "write", async (req, auth, { params }) => {
  const { action } = await readBody(req)
  if (!(CAMPAIGN_ACTIONS as readonly unknown[]).includes(action)) return refuse(400, "BAD_ACTION")
  const outcome = await actOnCampaign(auth.orgId, (await params).id, staffActor(auth), action as CampaignAction)
  switch (outcome.kind) {
    case "done":
      return answer({ done: true })
    case "gone":
      return refuse(404, "NOT_FOUND")
    case "below_won":
      return refuse(409, "BELOW_WON", { prize: outcome.prize })
    default:
      return refuse(outcome.kind === "own_change" ? 403 : 409, outcome.kind.toUpperCase())
  }
})
