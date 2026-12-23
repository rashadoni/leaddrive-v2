/** A person's word on a receipt the system could not decide. */
import { withRlsAuth } from "@/lib/with-rls"
import { decideEntry } from "@/lib/loyalty/campaign/admin"
import { isRejectReason } from "@/lib/loyalty/campaign/check"
import { answer, readBody, refuse, staffActor } from "@/lib/loyalty/campaign/staff-http"

type Ctx = { params: Promise<{ id: string; entryId: string }> }

export const POST = withRlsAuth<Ctx>("loyalty", "write", async (req, auth, { params }) => {
  const body = await readBody(req)
  if (body.approve !== true && !isRejectReason(body.reason)) return refuse(400, "REASON_REQUIRED")
  const { id, entryId } = await params
  const outcome = await decideEntry(auth.orgId, {
    campaignId: id,
    entryId,
    actor: staffActor(auth),
    decision: body.approve === true ? { approve: true } : { approve: false, reason: isRejectReason(body.reason) ? body.reason : "unreadable" },
  })
  switch (outcome.kind) {
    case "done":
      return answer({ entry: outcome.entry, told: outcome.told })
    case "gone":
      return refuse(404, "NOT_FOUND")
    default:
      return refuse(409, outcome.kind === "decided" ? "ALREADY_DECIDED" : "DUPLICATE")
  }
})
