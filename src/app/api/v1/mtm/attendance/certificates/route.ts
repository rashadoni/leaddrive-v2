/**
 * Personnel → «Arayışlar» (src/lib/mtm/certificates-store.ts). GET — who asks and what was issued, `?agentId=` one card's;
 * with `kind` — what a certificate of that person would say. POST — make one nobody asked for.
 */
import { withMtmAttendanceAuth } from "@/lib/mtm/with-attendance-auth"
import { attendanceRequestResponse } from "@/lib/mtm/attendance-request-http"
import { documentsFailure, documentsReviewer, readSmallJson } from "@/lib/mtm/employee-documents-http"
import { issueCertificate, readCertificateFacts, readCertificatesPage } from "@/lib/mtm/certificates-store"

export const GET = withMtmAttendanceAuth("read", async (req, auth) => {
  try {
    const reviewer = documentsReviewer(auth), query = new URL(req.url).searchParams, agentId = query.get("agentId") ?? undefined, kind = query.get("kind")
    return attendanceRequestResponse(agentId && kind ? await readCertificateFacts(reviewer, agentId, kind) : await readCertificatesPage(reviewer, { agentId }))
  } catch (error) { return documentsFailure(error) }
})
export const POST = withMtmAttendanceAuth("write", async (req, auth) => {
  try {
    const reviewer = documentsReviewer(auth)
    return attendanceRequestResponse(await issueCertificate(reviewer, null, await readSmallJson(req)), 201)
  } catch (error) { return documentsFailure(error) }
})
