/** A version of a job description as a PDF; without `version` — the current one. */
import { withMtmAttendanceAuth } from "@/lib/mtm/with-attendance-auth"
import { documentsFailure, documentsReviewer, fileResponse, paramOf } from "@/lib/mtm/employee-documents-http"
import { openInstruction } from "@/lib/mtm/positions-store"

export const GET = withMtmAttendanceAuth("read", async (req, auth, context) => {
  try {
    const version = Number(new URL(req.url).searchParams.get("version") ?? "0")
    const file = await openInstruction(documentsReviewer(auth), await paramOf(context, "id", "MTM_ATTENDANCE_POSITION_NOT_FOUND"), Number.isInteger(version) && version > 0 ? version : null)
    return fileResponse(file.bytes, "application/pdf", file.fileName, true)
  } catch (error) { return documentsFailure(error) }
})
