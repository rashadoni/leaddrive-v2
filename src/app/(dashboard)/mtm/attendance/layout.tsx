import type { ReactNode } from "react"
import { notFound, redirect } from "next/navigation"
import { auth } from "@/lib/auth"
import { runWithRlsBypass, runWithTenant } from "@/lib/rls-context"
import { getTenantCapabilityAccess } from "@/lib/tenant-capability-access"
import { checkPermission, type Role } from "@/lib/permissions"
import { getMtmAttendanceAccess } from "@/lib/mtm/attendance-access"
import { readHiringSwitch } from "@/lib/mtm/hiring-store"
import { prisma } from "@/lib/prisma"
import { MtmAttendanceFeatureSwitch } from "@/components/mtm/attendance-feature-switch"
import { MtmAttendanceSectionTabs } from "@/components/mtm/attendance-section-tabs"
import { MtmAttendanceNoGrant } from "@/components/mtm/attendance-no-grant"
import { accessibleNavItems, isNavItemRoleAllowed, navItems, orgFromSession } from "@/lib/nav-items"
import { isPersonnelOnlyWorkspace } from "@/lib/tenant-landing"

export const dynamic = "force-dynamic"

export default async function AttendanceLayout({ children }: { children: ReactNode }) {
  const session = await runWithRlsBypass(async () => auth())
  const user = session?.user
  if (!user?.id || !user.organizationId || !checkPermission(user.role as Role, "mtm", "read")
    || user.hiddenModules?.includes("personnel")) notFound()
  const { id: userId, organizationId, role } = user
  const state = await runWithTenant(organizationId, async () => {
    const capability = await getTenantCapabilityAccess(organizationId, "personnel")
    if (!capability.allowed) return "closed" as const
    const access = await getMtmAttendanceAccess(organizationId, userId, role)
    // Attendance on, the module open to this person, but neither the HR grant nor a manager's card.
    return !access.enabled ? "off" as const : access.actor ? "open" as const : access.fieldAgent ? "closed" as const : "no-grant" as const
  })
  // The switch lives in Personnel → Settings only, so with attendance off an
  // administrator still reaches the section — every page of it shows the switch.
  if (state === "off" && (role === "admin" || role === "superadmin")) return <MtmAttendanceFeatureSwitch enabled={false} canChange />
  // Said in words, not «page not found» (Zeytun, 2026-11-20: Ayshan saw only a 404 and was made admin).
  if (state === "no-grant") return <MtmAttendanceNoGrant />
  // Login sends someone with only this section here, and the proxy cannot read its switch.
  if (state === "off" && isPersonnelOnlyWorkspace(orgFromSession(user))) redirect(accessibleNavItems(orgFromSession(user))[0]?.href ?? "/settings/profile")
  if (state !== "open") notFound()
  // The section's own menu on each of its pages, as the «Kadr uçotu» clip shows it
  // (owner, 2026-10-20): the sidebar's Personnel items this person may open.
  const org = orgFromSession(user), hiring = await runWithTenant(organizationId, async () => readHiringSwitch(prisma, organizationId))
  const hrefs = navItems.filter(item => item.group === "Personnel" && isNavItemRoleAllowed(org, item) && (item.alsoSetting !== "attendanceHiringEnabled" || hiring)).map(item => item.href)
  return <>
    <MtmAttendanceSectionTabs hrefs={hrefs} />
    {children}
  </>
}
