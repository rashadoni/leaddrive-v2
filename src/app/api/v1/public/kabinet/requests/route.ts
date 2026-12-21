import { z } from "zod"
import { readJsonRequestWithinLimit } from "@/lib/request-body-limit"
import { AttendanceRequestError } from "@/lib/mtm/attendance-request-contract"
import { listOwnAttendanceRequests, readOwnAttendanceRequestQuota, submitAttendanceRequest } from "@/lib/mtm/attendance-request-store"
import { withKabinet, kabinetJson } from "@/lib/mtm/kabinet/session"

/** The person's own requests — the same list Time shows — and this month's limits. */
export const GET = withKabinet(async (req, self) => {
  const cursor = req.nextUrl.searchParams.get("cursor") ?? undefined
  if (cursor && !z.string().uuid().safeParse(cursor).success) throw new AttendanceRequestError("MTM_ATTENDANCE_REQUEST_INVALID", 400)
  const month = req.nextUrl.searchParams.get("month")
  const [list, quota] = await Promise.all([
    listOwnAttendanceRequests(self, cursor),
    month ? readOwnAttendanceRequestQuota(self, month) : Promise.resolve(null),
  ])
  return kabinetJson({ success: true, data: { ...list, quota } })
})

/** A new request — leave, sick leave, a few hours, a forgotten mark. Time's own store decides everything. */
export const POST = withKabinet(async (req, self) => {
  const body = await readJsonRequestWithinLimit(req, 16_384)
  if (!body.ok) throw new AttendanceRequestError("MTM_ATTENDANCE_REQUEST_INVALID", body.reason === "too_large" ? 413 : 400)
  const result = await submitAttendanceRequest(self, body.value)
  return kabinetJson({ success: true, data: result }, result.idempotent ? 200 : 201)
})
