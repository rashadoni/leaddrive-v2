import { readJsonRequestWithinLimit } from "@/lib/request-body-limit"
import { AttendanceRequestError } from "@/lib/mtm/attendance-request-contract"
import { askCertificate, readOwnCertificates } from "@/lib/mtm/certificates-store"
import { withKabinet, kabinetJson } from "@/lib/mtm/kabinet/session"

/** «Arayışlar»: what the person asked HR for and what is ready. */
export const GET = withKabinet(async (_req, self) => kabinetJson({ success: true, data: await readOwnCertificates(self) }))

/** Ask for one: a certificate of employment or of the salary. */
export const POST = withKabinet(async (req, self) => {
  const body = await readJsonRequestWithinLimit(req, 4_096)
  if (!body.ok) throw new AttendanceRequestError("MTM_ATTENDANCE_CERTIFICATE_INVALID", body.reason === "too_large" ? 413 : 400)
  return kabinetJson({ success: true, data: await askCertificate(self, body.value) }, 201)
})
