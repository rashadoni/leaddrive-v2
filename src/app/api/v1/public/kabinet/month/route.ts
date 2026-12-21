import { AttendanceRequestError } from "@/lib/mtm/attendance-request-contract"
import { withKabinet, kabinetJson } from "@/lib/mtm/kabinet/session"
import { readOwnMonth } from "@/lib/mtm/kabinet/team"

/** «Tabelim»: one month of the person's own timesheet — `?month=YYYY-MM`, this month by default. */
export const GET = withKabinet(async (req, self) => {
  const month = req.nextUrl.searchParams.get("month")
  if (month !== null && !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new AttendanceRequestError("KABINET_MONTH_INVALID", 400)
  return kabinetJson({ success: true, data: await readOwnMonth(self, month) })
})
