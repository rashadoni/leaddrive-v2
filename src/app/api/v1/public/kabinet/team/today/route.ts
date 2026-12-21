import { withKabinet, kabinetJson } from "@/lib/mtm/kabinet/session"
import { readTeamToday } from "@/lib/mtm/kabinet/lead"

/** «Komandam bu gün»: a manager's people today — who came, who is late, who is away. The CRM's own scope. */
export const GET = withKabinet(async (_req, self) => kabinetJson({ success: true, data: await readTeamToday(self) }))
