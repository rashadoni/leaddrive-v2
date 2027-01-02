import { getTranslations } from "next-intl/server"
import { auth } from "@/lib/auth"
import { runWithRlsBypass } from "@/lib/rls-context"
import { canManagePersonnelPage } from "@/lib/mtm/attendance-page-access"
import { MtmAttendanceEmas } from "@/components/mtm/attendance-emas"

/** Personnel → Employees → «ƏMAS-dan gətir». HR's and administrators', like its endpoint. */
export default async function PersonnelEmasPage() {
  const session = await runWithRlsBypass(async () => auth())
  if (!(await canManagePersonnelPage(session?.user))) {
    const t = await getTranslations("personnelEmas")
    return <p className="rounded-md border border-l-4 border-l-amber-500 bg-card px-4 py-3 text-sm" data-testid="emas-managers-only">{t("managersOnly")}</p>
  }
  return <MtmAttendanceEmas />
}
