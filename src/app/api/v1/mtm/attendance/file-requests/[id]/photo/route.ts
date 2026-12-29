/** `?side=front|back` — the photograph of the document, for HR to compare the answers with. Every look is in the journal. */
import { withMtmAttendanceAuth } from "@/lib/mtm/with-attendance-auth"
import { AttendanceRequestError } from "@/lib/mtm/attendance-request-contract"
import { documentsFailure, documentsReviewer, fileResponse, paramOf } from "@/lib/mtm/employee-documents-http"
import { readPhotoSide } from "@/lib/mtm/file-requests-http"
import { openFileRequestPhoto } from "@/lib/mtm/file-requests-store"

export const GET = withMtmAttendanceAuth("read", async (req, auth, context) => {
  try {
    const id = await paramOf(context, "id", "MTM_ATTENDANCE_FILE_REQUEST_NOT_FOUND"), side = readPhotoSide(new URL(req.url).searchParams.get("side"))
    if (!side) throw new AttendanceRequestError("MTM_ATTENDANCE_FILE_NOT_FOUND", 404)
    const file = await openFileRequestPhoto(documentsReviewer(auth), id, side)
    return fileResponse(file.bytes, file.mimeType, file.fileName, true)
  } catch (error) { return documentsFailure(error) }
})
