/** The PDF of an issued certificate: with the company's signature and stamp, or to be signed by hand. */
import { withMtmAttendanceAuth } from "@/lib/mtm/with-attendance-auth"
import { documentsFailure, documentsReviewer, fileResponse, paramOf } from "@/lib/mtm/employee-documents-http"
import { openCertificate } from "@/lib/mtm/certificates-store"

export const GET = withMtmAttendanceAuth("read", async (req, auth, context) => {
  try {
    const file = await openCertificate(documentsReviewer(auth), await paramOf(context, "id", "MTM_ATTENDANCE_CERTIFICATE_NOT_FOUND"))
    return fileResponse(file.bytes, "application/pdf", file.fileName, new URL(req.url).searchParams.get("download") !== "1")
  } catch (error) { return documentsFailure(error) }
})
