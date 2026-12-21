import { withKabinet, kabinetJson } from "@/lib/mtm/kabinet/session"
import { readOwnLeave } from "@/lib/mtm/leave-store"

/** The balance; with `from` and `to`, what that leave would leave of it — Time's own reader. */
export const GET = withKabinet(async (req, self) =>
  kabinetJson({ success: true, data: await readOwnLeave(self, Object.fromEntries(req.nextUrl.searchParams)) }))
