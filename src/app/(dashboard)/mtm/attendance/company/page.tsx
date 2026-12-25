import { getTranslations } from "next-intl/server"
import { auth } from "@/lib/auth"
import { runWithRlsBypass } from "@/lib/rls-context"
import { checkPermission, type Role } from "@/lib/permissions"
import { canManagePersonnelPage } from "@/lib/mtm/attendance-page-access"
import { MtmAttendanceCompanyPage } from "@/components/mtm/attendance-company-page"

/** Personnel → Company details: what orders, certificates and labour contracts say about the company. HR read it,
 * whoever may change the settings (an administrator) fills it in — as the route it saves through asks. */
export default async function PersonnelCompanyPage() {
  const session = await runWithRlsBypass(async () => auth())
  if (!(await canManagePersonnelPage(session?.user))) {
    const t = await getTranslations("personnelCompany")
    return <div className="space-y-4">
      <h1 className="text-2xl font-semibold">{t("pageTitle")}</h1>
      <p className="rounded-md border border-l-4 border-l-amber-500 bg-card px-4 py-3 text-sm" data-testid="company-managers-only">{t("managersOnly")}</p>
    </div>
  }
  return <MtmAttendanceCompanyPage canEdit={checkPermission(session?.user?.role as Role, "settings", "write")} />
}
