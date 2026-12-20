import type { Metadata } from "next"
import { getTranslations } from "next-intl/server"
import { KabinetApp } from "@/components/kabinet/kabinet-app"

export const dynamic = "force-dynamic"

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("kabinet")
  return { title: t("pageTitle"), robots: { index: false, follow: false } }
}

/** The link HR gives employees: `/kabinet/<company code>` — the sign-in knows the company already. */
export default async function KabinetCompanyPage({ params }: { params: Promise<{ company: string }> }) {
  const { company } = await params
  const slug = company.trim().toLowerCase()
  return <KabinetApp company={/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(slug) && slug.length <= 63 ? slug : null} />
}
