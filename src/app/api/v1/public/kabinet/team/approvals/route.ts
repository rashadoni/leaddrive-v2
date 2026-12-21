import { withKabinet, kabinetJson } from "@/lib/mtm/kabinet/session"
import { readTeamApprovals } from "@/lib/mtm/kabinet/lead"

/** «Təsdiq gözləyənlər»: the requests of a manager's people that wait for this manager — the Time app's own queue. */
export const GET = withKabinet(async (_req, self) => kabinetJson({ success: true, data: await readTeamApprovals(self) }))
