import { NextResponse } from "next/server"
import { z } from "zod"
import { checkPermission, type Role } from "@/lib/permissions"
import { withMtmAttendanceAuth } from "@/lib/mtm/with-attendance-auth"
import { ATTENDANCE_MARKINGS, keepAttendanceFirstStep, readAttendanceSetup } from "@/lib/mtm/attendance-setup"

const AnswerSchema = z.union([z.object({ marking: z.enum(ATTENDANCE_MARKINGS) }).strict(), z.object({ shared: z.literal(true) }).strict()])
const refused = () => NextResponse.json({ error: "Forbidden", code: "MTM_ATTENDANCE_ADMIN_REQUIRED" }, { status: 403 })

/** Personnel → «Bu gün»: the first day's questions, and what a company can do after them. */
export const GET = withMtmAttendanceAuth("read", async (_req, auth) => {
  if (!auth.canManagePersonnel) return refused()
  const data = await readAttendanceSetup(auth.orgId, auth.settings.timezone, { canEditCompany: checkPermission(auth.role as Role, "settings", "write") })
  return NextResponse.json({ success: true, data }, { headers: { "Cache-Control": "private, no-store" } })
})

/** Which way people mark, or that the app was handed out: every other answer is saved by its own setting's route. */
export const POST = withMtmAttendanceAuth("write", async (req, auth) => {
  if (!auth.canManagePersonnel) return refused()
  const answer = AnswerSchema.safeParse(await req.json().catch(() => null))
  if (!answer.success) return NextResponse.json({ error: "Invalid answer", code: "MTM_ATTENDANCE_SETUP_INVALID" }, { status: 400 })
  await keepAttendanceFirstStep(auth.orgId, answer.data)
  return NextResponse.json({ success: true })
})
