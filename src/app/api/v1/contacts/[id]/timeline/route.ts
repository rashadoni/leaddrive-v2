import { withRlsAuth } from "@/lib/with-rls"
import { readContactFeed } from "@/lib/person-card/feed"
import { answerFeed } from "@/lib/person-card/feed-request"
import { cardViewer } from "@/lib/person-card/viewer"

/**
 * The contact's history, one page of it (src/lib/person-card/feed.ts): `?group=talk|sale|money|meet|review|note` keeps one
 * kind of rows, `?before=<ISO>` goes on from where the last page ended.
 */
export const GET = withRlsAuth("contacts", "read", async (req, auth, { params }: { params: Promise<{ id: string }> }) => {
  const { id } = await params
  const viewer = await cardViewer(auth)
  return answerFeed(req, auth.orgId, (options) => readContactFeed(viewer, id, options))
})
