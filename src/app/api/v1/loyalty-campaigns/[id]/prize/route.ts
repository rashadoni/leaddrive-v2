/** A winner names the code: check it, or record that the prize was handed over. The till's people work here. */
import { withRlsAuth } from "@/lib/with-rls"
import { prizeByCode } from "@/lib/loyalty/campaign/admin"
import { answer, readBody, refuse, staffActor } from "@/lib/loyalty/campaign/staff-http"

type Ctx = { params: Promise<{ id: string }> }

// `read`, not `write`: Sales only read the module but hand prizes over, as they work at the till.
export const POST = withRlsAuth<Ctx>("loyalty", "read", async (req, auth, { params }) => {
  const actor = staffActor(auth)
  if (!actor.mayHand) return refuse(403, "NOT_TILL_STAFF")
  const body = await readBody(req)
  const outcome = await prizeByCode(auth.orgId, { campaignId: (await params).id, code: body.code, give: body.give === true, actor })
  switch (outcome.kind) {
    case "bad_code":
    case "unknown":
      return refuse(404, "CODE_UNKNOWN")
    case "late":
      return refuse(409, "TOO_LATE")
    default:
      return answer({ state: outcome.kind, entry: outcome.entry })
  }
})
