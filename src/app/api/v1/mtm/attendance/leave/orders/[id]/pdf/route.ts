import { withMtmAttendanceAuth } from "@/lib/mtm/with-attendance-auth"
import { attendancePrivateHeaders, attendanceRequestFailure } from "@/lib/mtm/attendance-request-http"
import { contentDispositionAttachment } from "@/lib/export/tabular"
import { leaveActor } from "@/lib/mtm/leave-http"
import { readLeaveOrderPaper } from "@/lib/mtm/leave-orders"
import { buildLeaveOrderPdf } from "@/lib/mtm/leave-order-pdf"

type Context = { params: Promise<{ id: string }> }

/** An issued order by its id, or the draft of one by the id of the leave. */
export const GET = withMtmAttendanceAuth<Context>("read", async (_req, auth, { params }) => {
  try {
    const paper = await readLeaveOrderPaper(leaveActor(auth), (await params).id)
    const pdf = buildLeaveOrderPdf({ ...paper, voided: "voidedAt" in paper && Boolean(paper.voidedAt) })
    const name = paper.number ? `emr-${paper.number.replace(/[^\p{L}\p{N}-]+/gu, "-")}` : "emr-layihe"
    return new Response(new Uint8Array(pdf), { headers: { ...attendancePrivateHeaders, "Content-Type": "application/pdf", "Content-Disposition": contentDispositionAttachment(`${name}.pdf`) } })
  } catch (error) { return attendanceRequestFailure(error) }
})
