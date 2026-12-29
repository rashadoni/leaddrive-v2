import { getTranslations } from "next-intl/server"
import { auth } from "@/lib/auth"
import { runWithRlsBypass } from "@/lib/rls-context"
import { canManagePersonnelPage } from "@/lib/mtm/attendance-page-access"
import { MtmAttendanceTabs, attendanceTab } from "@/components/mtm/attendance-tabs"
import { MtmAttendanceEmployees } from "@/components/mtm/attendance-employees"
import { MtmAttendanceBranches } from "@/components/mtm/attendance-branches"
import { MtmAttendanceInstallations } from "@/components/mtm/attendance-installations"
import { MtmAttendanceFiles } from "@/components/mtm/attendance-file-requests"
import type { AttendanceSearchParams } from "@/lib/mtm/attendance-legacy-redirect"

// For whoever runs Personnel, like their endpoints: an administrator or HR.
const ADMIN_TABS: readonly string[] = ["employees", "files"]
const TABS = ["employees", "files", "branches", "phones"] as const

export default async function PersonnelPeoplePage({ searchParams }: { searchParams: AttendanceSearchParams }) {
  const t = await getTranslations("personnel")
  const m = await getTranslations("mtmAttendance")
  // Each view's hint is what its own page says it holds.
  const hints: Record<(typeof TABS)[number], string> = { employees: m("employeesIntro"), files: t("peopleFilesHint"), branches: m("branchesIntro"), phones: t("peoplePhonesHint") }
  const session = await runWithRlsBypass(async () => auth())
  const canManage = await canManagePersonnelPage(session?.user)
  const visible = TABS.filter(key => canManage || !ADMIN_TABS.includes(key))
  const tab = attendanceTab((await searchParams).tab, visible)
  return <div className="space-y-6">
    <MtmAttendanceTabs base="/mtm/attendance/people" active={tab} label={t("peopleTabs")} tabs={visible.map(key => ({ key, label: t(`tabs.${key}`), hint: hints[key] }))} />
    {tab === "employees" ? <MtmAttendanceEmployees /> : tab === "files" ? <MtmAttendanceFiles /> : tab === "branches" ? <MtmAttendanceBranches /> : <MtmAttendanceInstallations />}
  </div>
}
