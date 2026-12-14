import { headers } from "next/headers"
import { redirect } from "next/navigation"
import { isSuperAdminSession } from "@/lib/superadmin-guard"
import Link from "next/link"
import { CrmAppearanceProvider } from "@/components/ui/crm-appearance"
import { PlatformIdleGuard, PlatformSignOut } from "@/components/platform-admin/shell"
import { PlatformSetupOffer } from "@/components/platform-admin/setup-offer"
import { PLATFORM_ADMIN_ORIGIN, PLATFORM_SIGN_IN_PATH } from "@/lib/platform-admin/host"
import { isPlatformRequest } from "@/lib/platform-admin/route"
import { platformSignInExists } from "@/lib/platform-admin/overview"

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const platform = isPlatformRequest(await headers())
  const isSuperAdmin = await isSuperAdminSession()
  if (!isSuperAdmin) {
    redirect(platform ? `${PLATFORM_SIGN_IN_PATH}?closed=1` : "/dashboard")
  }
  const signInExists = platform || await platformSignInExists()
  const names = platform
    ? { dashboard: "Обзор", tenants: "Клиенты", plans: "Тарифы" }
    : { dashboard: "Dashboard", tenants: "Tenants", plans: "Plans" }
  const link = "text-muted-foreground hover:text-foreground transition-colors"

  return (
    <CrmAppearanceProvider enabled>
    <div data-crm-workspace="" className="min-h-screen bg-background">
      {platform ? <PlatformIdleGuard /> : null}
      {/* Top nav */}
      <header className="border-b border-border bg-card px-6 py-3 flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
        <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
          <Link href="/admin" className="text-lg font-bold text-primary">
            LeadDrive Admin
          </Link>
          <nav className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
            <Link href="/admin" className={link}>
              {names.dashboard}
            </Link>
            <Link href="/admin/tenants" className={link}>
              {names.tenants}
            </Link>
            <Link href="/admin/plans" className={link}>
              {names.plans}
            </Link>
            <Link href="/admin/demo-requests" className={link}>
              Demo Center
            </Link>
            {platform ? (
              <>
                <Link href="/admin/devices" className={link}>
                  Устройства
                </Link>
                <Link href="/admin/journal" className={link}>
                  Журнал
                </Link>
              </>
            ) : null}
          </nav>
        </div>
        {platform ? <PlatformSignOut /> : (
          <div className="flex flex-wrap items-center gap-4 text-sm">
            {signInExists ? <a href={PLATFORM_ADMIN_ORIGIN} className="font-medium text-primary hover:underline">Вход отпечатком</a> : null}
            <Link href="/dashboard" className={link}>
              Back to CRM
            </Link>
          </div>
        )}
      </header>
      {/* Content */}
      <main className="p-6 max-w-7xl mx-auto">
        {signInExists ? null : <PlatformSetupOffer />}
        {children}
      </main>
    </div>
    </CrmAppearanceProvider>
  )
}
