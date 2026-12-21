import { platformAnswer, platformRoute } from "@/lib/platform-admin/route"
import { makePaperCodes } from "@/lib/platform-admin/devices"
import { recordPlatformEvent } from "@/lib/platform-admin/journal"

/** POST — eight new codes for paper, shown once; the previous set stops working. */
export const POST = platformRoute({ fresh: true }, async ({ session, origin }) => {
  const codes = await makePaperCodes(session.userId)
  await recordPlatformEvent({ kind: "paper_codes_made", userId: session.userId, origin })
  return platformAnswer({ codes })
})
