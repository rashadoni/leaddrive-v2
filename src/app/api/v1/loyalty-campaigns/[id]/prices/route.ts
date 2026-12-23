/** Who sells at what price, from the campaign's receipts; and which printed line is a competitor's product. */
import { withRlsAuth } from "@/lib/with-rls"
import { campaignPrices, markRival, unmarkRival } from "@/lib/loyalty/campaign/prices-store"
import { answer, readBody, refuse, staffActor } from "@/lib/loyalty/campaign/staff-http"

type Ctx = { params: Promise<{ id: string }> }

export const GET = withRlsAuth<Ctx>("loyalty", "read", async (_req, auth, { params }) => {
  const report = await campaignPrices(auth.orgId, (await params).id, staffActor(auth))
  return report ? answer(report) : refuse(404, "NOT_FOUND")
})

export const POST = withRlsAuth<Ctx>("loyalty", "write", async (req, auth, { params }) => {
  const { id } = await params
  const body = await readBody(req)
  const outcome = body.remove === undefined
    ? await markRival(auth.orgId, id, auth.userId, { text: body.text, against: body.against, same: body.same })
    : await unmarkRival(auth.orgId, id, auth.userId, body.remove)
  if (outcome.kind === "gone") return refuse(404, "NOT_FOUND")
  if (outcome.kind === "problem") return refuse(400, "RIVAL", { problem: outcome.problem })
  const report = await campaignPrices(auth.orgId, id, staffActor(auth))
  return report ? answer(report) : refuse(404, "NOT_FOUND")
})
