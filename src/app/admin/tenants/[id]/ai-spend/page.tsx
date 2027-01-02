import { notFound, redirect } from "next/navigation"
import { getTranslations } from "next-intl/server"
import Link from "next/link"

import { AiSpendView } from "@/components/settings/ai-spend-view"
import { prisma } from "@/lib/prisma"
import { runWithRlsBypass } from "@/lib/rls-context"
import { isSuperAdminSession } from "@/lib/superadmin-guard"

/** What this client's AI cost LeadDrive. The client never sees these amounts. */
export default async function TenantAiSpendPage({ params }: { params: Promise<{ id: string }> }) {
  if (!(await isSuperAdminSession())) redirect("/dashboard")
  const { id } = await params
  const t = await getTranslations("admin")
  const tenant = await runWithRlsBypass(async () => await prisma.organization.findUnique({ where: { id }, select: { id: true, name: true } }))
  if (!tenant) notFound()
  return (
    <div className="space-y-6">
      <Link href={`/admin/tenants/${tenant.id}`} className="inline-flex min-h-11 items-center text-sm font-medium text-muted-foreground hover:text-foreground">← {t("back")}: {tenant.name}</Link>
      <AiSpendView api={`/api/v1/admin/tenants/${tenant.id}/ai-spend`} />
    </div>
  )
}
