import { getTranslations } from "next-intl/server"
import { auth } from "@/lib/auth"
import { runWithRlsBypass } from "@/lib/rls-context"
import { canManagePersonnelPage } from "@/lib/mtm/attendance-page-access"
import { MtmAttendanceAnnouncementsPage } from "@/components/mtm/attendance-announcements-page"

/** Personnel → «Elanlar»: HR's announcements and the coming birthdays. HR's and administrators', like its endpoints. */
export default async function PersonnelAnnouncementsPage() {
  const session = await runWithRlsBypass(async () => auth())
  if (!(await canManagePersonnelPage(session?.user))) {
    const t = await getTranslations("personnelAnnouncements")
    return <div className="space-y-4">
      <h1 className="text-2xl font-semibold">{t("pageTitle")}</h1>
      <p className="rounded-md border border-l-4 border-l-amber-500 bg-card px-4 py-3 text-sm" data-testid="announcements-managers-only">{t("managersOnly")}</p>
    </div>
  }
  return <MtmAttendanceAnnouncementsPage />
}
