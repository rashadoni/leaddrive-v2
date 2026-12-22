/**
 * Remind everybody of a sending «Hamıya göndər» who has not signed: a new link to each, «İmzalar»'s own reminder
 * (src/lib/esign/signer-resend.ts). Who was reminded within its pause is left alone; HR's own copy too.
 */
import { NextResponse } from "next/server"
import { withMtmAttendanceAuth } from "@/lib/mtm/with-attendance-auth"
import { attendanceRequestResponse, attendancePrivateHeaders } from "@/lib/mtm/attendance-request-http"
import { resendSigningLink } from "@/lib/esign/signer-resend"
import { inTurns } from "@/lib/sign-docs/batch"
import { currentSigner } from "@/lib/mtm/employee-documents"
import { correctedEmployeeContact, recordEmployeeDocumentReminder } from "@/lib/mtm/employee-documents-store"
import { readEmployeeBatch } from "@/lib/mtm/employee-document-batch-store"
import { documentsFailure, documentsReviewer, paramOf } from "@/lib/mtm/employee-documents-http"

export const POST = withMtmAttendanceAuth("write", async (req, auth, context) => {
  try {
    const reviewer = documentsReviewer(auth), batchId = await paramOf(context, "batchId", "MTM_ATTENDANCE_BATCH_NOT_FOUND")
    const { copies } = await readEmployeeBatch(reviewer, batchId)
    const waiting = copies.flatMap((copy) => {
      const turn = copy.manageable && copy.envelopeId ? currentSigner(copy) : null
      return turn ? [{ copy, turn }] : []
    })
    const answers = await inTurns(waiting, async ({ copy, turn }) => {
      const response = await resendSigningLink(req, { orgId: auth.orgId, userId: auth.userId }, { signDocumentId: copy.id, envelopeId: copy.envelopeId!, signerId: turn.id }, await correctedEmployeeContact(reviewer, copy, turn.id))
      if (response.ok) await recordEmployeeDocumentReminder(reviewer, copy, turn.id)
      return response.status
    })
    const reminded = answers.filter((status) => status === 200).length, recently = answers.filter((status) => status === 429).length
    if (!reminded) {
      const code = recently ? "REMINDED_RECENTLY" : "MTM_ATTENDANCE_DOCUMENT_NOT_OUT"
      return NextResponse.json({ error: code, code }, { status: recently ? 429 : 409, headers: attendancePrivateHeaders })
    }
    return attendanceRequestResponse({ reminded, recently })
  } catch (error) { return documentsFailure(error) }
})
