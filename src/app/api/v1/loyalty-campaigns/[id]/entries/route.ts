/** Receipts sent to a campaign, by state: the queue for a person, accepted, rejected, winners. */
import { withRlsAuth } from "@/lib/with-rls"
import { ENTRY_FILTERS, listEntries, type EntryFilter } from "@/lib/loyalty/campaign/admin"
import { answer, refuse, staffActor } from "@/lib/loyalty/campaign/staff-http"

type Ctx = { params: Promise<{ id: string }> }

export const GET = withRlsAuth<Ctx>("loyalty", "read", async (req, auth, { params }) => {
  const filter = req.nextUrl.searchParams.get("filter") ?? "review"
  const page = Number(req.nextUrl.searchParams.get("page") ?? 0)
  if (!(ENTRY_FILTERS as readonly string[]).includes(filter) || !Number.isInteger(page) || page < 0 || page > 5000) return refuse(400, "BAD_FILTER")
  const list = await listEntries(auth.orgId, (await params).id, filter as EntryFilter, page, staffActor(auth))
  return list ? answer(list) : refuse(404, "NOT_FOUND")
})
