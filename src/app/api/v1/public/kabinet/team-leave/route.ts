import { withKabinet, kabinetJson } from "@/lib/mtm/kabinet/session"
import { readTeamLeave } from "@/lib/mtm/kabinet/team"

/** «Komandanın təqvimi»: who of the person's department is on leave in the next three months. */
export const GET = withKabinet(async (_req, self) => kabinetJson({ success: true, data: await readTeamLeave(self) }))
