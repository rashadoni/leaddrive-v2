import { NextResponse } from "next/server"
import { withRlsAuth } from "@/lib/with-rls"
import { hiddenChannelIdsFor } from "@/lib/inbox/channel-access"
import { countUnreadConversations } from "@/lib/inbox/unread-conversations"

/** The number on «Gələn qutusu» in the menu — lib/inbox/unread-conversations says what it counts. */
export const GET = withRlsAuth("inbox", "read", async (_req, auth) => {
  const count = await countUnreadConversations({
    organizationId: auth.orgId,
    userId: auth.userId,
    hiddenChannels: await hiddenChannelIdsFor(auth),
  })
  return NextResponse.json({ success: true, data: { count } })
})
