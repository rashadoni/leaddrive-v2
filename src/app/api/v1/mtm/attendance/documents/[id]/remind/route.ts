/**
 * Remind the person whose turn it is: a new link (the old one stops), by the same channels — «İmzalar»'s own
 * reminder (src/lib/esign/signer-resend.ts), not more often than it allows. A number or an address corrected on the
 * card since is where the link goes. HR do not remind on their own card.
 */
import { withMtmAttendanceAuth } from "@/lib/mtm/with-attendance-auth"
import { AttendanceRequestError } from "@/lib/mtm/attendance-request-contract"
import { readJsonRequestWithinLimit } from "@/lib/request-body-limit"
import { resendSigningLink } from "@/lib/esign/signer-resend"
import { currentSigner } from "@/lib/mtm/employee-documents"
import { correctedEmployeeContact, employeeDocumentForAction, recordEmployeeDocumentReminder } from "@/lib/mtm/employee-documents-store"
import { documentsFailure, documentsReviewer, paramOf } from "@/lib/mtm/employee-documents-http"

export const POST = withMtmAttendanceAuth("write", async (req, auth, context) => {
  try {
    const reviewer = documentsReviewer(auth), documentId = await paramOf(context, "id", "MTM_ATTENDANCE_DOCUMENT_NOT_FOUND")
    const body = await readJsonRequestWithinLimit(req, 1_024)
    const signerId = body.ok && body.value && typeof body.value === "object" ? (body.value as { signerId?: unknown }).signerId : undefined
    const row = await employeeDocumentForAction(reviewer, documentId)
    const turn = currentSigner(row)
    if (!row.envelopeId || !turn || (typeof signerId === "string" && signerId !== turn.id)) throw new AttendanceRequestError("MTM_ATTENDANCE_DOCUMENT_NOT_OUT", 409)
    const response = await resendSigningLink(req, { orgId: auth.orgId, userId: auth.userId }, { signDocumentId: documentId, envelopeId: row.envelopeId, signerId: turn.id }, await correctedEmployeeContact(reviewer, row, turn.id))
    if (response.ok) await recordEmployeeDocumentReminder(reviewer, row, turn.id)
    return response
  } catch (error) { return documentsFailure(error) }
})
