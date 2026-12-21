import { z } from "zod"
import { readJsonRequestWithinLimit } from "@/lib/request-body-limit"
import { AttendanceRequestError } from "@/lib/mtm/attendance-request-contract"
import { withKabinet, kabinetJson } from "@/lib/mtm/kabinet/session"
import { decideTeamRequest } from "@/lib/mtm/kabinet/lead"

type Context = { params: Promise<{ id: string }> }

/** «Təsdiqlə» / «Rədd et»: `{ decision, version, note }`, decided exactly as in the Time app. */
export const POST = withKabinet<Context>(async (req, self, ctx) => {
  const { id } = await ctx.params
  if (!z.string().uuid().safeParse(id).success) throw new AttendanceRequestError("MTM_ATTENDANCE_REQUEST_NOT_FOUND", 404)
  const body = await readJsonRequestWithinLimit(req, 8_192)
  if (!body.ok) throw new AttendanceRequestError("MTM_ATTENDANCE_DECISION_INVALID", body.reason === "too_large" ? 413 : 400)
  return kabinetJson({ success: true, data: await decideTeamRequest(self, id, body.value) })
})
