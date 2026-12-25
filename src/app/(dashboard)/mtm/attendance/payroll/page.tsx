import { getTranslations } from "next-intl/server"
import { auth } from "@/lib/auth"
import { runWithRlsBypass } from "@/lib/rls-context"
import { canManagePersonnelPage } from "@/lib/mtm/attendance-page-access"
import { MtmAttendancePayrollPage } from "@/components/mtm/attendance-payroll-page"

/** Personnel → «Əmək haqqı»: a month of pay. HR's and administrators'; whether HR see salaries the endpoint decides. */
export default async function PersonnelPayrollPage() {
  const session = await runWithRlsBypass(async () => auth())
  if (!(await canManagePersonnelPage(session?.user))) {
    const t = await getTranslations("personnelPayroll")
    return <div className="space-y-4">
      <h1 className="text-2xl font-semibold">{t("pageTitle")}</h1>
      <p className="rounded-md border border-l-4 border-l-amber-500 bg-card px-4 py-3 text-sm" data-testid="payroll-managers-only">{t("managersOnly")}</p>
    </div>
  }
  return <MtmAttendancePayrollPage />
}
