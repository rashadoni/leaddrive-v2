import { auth } from "@/lib/auth"
import { runWithRlsBypass } from "@/lib/rls-context"
import { canManagePersonnelPage } from "@/lib/mtm/attendance-page-access"
import { currentDateKey } from "@/lib/mtm/mobile-week"
import { attendanceTab } from "@/components/mtm/attendance-tabs"
import { LeaveSection } from "@/components/mtm/leave/leave-section"
import type { AttendanceSearchParams } from "@/lib/mtm/attendance-legacy-redirect"

const TABS = ["calendar", "balances", "orders"] as const

/** Personnel → Leave. Orders are HR's: a manager sees their people's calendar and balances. */
export default async function PersonnelLeavePage({ searchParams }: { searchParams: AttendanceSearchParams }) {
  const session = await runWithRlsBypass(async () => auth())
  const canManage = await canManagePersonnelPage(session?.user)
  const params = await searchParams, focus = Array.isArray(params.focus) ? params.focus[0] : params.focus
  // Only the month the calendar opens on; «today» itself comes with the data, in the company's timezone.
  return <LeaveSection tab={attendanceTab(params.tab, canManage ? TABS : TABS.slice(0, 2))} today={currentDateKey(new Date(), "Asia/Baku")} canManage={canManage} focus={focus ?? null} />
}
