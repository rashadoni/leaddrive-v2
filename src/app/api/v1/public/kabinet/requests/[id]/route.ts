import { z } from "zod"
import { AttendanceRequestError } from "@/lib/mtm/attendance-request-contract"
import { cancelOwnAttendanceRequest } from "@/lib/mtm/attendance-request-store"
import { withKabinet, kabinetJson } from "@/lib/mtm/kabinet/session"

type Context = { params: Promise<{ id: string }> }

/** «Geri götür»: a request nobody has decided yet. */
export const DELETE = withKabinet<Context>(async (_req, self, ctx) => {
  const { id } = await ctx.params
  if (!z.string().uuid().safeParse(id).success) throw new AttendanceRequestError("MTM_ATTENDANCE_REQUEST_NOT_FOUND", 404)
  return kabinetJson({ success: true, data: await cancelOwnAttendanceRequest(self, id) })
})
